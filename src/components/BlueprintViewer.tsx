import { useState } from "react"
import {
  TransformWrapper,
  TransformComponent,
  useControls,
  useTransformEffect,
} from "react-zoom-pan-pinch"
import { ZoomIn, ZoomOut, RotateCcw, Maximize } from "lucide-react"

import { Button } from "@/components/ui/button"

interface BlueprintViewerProps {
  src: string
  alt?: string
}

function Controls() {
  const { zoomIn, zoomOut, resetTransform, centerView } = useControls()

  return (
    <div className="absolute right-4 top-4 z-10 flex flex-col gap-2 rounded-lg bg-background/90 p-1.5 shadow-md backdrop-blur">
      <Button
        size="icon"
        variant="outline"
        onClick={() => zoomIn()}
        aria-label="Zoom in"
        title="Zoom in"
      >
        <ZoomIn />
      </Button>
      <Button
        size="icon"
        variant="outline"
        onClick={() => zoomOut()}
        aria-label="Zoom out"
        title="Zoom out"
      >
        <ZoomOut />
      </Button>
      <Button
        size="icon"
        variant="outline"
        onClick={() => resetTransform()}
        aria-label="Reset"
        title="Reset"
      >
        <RotateCcw />
      </Button>
      <Button
        size="icon"
        variant="outline"
        onClick={() => centerView(1)}
        aria-label="Fit to screen"
        title="Fit to screen"
      >
        <Maximize />
      </Button>
    </div>
  )
}

function ScaleBadge() {
  const [scale, setScale] = useState(1)

  useTransformEffect(({ state }) => {
    setScale(state.scale)
  })

  return (
    <div className="absolute bottom-4 left-4 z-10 rounded-md bg-background/90 px-2.5 py-1 text-xs font-medium tabular-nums shadow-sm backdrop-blur">
      {scale.toFixed(2)}x
    </div>
  )
}

export function BlueprintViewer({ src, alt = "Blueprint" }: BlueprintViewerProps) {
  const [isPanning, setIsPanning] = useState(false)

  return (
    <div className="relative h-full w-full overflow-hidden checker-bg">
      <TransformWrapper
        initialScale={1}
        minScale={0.5}
        maxScale={8}
        limitToBounds={false}
        centerOnInit
        wheel={{
          step: 0.2,
          activationKeys: ["Control", "Meta"],
        }}
        doubleClick={{
          mode: "zoomIn",
        }}
        pinch={{
          step: 5,
        }}
        onPanningStart={() => setIsPanning(true)}
        onPanningStop={() => setIsPanning(false)}
      >
        <Controls />
        <ScaleBadge />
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
      </TransformWrapper>
    </div>
  )
}

export default BlueprintViewer
