# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev       # Start Vite dev server (http://localhost:5173)
npm run build     # Type-check (tsc -b) then bundle with Vite
npm run preview   # Serve the production build locally
```

No test runner or linter is configured.

## Architecture

This is a React + TypeScript + Vite app that renders a zoomable/pannable blueprint image viewer.

**Component tree:**
```
App
├── Header (h-12 nav bar)
└── BlueprintViewer          ← src/components/BlueprintViewer.tsx
    └── TransformWrapper     ← state container from react-zoom-pan-pinch
        ├── Controls         ← zoom-in, zoom-out, reset, fit buttons
        ├── ScaleBadge       ← live zoom-level display (bottom-left)
        └── TransformComponent
            └── <img>        ← the blueprint image
```

`BlueprintViewer` is the core component. It uses two hooks from `react-zoom-pan-pinch`:
- `useControls()` — exposes `zoomIn`, `zoomOut`, `resetTransform`, `centerView`
- `useTransformEffect()` — subscribes to scale changes to update `ScaleBadge`

Interaction model: Ctrl/Cmd+wheel to zoom (step 0.2), drag to pan, double-click to zoom 2×, pinch on mobile.

## Stack

| Layer | Library |
|-------|---------|
| Framework | React 18 |
| Zoom/Pan/Pinch | react-zoom-pan-pinch v3 |
| Styling | Tailwind CSS v4 (Vite plugin, no PostCSS) |
| Icons | lucide-react |
| UI primitives | shadcn/ui (new-york style) + Radix UI + CVA |
| Class merging | clsx + tailwind-merge via `src/lib/utils.ts` (`cn()`) |
| Build | Vite 6 + TypeScript 5 strict mode |

**Path alias:** `@` maps to `src/` (configured in both `vite.config.ts` and `tsconfig.app.json`).

Tailwind v4 theming uses `@theme` CSS variable blocks in `src/index.css`; there is no `tailwind.config.js`.

## shadcn/ui

Components are configured via `components.json` (style: `new-york`, base color: `neutral`, CSS variables enabled). Add new components with:
```bash
npx shadcn@latest add <component>
```
