import { useState } from "react"

import { BlueprintViewer } from "@/components/BlueprintViewer"
import { RoomEditor } from "@/components/RoomEditor"

type View = "viewer" | "rooms"

function App() {
  const [view, setView] = useState<View>("rooms")

  return (
    <div className="flex h-screen w-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-4 border-b bg-background px-4">
        <h1 className="text-sm font-semibold tracking-tight">Blueprint Demo</h1>

        <nav className="flex gap-1 rounded-md bg-muted p-0.5 text-xs">
          <button
            onClick={() => setView("viewer")}
            className={`rounded px-3 py-1 transition-colors ${
              view === "viewer"
                ? "bg-background shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Viewer
          </button>
          <button
            onClick={() => setView("rooms")}
            className={`rounded px-3 py-1 transition-colors ${
              view === "rooms"
                ? "bg-background shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Room Editor
          </button>
        </nav>

        <span className="ml-auto text-xs text-muted-foreground">
          {view === "viewer"
            ? "Ctrl/Cmd + wheel to zoom · drag to pan · double-click to zoom in"
            : "click a room to toggle red / transparent"}
        </span>
      </header>

      <main className="flex-1 overflow-hidden">
        {view === "viewer" ? (
          <BlueprintViewer
            src="https://picsum.photos/2000/1400"
            alt="Sample blueprint"
          />
        ) : (
          <RoomEditor />
        )}
      </main>
    </div>
  )
}

export default App
