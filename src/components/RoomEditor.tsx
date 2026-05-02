import { useEffect, useMemo, useRef, useState } from "react"
import {
  TransformWrapper,
  TransformComponent,
  useControls,
} from "react-zoom-pan-pinch"
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Maximize,
  Upload,
  FileImage,
  X,
  Loader2,
  AlertCircle,
  RefreshCw,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  FLOOR_PLAN_HEIGHT,
  FLOOR_PLAN_WIDTH,
  mockRooms,
  polygonCentroid,
  type Room,
  type Vertex,
} from "@/data/mockRooms"

const BACKEND_URL = "http://127.0.0.1:8000"

interface UploadedImage {
  src: string
  name: string
  width: number
  height: number
  file: File
}

interface ApiRoom {
  id: string
  label: string
  class: string
  class_id: number
  area: number
  centroid: [number, number]
  vertices: Vertex[]
}

interface SegmentInfo {
  inferenceMs: number
  procWidth: number
  procHeight: number
  classCounts: Record<string, number>
}

function Controls() {
  const { zoomIn, zoomOut, resetTransform, centerView } = useControls()
  return (
    <div className="absolute right-4 top-4 z-10 flex flex-col gap-2 rounded-lg bg-background/90 p-1.5 shadow-md backdrop-blur">
      <Button size="icon" variant="outline" onClick={() => zoomIn()} title="Zoom in">
        <ZoomIn />
      </Button>
      <Button size="icon" variant="outline" onClick={() => zoomOut()} title="Zoom out">
        <ZoomOut />
      </Button>
      <Button size="icon" variant="outline" onClick={() => resetTransform()} title="Reset">
        <RotateCcw />
      </Button>
      <Button size="icon" variant="outline" onClick={() => centerView(1)} title="Fit">
        <Maximize />
      </Button>
    </div>
  )
}

export function RoomEditor() {
  const [uploaded, setUploaded] = useState<UploadedImage | null>(null)
  const [rooms, setRooms] = useState<Room[]>(mockRooms)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [activeId, setActiveId] = useState<string | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<SegmentInfo | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Revoke object URL when uploaded changes or unmounts
  useEffect(() => {
    return () => {
      if (uploaded) URL.revokeObjectURL(uploaded.src)
    }
  }, [uploaded])

  const runSegmentation = async (file: File) => {
    setLoading(true)
    setError(null)
    setRooms([])
    setSelected(new Set())
    setActiveId(null)
    try {
      const fd = new FormData()
      fd.append("file", file)
      const res = await fetch(`${BACKEND_URL}/segment`, {
        method: "POST",
        body: fd,
      })
      if (!res.ok) {
        const text = await res.text().catch(() => "")
        throw new Error(`HTTP ${res.status}${text ? ` – ${text.slice(0, 200)}` : ""}`)
      }
      const data: {
        width: number
        height: number
        proc_width: number
        proc_height: number
        rooms: ApiRoom[]
        inference_ms: number
      } = await res.json()
      const apiRooms: Room[] = data.rooms.map((r) => ({
        id: r.id,
        label: r.label,
        vertices: r.vertices,
      }))
      const classCounts: Record<string, number> = {}
      data.rooms.forEach((r) => {
        classCounts[r.class] = (classCounts[r.class] ?? 0) + 1
      })
      setRooms(apiRooms)
      setInfo({
        inferenceMs: data.inference_ms,
        procWidth: data.proc_width,
        procHeight: data.proc_height,
        classCounts,
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setError(
        msg.includes("Failed to fetch")
          ? `백엔드(${BACKEND_URL})에 연결할 수 없습니다. uvicorn 서버가 켜져 있는지 확인하세요.`
          : msg
      )
    } finally {
      setLoading(false)
    }
  }

  const handleFile = (file: File) => {
    if (!file.type.startsWith("image/")) {
      alert("이미지 파일만 업로드 가능합니다.")
      return
    }
    const src = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      setUploaded({
        src,
        name: file.name,
        width: img.naturalWidth,
        height: img.naturalHeight,
        file,
      })
      setInfo(null)
      runSegmentation(file)
    }
    img.onerror = () => {
      URL.revokeObjectURL(src)
      alert("이미지 로드에 실패했습니다.")
    }
    img.src = src
  }

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) handleFile(file)
    e.target.value = ""
  }

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) handleFile(file)
  }

  const useDemoFloorPlan = () => {
    setUploaded(null)
    setRooms(mockRooms)
    setSelected(new Set())
    setActiveId(null)
    setError(null)
    setInfo(null)
  }

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    setActiveId(id)
  }

  const activeRoom = rooms.find((r) => r.id === activeId) ?? null
  const activeCentroid = useMemo(
    () => (activeRoom ? polygonCentroid(activeRoom.vertices) : null),
    [activeRoom]
  )

  const selectedSnapshot = useMemo(() => {
    return [...selected].map((id) => {
      const r = rooms.find((x) => x.id === id)!
      const [cx, cy] = polygonCentroid(r.vertices)
      return {
        id: r.id,
        label: r.label,
        center: [Number(cx.toFixed(1)), Number(cy.toFixed(1))],
        vertices: r.vertices,
      }
    })
  }, [selected, rooms])

  const w = uploaded ? uploaded.width : FLOOR_PLAN_WIDTH
  const h = uploaded ? uploaded.height : FLOOR_PLAN_HEIGHT

  return (
    <div className="flex h-full w-full">
      {/* Canvas */}
      <div
        className="checker-bg relative flex-1 overflow-hidden"
        onDragOver={(e) => {
          e.preventDefault()
          setIsDragging(true)
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={onDrop}
      >
        <TransformWrapper
          key={uploaded ? uploaded.src : "demo"}
          initialScale={1}
          minScale={0.1}
          maxScale={8}
          limitToBounds={false}
          centerOnInit
          wheel={{ step: 0.2, activationKeys: ["Control", "Meta"] }}
          doubleClick={{ disabled: true }}
        >
          <Controls />
          <TransformComponent
            wrapperStyle={{ width: "100%", height: "100%" }}
            contentStyle={{ width: "100%", height: "100%" }}
          >
            <div className="relative" style={{ width: w, height: h }}>
              {uploaded ? (
                <img
                  src={uploaded.src}
                  alt={uploaded.name}
                  draggable={false}
                  className="block max-w-none select-none bg-white shadow-md"
                  style={{ width: w, height: h }}
                />
              ) : (
                <svg
                  width={w}
                  height={h}
                  viewBox={`0 0 ${FLOOR_PLAN_WIDTH} ${FLOOR_PLAN_HEIGHT}`}
                  className="block bg-white shadow-md"
                >
                  <rect
                    x={0}
                    y={0}
                    width={FLOOR_PLAN_WIDTH}
                    height={FLOOR_PLAN_HEIGHT}
                    fill="white"
                    stroke="#1f2937"
                    strokeWidth={6}
                  />
                  <line x1={500} y1={0} x2={500} y2={700} stroke="#1f2937" strokeWidth={4} />
                  <line x1={0} y1={400} x2={1000} y2={400} stroke="#1f2937" strokeWidth={4} />
                  <line x1={500} y1={180} x2={500} y2={240} stroke="white" strokeWidth={6} />
                  <line x1={320} y1={400} x2={380} y2={400} stroke="white" strokeWidth={6} />
                  <line x1={620} y1={400} x2={680} y2={400} stroke="white" strokeWidth={6} />
                </svg>
              )}

              {/* Polygon overlay */}
              <svg
                className="absolute inset-0"
                width={w}
                height={h}
                viewBox={`0 0 ${w} ${h}`}
                preserveAspectRatio="none"
              >
                {rooms.map((room) => {
                  const isSelected = selected.has(room.id)
                  const isActive = activeId === room.id
                  const [cx, cy] = polygonCentroid(room.vertices)
                  return (
                    <g
                      key={room.id}
                      onClick={() => toggle(room.id)}
                      style={{ cursor: "pointer" }}
                    >
                      <polygon
                        points={room.vertices.map((v) => v.join(",")).join(" ")}
                        fill={isSelected ? "rgba(239, 68, 68, 0.45)" : "transparent"}
                        stroke={isActive ? "#ef4444" : "rgba(239, 68, 68, 0.4)"}
                        strokeWidth={isActive ? 3 : 1.5}
                        strokeDasharray={isActive ? "8 4" : undefined}
                      />
                      <text
                        x={cx}
                        y={cy - 8}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fontSize={Math.max(12, Math.min(20, w / 50))}
                        fontWeight={600}
                        fill="#1f2937"
                        style={{ pointerEvents: "none" }}
                      >
                        {room.label}
                      </text>
                      <circle
                        cx={cx}
                        cy={cy + 14}
                        r={Math.max(2, w / 250)}
                        fill={isSelected ? "#ef4444" : "#9ca3af"}
                        style={{ pointerEvents: "none" }}
                      />
                      <text
                        x={cx}
                        y={cy + 32}
                        textAnchor="middle"
                        fontSize={Math.max(9, Math.min(11, w / 90))}
                        fill="#6b7280"
                        style={{ pointerEvents: "none" }}
                      >
                        ({cx.toFixed(0)}, {cy.toFixed(0)})
                      </text>
                    </g>
                  )
                })}
              </svg>
            </div>
          </TransformComponent>
        </TransformWrapper>

        {/* Loading overlay */}
        {loading && (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-background/60 backdrop-blur-[2px]">
            <div className="flex items-center gap-3 rounded-lg border bg-background px-5 py-4 shadow-md">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
              <div className="text-sm">
                <div className="font-medium">SAM 추론 중…</div>
                <div className="text-xs text-muted-foreground">CPU 모드 · 약 10–30초</div>
              </div>
            </div>
          </div>
        )}

        {/* Drag overlay */}
        {isDragging && !loading && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-background/70 backdrop-blur-sm">
            <div className="rounded-lg border-2 border-dashed border-primary bg-background px-8 py-6 text-sm font-medium">
              여기에 설계도 이미지를 드롭
            </div>
          </div>
        )}

        {/* Hint */}
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-md bg-background/90 px-3 py-1.5 text-xs text-muted-foreground shadow-sm backdrop-blur">
          {uploaded
            ? `방을 클릭해 빨강/투명 토글 · Ctrl/Cmd + 휠로 줌 · 드래그로 패닝`
            : "방을 클릭하면 빨강 ↔ 투명 토글 · Ctrl/Cmd + 휠로 줌 · 드래그로 패닝"}
        </div>
      </div>

      {/* Side panel */}
      <aside className="flex w-80 shrink-0 flex-col border-l bg-background">
        {/* Source */}
        <div className="space-y-2 border-b px-4 py-3">
          <h2 className="text-sm font-semibold">Source</h2>
          {uploaded ? (
            <div className="space-y-2">
              <div className="flex items-start gap-2 rounded-md border bg-muted/50 p-2">
                <FileImage className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1 text-xs">
                  <div className="truncate font-medium" title={uploaded.name}>
                    {uploaded.name}
                  </div>
                  <div className="text-muted-foreground">
                    {uploaded.width} × {uploaded.height}px
                  </div>
                </div>
                <button
                  onClick={useDemoFloorPlan}
                  className="text-muted-foreground hover:text-foreground"
                  title="제거하고 데모로 복귀"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <Button
                size="sm"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                className="w-full"
                disabled={loading}
              >
                <Upload /> 다른 이미지 업로드
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => uploaded && runSegmentation(uploaded.file)}
                className="w-full"
                disabled={loading}
              >
                <RefreshCw /> 다시 분석
              </Button>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Button
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                className="w-full"
              >
                <Upload /> 설계도 업로드
              </Button>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                또는 캔버스에 이미지를 드롭하세요. 업로드 즉시 SAM이 자동 분할합니다.
              </p>
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={onFileChange}
            className="hidden"
          />
        </div>

        {/* Engine status */}
        {(error || info) && (
          <div className="border-b px-4 py-3">
            <h2 className="mb-1.5 text-sm font-semibold">Engine</h2>
            {error && (
              <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">분석 실패</div>
                  <div className="mt-0.5 break-words leading-relaxed">{error}</div>
                  {uploaded && (
                    <button
                      onClick={() => runSegmentation(uploaded.file)}
                      className="mt-1 underline hover:no-underline"
                    >
                      재시도
                    </button>
                  )}
                </div>
              </div>
            )}
            {info && !error && (
              <div className="space-y-0.5 text-xs text-muted-foreground">
                <div>
                  <span className="text-foreground">SAM (ViT-B)</span> · CPU
                </div>
                <div>
                  처리 해상도: {info.procWidth} × {info.procHeight}
                </div>
                <div>추론 시간: {info.inferenceMs} ms</div>
                {Object.entries(info.classCounts).length > 0 && (
                  <div className="pt-1">
                    {Object.entries(info.classCounts).map(([cls, n]) => (
                      <span
                        key={cls}
                        className="mr-1 inline-block rounded bg-muted px-1.5 py-0.5 text-[10px] text-foreground"
                      >
                        {cls} ×{n}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Rooms list */}
        {rooms.length > 0 && (
          <>
            <div className="border-b px-4 py-3">
              <h2 className="text-sm font-semibold">Rooms</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {selected.size} / {rooms.length} painted
              </p>
            </div>
            <ul className="max-h-64 overflow-y-auto border-b">
              {rooms.map((r) => {
                const isPainted = selected.has(r.id)
                const isActive = activeId === r.id
                return (
                  <li key={r.id}>
                    <button
                      onClick={() => toggle(r.id)}
                      className={`flex w-full items-center justify-between px-4 py-2 text-left text-xs transition-colors hover:bg-muted ${
                        isActive ? "bg-muted" : ""
                      }`}
                    >
                      <span className="truncate font-medium">{r.label}</span>
                      <span
                        className={`ml-2 h-3 w-3 shrink-0 rounded-full border ${
                          isPainted
                            ? "border-red-600 bg-red-500"
                            : "border-gray-300 bg-transparent"
                        }`}
                      />
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        )}

        {/* Coordinates */}
        <div className="flex-1 overflow-y-auto p-4 text-xs">
          {rooms.length === 0 && !loading ? (
            <p className="leading-relaxed text-muted-foreground">
              {uploaded
                ? "검출된 영역이 없습니다. 다른 도면을 시도하거나 '다시 분석'을 눌러보세요."
                : "도면을 업로드하면 SAM이 자동으로 영역을 분할합니다."}
            </p>
          ) : activeRoom && activeCentroid ? (
            <section className="space-y-3">
              <div>
                <div className="text-muted-foreground">Active</div>
                <div className="text-sm font-semibold">{activeRoom.label}</div>
                <div className="mt-0.5 text-muted-foreground">
                  state:{" "}
                  <span
                    className={
                      selected.has(activeRoom.id)
                        ? "font-medium text-red-600"
                        : "font-medium text-gray-500"
                    }
                  >
                    {selected.has(activeRoom.id) ? "painted (red)" : "transparent"}
                  </span>
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">Center (centroid)</div>
                <div className="font-mono">
                  ({activeCentroid[0].toFixed(1)}, {activeCentroid[1].toFixed(1)})
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">
                  Vertices ({activeRoom.vertices.length})
                </div>
                <ul className="mt-1 max-h-48 space-y-0.5 overflow-y-auto font-mono">
                  {activeRoom.vertices.map(([x, y], i) => (
                    <li key={i}>
                      <span className="text-muted-foreground">[{i}]</span>{" "}
                      ({x.toFixed(1)}, {y.toFixed(1)})
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          ) : (
            !loading && (
              <p className="text-muted-foreground">방을 클릭해 좌표를 확인하세요.</p>
            )
          )}

          {selected.size > 0 && (
            <section className="mt-6">
              <div className="mb-1 text-muted-foreground">Selected ({selected.size})</div>
              <pre className="overflow-x-auto rounded bg-muted p-2 text-[10px] leading-snug">
                {JSON.stringify(selectedSnapshot, null, 2)}
              </pre>
            </section>
          )}
        </div>
      </aside>
    </div>
  )
}

export default RoomEditor
