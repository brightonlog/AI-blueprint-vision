# 전체 파이프라인

도면 이미지를 받아 **방 polygon 만 정확히** 출력하기까지의 4단계.

---

## 흐름도

```
[이미지 업로드]
       │
       ▼
┌────────────────────────────────────────┐
│ Stage 1.  SAM 세그먼테이션              │
│   - 모든 영역을 마스크로 분할           │
│   - 산출: raw masks (방 + 잡음)         │
└────────────────────────────────────────┘
       │
       ▼
┌────────────────────────────────────────┐
│ Stage 2.  YOLO 문/창문 검출             │
│   - 도면의 door/window 기호 bbox        │
│   - 산출: detections                    │
└────────────────────────────────────────┘
       │
       ▼
┌────────────────────────────────────────┐
│ Stage 3.  문/창문 영역 제외             │
│   - SAM 마스크 ∩ YOLO bbox 면 제거      │
│   - 산출: masks (door/window 제거됨)   │
└────────────────────────────────────────┘
       │
       ▼
┌────────────────────────────────────────┐
│ Stage 4.  외부 영역 제외                │
│   - A-2 (walls + flood fill) 시도       │
│   - 실패시 A-1 (SAM union) fallback     │
│   - 그 외부 마스크 제거                 │
│   - 산출: masks (외부 제거됨)          │
└────────────────────────────────────────┘
       │
       ▼
[masks_to_rooms → polygon 변환]
       │
       ▼
[최종 응답: rooms]
```

---

## 단계 요약표

| Stage | 역할 | 모델 / 알고리즘 | 입력 → 출력 |
|---|---|---|---|
| **1** | 영역 segmentation | SAM ViT-B (Meta, 공개 weight) | 이미지 → masks |
| **2** | 문/창문 검출 | YOLOv8n / v11n (직접 학습) | 이미지 → detections (bbox + class) |
| **3** | 문/창문 마스크 제거 | classical (IoU + containment) | masks + detections → masks' |
| **4** | 외부 마스크 제거 | A-2 (walls + flood fill) → A-1 (SAM union) fallback | masks' → masks'' |

> Stage 3, 4 는 별도 모델 없이 OpenCV 만 사용.
> Stage 1, 2 만 GPU 추론.

---

## 코드 스켈레톤 (`backend/app.py`)

```python
from segment_anything import SamAutomaticMaskGenerator, sam_model_registry
from ultralytics import YOLO

from filters.door_window import filter_door_windows
from filters.exterior import filter_exterior

# --- Bootstrap ---
sam = sam_model_registry["vit_b"](checkpoint=str(SAM_WEIGHTS)).to(DEVICE).eval()
mask_generator = SamAutomaticMaskGenerator(model=sam, ...)
yolo = YOLO(str(YOLO_WEIGHTS))

# --- /segment ---
@app.post("/segment", response_model=SegmentResponse)
async def segment(file: UploadFile = File(...)):
    img = Image.open(io.BytesIO(await file.read())).convert("RGB")
    arr, orig_size, proc_size = preprocess(img)

    # Stage 1: SAM
    masks = mask_generator.generate(arr)

    # Stage 2: YOLO
    yolo_out = yolo(arr, verbose=False)[0]
    detections = parse_yolo(yolo_out)

    # Stage 3: door/window 마스크 제외
    masks = filter_door_windows(masks, detections)

    # Stage 4: 외부 영역 마스크 제외 (A-1)
    masks = filter_exterior(masks, proc_size)

    # 마지막에 polygon 변환
    rooms = masks_to_rooms(masks, proc_size, orig_size)
    return SegmentResponse(width=..., height=..., rooms=rooms, detections=detections)
```

**디자인 노트** — 모든 필터를 **mask 레벨에서** 적용하고, `masks_to_rooms` 는 마지막에 한 번만.
좌표 변환 (`sx`, `sy`) 이 polygon 변환 단계에 모여 있어 디버깅 쉬움.

---

## 모델 / 가중치 위치

```
backend/
├── weights/
│   └── sam_vit_b_01ec64.pth                          # 375MB, Stage 1
└── runs/
    └── blueprint/
        └── door_window_v1/
            └── weights/
                └── best.pt                            # YOLO, Stage 2
```

- SAM weight: `README.md` 의 다운로드 명령어 참고
- YOLO weight: 직접 학습 (`docs/door_window_detection.md` 4절)

---

## 응답 포맷

```json
{
  "width": 1920,
  "height": 1280,
  "proc_width": 1024,
  "proc_height": 683,
  "rooms": [
    {
      "id": "room-1",
      "label": "Region 1",
      "vertices": [[x, y], ...],
      "centroid": [cx, cy],
      "area": 12345,
      "iou": 0.92,
      "stability": 0.95
    }
  ],
  "detections": [
    {"class": "door", "bbox": [x1, y1, x2, y2], "confidence": 0.88}
  ],
  "inference_ms": 1240
}
```

`detections` 도 함께 내려줘서 프런트에서 디버깅 / 시각화 가능.

---

## 성능 (예상치, RTX 4050)

| 단계 | 시간 |
|---|---|
| SAM (1024px, points_per_side=32) | ~1.0s |
| YOLO (640px, nano) | ~0.02s |
| 필터 (Stage 3 + 4) | ~0.05s |
| **총** | **~1.1s** |

`crop_n_layers=1` 또는 `MAX_DIM=1280` 켜면 SAM 시간이 2~3배 늘어남.

---

## 문서 맵

| 문서 | 다루는 단계 |
|---|---|
| [SAM 정확도 튜닝](./tuning.md) | Stage 1 |
| [YOLO door/window 검출](./door_window_detection.md) | Stage 2 + Stage 3 |
| [외부 영역 필터 (A-2 + A-1 fallback)](./exterior_filter.md) | Stage 4 |
| [GPU 셋업](./gpu_setup.md) | (환경) |
| [트러블슈팅](./issue.md) | (회고) |
| [왜 SAM 인가](./blueprint_seperator.md) | (회고) |

---

## 진행 체크리스트

- [x] Stage 1: SAM 통합 (`app.py`)
- [x] Stage 1: 파라미터 1차 튜닝 (`test_real.jpg` 기준) — `tuning.md`
- [ ] **Stage 1: 다양한 도면 스타일로 재튜닝 — 진행 중**
- [ ] Stage 2: YOLO 데이터셋 수집 + 학습 → `door_window_detection.md` 체크리스트
- [ ] Stage 3: `filters/door_window.py` 구현
- [x] Stage 4: `filters/exterior.py` 구현 (A-2 + A-1 fallback) → `exterior_filter.md`
- [x] Stage 4: outline 합리성 검사 (면적 + SAM mask inside 비율)
- [x] Stage 4: 1차 튜닝 (2026-05) — A-2 새는 경우 자동 fallback 동작 확인
- [ ] **Stage 4: 우측/일부 영역 누락 해결 — 진행 중** (`exterior_filter.md` §10)
- [ ] 응답 포맷에 `detections` 추가
- [ ] 프런트에서 detection / footprint 시각화 (디버그용)
- [ ] 전 파이프라인 통합 테스트
