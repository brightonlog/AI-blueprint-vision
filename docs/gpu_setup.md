# GPU (CUDA) 셋업

SAM 추론을 GPU로 돌리기 위한 PyTorch CUDA 빌드 설치 가이드.
CPU 대비 추론 시간 약 14s → 1s 미만으로 단축.

---

## 증상

`python app.py` 실행 시 시작 로그가 다음과 같이 뜸:

```
SAM ready in 14.2s on cpu
```

GPU가 분명히 있는데 `cpu` 로 떨어진다면 PyTorch가 CPU 빌드로 깔린 것.

---

## 진단

### 1. PyTorch 빌드 확인

```bash
python -c "import torch; print(torch.__version__, torch.cuda.is_available())"
```

- `2.11.0+cpu False` → CPU 빌드. 재설치 필요.
- `2.11.0+cu124 True` → GPU 빌드 정상.

`+cpu` suffix가 붙어 있으면 100% CPU wheel.

### 2. NVIDIA 드라이버 / GPU 확인

```bash
nvidia-smi
```

GPU 이름 + Driver Version + 최대 지원 CUDA Version 출력. 이게 안 뜨면 드라이버부터 설치해야 함.
드라이버에 표시되는 CUDA 버전은 **드라이버가 지원하는 최댓값**이지, 설치된 CUDA Toolkit 버전이 아님.
NVIDIA 드라이버는 하위 호환되므로, 드라이버가 13.1까지 지원하면 cu124 / cu121 빌드도 모두 돌아감.

---

## 원인

`pip install torch` 를 그냥 치면 **PyPI 기본 인덱스**에서 받아오는데,
Windows 에서는 여기 있는 wheel 이 CPU 전용 (`+cpu`) 빌드.
CUDA wheel 은 PyTorch 전용 인덱스 (`download.pytorch.org/whl/cuXXX`) 에서만 받을 수 있음.

---

## 해결

### 1. 기존 CPU 빌드 제거

```bash
pip uninstall -y torch torchvision
```

### 2. CUDA 빌드 재설치

```bash
pip install torch torchvision --index-url https://download.pytorch.org/whl/cu124
```

`cu124` = CUDA 12.4 빌드. 다른 옵션:

| 빌드 | 인덱스 URL |
|---|---|
| CUDA 12.8 | `https://download.pytorch.org/whl/cu128` |
| CUDA 12.4 | `https://download.pytorch.org/whl/cu124` |
| CUDA 12.1 | `https://download.pytorch.org/whl/cu121` |
| CPU only | `https://download.pytorch.org/whl/cpu` |

자기 환경에 맞는 정확한 명령은 https://pytorch.org/get-started/locally/ 에서 OS / Package / CUDA 골라서 받아오면 됨.

### 3. 검증

```bash
python -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"
```

→ `True NVIDIA GeForce RTX ...` 떠야 정상.

### 4. 백엔드 재실행

```bash
python app.py
```

이번엔 다음과 같이 떠야 함:

```
SAM ready in 0.8s on cuda
```

---

## 메모

- SAM ViT-B 는 추론 시 약 2~3GB VRAM 사용. 6GB GPU (RTX 4050 등) 로 충분.
- `app.py:100` 에 디바이스 자동 선택 로직 (`"cuda" if torch.cuda.is_available() else "cpu"`) 이미 있음. 코드 수정 필요 없음.
- `requirements.txt` 에 torch 를 박을 때 `torch==2.11.0+cu124` 식으로 빌드까지 명시하면 다음 머신에서도 동일하게 GPU 빌드로 깔림. 단 인덱스 URL 도 함께 기록해야 함 (예: 파일 맨 위에 `--index-url https://download.pytorch.org/whl/cu124`).
