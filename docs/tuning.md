# SAM 정확도 튜닝 가이드

`backend/app.py` 상단 상수와 `SamAutomaticMaskGenerator` 인자로 검출 품질을 조절한다.
원하는 방향(더 많이 잡기 / 노이즈 줄이기 / 폴리곤 모양 / 속도)에 따라 만지는 손잡이가 다르다.

전체 파라미터는 `app.py:23-29` 와 `app.py:108-117` 에 있음.

> **⚠️ 주의** — 아래 값은 **현재 `backend/test_real.jpg` 기준 튜닝값**. 다른 스타일 도면 (손그림, 컬러, 저해상도, 다른 건물 구조) 에서는 재튜닝 필요. **한 번에 한 손잡이만** 만질 것 — 어떤 변화가 어떤 효과를 냈는지 분리 안 됨.

### 현재값 (2026-05-02)

```python
MAX_DIM = 1536
POINTS_PER_SIDE = 64
PRED_IOU_THRESH = 0.82
STABILITY_SCORE_THRESH = 0.88
BOX_NMS_THRESH = 0.7
MIN_AREA_RATIO = 0.0002   # 0.02% — 작은 방까지 통과
MAX_AREA_RATIO = 0.40     # 40%

# SamAutomaticMaskGenerator
crop_n_layers = 1
crop_n_points_downscale_factor = 2
min_mask_region_area = 50
```

### SAM 기본값 (Meta 권장, 참고용)

```python
MAX_DIM = 1024
POINTS_PER_SIDE = 32
PRED_IOU_THRESH = 0.86
STABILITY_SCORE_THRESH = 0.92
crop_n_layers = 0
```

기본값에서 현재값으로 바뀐 방향 = **더 공격적으로 (더 많이) 잡기 위해** 임계 낮추고 grid 키운 것. 추론 시간이 늘어나는 대신 작은 방을 놓치지 않음.

---

## 1. 방을 더 많이 잡고 싶다 (recall ↑)

```python
POINTS_PER_SIDE = 32        # → 48 또는 64
PRED_IOU_THRESH = 0.86      # → 0.80
STABILITY_SCORE_THRESH = 0.92  # → 0.85
MIN_AREA_RATIO = 0.0008     # → 0.0003   (작은 방/창고도 통과)
```

- **`POINTS_PER_SIDE`** — SAM 이 격자로 prompt point 를 뿌리는 밀도. 32→64 면 점이 4배.
  작은 방을 놓치고 있다면 이게 1차 원인. 추론 시간이 거의 비례해서 늘어남.
- **`PRED_IOU_THRESH`** / **`STABILITY_SCORE_THRESH`** — SAM 이 자체 평가한 마스크 품질 컷.
  낮추면 더 많은 후보가 살아남는다 (대신 노이즈도 같이 늘어남).

---

## 2. 노이즈 / 오검출을 줄이고 싶다 (precision ↑)

```python
PRED_IOU_THRESH = 0.86         # → 0.90
STABILITY_SCORE_THRESH = 0.92  # → 0.95
BOX_NMS_THRESH = 0.7           # → 0.5   (겹치는 마스크 더 공격적으로 합침)
MIN_AREA_RATIO = 0.0008        # → 0.002 (작은 잡티 제거)
MAX_AREA_RATIO = 0.40          # → 0.30  (배경 통째 마스크 거름)
```

---

## 3. 폴리곤 모양이 들쭉날쭉하다 (기하 정확도)

`app.py:66` 의 `approxPolyDP` epsilon — 폴리곤 단순화 강도:

```python
approx = cv2.approxPolyDP(cnt, 0.005 * arclen, True)
#                              ^^^^^
# 0.005 → 0.002 : 모서리 더 살림 (꼭짓점 많아짐)
# 0.005 → 0.010 : 더 매끈 (꼭짓점 줄어듦, 직각이 둥글어질 수 있음)
```

도면처럼 직각이 많은 영역은 **`0.002 ~ 0.003`** 추천.

---

## 4. 입력 해상도

```python
MAX_DIM = 1024  # → 1280 또는 1536
```

이미지를 더 크게 둔 채로 SAM 에 넣으면 작은 디테일이 살지만, 메모리 / 시간이 제곱으로 늘어남.
RTX 4050 6GB 기준 — 1280 까진 안전, 1536 은 빡빡할 수 있음.

---

## 5. 비용 큰 옵션 (마지막 카드)

`app.py:110` 의 `crop_n_layers=0` → `1` :

- 이미지를 잘라가며 다시 추론해서 작은 객체를 더 잘 잡음
- 추론 시간 **2 ~ 3 배** 증가
- 정말 작은 방 (옷장 등) 까지 잡아야 할 때만 켜기

---

## 파라미터 빠른 참고표

| 파라미터 | 위치 | 현재값 | ↑ 올리면 | ↓ 내리면 |
|---|---|---|---|---|
| `MAX_DIM` | `app.py:23` | 1536 | 디테일 ↑ / VRAM, 시간 ↑ | 빨라짐 / 디테일 손실 |
| `POINTS_PER_SIDE` | `app.py:24` | 64 | 작은 방 더 잘 잡음 / 느려짐 | 빨라짐 / 작은 방 누락 |
| `PRED_IOU_THRESH` | `app.py:25` | 0.82 | 노이즈 ↓ / 누락 ↑ | 누락 ↓ / 노이즈 ↑ |
| `STABILITY_SCORE_THRESH` | `app.py:26` | 0.88 | 노이즈 ↓ / 누락 ↑ | 누락 ↓ / 노이즈 ↑ |
| `BOX_NMS_THRESH` | `app.py:27` | 0.7 | 겹치는 마스크 더 보존 | 중복 마스크 더 합침 |
| `MIN_AREA_RATIO` | `app.py:28` | 0.0002 | 작은 잡티 제거 | 작은 방 통과 |
| `MAX_AREA_RATIO` | `app.py:29` | 0.40 | 큰 영역 허용 | 배경 마스크 거름 |
| `approxPolyDP` epsilon | `app.py:70` | 0.005 | 폴리곤 매끈 / 모서리 손실 | 모서리 살림 / 꼭짓점 많아짐 |
| `crop_n_layers` | `app.py:114` | 1 | 작은 객체 ↑ / 시간 2~3배 | (=0) 빨라짐 / 작은 객체 누락 |

---

## 추천 튜닝 순서

1. 이미지 한 장 픽스해서 **baseline 결과 저장** (몇 개 검출, 어떤 게 빠지는지).
2. **`POINTS_PER_SIDE = 48`** 로 올려보고 변화 관찰.
3. 잡혀야 할 방이 빠지면 **`PRED_IOU_THRESH ↓`**, 노이즈 많으면 **`↑`**.
4. 폴리곤 모양이 문제면 **`approxPolyDP` epsilon** 만짐.
5. 그래도 부족하면 **`MAX_DIM = 1280`** → 그래도 안 되면 **`crop_n_layers = 1`**.

한 번에 여러 손잡이를 같이 돌리지 말 것 — 어떤 변화가 어떤 효과를 냈는지 분리가 안 됨.
