# blueprint_test

건축 도면(평면도) 이미지에서 **방(room) 별 polygon** 을 자동 검출하고 zoom/pan 가능한 뷰어로 시각화하는 풀스택 프로젝트.

- **백엔드** (FastAPI + PyTorch) — 이미지를 받아 SAM → YOLO → 후처리 필터로 방 polygon 산출
- **프론트엔드** (React + Vite) — `react-zoom-pan-pinch` 기반 도면 뷰어 + 결과 오버레이

---

## 1. 빠른 시작 (처음 받은 사람)

### 1-1. 사전 요구사항

| | 권장 |
|---|---|
| Node.js | 20+ |
| Python | 3.11+ |
| GPU | NVIDIA + CUDA 드라이버 (선택, 강력 추천) |

> CPU 만으로도 동작하지만 SAM 추론이 14초 → 1초 이하로 차이남. GPU 셋업은 [docs/gpu_setup.md](./docs/gpu_setup.md) 참고.

### 1-2. 클론

```bash
git clone <repo-url> blueprint_test
cd blueprint_test
```

### 1-3. 프론트엔드 의존성

루트에서:
```bash
npm install
```

### 1-4. 백엔드 셋업

#### (a) Python 가상환경 생성 / 활성화

```bash
cd backend
python -m venv venv

# Windows PowerShell
.\venv\Scripts\Activate.ps1
# Windows Git Bash
source venv/Scripts/activate
# macOS / Linux
source venv/bin/activate
```

#### (b) 의존성 설치

`backend/requirements.txt` 의 `torch` 는 CUDA 12.4 빌드 (`torch==2.6.0+cu124`) 로 고정돼 있음.

**GPU 가 있는 경우 (권장)**:
```bash
pip install -r requirements.txt --extra-index-url https://download.pytorch.org/whl/cu124
```

**CPU 만 있는 경우**:
```bash
pip install -r requirements.txt --extra-index-url https://download.pytorch.org/whl/cpu
# (또는 requirements 의 torch 라인을 제거 후 일반 pip install -r)
```

자세한 분기 / 트러블슈팅 → [docs/gpu_setup.md](./docs/gpu_setup.md).

#### (c) SAM weight 다운로드 (필수, gitignored)

`.gitignore` 에서 `backend/weights/` 를 제외함 (375MB, GitHub 100MB 단일 파일 제한). 직접 받기:

```bash
# backend/ 디렉토리 안에서
mkdir -p weights
curl -L -o weights/sam_vit_b_01ec64.pth \
  https://dl.fbaipublicfiles.com/segment_anything/sam_vit_b_01ec64.pth
```

받고 나면:
```
backend/weights/sam_vit_b_01ec64.pth   # 375MB, Meta SAM ViT-B
```

### 1-5. 실행

#### 백엔드
```bash
cd backend
python app.py
```
- 주소: http://127.0.0.1:8000
- 기동 로그에 `SAM ready in 1.0s on cuda` 가 떠야 정상. `on cpu` 면 GPU 셋업 → [docs/gpu_setup.md](./docs/gpu_setup.md).

#### 프론트
프로젝트 루트에서:
```bash
npm run dev
```
- 주소: http://localhost:5173
- 백엔드가 떠 있는 상태에서 도면 이미지 업로드 → 방 polygon 오버레이 확인.

---

## 2. 프로젝트 구조

```
blueprint_test/
├── README.md                          ← 이 문서
├── CLAUDE.md                          # Claude Code 작업 가이드 (architecture 요약)
├── docs/                              # 상세 문서 (모두 한국어)
│   ├── pipeline.md                    # 전체 4-stage 파이프라인 흐름
│   ├── tuning.md                      # SAM 파라미터 튜닝 가이드
│   ├── exterior_filter.md             # Stage 4 외부 영역 필터
│   ├── door_window_detection.md       # Stage 2-3 YOLO 학습 가이드
│   └── gpu_setup.md                   # CUDA / PyTorch 셋업
├── backend/
│   ├── app.py                         # FastAPI: /segment, /debug/footprint
│   ├── filters/
│   │   ├── __init__.py
│   │   └── exterior.py                # Stage 4 외부 영역 필터 (A-2 + A-1)
│   ├── weights/                       # gitignored — 직접 받기
│   ├── venv/                          # gitignored
│   ├── requirements.txt
│   └── test_real.jpg                  # 테스트 도면 1장 (커밋됨)
├── src/                               # React + TypeScript 프론트
│   ├── App.tsx
│   ├── components/
│   │   └── BlueprintViewer.tsx
│   └── ...
├── package.json
└── vite.config.ts
```

**gitignored 라서 새로 받은 사람이 직접 만들어야 하는 것:**
- `backend/weights/sam_vit_b_01ec64.pth` — 위 1-4 (c) 참고
- `backend/venv/` — `python -m venv venv` 로 직접 생성
- `node_modules/` — `npm install`

---

## 3. 파이프라인 한눈에

```
이미지 → [Stage 1: SAM] → [Stage 2: YOLO] → [Stage 3: door/window 제외] → [Stage 4: 외부 제외] → 방 polygon
```

| Stage | 역할 | 모델 / 알고리즘 | 상태 |
|---|---|---|---|
| **1** | 영역 segmentation | SAM ViT-B (Meta) | ✅ 동작 (튜닝 가능) |
| **2** | 문/창문 검출 | YOLOv8/v11 (직접 학습) | ⏳ 데이터셋 수집 단계 |
| **3** | 문/창문 마스크 제외 | OpenCV (IoU + containment) | ⏳ Stage 2 완료 후 |
| **4** | 외부 영역 마스크 제외 | A-2 (벽 + flood fill) → A-1 (SAM union) fallback | ⚠️ 동작하지만 추가 튜닝 필요 |

상세 흐름 / 응답 포맷 → [docs/pipeline.md](./docs/pipeline.md).

---

## 4. ⚠️ 협업 시작 전 알아야 할 것

### 4-1. SAM 파라미터는 도면 스타일에 따라 재튜닝 필요

`backend/app.py:23-29` 의 SAM 파라미터는 **현재 가지고 있는 테스트 도면 (`backend/test_real.jpg`) 기준** 으로 튜닝된 값입니다. 다른 도면 (손그림, 컬러, 저해상도, 다른 건물 형태) 에서는 안 맞을 수 있어요.

현재 값:
```python
MAX_DIM = 1536
POINTS_PER_SIDE = 64
PRED_IOU_THRESH = 0.82
STABILITY_SCORE_THRESH = 0.88
BOX_NMS_THRESH = 0.7
MIN_AREA_RATIO = 0.0002    # 작은 방까지 통과
MAX_AREA_RATIO = 0.40
```

**가장 자주 만지게 될 손잡이:**

| 증상 | 만질 파라미터 |
|---|---|
| 작은 방이 누락됨 | `POINTS_PER_SIDE ↑`, `MIN_AREA_RATIO ↓` |
| 방이 아닌 노이즈가 많이 잡힘 | `PRED_IOU_THRESH ↑`, `STABILITY_SCORE_THRESH ↑` |
| 폴리곤 모양이 들쭉날쭉 | `cv2.approxPolyDP` epsilon (`app.py:70`) |
| GPU 메모리 부족 | `MAX_DIM ↓`, `crop_n_layers=0` |

**한 번에 하나씩만 만질 것** — 어떤 파라미터가 어떤 효과를 냈는지 분리 안 됨. 자세한 가이드 + 추천 튜닝 순서 → [docs/tuning.md](./docs/tuning.md).

### 4-2. Stage 4 외부 영역 필터는 아직 완벽하지 않음

현재 구조:
1. **A-2 (1차)** — 벽선 추출 → flood fill 로 외부 분리 → outline 추출
2. **A-1 (fallback)** — SAM 마스크 union + closing → outline 추출
3. **둘 다 실패** → method='none' (필터링 안 함)

**현재 알고 있는 한계:**
- A-2 가 **문(door) 갭 으로 새는 케이스** 가 있음. closing kernel 을 키워도 (`WALLS_CLOSE_RATIO = 0.04`) 완전히는 안 막힘 → 현재 `test_real.jpg` 에선 A-2 가 거부되고 A-1 으로 fallback 중.
- A-1 도 **건물 우측의 작은 방/화장실/계단 영역** 을 일부 outline 바깥으로 떨어뜨림 → 잘못된 drop 발생.
- 현재 `test_real.jpg` 기준 47 → 35 (74%) keep. 정답은 더 많이 keep 되어야 함.

**검증 필요한 것 (도와주세요):**
- 다양한 스타일의 도면 추가 수집:
  - 손그림
  - 컬러 도면 (배경 색이 들어간)
  - 저해상도 / 흐릿한 스캔본
  - L자 / ㄷ자 / 비정형 건물
  - 다층 / 여러 동
- 각 도면에서 어느 단계 (벽 추출 / flood / closing / outline) 가 깨지는지 디버그 시각화로 확인
- 깨지는 케이스마다 어느 파라미터로 잡을 수 있는지 검토 → [docs/exterior_filter.md §9](./docs/exterior_filter.md)

**디버그 도구:** 같은 이미지를 `/debug/footprint` 에 올리면 시각화 PNG 가 떨어집니다.

```bash
curl -X POST http://127.0.0.1:8000/debug/footprint \
  -F "file=@backend/test_real.jpg" -o debug.png
```

좌상단 텍스트로 어느 method 가 채택됐는지, 왜 거부됐는지 확인 가능. 색 코드 → [docs/exterior_filter.md §8](./docs/exterior_filter.md).

### 4-3. Stage 2-3 (YOLO door/window) 미구현

문/창문은 SAM 으로는 안정적으로 안 잡혀서 별도로 YOLO 학습 예정. 현재 데이터셋 수집 단계.

자세한 학습 / 데이터셋 가이드 → [docs/door_window_detection.md](./docs/door_window_detection.md).

---

## 5. 디버깅 / 검증 워크플로우

파라미터를 바꾸거나 새 코드를 도입한 뒤 **반드시** 같은 도면으로 두 엔드포인트를 비교:

### 5-1. 최종 결과 (`/segment`)
프론트에서 도면 업로드 → 방 polygon 오버레이.

### 5-2. 외부 필터 진단 (`/debug/footprint`)
PNG 한 장으로 어느 method 가 채택됐는지, mask centroid 가 어디로 분류됐는지 확인.

```bash
curl -X POST http://127.0.0.1:8000/debug/footprint \
  -F "file=@backend/test_real.jpg" -o debug.png
```

체크 포인트:
- `method: a2 / a1 / none` 중 어느 것?
- `masks: 47 → N` — N 이 너무 작으면 outline 이 잘못 잡힌 것
- `A-2: <이유>` notes — A-2 가 거부됐다면 왜
- 노란 outline 이 도면 전체를 감싸는지
- 빨간 점 (drop) 이 정말 외부에만 있는지

상세 색 코드 → [docs/exterior_filter.md §8](./docs/exterior_filter.md).

---

## 6. 스택 요약

| Layer | 기술 |
|---|---|
| Frontend | React 18 + TypeScript 5 + Vite 6 + Tailwind v4 + shadcn/ui |
| Zoom/Pan | react-zoom-pan-pinch v3 |
| Backend | FastAPI + uvicorn |
| 모델 | SAM ViT-B (Meta) + YOLOv8/v11 (직접 학습 예정) |
| 후처리 | OpenCV (adaptive threshold, flood fill, contours) |

프론트 architecture 상세 → [CLAUDE.md](./CLAUDE.md).

---

## 7. 자주 묻는 것

**Q. 백엔드 기동시 `SAM ready in 14.2s on cpu` 라고 뜸**
→ PyTorch 가 CPU 빌드로 깔린 것. [docs/gpu_setup.md](./docs/gpu_setup.md) 의 진단 / 재설치 절차.

**Q. `curl: (26) Failed to open/read local data from file/application`**
→ curl 의 `@` 경로가 현재 작업 디렉토리 기준. `backend/` 안에서 실행 중이면 `-F "file=@test_real.jpg"`, 루트에서면 `-F "file=@backend/test_real.jpg"`.

**Q. 프론트에서 백엔드 호출이 CORS 에러**
→ `app.py` 에서 모든 origin 허용 (`allow_origins=["*"]`) 으로 풀어둠. 그래도 에러면 백엔드가 안 떠 있을 가능성.

**Q. 새 도면을 테스트하려면**
→ `backend/test_real.jpg` 와 같은 위치에 두고 `/debug/footprint` 로 먼저 확인 → 프론트에서 업로드.
