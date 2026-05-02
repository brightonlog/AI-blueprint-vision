"""건물 외부 영역 필터.

두 가지 방법을 가지고 있고 자동 fallback:
- A-2 (primary): 벽선 추출 → flood fill 으로 외부 영역 분리. 깔끔한 도면에 강함.
- A-1 (fallback): SAM 마스크 union + closing. SAM 이 잘 잡힌 이미지에 강함.

A-2 결과의 outline 면적이 합리적 범위 [10%, 85%] 안이면 A-2 채택,
아니면 A-1 으로 떨어짐.
"""
from dataclasses import dataclass, field
from typing import List, Optional, Tuple

import cv2
import numpy as np


# ---------- 공통 ----------
MIN_KERNEL_SIZE = 15

# A-2 (walls + flood fill)
WALLS_BLOCK_SIZE = 25       # adaptiveThreshold blockSize (홀수)
WALLS_C = 10                # adaptiveThreshold C
WALLS_CLOSE_RATIO = 0.04    # max(proc_w, proc_h) 의 4% — 1536px 에서 ~61px (문 갭 메움)
A2_AREA_MIN_RATIO = 0.10    # outline 면적 >= 10% 가 reasonable
A2_AREA_MAX_RATIO = 0.85    # outline 면적 <= 85% 가 reasonable
OUTLINE_MASK_INSIDE_RATIO_MIN = 0.3  # SAM mask centroid 의 30% 이상이 outline 안에 있어야 valid

# A-1 (SAM mask union + closing)
CLOSING_KERNEL_RATIO = 0.025
FOOTPRINT_MIN_AREA_RATIO = 0.005
FOOTPRINT_MAX_AREA_RATIO = 0.35


@dataclass
class ExteriorResult:
    """filter_exterior 의 반환값. 디버그용 intermediate 도 함께."""
    kept_masks: List[dict]
    outline: Optional[np.ndarray]
    method: str  # 'a2' | 'a1' | 'none'
    # A-2 intermediate
    walls: Optional[np.ndarray] = None
    flood: Optional[np.ndarray] = None
    # A-1 intermediate
    union: Optional[np.ndarray] = None
    footprint: Optional[np.ndarray] = None
    # 디버깅용 메모 (왜 A-2 가 reject 됐는지 등)
    notes: List[str] = field(default_factory=list)


# ---------- 공용 helper ----------

def _mask_area(m: dict) -> int:
    a = m.get("area")
    if a is not None:
        return int(a)
    return int(m["segmentation"].sum())


def _mask_centroid(seg: np.ndarray) -> Optional[Tuple[float, float]]:
    moments = cv2.moments(seg.astype(np.uint8))
    if moments["m00"] == 0:
        return None
    return (
        moments["m10"] / moments["m00"],
        moments["m01"] / moments["m00"],
    )


def _is_outline_reasonable(
    outline: np.ndarray,
    proc_size: Tuple[int, int],
    masks: Optional[List[dict]] = None,
) -> Tuple[bool, str]:
    proc_w, proc_h = proc_size
    proc_area = proc_w * proc_h
    area = cv2.contourArea(outline)
    ratio = area / proc_area
    if ratio < A2_AREA_MIN_RATIO:
        return False, f"outline too small (area ratio {ratio:.3f} < {A2_AREA_MIN_RATIO})"
    if ratio > A2_AREA_MAX_RATIO:
        return False, f"outline too large (area ratio {ratio:.3f} > {A2_AREA_MAX_RATIO})"

    # outline 이 SAM mask 의 충분한 비율을 감싸는지 확인.
    # area 통과해도 잘못된 영역만 감싸면 (예: flood 가 새어들어와 절반 도면을 외부로 분류)
    # 대부분 mask centroid 가 밖으로 떨어짐 → reject 후 fallback.
    if masks is not None and len(masks) > 0:
        inside = 0
        counted = 0
        for m in masks:
            c = _mask_centroid(m["segmentation"])
            if c is None:
                continue
            counted += 1
            if cv2.pointPolygonTest(outline, c, False) >= 0:
                inside += 1
        if counted > 0:
            inside_ratio = inside / counted
            if inside_ratio < OUTLINE_MASK_INSIDE_RATIO_MIN:
                return False, (
                    f"only {inside}/{counted} masks inside "
                    f"(ratio {inside_ratio:.3f} < {OUTLINE_MASK_INSIDE_RATIO_MIN})"
                )
            return True, (
                f"area ratio {ratio:.3f}, masks inside {inside}/{counted}"
            )
    return True, f"outline area ratio {ratio:.3f}"


# ---------- A-2: walls + flood fill ----------

def extract_walls(arr: np.ndarray) -> np.ndarray:
    """이미지에서 벽선만 추출 (벽=255, 배경=0)."""
    gray = cv2.cvtColor(arr, cv2.COLOR_RGB2GRAY) if arr.ndim == 3 else arr
    walls = cv2.adaptiveThreshold(
        gray,
        255,
        cv2.ADAPTIVE_THRESH_MEAN_C,
        cv2.THRESH_BINARY_INV,
        WALLS_BLOCK_SIZE,
        WALLS_C,
    )
    return walls


def _outline_a2(
    arr: np.ndarray,
) -> Tuple[Optional[np.ndarray], np.ndarray, np.ndarray]:
    """A-2: 벽 → closing → flood fill → 내부 contour."""
    h, w = arr.shape[:2]

    walls = extract_walls(arr)

    # 벽 갭 (문 입구 등) 메우기
    k = max(MIN_KERNEL_SIZE, int(WALLS_CLOSE_RATIO * max(w, h)))
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (k, k))
    walls_sealed = cv2.morphologyEx(walls, cv2.MORPH_CLOSE, kernel)

    # 캔버스: 벽 = 0, 배경 = 255
    canvas = (255 - walls_sealed).astype(np.uint8)

    # 코너 4개 중 배경(255)인 첫 점에서 flood fill
    flood = canvas.copy()
    mask = np.zeros((h + 2, w + 2), np.uint8)
    seeded = False
    for (sx, sy) in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]:
        if canvas[sy, sx] == 255:
            cv2.floodFill(flood, mask, (sx, sy), 128)
            seeded = True
            break
    if not seeded:
        return None, walls_sealed, flood

    # 내부: flood 가 도달 못한 255 픽셀
    interior = (flood == 255).astype(np.uint8) * 255

    contours, _ = cv2.findContours(
        interior, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
    )
    if not contours:
        return None, walls_sealed, flood

    return max(contours, key=cv2.contourArea), walls_sealed, flood


# ---------- A-1: SAM mask union + closing ----------

def _compute_union(masks: List[dict], proc_size: Tuple[int, int]) -> np.ndarray:
    proc_w, proc_h = proc_size
    proc_area = proc_w * proc_h
    min_area = int(FOOTPRINT_MIN_AREA_RATIO * proc_area)
    max_area = int(FOOTPRINT_MAX_AREA_RATIO * proc_area)

    union = np.zeros((proc_h, proc_w), dtype=np.uint8)
    for m in masks:
        a = _mask_area(m)
        if a < min_area or a > max_area:
            continue
        union |= m["segmentation"].astype(np.uint8)
    return union


def _outline_a1(
    masks: List[dict], proc_size: Tuple[int, int]
) -> Tuple[Optional[np.ndarray], np.ndarray, np.ndarray]:
    proc_w, proc_h = proc_size
    union = _compute_union(masks, proc_size)

    k = max(MIN_KERNEL_SIZE, int(CLOSING_KERNEL_RATIO * max(proc_w, proc_h)))
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (k, k))
    footprint = cv2.morphologyEx(union, cv2.MORPH_CLOSE, kernel)

    contours, _ = cv2.findContours(
        footprint, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
    )
    outline = max(contours, key=cv2.contourArea) if contours else None
    return outline, union, footprint


# ---------- 외부 노출 함수 ----------

def building_outline(
    masks: List[dict],
    arr: np.ndarray,
    proc_size: Tuple[int, int],
) -> ExteriorResult:
    """A-2 시도 후 실패시 A-1 fallback. 마스크 필터는 하지 않음 (outline 만 계산).

    debug 시각화에서 사용. /segment 는 filter_exterior 사용.
    """
    notes: List[str] = []

    # --- A-2 ---
    a2_outline, walls, flood = _outline_a2(arr)
    if a2_outline is not None:
        ok, why = _is_outline_reasonable(a2_outline, proc_size, masks)
        notes.append(f"A-2: {why}")
        if ok:
            return ExteriorResult(
                kept_masks=[],
                outline=a2_outline,
                method="a2",
                walls=walls,
                flood=flood,
                notes=notes,
            )
    else:
        notes.append("A-2: no interior contour (walls may not enclose)")

    # --- A-1 fallback ---
    a1_outline, union, footprint = _outline_a1(masks, proc_size)
    if a1_outline is not None:
        ok, why = _is_outline_reasonable(a1_outline, proc_size, masks)
        notes.append(f"A-1: {why}")
        if ok:
            return ExteriorResult(
                kept_masks=[],
                outline=a1_outline,
                method="a1",
                walls=walls,
                flood=flood,
                union=union,
                footprint=footprint,
                notes=notes,
            )
    else:
        notes.append("A-1: empty union (no masks in area range)")

    return ExteriorResult(
        kept_masks=[],
        outline=None,
        method="none",
        walls=walls,
        flood=flood,
        union=union,
        footprint=footprint,
        notes=notes,
    )


def filter_exterior(
    masks: List[dict],
    arr: np.ndarray,
    proc_size: Tuple[int, int],
) -> ExteriorResult:
    """A-2 우선 + A-1 fallback 으로 outline 추출, 외부 마스크 제거."""
    result = building_outline(masks, arr, proc_size)

    if result.outline is None:
        # outline 추출 실패 → 원본 그대로 (안전 fallback)
        result.kept_masks = masks
        return result

    keep = []
    for m in masks:
        c = _mask_centroid(m["segmentation"])
        if c is None:
            continue
        if cv2.pointPolygonTest(result.outline, c, False) >= 0:
            keep.append(m)
    result.kept_masks = keep
    return result
