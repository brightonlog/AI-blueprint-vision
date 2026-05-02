# 트러블슈팅 기록

이 프로젝트 진행하면서 부딪힌 문제들과 해결 방법.

---

## A. 셋업 / 환경

### A-1. `npm create vite` 가 비대화형 입력을 거부

**문제**
```bash
npm create vite@latest . -- --template react-ts -y
# → "Operation cancelled" 출력하고 종료
```
새 버전 `create-vite@9.x`가 stdin 파이프나 `-y` 플래그를 무시하고 무조건 인터랙티브 프롬프트를 띄움.

**해결**
스캐폴더를 우회하고 필요한 파일을 **수동으로 작성**:
- `package.json` (의존성 목록)
- `vite.config.ts`, `tsconfig*.json`, `index.html`, `src/main.tsx`
- 그 다음 `npm install`

→ 비대화형 환경에서는 manual scaffold가 더 안정적.

---

### A-2. `vite.config.ts` 에서 `__dirname` / `node:path` 타입 에러

**문제**
```
vite.config.ts(1,18): error TS2307: Cannot find module 'node:path'
vite.config.ts(10,25): error TS2304: Cannot find name '__dirname'
```

**원인**: `@types/node`가 안 깔려서 Node.js 글로벌 타입을 모름.

**해결**
```bash
npm install -D @types/node
```
그리고 `tsconfig.node.json`에 `"types": ["node"]` 명시.

---

## B. Python / 백엔드

### B-1. Python 3.13 + 옛 PyTorch 코드

**문제**
CubiCasa5K는 Python 3.6 + PyTorch 1.0 시대 코드. 현재 환경은 Python 3.13. 모델 정의는 그대로 작동했지만 의존성 충돌이 가능했음.

**해결**
- 최신 PyTorch (2.11 CPU)로 진행 — 모델 아키텍처 코드는 호환됨
- `requirements.txt`는 무시하고 필요한 것만 직접 설치 (`torch`, `fastapi`, `opencv-python`, `pillow`)
- `init_weights()` 호출은 우회 (아래 B-2 참조)

---

### B-2. CubiCasa5K `init_weights()` 가 상대 경로로 weights 로드

**문제**
```python
# floortrans/models/hg_furukawa_original.py
def init_weights(self):
    model.load_state_dict(torch.load('floortrans/models/model_1427.pth'))
    #                                ^^ 상대 경로! cwd 의존
```
서버를 다른 디렉토리에서 띄우면 `FileNotFoundError`.

**해결**
어차피 그 다음에 `model.load_state_dict(checkpoint['model_state'])`로 전체 가중치를 덮어쓰기 때문에 `init_weights()` 호출 자체를 **스킵**:

```python
model = hg_furukawa_original(n_classes=51)   # init_weights() 호출 안 함
model.conv4_ = nn.Conv2d(256, 44, ...)
model.upsample = nn.ConvTranspose2d(44, 44, ...)
model.load_state_dict(checkpoint['model_state'])
```

---

### B-3. `model_1427.pth`가 사실 trained weights가 아니었음

**문제**
repo에 `model_1427.pth` (69MB)가 들어있길래 "이게 trained weights구나" 했더니, 실제로는 **transfer learning 초기화용** human pose estimation pretrained network였음.

진짜 trained weights는 README가 안내하는 **Google Drive 링크** (`model_best_val_loss_var.pkl`, 209MB)에 따로 있었다.

**해결**
`gdown`으로 자동 다운로드:
```bash
.venv/Scripts/python -m pip install gdown
.venv/Scripts/python -m gdown 1gRB7ez1e4H7a9Y09lLqRuna0luZO5VRK \
    -O weights/model_best_val_loss_var.pkl
```

> 교훈: repo에 `.pth`/`.pkl` 들어있어도 README 다시 읽어보고 어떤 용도인지 확인.

---

### B-4. `segment-anything` import 시 `torchvision` 누락

**문제**
```
ModuleNotFoundError: No module named 'torchvision'
```

**원인**: `pip install segment-anything`이 torchvision을 의존성에 명시하지 않음. SAM이 내부에서 `torchvision.transforms.functional.resize`를 사용함.

**해결**
```bash
.venv/Scripts/python -m pip install torchvision \
    --index-url https://download.pytorch.org/whl/cpu
```
torch와 같은 CPU 빌드로 맞춰서 설치.

---

## C. 모델 / AI 품질

### C-1. CubiCasa5K가 합성 도면에서 0개 검출

**문제**
PIL로 `Rect + Line`만 그린 합성 floor plan을 넣었더니 polygon 0개 반환.

**원인**: CubiCasa5K는 **핀란드 주거 도면 5,000장**에만 학습. 단순한 흑백 사각형 도면은 학습 분포 밖이라 모든 픽셀을 "Background" 또는 "Outdoor"로 분류함.

**해결**
실제 사진 (Unsplash architectural photo) 로 테스트 → 13개 방 검출 (Living Room 2, Kitchen 1, Other rooms 10).

> 교훈: 모델 평가는 **학습 분포에 가까운 데이터**로. 합성 데이터는 sanity check조차 못 됨.

---

### C-2. CubiCasa5K가 한국 아파트 도면에서 안 잡힘

**문제**
한국식 평면도를 넣었더니 4개 작은 방이 1개 큰 영역으로 묶이는 등 품질이 SAM보다 떨어짐.

**원인**: 도메인 불일치. 핀란드 주거 vs 한국 아파트는 **벽 굵기, 방 비율, 기호 표기**가 모두 다름.

**해결**
**SAM ViT-B로 전환**. SAM은 web-scale 데이터(11M)로 학습돼서 도메인 무관. 클래스 라벨은 잃지만 polygon 품질은 훨씬 좋음.

→ 교훈: 도메인 특화 모델은 **분포 안에서만** 강점. 일반화가 필요하면 foundation model.

---

### C-3. SAM이 작은 방 4개를 1개 큰 영역으로 묶음

**문제** (스크린샷)
도면 안에 작은 방 4개가 모여있는 영역이 **단일 polygon**으로 잡힘.

**원인 (두 가지 동시)**:
1. `MIN_AREA_RATIO = 0.005` (0.5%) — 작은 방 각각의 면적이 임계값 이하라 필터에서 탈락
2. `POINTS_PER_SIDE = 16` — 그리드가 거칠어 작은 방마다 sample point가 안 떨어짐
3. `BOX_NMS_THRESH = 0.5` — 부모(큰)와 자식(작은) 마스크가 겹쳤을 때 자식이 NMS에서 제거됨

**해결**
세 파라미터 동시 조정:
```python
POINTS_PER_SIDE = 32       # 16 → 32 (sample point 4배)
MIN_AREA_RATIO = 0.0008    # 0.005 → 0.0008 (작은 방 통과)
BOX_NMS_THRESH = 0.7       # 0.5 → 0.7 (자식 마스크 살림)
```
부작용: 추론 시간 14s → ~30s (CPU).

---

## D. 인프라 / 운영

### D-1. 포트 8000이 이미 사용 중 (`WinError 10048`)

**문제**
```
ERROR: [Errno 10048] error while attempting to bind on address ('127.0.0.1', 8000)
```
이전에 띄운 백엔드 프로세스가 종료되지 않고 남아 포트를 점유.

**해결**
1. PowerShell에서 PID 찾기:
   ```powershell
   Get-NetTCPConnection -LocalPort 8000 -State Listen | Select OwningProcess
   ```
2. 프로세스 종료:
   ```bash
   taskkill /PID <PID> /F
   ```

또는 `netstat -ano | findstr :8000` (cmd) 으로 PID 찾기.

> 백그라운드로 띄운 서버는 명시적으로 종료하지 않으면 좀비로 남는다. 새 세션 시작할 땐 포트 점유 먼저 확인.

---

### D-2. CORS — 프론트 ↔ 백엔드 도메인 다름

**문제**
`http://localhost:5173` (Vite) → `http://127.0.0.1:8000` (FastAPI) 호출 시 CORS 차단.

**해결**
FastAPI 미들웨어 등록:
```python
from fastapi.middleware.cors import CORSMiddleware

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
```
프로덕션이면 `allow_origins`를 실제 도메인으로 좁혀야 함.

---

### D-3. Vite 포트 충돌 (5173 → 5174 자동 변경)

**문제**
이전 실행이 5173을 잡고 있어 Vite가 자동으로 5174로 fallback.

**해결**
콘솔 출력에 표시되는 실제 주소를 사용:
```
➜  Local:   http://localhost:5174/
```
또는 `vite.config.ts`에 `server.port` 명시 + `server.strictPort: true`로 fallback 끄기 (충돌 시 그냥 실패하게).

---

### D-4. `127.0.0.1` 은 안 되는데 `localhost` 는 됨 (curl)

**문제**
```bash
curl http://127.0.0.1:5174  # → connect: 000
curl http://localhost:5174  # → 200 OK
```

**원인**: Vite dev 서버가 IPv6 (`::1`)에 바인딩되고, `127.0.0.1` (IPv4)에는 안 떠 있는 경우. Windows에서 `localhost`가 먼저 IPv6로 resolve되는 환경에서 발생.

**해결**
- 클라이언트에선 `localhost` 사용
- 또는 Vite를 IPv4에도 바인딩: `vite --host 0.0.0.0`

---

## E. 데이터 / 외부 자원

### E-1. Wikimedia / 외부 이미지 URL이 HTML 에러 페이지를 반환

**문제**
```bash
curl -o test.jpg "https://upload.wikimedia.org/wikipedia/commons/.../floor.jpg"
file test.jpg  # → "HTML document, ASCII text"
```
Wikimedia가 hotlink 차단 또는 referrer 검증을 하는 경우.

**해결**
1. `User-Agent` 헤더 명시: `curl -A "Mozilla/5.0" ...`
2. 그래도 안 되면 다른 소스 (Unsplash CDN, 직접 업로드 등)
3. 항상 `file <name>` 으로 실제 다운로드된 파일 타입 확인

> 자동화에서 외부 이미지 의존하지 말고 **로컬에 sample fixtures**를 둬라.

---

## F. 자주 다시 만나는 패턴

| 증상 | 첫 점검 |
|---|---|
| `ModuleNotFoundError` | `pip list` 로 실제 설치 여부 확인 (가끔 같은 이름 다른 패키지) |
| `bind: address already in use` | 이전 프로세스 안 죽었음 → PID 찾아 kill |
| 모델 출력이 비어있음 | 학습 분포 / 입력 정규화 / 클래스 매핑 확인 |
| 좌표가 어긋나 보임 | proc_size ↔ orig_size 스케일 매핑 누락 |
| 프론트가 백엔드 호출 실패 | CORS, 포트, IPv4/IPv6 — 이 셋 중 하나 |
