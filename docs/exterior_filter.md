# 외부 영역 필터 (A-2 primary + A-1 fallback)

도면 외부 영역이 SAM 마스크로 잡혀 "방" 으로 오인되는 문제를 해결.
**벽선 기반 flood fill (A-2)** 을 1차로 시도하고, 결과가 합리적이지 않으면 **SAM 마스크 union (A-1)** 으로 fallback 한다.

> 전체 파이프라인의 **Stage 4** ([pipeline.md](./pipeline.md) 참고).

---

## 1. 왜 두 가지 방법이 필요한가

처음엔 A-1 (SAM 마스크 합집합 + closing) 단독으로 시작했는데, 실제 도면을 돌려보니 **깔끔한 건축 도면 (벽은 검정 가는 선, 내부/외부 모두 흰색)** 에서 잘 안 됐다.

### A-1 이 깨지는 케이스

이 스타일 도면에서 SAM 의 동작:
- **내부도 흰색, 외부도 흰색** → 시각적으로 구분 안 됨
- SAM 이 흰 공간 전체 (내부 + 외부) 를 **하나의 거대한 마스크** 로 잡음
- 그 마스크는 `FOOTPRINT_MAX_AREA_RATIO = 0.35` 컷에 걸려 union 에서 빠짐
- 남은 마스크들 (벽선 잔재, 작은 영역) 만으로 union 을 만들면 sparse 해서 **outline 이 깨짐**

요약: **"내부 마스크 vs 외부 마스크" 가 분리되는 케이스에서만 A-1 이 작동.**

### A-2 가 잘 통하는 이유

같은 깔끔한 도면이라도 **고전 영상처리** 관점에선 단순한 문제:
- 벽선 (검정) 이 명확한 경계를 형성
- 외부에서 flood fill 하면 벽에 막혀 멈춤
- 칠해진 영역 = 외부, 안 칠해진 영역 = 내부

→ SAM 의 의미적 분할에 의존하지 않고 **픽셀 색상 + 토폴로지** 로 해결.

### 왜 A-1 도 fallback 으로 남기나

A-2 도 만능은 아님:
- 손그림 / 저해상도 / 컬러 도면에서 **벽선 추출이 불안정**
- 벽이 끊긴 곳 (큰 출입구) 이 많으면 closing 으로도 안 메워짐 → flood 가 안으로 새서 outline = 거의 전체

이런 경우 **SAM 의 의미적 분할이 더 robust** 할 수 있음 → A-1 으로 fallback.

---

## 2. 결정 흐름

```
              ┌─────────────────────────────┐
              │  filter_exterior(masks, arr, proc_size)
              └─────────────────┬───────────┘
                                │
                                ▼
                  ┌─────────────────────────┐
                  │  A-2: walls + flood fill│
                  └────────────┬────────────┘
                               │
                       outline 추출됨?
                       ┌───────┴───────┐
                      YES              NO
                       │               │
                       ▼               │
              면적 ∈ [10%, 85%]?       │
                ┌──────┴──────┐        │
               YES            NO       │
                │             │        │
                ▼             └────────┴──┐
         ✅ A-2 채택                       │
                                          ▼
                              ┌─────────────────────────┐
                              │  A-1: SAM union + closing│
                              └────────────┬────────────┘
                                           │
                                   outline 추출 + 면적 ∈ [10%, 85%]?
                                   ┌───────┴───────┐
                                  YES              NO
                                   │               │
                                   ▼               ▼
                            ✅ A-1 채택      ❌ method='none' (필터 X)
```

`method` 가 `'none'` 으로 떨어지면 **마스크를 필터링하지 않고 원본 그대로 반환** — over-filter 보다 under-filter 가 안전.

---

## 3. A-2: walls + flood fill 알고리즘

```
Input  : arr (RGB 이미지, proc 좌표)
Output : outline (proc 좌표 contour)

1. gray   ← grayscale 변환
2. walls  ← adaptiveThreshold(gray, INV)         # 벽 = 255, 배경 = 0
3. walls  ← morphological closing                # 문 입구 등 갭 메움
4. canvas ← 255 - walls                           # 벽 = 0, 배경 = 255
5. seed   ← 4 코너 중 배경(255) 인 첫 점
6. flood  ← floodFill(canvas, seed, 128)         # 벽=0, 외부=128, 내부=255
7. interior ← (flood == 255)                     # 내부 마스크
8. outline ← largest contour of interior
```

**핵심 가정**: 벽 closing 후 외곽 벽이 끊김 없이 닫혀 있다. 큰 출입구가 있으면 closing kernel 을 키워야 함.

### 코드 (`backend/filters/exterior.py`)

```python
def _outline_a2(arr):
    h, w = arr.shape[:2]
    walls = extract_walls(arr)                                 # adaptiveThreshold INV
    
    k = max(15, int(WALLS_CLOSE_RATIO * max(w, h)))            # ~2.5% of dim
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (k, k))
    walls_sealed = cv2.morphologyEx(walls, cv2.MORPH_CLOSE, kernel)
    
    canvas = 255 - walls_sealed
    flood = canvas.copy()
    mask = np.zeros((h+2, w+2), np.uint8)
    for (sx, sy) in [(0, 0), (w-1, 0), (0, h-1), (w-1, h-1)]:
        if canvas[sy, sx] == 255:
            cv2.floodFill(flood, mask, (sx, sy), 128)
            break
    
    interior = (flood == 255).astype(np.uint8) * 255
    contours, _ = cv2.findContours(interior, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    return max(contours, key=cv2.contourArea), walls_sealed, flood
```

---

## 4. A-1: SAM mask union + closing (fallback)

기존 알고리즘 그대로:
```
1. 면적 ∈ [0.5%, 35%] mask 만 OR 합쳐 union
2. closing 으로 갭 메움 → footprint
3. largest contour → outline
```

A-1 의 자세한 내용은 본 문서의 이전 버전 참고 (요점만 위에 요약).

---

## 5. "합리적 outline" 판정

A-2 / A-1 결과를 채택할지 결정하는 두 가지 기준:

### 5-1. 면적 비율 (1차)

```python
area_ratio = cv2.contourArea(outline) / (proc_w * proc_h)
if area_ratio < 0.10:  return False, "outline too small"
if area_ratio > 0.85:  return False, "outline too large"
```

| 비율 | 케이스 | 처리 |
|---|---|---|
| < 10% | 벽 추출이 잘못돼서 작은 영역만 검출 | reject → A-1 |
| 10~85% | 정상적인 건물 footprint | candidate |
| > 85% | flood 가 새서 거의 전체가 "내부" | reject → A-1 |

### 5-2. SAM mask 포함 비율 (2차, 2026-05 추가)

면적은 통과해도 **outline 이 도면의 잘못된 영역만 감싸는** 케이스가 있음. 예: A-2 의 flood 가 도면 절반을 외부로 분류하면, 면적 비율은 12% 정도로 (10% 임계 통과) 통과되지만 실제로는 깨진 outline.

이를 잡기 위해 **SAM mask centroid 가 outline 안에 들어오는 비율** 도 검사:

```python
inside_ratio = (centroid 가 outline 안에 있는 mask 수) / (전체 mask 수)
if inside_ratio < 0.30:  return False, f"only X/N masks inside"
```

- `OUTLINE_MASK_INSIDE_RATIO_MIN = 0.3` (`exterior.py`)
- 30% 미만이면 outline 이 SAM 이 발견한 영역 대부분을 놓치고 있다는 신호 → reject

### 5-3. 둘 다 실패하면

A-2 와 A-1 모두 거부되면 `method='none'` 으로 떨어지고 **마스크 필터링 자체를 안 함** (over-filter 보다 under-filter 가 안전).

---

## 6. 반환 구조

```python
@dataclass
class ExteriorResult:
    kept_masks: List[dict]              # 외부 제외하고 살아남은 mask
    outline: Optional[np.ndarray]        # 건물 외곽 contour (proc 좌표)
    method: str                          # 'a2' | 'a1' | 'none'
    walls: Optional[np.ndarray]          # A-2 디버그용
    flood: Optional[np.ndarray]          # A-2 디버그용
    union: Optional[np.ndarray]          # A-1 디버그용
    footprint: Optional[np.ndarray]      # A-1 디버그용
    notes: List[str]                     # 결정 이유 ("A-2: outline too small ..." 등)
```

`/segment` 응답엔 `outline` (orig 좌표 polygon) + `outline_method` 만 노출.
나머지는 `/debug/footprint` 시각화용.

---

## 7. 파라미터

### A-2

`filters/exterior.py:18-25`:

| 파라미터 | 현재값 | 효과 |
|---|---|---|
| `WALLS_BLOCK_SIZE` | 25 | adaptive threshold 블록 크기 (홀수). 도면 해상도와 벽 두께에 따라 조정 |
| `WALLS_C` | 10 | adaptive threshold 상수. ↑ 면 더 약한 선까지 벽으로 잡음 |
| `WALLS_CLOSE_RATIO` | **0.04** | 벽 closing kernel — `max(w,h)` 의 4%. 1536px 에서 ~61px 갭까지 메움. ↑ 면 큰 출입구도 메움 / 작은 방이 합쳐질 수 있음 |
| `A2_AREA_MIN_RATIO` | 0.10 | outline 최소 면적 비율 |
| `A2_AREA_MAX_RATIO` | 0.85 | outline 최대 면적 비율 |

### A-1

`filters/exterior.py:28-30`:

| 파라미터 | 현재값 | 효과 |
|---|---|---|
| `CLOSING_KERNEL_RATIO` | **0.025** | union closing kernel — `max(w,h)` 의 2.5%. ↑ 면 흩어진 SAM 마스크를 더 잘 합침 |
| `FOOTPRINT_MIN_AREA_RATIO` | 0.005 | union 에 포함할 mask 최소 면적 (노이즈 차단) |
| `FOOTPRINT_MAX_AREA_RATIO` | 0.35 | union 에 포함할 mask 최대 면적 (외부 거대 마스크 차단) |

### 공통 (outline 합리성)

| 파라미터 | 현재값 | 효과 |
|---|---|---|
| `OUTLINE_MASK_INSIDE_RATIO_MIN` | **0.3** | outline 이 SAM mask centroid 의 30% 이상을 감싸야 통과. 면적은 통과해도 잘못된 영역만 감싸는 outline 을 거부 (5-2 참고) |

> **굵은 값** = 2026-05 튜닝 세션에서 변경된 값. 이전 값으로 돌아가려면 git history 참고.

---

## 8. 디버그 시각화 (`/debug/footprint`)

요청:
```bash
curl -X POST http://127.0.0.1:8000/debug/footprint \
  -F "file=@test.jpg" -o debug.png
```

PNG 색 코드:

| 표시 | 의미 |
|---|---|
| 좌상단 텍스트 | `method`, `masks: N → N'`, notes |
| 🟡 노랑 굵은 선 | 최종 outline |
| 🟢 녹색 점 | outline 내부 — keep |
| 🔴 빨강 점 | outline 외부 — drop |
| **A-2 모드 추가** | |
| 🟣 마젠타 반투명 | 추출된 벽 |
| 🔴 빨강 반투명 | flood 가 도달한 외부 영역 |
| **A-1 모드 추가** | |
| 🔴 빨강 반투명 | union (면적 통과 mask 들) |
| 🔵 파랑 반투명 | closing 으로 추가된 영역 |

좌상단 `notes` 로 **왜 A-2 가 reject 됐는지** 등 결정 이유 표시:
```
method: a1
masks: 47 -> 32
A-2: outline too small (area ratio 0.04 < 0.10)
A-1: outline area ratio 0.42
```

---

## 9. 깨지는 케이스 / 대처

| 케이스 | 증상 | 대처 |
|---|---|---|
| 벽선이 너무 가늘어 추출 안 됨 | A-2 outline 비어 있음 → A-1 fallback | `WALLS_C ↑` (10→15) |
| 큰 출입구 / 손그림 갭 | flood 가 안으로 새서 outline 너무 큼 | `WALLS_CLOSE_RATIO ↑` (0.04→0.05) |
| Closing 강해서 작은 방 합쳐짐 | outline 이 부풀어 있음 | `WALLS_CLOSE_RATIO ↓` (0.04→0.025) |
| 컬러 도면 / 그림자 | adaptiveThreshold 가 노이즈 잡음 | `WALLS_BLOCK_SIZE ↑` (25→35), `WALLS_C ↑` |
| **outline 이 도면 일부만 감쌈** | 면적은 통과 (12%~) 인데 우측/좌측이 잘림. mask inside 비율이 낮음 (1/47 같은) | 자동으로 `OUTLINE_MASK_INSIDE_RATIO_MIN` 에 걸려 reject → A-1 으로 fallback. A-1 도 깨지면 `CLOSING_KERNEL_RATIO ↑` |
| **A-1 outline 이 우측/일부 영역 누락** | A-1 채택은 됐지만 작은 방들이 outline 밖으로 떨어짐 | `CLOSING_KERNEL_RATIO ↑` (0.025→0.04), 또는 `FOOTPRINT_MAX_AREA_RATIO ↑` (0.35→0.50) |
| 둘 다 실패 | `method='none'`, 필터링 안 함 | 도면 스타일이 시스템 가정 밖 — 데이터 추가 검토 |

---

## 10. 진행 상황

- [x] A-1 단독 구현 → 깔끔한 white-on-white 도면에서 깨지는 것 확인
- [x] A-2 (walls + flood fill) 구현
- [x] A-2 → A-1 자동 fallback 로직
- [x] outline 합리성 검사 — 면적 비율 (`A2_AREA_MIN/MAX_RATIO`)
- [x] outline 합리성 검사 — SAM mask inside 비율 (`OUTLINE_MASK_INSIDE_RATIO_MIN`, 2026-05 추가)
- [x] `ExteriorResult` dataclass 로 method + intermediate 노출
- [x] `/segment` 응답에 `outline` + `outline_method` 추가
- [x] `/debug/footprint` 시각화 method 별 분기 + 메타 텍스트
- [x] `test_real.jpg` 1차 튜닝 (`WALLS_CLOSE_RATIO 0.025→0.04`, `CLOSING_KERNEL_RATIO 0.012→0.025`)
- [ ] **다양한 도면 스타일로 파라미터 튜닝 — 진행 중**
- [ ] **`test_real.jpg` 우측 영역 (작은 방/화장실/계단) outline 누락 해결**
- [ ] (옵션) A-3 (alpha shape) 추가 — 오목 건물 ㄷ자/L자 대응

### 현재 알려진 문제 (2026-05-02 기준)

`backend/test_real.jpg` 로 검증한 결과:
- `method: a1` 채택 (A-2 는 flood 가 좌측 큰 방들 안으로 새서 거부됨)
- `47 → 35` (74%) keep — 좌측 큰 방 6개 모두 keep ✅
- 우측 작은 방 2-3개, 화장실, 계단 영역 일부가 outline 바깥으로 떨어짐 ❌

**원인 가설:**
- A-2 의 `WALLS_CLOSE_RATIO = 0.04` 도 좌측 큰 방의 문 (ㄷ자/fan 모양) 갭을 다 못 메움. 더 키우면 (0.05+) 다른 케이스에서 부작용.
- A-1 의 `CLOSING_KERNEL_RATIO = 0.025` 로도 우측의 작은 방들이 union 에서 충분히 안 합쳐짐.

**다음 시도해볼 것 (우선순위):**
1. `FOOTPRINT_MAX_AREA_RATIO` 0.35 → 0.50 — 더 큰 SAM 마스크도 union 에 포함
2. A-1 outline 에 dilation 한 번 적용해서 살짝 확장
3. 다양한 도면으로 검증 후 도면 종류별 프리셋 도입

---

## 11. 향후 옵션 (미진행)

- **A-3 (alpha shape)** — convex hull 의 일반화. ㄷ자/L자 건물에 더 정확. 현재 A-2 는 closing 으로 충분히 따라가지만, 매우 오목한 케이스에선 alpha shape 이 필요할 수 있음
- **자동 파라미터** — 도면별 벽 두께 / 해상도 자동 추정 후 `WALLS_CLOSE_RATIO` 결정
- **A-2 + A-1 ensemble** — 둘 다 outline 을 만들었을 때 IoU 가 낮으면 알람 (도면이 비정형이라는 신호)
