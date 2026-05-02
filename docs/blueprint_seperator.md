# Blueprint Separator — AI 로직 & 아키텍처

설계도 이미지를 받아 **자동으로 방(영역) polygon을 분할**해 클릭 가능한 UI로 노출하는 데모. 모델은 **SAM (Segment Anything, Meta)** ViT-B를 사용한다.

---

## 1. 왜 SAM인가

처음에는 [CubiCasa5K](https://github.com/CubiCasa/CubiCasa5k) (도면 전용 모델, 2019)를 시도했다가 SAM으로 갈아탔다. 이유:

| | CubiCasa5K | SAM ViT-B |
|---|---|---|
| 학습 데이터 | 핀란드 주거 도면 5,000장 (좁음) | LAION 11M (web-scale, 일반) |
| 도메인 의존성 | **강함** — 한국 아파트, 손그림, 컬러 도면에선 약함 | 무관 |
| 클래스 라벨 | 12종 (Living/Kitchen/Bath/...) | **없음** (class-agnostic) |
| 모델 크기 | 209MB | 357MB |
| 추론 시간 (1024px CPU) | 1.4s | 14s (튜닝 후 ~30s) |

CubiCasa5K는 정확한 학습 분포 안에선 빠르고 정확하지만, **분포 밖에선 무력**. SAM은 무엇이든 잘 자르지만 **무엇인지는 모른다**. 우리는 polygon만 필요하고 라벨은 별도로 매길 거라 SAM이 적합.

---

## 2. SAM 작동 원리 (요약)

SAM의 구조는 세 부분:

```
Image  ──►  [Image Encoder (ViT)]  ──►  image_embedding  (256×64×64)
                                                │
Prompt ──►  [Prompt Encoder]    ──► prompt_emb │
                                                ▼
                                       [Mask Decoder]  ──►  mask + IoU + stability
```

- **Image Encoder**: 무겁다(ViT). 이미지당 한 번만 돈다 (CPU에서 ~10s).
- **Mask Decoder**: 가볍다. **prompt마다** 한 번씩 돌면서 마스크 생성.
- **Prompt**: 클릭 점, 박스, 또는 또 다른 마스크.

**자동 분할 모드** (`SamAutomaticMaskGenerator`)는 이미지에 **N×N 그리드 point prompt를 깔고** 각각 디코더를 돌려서 모든 영역을 후보로 뽑는다. 그 다음 NMS + IoU/stability 임계값으로 거른다.

---

## 3. 시스템 아키텍처

```
┌──────────────────────────────┐         ┌───────────────────────────────────────┐
│         Browser              │         │           FastAPI Backend              │
│  ┌─────────────────────────┐ │         │  ┌─────────────────────────────────┐  │
│  │  React + Vite (5173)    │ │ HTTP    │  │      uvicorn :8000              │  │
│  │  ┌──────────────────┐   │ │ POST    │  │  ┌────────────────────────────┐ │  │
│  │  │ RoomEditor.tsx   │───┼─┼─/segment┼─►│  │ preprocess (PIL → np)       │ │  │
│  │  │  - upload        │   │ │ FormData│  │  └─────────────┬──────────────┘ │  │
│  │  │  - drag/drop     │   │ │         │  │                ▼                │  │
│  │  │  - SVG overlay   │   │ │  JSON   │  │  ┌────────────────────────────┐ │  │
│  │  │  - click toggle  │◄──┼─┼─Room[]──┼──┼──┤ SAM ViT-B + MaskGenerator   │ │  │
│  │  └──────────────────┘   │ │         │  │  │ (PyTorch CPU)               │ │  │
│  │  ┌──────────────────┐   │ │         │  │  └─────────────┬──────────────┘ │  │
│  │  │ react-zoom-pan   │   │ │         │  │                ▼                │  │
│  │  │  -pinch          │   │ │         │  │  ┌────────────────────────────┐ │  │
│  │  └──────────────────┘   │ │         │  │  │ filter + cv2.findContours   │ │  │
│  └─────────────────────────┘ │         │  │  │       + approxPolyDP        │ │  │
└──────────────────────────────┘         │  │  └────────────────────────────┘ │  │
                                         │  └─────────────────────────────────┘  │
                                         │                                        │
                                         │   weights/sam_vit_b_01ec64.pth (357MB) │
                                         └───────────────────────────────────────┘
```

---

## 4. AI 파이프라인 (단계별)

```
[1] 사용자가 이미지 업로드
       │
       ▼
[2] 프론트가 FormData로 POST /segment
       │
       ▼
[3] 서버 preprocess()
       - PIL.Image → RGB uint8 np.ndarray
       - longest side ≤ MAX_DIM=1024 로 resize
       - orig_size, proc_size 같이 보관 (좌표 역매핑용)
       │
       ▼
[4] SAM image encoder (이미지당 1회, ~10s on CPU)
       - 1024×1024 입력으로 변환 후 ViT forward
       - 출력: image_embedding (256, 64, 64)
       │
       ▼
[5] SamAutomaticMaskGenerator.generate()
       ├─ 32×32 grid points → 1024 point prompts
       ├─ 64개씩 배치로 mask decoder 호출
       ├─ 각 point당 (IoU, stability_score, mask) 후보 생성
       ├─ pred_iou_thresh=0.86 으로 1차 컷
       ├─ stability_score_thresh=0.92 으로 2차 컷
       ├─ box_nms_thresh=0.7 NMS로 중복 제거
       └─ 출력: List[{segmentation, area, bbox, ...}]
       │
       ▼
[6] masks_to_rooms()
       ├─ area 필터: MIN_AREA_RATIO ≤ ratio ≤ MAX_AREA_RATIO
       │     (너무 작은 노이즈 + "이미지 전체" 마스크 제거)
       ├─ cv2.findContours(RETR_EXTERNAL) → 외곽 contour
       ├─ cv2.approxPolyDP(epsilon=0.5%×perimeter) → 꼭짓점 단순화
       ├─ cv2.moments → centroid 계산
       ├─ proc_size 좌표 → orig_size 좌표 역스케일 (sx, sy 곱)
       └─ {id, label, vertices, centroid, area, iou, stability}
       │
       ▼
[7] JSON 응답
       {
         width, height,           # 원본 이미지 크기
         proc_width, proc_height, # 추론에 쓴 크기
         rooms: [...],
         inference_ms
       }
       │
       ▼
[8] 프론트 렌더링
       - <img>: 업로드한 원본 이미지
       - <svg viewBox=원본 크기>: polygon 오버레이
       - 각 polygon onClick → 빨강/투명 토글
```

---

## 5. 핵심 하이퍼파라미터

`backend/app.py` 상단에 모여 있다:

```python
MAX_DIM = 1024                  # 추론 입력 최대 변
POINTS_PER_SIDE = 32            # 그리드 N×N (높을수록 정밀, 느림)
PRED_IOU_THRESH = 0.86          # 디코더 IoU 컷 (높을수록 보수적)
STABILITY_SCORE_THRESH = 0.92   # 마스크 안정성 컷
BOX_NMS_THRESH = 0.7            # NMS — 낮을수록 더 강하게 중복 제거
MIN_AREA_RATIO = 0.0008         # 0.08%×이미지 — 작은 방 통과
MAX_AREA_RATIO = 0.40           # 40%×이미지 — 통째 마스크 제외
```

### 어느 손잡이를 어떻게 돌리나

- 작은 방이 묶여서 잡힌다 → `POINTS_PER_SIDE ↑`, `MIN_AREA_RATIO ↓`, `BOX_NMS_THRESH ↑`
- 한 방이 여러 조각으로 쪼개진다 → `BOX_NMS_THRESH ↓`, `MIN_AREA_RATIO ↑`
- 너무 느리다 → `POINTS_PER_SIDE ↓`, `MAX_DIM ↓`, 또는 모델 자체를 MobileSAM으로 교체
- 노이즈가 많이 잡힌다 → `PRED_IOU_THRESH ↑`, `STABILITY_SCORE_THRESH ↑`

---

## 6. 코드 구조

```
backend/
├── .venv/                          # Python venv
├── vendor/cubicasa5k/              # (사용 안 함, 보존만)
├── weights/
│   └── sam_vit_b_01ec64.pth        # 357MB
└── app.py                          # 전체 백엔드 (~150줄)

src/
├── App.tsx                         # 헤더 + Viewer/Editor 탭 토글
├── components/
│   ├── BlueprintViewer.tsx         # 단순 뷰어 (zoom/pan)
│   ├── RoomEditor.tsx              # 메인 — 업로드 + SAM 연동 + 좌표 패널
│   └── ui/button.tsx               # shadcn Button
└── data/
    └── mockRooms.ts                # Room 타입, polygonCentroid, mock 데이터
```

### `backend/app.py` — 핵심 함수

```python
def preprocess(img):
    """PIL → numpy. longest side가 MAX_DIM 넘으면 리사이즈."""
    # 반환: (np.array, orig_size, proc_size)

def masks_to_rooms(masks, proc_size, orig_size):
    """SAM 마스크 리스트 → API 응답용 dict 리스트."""
    # area 필터링 → cv2.findContours → approxPolyDP → 좌표 역스케일

@app.post("/segment")
async def segment(file: UploadFile):
    """이미지 받아 → preprocess → SAM → polygon → JSON."""
```

### `src/components/RoomEditor.tsx` — 핵심 흐름

```tsx
const runSegmentation = async (file: File) => {
  setLoading(true)
  const fd = new FormData()
  fd.append("file", file)
  const res = await fetch(`${BACKEND_URL}/segment`, { method: "POST", body: fd })
  const data = await res.json()
  setRooms(data.rooms.map(r => ({
    id: r.id,
    label: r.label,
    vertices: r.vertices,
  })))
  setInfo({ inferenceMs: data.inference_ms, ... })
  setLoading(false)
}

const handleFile = (file: File) => {
  const src = URL.createObjectURL(file)
  const img = new Image()
  img.onload = () => {
    setUploaded({ src, name: file.name, width: img.naturalWidth, height: img.naturalHeight })
    runSegmentation(file)        // ← 업로드 즉시 SAM 호출
  }
  img.src = src
}
```

업로드 → 이미지 메타 추출 → SAM API 호출 → `rooms` 상태 업데이트 → SVG 자동 리렌더.

### Polygon 클릭 토글

```tsx
{rooms.map((room) => (
  <polygon
    points={room.vertices.map(v => v.join(",")).join(" ")}
    fill={selected.has(room.id) ? "rgba(239, 68, 68, 0.45)" : "transparent"}
    onClick={() => toggle(room.id)}
  />
))}
```

`selected: Set<string>`에 id가 있으면 빨강, 없으면 투명. 클릭 → set에서 추가/삭제.

---

## 7. 좌표계 정리

세 개의 좌표계가 흐른다:

```
원본 이미지 (orig_size)        ← 사용자가 본 크기, 프론트 SVG viewBox
       │  resize (scale = MAX_DIM / max(w,h))
       ▼
처리 이미지 (proc_size)        ← SAM이 실제로 본 크기
       │  ViT 내부 resize (1024×1024)
       ▼
ViT 내부                       ← 추론 시 비공개, 출력 mask는 proc_size로 돌아옴
```

마스크는 proc_size 좌표계로 나오므로, polygon 좌표를 **`sx = orig_w / proc_w`, `sy = orig_h / proc_h`** 로 곱해서 원본 좌표로 돌려놓는다. 그래야 프론트에서 `<img>` 위에 정확히 정렬됨.

---

## 8. 향후 개선 후보

- **MobileSAM 교체**: 모델만 갈아끼우면 ~3s까지 단축 (`sam_model_registry["vit_t"]`).
- **Gemini 2.5 Vision으로 라벨링 추가**: SAM polygon + Gemini가 "거실/안방/화장실" 식 한국어 라벨을 매기는 2-pass 파이프라인.
- **TTA (4-rotation)**: 회전 평균으로 안정성 ↑, 시간 4배.
- **Crop layers (`crop_n_layers=1`)**: 큰 영역을 4분할 후 재추론 → 작은 방 더 잘 잡힘, 시간 ~4배.
- **GPU 배포**: PyTorch CUDA 빌드만 깔면 자동 감지 (코드 변경 0). ViT-B 기준 14s → 0.5s.
