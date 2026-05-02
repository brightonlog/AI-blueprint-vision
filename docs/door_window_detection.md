# 문 / 창문 검출 — YOLO 기반 필터 파이프라인

SAM 이 도면의 문 swing arc (열림 호) 같은 영역을 작은 방으로 오인하는 문제를 해결하기 위해,
**YOLO 로 문/창문 기호를 검출**하고, **SAM 마스크 중 그 위치와 겹치는 것을 제외**한다.

---

## 1. 전체 흐름

```
[도면 이미지]
    ↓
    ├─→ SAM (현재 파이프라인)        → room polygons
    └─→ YOLO (새로 추가)              → door/window bboxes
                                         ↓
                              [Filter] polygon ∩ bbox 면 제외
                                         ↓
                                    cleaned rooms
```

추론 시 두 모델을 **순차** (메모리 절약) 또는 **병렬** (속도 우선) 실행.

---

## 2. YOLO 모델 선택

**Ultralytics YOLOv8 / v11 nano** 사용.

- 클래스 2 개 (door / window) 단순 문제 → nano (~3M params) 면 충분
- RTX 4050 6GB 에서 학습 / 추론 모두 가능
- 추론 속도: GPU ~10ms, CPU ~50ms

```bash
pip install ultralytics
```

베이스 모델: `yolov8n.pt` 또는 `yolo11n.pt` (Ultralytics 가 COCO pretrained 가중치 자동 다운로드).

---

## 3. 데이터셋 준비

### 3-1. 수집

한국 아파트 평면도를 다양하게 수집. 가능한 한 스타일 다양화:

- KS 표준 도면
- 부동산 사이트 (네이버, 직방, 다방)
- AutoCAD / Revit / 건축설계 회사 자료
- 손그림 / 컬러 도면 (있으면 robust 해짐)

**최소 100 장**, 권장 **300 장 이상**. 
augmentation 으로 늘릴 수 있지만 원본 다양성을 이길 수 없음.

### 3-2. 어노테이션 도구

| 도구 | 장점 | 단점 |
|---|---|---|
| **Roboflow** (권장) | 클라우드, YOLO 포맷 export, augmentation 내장, 무료 (퍼블릭 데이터셋) | 데이터 비공개면 유료 |
| CVAT | self-hosted, 무료 | 셋업 필요 |
| LabelImg | 가볍고 로컬 | 기능 부족 |

### 3-3. 어노테이션 클래스

```
0: door
1: window
```

문은 swing arc 까지 포함해서 **사분원 + 문짝 직선이 차지하는 사각 영역** 을 bbox 로 잡는다.
창문은 벽 안에 박힌 **평행선/얇은 사각형 전체** 를 bbox 로.

> 같은 도면 내에서 일관되게. 어노테이터가 둘 이상이면 가이드 합의 필수.

### 3-4. 데이터셋 디렉토리 구조 (YOLO 포맷)

```
dataset/
├── images/
│   ├── train/   *.jpg|*.png
│   ├── val/
│   └── test/
├── labels/
│   ├── train/   *.txt  (한 줄 = 한 객체: class cx cy w h, 모두 0~1 정규화)
│   ├── val/
│   └── test/
└── data.yaml
```

`data.yaml`:
```yaml
path: ./dataset
train: images/train
val: images/val
test: images/test

nc: 2
names: ['door', 'window']
```

train / val / test 비율은 보통 **70 / 20 / 10** 또는 **80 / 10 / 10**.

---

## 4. 학습

### 4-1. 환경

기존 백엔드 venv 그대로 사용.

```bash
cd backend
source venv/Scripts/activate
pip install ultralytics
```

### 4-2. 학습 스크립트

`backend/train_yolo.py`:
```python
from ultralytics import YOLO

model = YOLO('yolov8n.pt')  # COCO pretrained

results = model.train(
    data='dataset/data.yaml',
    epochs=100,
    imgsz=640,
    batch=16,         # RTX 4050 6GB 기준. OOM 나면 8 로
    device=0,         # GPU 0
    patience=20,      # early stopping
    project='runs/blueprint',
    name='door_window_v1',
)
```

학습 결과: `backend/runs/blueprint/door_window_v1/weights/best.pt` 에 베스트 가중치 저장.

### 4-3. 도면 데이터에 맞는 augmentation 주의

기본 Ultralytics augmentation 중 **도면에 부적절**한 것:

| 옵션 | 도면에서 | 처리 |
|---|---|---|
| `flipud=0.5` | 위아래 뒤집힘 — 문 호의 방향 의미가 깨짐 | `flipud=0.0` |
| `hsv_h`, `hsv_s` | 흑백 도면이면 의미 없음 | 0 으로 |
| `mosaic` | 4 장을 합성 — 도면에선 비현실적이지만 augmentation 효과는 있음 | 기본값 유지 시도 후 결정 |
| `degrees` | 회전 — 도면은 보통 정렬돼 있음 | `degrees=10` 정도로 약하게 |

`model.train(...)` 에 직접 인자로 전달:
```python
model.train(
    ...,
    flipud=0.0,
    hsv_h=0.0,
    hsv_s=0.0,
    degrees=10.0,
)
```

---

## 5. 평가

학습 후 `runs/blueprint/door_window_v1/` 에 자동 생성:

- `results.png` — loss / mAP 곡선
- `confusion_matrix.png` — 클래스별 혼동 행렬
- `val_batch*.jpg` — 검증 이미지 예측 시각화

**목표 지표** (대략):
- mAP@0.5 > 0.85
- door / window 각각 precision, recall > 0.8

낮으면 → 데이터 부족 또는 어노테이션 일관성 문제. 데이터 추가 / 재라벨링 검토.

---

## 6. 백엔드 통합 (`app.py`)

### 6-1. YOLO 로드

`app.py` 상단에 추가:
```python
from ultralytics import YOLO

YOLO_WEIGHTS = Path(__file__).parent / "runs" / "blueprint" / "door_window_v1" / "weights" / "best.pt"
yolo = YOLO(str(YOLO_WEIGHTS))
yolo.to(DEVICE)
```

### 6-2. 추론 + 필터

`/segment` 엔드포인트에서 SAM 후에 YOLO 실행:

```python
# 기존 SAM
masks = mask_generator.generate(arr)
rooms = masks_to_rooms(masks, proc_size, orig_size)

# YOLO 추가
yolo_results = yolo(arr, verbose=False)[0]
detections = []
for box in yolo_results.boxes:
    x1, y1, x2, y2 = box.xyxy[0].tolist()
    cls_id = int(box.cls[0])
    conf = float(box.conf[0])
    detections.append({
        'class': yolo.names[cls_id],
        'bbox': [x1 * sx, y1 * sy, x2 * sx, y2 * sy],
        'confidence': conf,
    })

# 필터
rooms = filter_door_windows(rooms, detections)
```

### 6-3. 필터 로직

`backend/filter.py` 새 파일:
```python
def filter_door_windows(rooms, detections, iou_thresh=0.5, contain_thresh=0.7):
    """detection bbox 와 충분히 겹치는 room 을 제거."""
    keep = []
    for room in rooms:
        rx1, ry1, rx2, ry2 = room_bbox(room['vertices'])
        excluded = False
        for det in detections:
            dx1, dy1, dx2, dy2 = det['bbox']
            iou = bbox_iou((rx1, ry1, rx2, ry2), (dx1, dy1, dx2, dy2))
            # room 이 detection 안에 거의 들어가 있는지
            contain = bbox_contain_ratio(
                (rx1, ry1, rx2, ry2), (dx1, dy1, dx2, dy2)
            )
            if iou > iou_thresh or contain > contain_thresh:
                excluded = True
                break
        if not excluded:
            keep.append(room)
    return keep
```

`bbox_iou`, `bbox_contain_ratio`, `room_bbox` 는 표준 구현. polygon 정밀 매칭이 필요하면 `shapely` 로.

### 6-4. 응답 포맷 확장

응답에 detection 도 같이 내려보내면 프런트에서 검증/디버깅 용이:

```python
class SegmentResponse(BaseModel):
    width: int
    height: int
    proc_width: int
    proc_height: int
    rooms: List[dict]
    detections: List[dict]   # 추가
    inference_ms: int
```

---

## 7. 작업 순서 체크리스트

- [ ] 데이터 수집 (도면 100~300 장)
- [ ] 어노테이션 도구 결정 (Roboflow 권장)
- [ ] 어노테이션 가이드라인 합의 (특히 문 swing arc 의 bbox 기준)
- [ ] 라벨링 진행 → train/val/test split
- [ ] `data.yaml` 작성
- [ ] `train_yolo.py` 로 학습 (RTX 4050 기준 100 epoch ~30 분 ~ 수 시간)
- [ ] 결과 평가 (mAP, confusion matrix)
- [ ] `app.py` 에 YOLO 통합
- [ ] `filter.py` 로 룸 폴리곤 필터
- [ ] 프런트에 detection 시각화 (옵션, 디버깅용)
- [ ] iou_thresh / contain_thresh 튜닝

---

## 8. 향후 확장 여지

- **클래스 추가**: 가구, 계단, 화장실 기호 등 → SAM 결과를 더 정밀히 분류/필터 가능
- **OBB (Oriented Bounding Box)**: 회전된 도면이나 비스듬한 문은 직사각 bbox 보다 OBB 가 정확. YOLOv8 OBB 모델 (`yolov8n-obb.pt`) 사용.
- **분할 모델로 전환**: detection 대신 instance segmentation (`yolov8n-seg.pt`) 으로 학습하면 bbox 가 아닌 마스크가 나와서 SAM 결과와 더 정밀하게 매칭 가능.
