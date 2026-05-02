"""FastAPI server exposing SAM (Segment Anything) auto mask as POST /segment."""
import io
import time
from pathlib import Path
from typing import List, Tuple

import cv2
import numpy as np
import torch
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from PIL import Image
from pydantic import BaseModel
from segment_anything import SamAutomaticMaskGenerator, sam_model_registry

from filters import filter_exterior
from filters.exterior import _mask_centroid

WEIGHTS = Path(__file__).parent / "weights" / "sam_vit_b_01ec64.pth"
MODEL_TYPE = "vit_b"

MAX_DIM = 1536
POINTS_PER_SIDE = 64
PRED_IOU_THRESH = 0.82
STABILITY_SCORE_THRESH = 0.88
BOX_NMS_THRESH = 0.7
MIN_AREA_RATIO = 0.0002  # 0.08% of image — let small rooms through
MAX_AREA_RATIO = 0.40    # 40% — drop whole-image masks


def preprocess(img: Image.Image) -> Tuple[np.ndarray, Tuple[int, int], Tuple[int, int]]:
    orig_w, orig_h = img.size
    scale = min(1.0, MAX_DIM / max(orig_w, orig_h))
    if scale < 1.0:
        img = img.resize(
            (int(orig_w * scale), int(orig_h * scale)), Image.BILINEAR
        )
    arr = np.asarray(img, dtype=np.uint8)
    return arr, (orig_w, orig_h), img.size


def masks_to_rooms(
    masks: List[dict],
    proc_size: Tuple[int, int],
    orig_size: Tuple[int, int],
) -> List[dict]:
    proc_w, proc_h = proc_size
    orig_w, orig_h = orig_size
    sx = orig_w / proc_w
    sy = orig_h / proc_h
    proc_area = proc_w * proc_h
    min_area = int(MIN_AREA_RATIO * proc_area)
    max_area = int(MAX_AREA_RATIO * proc_area)

    rooms: List[dict] = []
    counter = 0
    for m in sorted(masks, key=lambda x: x["area"], reverse=True):
        area = m["area"]
        if area < min_area or area > max_area:
            continue
        seg = m["segmentation"].astype(np.uint8) * 255
        contours, _ = cv2.findContours(
            seg, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
        )
        if not contours:
            continue
        cnt = max(contours, key=cv2.contourArea)
        arclen = cv2.arcLength(cnt, True)
        approx = cv2.approxPolyDP(cnt, 0.005 * arclen, True)
        if len(approx) < 3:
            continue

        moments = cv2.moments(seg)
        if moments["m00"] == 0:
            continue
        cx = moments["m10"] / moments["m00"] * sx
        cy = moments["m01"] / moments["m00"] * sy

        verts = [
            [float(p[0][0] * sx), float(p[0][1] * sy)] for p in approx
        ]
        counter += 1
        rooms.append(
            {
                "id": f"room-{counter}",
                "label": f"Region {counter}",
                "class": "Region",
                "class_id": 0,
                "area": int(area * sx * sy),
                "centroid": [float(cx), float(cy)],
                "vertices": verts,
                "iou": float(m.get("predicted_iou", 0.0)),
                "stability": float(m.get("stability_score", 0.0)),
            }
        )
    return rooms


# ---------- Bootstrap ----------

print("Loading SAM ViT-B…")
_t0 = time.time()
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
sam = sam_model_registry[MODEL_TYPE](checkpoint=str(WEIGHTS))
sam.to(device=DEVICE)
sam.eval()
mask_generator = SamAutomaticMaskGenerator(
    model=sam,
    points_per_side=POINTS_PER_SIDE,
    pred_iou_thresh=PRED_IOU_THRESH,
    stability_score_thresh=STABILITY_SCORE_THRESH,
    box_nms_thresh=BOX_NMS_THRESH,
    crop_n_layers=1,
    crop_n_points_downscale_factor=2,
    min_mask_region_area=50,
)
print(f"SAM ready in {time.time() - _t0:.1f}s on {DEVICE}")


# ---------- Server ----------

app = FastAPI(title="SAM segmentation")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class SegmentResponse(BaseModel):
    width: int
    height: int
    proc_width: int
    proc_height: int
    rooms: List[dict]
    outline: List[List[float]]  # 건물 외곽 polygon (orig 좌표). 추출 실패시 빈 리스트
    outline_method: str          # 'a2' | 'a1' | 'none'
    inference_ms: int


def _outline_to_orig(
    outline: np.ndarray | None,
    proc_size: Tuple[int, int],
    orig_size: Tuple[int, int],
) -> List[List[float]]:
    if outline is None:
        return []
    proc_w, proc_h = proc_size
    orig_w, orig_h = orig_size
    sx = orig_w / proc_w
    sy = orig_h / proc_h
    return [[float(p[0][0] * sx), float(p[0][1] * sy)] for p in outline]


@app.get("/health")
def health() -> dict:
    return {"ok": True, "model": f"sam_{MODEL_TYPE}", "device": DEVICE}


@app.post("/segment", response_model=SegmentResponse)
async def segment(file: UploadFile = File(...)) -> SegmentResponse:
    raw = await file.read()
    try:
        img = Image.open(io.BytesIO(raw)).convert("RGB")
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(400, f"Cannot decode image: {exc}") from exc

    t0 = time.time()
    arr, orig_size, proc_size = preprocess(img)
    with torch.no_grad():
        masks = mask_generator.generate(arr)
    result = filter_exterior(masks, arr, proc_size)
    rooms = masks_to_rooms(result.kept_masks, proc_size, orig_size)
    elapsed_ms = int((time.time() - t0) * 1000)

    return SegmentResponse(
        width=orig_size[0],
        height=orig_size[1],
        proc_width=proc_size[0],
        proc_height=proc_size[1],
        rooms=rooms,
        outline=_outline_to_orig(result.outline, proc_size, orig_size),
        outline_method=result.method,
        inference_ms=elapsed_ms,
    )


def _blend(overlay: np.ndarray, mask: np.ndarray, color_rgb, alpha: float) -> None:
    if not mask.any():
        return
    color = np.zeros_like(overlay)
    color[..., 0] = color_rgb[0]
    color[..., 1] = color_rgb[1]
    color[..., 2] = color_rgb[2]
    m = mask.astype(bool)
    overlay[m] = (
        overlay[m] * (1 - alpha) + color[m] * alpha
    ).astype(np.uint8)


@app.post("/debug/footprint")
async def debug_footprint(file: UploadFile = File(...)) -> Response:
    """outline 추출 과정 시각화 PNG 반환.

    공통:
      • 노랑 굵은 선 = 최종 outline
      • 녹색 점 = outline 내부 (keep)
      • 빨강 점 = outline 외부 (drop)
      • 좌상단 텍스트 = method (a2 / a1 / none) + notes

    A-2 (walls + flood fill):
      • 마젠타 반투명 = 추출된 벽
      • 빨강 반투명 = flood 가 도달한 외부 영역

    A-1 (SAM mask union + closing) — fallback:
      • 빨강 반투명 = union (면적 통과 마스크)
      • 파랑 반투명 = closing 으로 추가된 영역
    """
    raw = await file.read()
    try:
        img = Image.open(io.BytesIO(raw)).convert("RGB")
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(400, f"Cannot decode image: {exc}") from exc

    arr, _, proc_size = preprocess(img)
    with torch.no_grad():
        masks = mask_generator.generate(arr)

    result = filter_exterior(masks, arr, proc_size)

    # 베이스: 원본을 약간 어둡게
    overlay = (arr.astype(np.float32) * 0.7).astype(np.uint8)

    # method 별 intermediate 시각화
    if result.method == "a2" or (result.walls is not None and result.outline is None):
        if result.walls is not None:
            _blend(overlay, result.walls, (255, 0, 255), 0.35)  # 마젠타 = 벽
        if result.flood is not None:
            ext = (result.flood == 128).astype(np.uint8)
            _blend(overlay, ext, (255, 0, 0), 0.35)              # 빨강 = 외부
    if result.method == "a1" or (result.union is not None and result.method == "none"):
        if result.union is not None:
            _blend(overlay, result.union, (255, 0, 0), 0.4)
        if result.footprint is not None and result.union is not None:
            extra = (result.footprint.astype(bool) & ~result.union.astype(bool)).astype(np.uint8)
            _blend(overlay, extra, (0, 0, 255), 0.4)

    # outline (노랑 굵은 선)
    if result.outline is not None:
        cv2.drawContours(overlay, [result.outline], -1, (255, 255, 0), 3)

    # 각 mask centroid: keep=초록, drop=빨강
    for mk in masks:
        c = _mask_centroid(mk["segmentation"])
        if c is None:
            continue
        cx, cy = int(c[0]), int(c[1])
        inside = (
            result.outline is not None
            and cv2.pointPolygonTest(result.outline, c, False) >= 0
        )
        color = (0, 255, 0) if inside else (255, 0, 0)
        cv2.circle(overlay, (cx, cy), 5, color, -1)
        cv2.circle(overlay, (cx, cy), 6, (0, 0, 0), 1)

    # 좌상단 메타 정보
    text_lines = [f"method: {result.method}", f"masks: {len(masks)} -> {len(result.kept_masks)}"]
    text_lines.extend(result.notes)
    y = 25
    for line in text_lines:
        cv2.putText(
            overlay, line, (10, y),
            cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 0), 4, cv2.LINE_AA,
        )
        cv2.putText(
            overlay, line, (10, y),
            cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 1, cv2.LINE_AA,
        )
        y += 22

    bgr = cv2.cvtColor(overlay, cv2.COLOR_RGB2BGR)
    ok, buf = cv2.imencode(".png", bgr)
    if not ok:
        raise HTTPException(500, "PNG encode failed")
    return Response(content=buf.tobytes(), media_type="image/png")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)
