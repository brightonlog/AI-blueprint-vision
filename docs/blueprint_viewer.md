# Blueprint Viewer

`react-zoom-pan-pinch`를 이용해 큰 이미지(도면)를 확대/축소/패닝할 수 있는 뷰어 데모.

---

## 1. 설치한 라이브러리

### 핵심 의존성 (`dependencies`)

| 패키지 | 용도 |
|---|---|
| `react`, `react-dom` | React 18 기본 |
| `react-zoom-pan-pinch` | 줌/패닝/핀치 처리 메인 라이브러리 |
| `lucide-react` | 아이콘 (ZoomIn / ZoomOut / RotateCcw / Maximize) |
| `@radix-ui/react-slot` | shadcn `Button`의 `asChild` 동작에 필요 |
| `class-variance-authority` | shadcn `Button`의 variant/size 시스템 |
| `clsx` + `tailwind-merge` | `cn()` 유틸 (Tailwind 클래스 병합) |

### 개발 의존성 (`devDependencies`)

| 패키지 | 용도 |
|---|---|
| `vite`, `@vitejs/plugin-react` | 번들러 + React 플러그인 |
| `tailwindcss`, `@tailwindcss/vite` | Tailwind v4 (Vite 플러그인 방식, PostCSS 설정 불필요) |
| `typescript`, `@types/react`, `@types/react-dom`, `@types/node` | 타입 정의 |

### 설치 명령어

```bash
# 핵심 라이브러리
npm install react-zoom-pan-pinch lucide-react

# shadcn Button 의존성 (이미 추가되어 있으면 생략)
npm install @radix-ui/react-slot class-variance-authority clsx tailwind-merge

# Tailwind v4 (Vite 플러그인 방식)
npm install -D tailwindcss @tailwindcss/vite
```

> shadcn이 처음이라면 `npx shadcn@latest init` → `npx shadcn@latest add button` 으로
> `components.json`, `src/lib/utils.ts`, `src/components/ui/button.tsx`를 자동 생성할 수 있다.
> 이 데모는 동일한 결과물을 수동으로 작성해 두었다.

---

## 2. 프로젝트 구조

```
blueprint_example/
├── vite.config.ts          # @tailwindcss/vite 플러그인 + "@" → "./src" 별칭
├── components.json         # shadcn 설정 (style: new-york, baseColor: neutral)
├── index.html
└── src/
    ├── main.tsx
    ├── App.tsx                       # 헤더 + BlueprintViewer 렌더링
    ├── index.css                     # Tailwind v4 + 체커보드 배경
    ├── lib/utils.ts                  # cn() 헬퍼
    └── components/
        ├── BlueprintViewer.tsx       # 본체
        └── ui/button.tsx             # shadcn Button
```

### 참고 - shadcn style
https://ui.shadcn.com/create

---

## 3. 코드 설명

### 3-1. `src/components/BlueprintViewer.tsx`

핵심은 **세 가지 컴포넌트의 조합**이다.

```
TransformWrapper            ← 줌/패닝 상태를 컨텍스트로 제공
├── Controls                ← useControls() 훅으로 제어 버튼
├── ScaleBadge              ← useTransformEffect() 훅으로 현재 배율 표시
└── TransformComponent      ← 실제 변환(transform) 적용되는 영역
    └── <img />             ← 도면 이미지
```

#### TransformWrapper 옵션

```tsx
<TransformWrapper
  initialScale={1}
  minScale={0.5}
  maxScale={8}
  limitToBounds={false}         // 자유 패닝 (이미지가 컨테이너 밖으로 나갈 수 있음)
  centerOnInit                  // 처음에 가운데 정렬
  wheel={{
    step: 0.2,
    activationKeys: ["Control", "Meta"], // Ctrl(Win) / Cmd(Mac) + 휠 일 때만 줌
  }}
  doubleClick={{ mode: "zoomIn" }}        // 더블클릭 = 줌인
  pinch={{ step: 5 }}                     // 모바일 핀치 줌 감도
  onPanningStart={() => setIsPanning(true)}
  onPanningStop={() => setIsPanning(false)}
>
```

- `activationKeys: ["Control", "Meta"]` 덕분에 일반 스크롤은 페이지 스크롤로,
  Ctrl/Cmd + 휠일 때만 줌으로 동작 → 큰 페이지 안에 임베드해도 안전.
- `limitToBounds: false`는 도면 뷰어처럼 끝까지 끌고 다닐 수 있도록 한 설정.
- `onPanningStart/Stop`으로 `isPanning` 상태를 토글해서 `cursor-grab` ↔ `cursor-grabbing` 을 바꾼다.

#### Controls (커스텀 버튼)

```tsx
const { zoomIn, zoomOut, resetTransform, centerView } = useControls()
```

- `useControls()`는 `TransformWrapper` **내부에서만** 동작하므로 별도 컴포넌트로 분리해야 한다.
- 4개 버튼:
  - `ZoomIn`  → `zoomIn()`
  - `ZoomOut` → `zoomOut()`
  - `RotateCcw` → `resetTransform()` (초기화)
  - `Maximize` → `centerView(1)` (배율 1로 화면 맞춤)
- shadcn `<Button size="icon" variant="outline">`로 통일.
- 위치: `absolute right-4 top-4 z-10`, 컨테이너에 `bg-background/90 backdrop-blur` 로 살짝 떠 보이게.

#### ScaleBadge (현재 배율 표시)

```tsx
const [scale, setScale] = useState(1)
useTransformEffect(({ state }) => {
  setScale(state.scale)
})
```

- `useTransformEffect`는 변환이 일어날 때마다 콜백을 호출 → 그때 `state.scale`을 받아 로컬 state로 보관.
- `bottom-4 left-4` 위치에 `1.50x` 형식으로 출력 (`tabular-nums` 로 자릿수 흔들림 방지).

#### TransformComponent + img

```tsx
<TransformComponent
  wrapperStyle={{ width: "100%", height: "100%" }}
  contentStyle={{ width: "100%", height: "100%" }}
>
  <img
    src={src}
    alt={alt}
    draggable={false}
    className={`max-w-none select-none ${
      isPanning ? "cursor-grabbing" : "cursor-grab"
    }`}
  />
</TransformComponent>
```

- `wrapperStyle` / `contentStyle`로 부모 영역을 꽉 채워야 어디서든 패닝이 가능하다
  (기본값은 콘텐츠 크기에 맞춰 줄어들기 때문에 빈 영역에서는 휠 이벤트가 안 잡힘).
- `draggable={false}` + `select-none`: 이미지의 기본 드래그 / 텍스트 선택을 막아서
  순수한 패닝 동작만 남도록.
- `max-w-none`: Tailwind의 기본 이미지 max-width 제약을 풀어 원본 크기로 그려지도록.

---

### 3-2. `src/App.tsx`

```tsx
<div className="flex h-screen w-full flex-col">
  <header className="h-12 border-b ...">Blueprint Viewer Test</header>
  <main className="flex-1 overflow-hidden">
    <BlueprintViewer src="https://picsum.photos/2000/1400" />
  </main>
</div>
```

- 화면 전체를 `h-screen`로 잡고, 헤더(`h-12`) + 본문(`flex-1`)으로 분할.
- `main`에 `overflow-hidden`을 줘서 패닝/줌이 페이지 스크롤로 새지 않도록 한다.
- 샘플 이미지로 `picsum.photos/2000/1400`를 사용 — 큰 이미지이기 때문에 패닝 효과가 잘 보인다.

---

### 3-3. `src/index.css` — 체커보드 배경

```css
.checker-bg {
  background-color: var(--color-muted);
  background-image:
    linear-gradient(45deg, rgba(0,0,0,0.06) 25%, transparent 25%),
    linear-gradient(-45deg, rgba(0,0,0,0.06) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, rgba(0,0,0,0.06) 75%),
    linear-gradient(-45deg, transparent 75%, rgba(0,0,0,0.06) 75%);
  background-size: 20px 20px;
  background-position: 0 0, 0 10px, 10px -10px, -10px 0;
}
```

- 4개의 대각선 그라디언트를 겹쳐서 20px 단위 체커보드를 만든다.
- 이미지 뒤가 비치는 영역에 적용되어 **패닝/줌이 일어나고 있다는 사실이 시각적으로 보이게** 한다.
- Tailwind v4는 `@theme` 블록 안에 CSS 변수(`--color-*`)만 선언하면 `bg-muted`, `bg-background` 등이 자동 생성된다.

---

### 3-4. `src/components/ui/button.tsx`

shadcn 공식 Button (new-york 스타일) 그대로다. 핵심만 요약:

- `cva()`로 `variant` (default/outline/ghost/...) × `size` (default/sm/lg/icon) 조합을 정의.
- `size="icon"` → `h-9 w-9` 정사각형 (이 데모의 컨트롤 버튼이 사용).
- `asChild` prop으로 `<Slot>` 패턴 지원 (이 데모에선 사용하지 않음).

---

## 4. 동작 요약

| 입력 | 동작 |
|---|---|
| 마우스 드래그 | 패닝 |
| Ctrl / Cmd + 휠 | 확대 / 축소 |
| 휠만 (Ctrl/Cmd 없음) | 페이지 스크롤 (뷰어가 가로채지 않음) |
| 더블클릭 | 줌인 |
| 모바일 핀치 | 줌 |
| 우상단 버튼 | +, −, 초기화, 화면 맞춤 |
| 좌하단 배지 | 현재 배율 (`1.50x`) |

---

## 5. 실행

```bash
npm run dev      # http://localhost:5173
npm run build    # 프로덕션 빌드
npm run preview  # 빌드 결과 로컬 확인
```

---

## 6. 확장 기능 — 줌/위치 상태 유지 (zustand)

### 6-1. 언제 필요한가

> "다른 탭으로 갔다가 돌아오면 마지막 배율/위치가 유지되게 하고 싶다"

상황을 두 가지로 나눠서 봐야 한다.

| 상황 | 컴포넌트 언마운트? | 별도 작업 필요? |
|---|---|---|
| **브라우저 탭** 전환 | ❌ 그대로 살아있음 | 불필요 (React state가 그대로 유지됨) |
| **앱 내부 탭 UI** (예: shadcn `<Tabs>`) | ✅ 언마운트/리마운트 발생 | 필요 — 외부 store에 보관해야 함 |
| **페이지 새로고침 / 재방문** 까지 유지 | ✅ 모두 초기화 | 필요 — `localStorage` 등에 영속화 |

후자 두 케이스에서 zustand가 잘 맞는다.

---

### 6-2. 무엇을 저장할까

`react-zoom-pan-pinch`의 transform 상태는 **3개의 값**으로 충분하다.

- `scale` — 현재 배율
- `positionX` — X 오프셋
- `positionY` — Y 오프셋

복원할 때는 `TransformWrapper`의 props로 그대로 넣는다.

- `initialScale`
- `initialPositionX`
- `initialPositionY`

---

### 6-3. 기본 구현

#### ① store 정의

```ts
// src/stores/viewerStore.ts
import { create } from "zustand"

interface ViewerState {
  scale: number
  x: number
  y: number
  setTransform: (s: { scale: number; x: number; y: number }) => void
  reset: () => void
}

export const useViewerStore = create<ViewerState>((set) => ({
  scale: 1,
  x: 0,
  y: 0,
  setTransform: (s) => set(s),
  reset: () => set({ scale: 1, x: 0, y: 0 }),
}))
```

#### ② BlueprintViewer에 연결

```tsx
const setTransform = useViewerStore((s) => s.setTransform)
const initialScale = useViewerStore((s) => s.scale)
const initialX = useViewerStore((s) => s.x)
const initialY = useViewerStore((s) => s.y)

<TransformWrapper
  initialScale={initialScale}
  initialPositionX={initialX}
  initialPositionY={initialY}
  onTransformed={(_, state) =>
    setTransform({
      scale: state.scale,
      x: state.positionX,
      y: state.positionY,
    })
  }
  // ...나머지 옵션 동일
>
```

> ⚠️ `initial*` 값은 **마운트 시점에만** 읽힌다. 마운트된 뒤 store가 바뀌어도 자동 반영되지 않으므로,
> "외부에서 값을 바꿔서 뷰어에 반영"하는 시나리오라면 `useImperativeHandle` + `setTransform()` API를 써야 한다.

---

### 6-4. selector로 좁게 구독하기 (성능)

zustand의 `useStore(selector)`는 **selector가 반환한 부분만 구독**한다. 관계없는 값이 바뀔 때 리렌더되지 않게 하려면 필수.

```tsx
// ❌ 넓은 구독 — 객체 전체를 받음
const { scale, x, y } = useViewerStore()
// → x만 바뀌어도, y만 바뀌어도 항상 리렌더

// ✅ 좁은 구독 — scale만 구독
const scale = useViewerStore((s) => s.scale)
// → x, y가 바뀌어도 이 컴포넌트는 리렌더 안 됨
```

#### 우리 케이스 적용

```tsx
function ScaleBadge() {
  // 배율만 필요 → scale만 구독
  const scale = useViewerStore((s) => s.scale)
  return <div>{scale.toFixed(2)}x</div>
}

function ResetButton() {
  // 액션만 필요 → 액션만 구독 (액션 참조는 안 바뀌므로 사실상 리렌더 0)
  const reset = useViewerStore((s) => s.reset)
  return <Button onClick={reset}>초기화</Button>
}
```

패닝은 마우스 움직일 때마다 `x`, `y`가 수십 번 갱신된다. selector를 좁히지 않으면
**`ScaleBadge`가 패닝 중에도 계속 리렌더된다** — selector를 좁히면 scale이 바뀔 때만 리렌더.

#### 여러 값을 한 번에 뽑고 싶을 때

```tsx
import { useShallow } from "zustand/react/shallow"

const { x, y } = useViewerStore(useShallow((s) => ({ x: s.x, y: s.y })))
```

- `useShallow` 없이 `(s) => ({ x: s.x, y: s.y })`만 쓰면 **selector가 매번 새 객체를 반환** → 매번 리렌더되는 함정.
- `useShallow`는 반환값을 shallow 비교해서 `x`, `y` 둘 다 그대로면 리렌더 스킵.

---

### 6-5. 디바운스해서 저장하기

`onTransformed`는 패닝/줌 중에 매우 자주 호출된다. 매번 store에 쓰면:

- 구독자가 많을 경우 리렌더 비용 누적
- `persist` 미들웨어를 쓰면 매번 `localStorage`에 직렬화 → 메인 스레드 부담

→ "마지막 상태만 보존"이 목적이라면 디바운스가 깔끔하다.

```tsx
import { useMemo } from "react"
import { debounce } from "lodash-es" // 또는 직접 구현

const setTransform = useViewerStore((s) => s.setTransform)
const debouncedSet = useMemo(
  () => debounce(setTransform, 200),
  [setTransform]
)

<TransformWrapper
  onTransformed={(_, state) =>
    debouncedSet({
      scale: state.scale,
      x: state.positionX,
      y: state.positionY,
    })
  }
>
```

---

### 6-6. 새로고침 후에도 유지 (`persist` 미들웨어)

페이지 새로고침이나 재방문 시점까지 마지막 상태를 살리고 싶다면 `zustand/middleware`의 `persist`를 얹는다.

```ts
import { create } from "zustand"
import { persist } from "zustand/middleware"

export const useViewerStore = create<ViewerState>()(
  persist(
    (set) => ({
      scale: 1,
      x: 0,
      y: 0,
      setTransform: (s) => set(s),
      reset: () => set({ scale: 1, x: 0, y: 0 }),
    }),
    {
      name: "blueprint-viewer", // localStorage key
      partialize: (s) => ({ scale: s.scale, x: s.x, y: s.y }), // 액션은 저장 제외
    }
  )
)
```

- `name`: `localStorage`에 저장될 키.
- `partialize`: 저장할 필드만 추림 (액션 함수까지 직렬화하면 불필요한 노이즈가 생긴다).
- 첫 마운트 시 `localStorage`에서 자동 hydrate되므로, `initial*` props에 그대로 넣어주면 새로고침 후에도 마지막 위치/배율로 복원된다.

---

### 6-7. 정리

| 목적 | 선택 |
|---|---|
| 같은 페이지 안에서 컴포넌트가 안 사라지는 경우 | 아무것도 안 해도 됨 |
| 앱 내부 탭/라우팅으로 언마운트가 일어남 | zustand store + `initialScale`/`initialPositionX`/`initialPositionY` |
| 새로고침/재방문 후에도 유지 | 위 + `persist` 미들웨어 |
| 패닝/줌 빈도가 높아 리렌더가 걱정 | selector로 좁게 구독 + `onTransformed` 디바운스 |

> 한 줄 요약: **"필요한 필드만 selector로 뽑고, 자주 바뀌는 값은 디바운스해서 저장한다."**
