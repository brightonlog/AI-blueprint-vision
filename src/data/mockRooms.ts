export type Vertex = [number, number]

export interface Room {
  id: string
  label: string
  vertices: Vertex[]
}

export const FLOOR_PLAN_WIDTH = 1000
export const FLOOR_PLAN_HEIGHT = 700

export const mockRooms: Room[] = [
  {
    id: "living",
    label: "Living Room",
    vertices: [
      [20, 20],
      [490, 20],
      [490, 390],
      [20, 390],
    ],
  },
  {
    id: "kitchen",
    label: "Kitchen",
    vertices: [
      [510, 20],
      [980, 20],
      [980, 390],
      [510, 390],
    ],
  },
  {
    id: "bedroom",
    label: "Bedroom",
    vertices: [
      [20, 410],
      [490, 410],
      [490, 680],
      [20, 680],
    ],
  },
  {
    id: "bath",
    label: "Bathroom",
    vertices: [
      [510, 410],
      [980, 410],
      [980, 680],
      [510, 680],
    ],
  },
]

export function generateGridRooms(
  width: number,
  height: number,
  rows: number,
  cols: number
): Room[] {
  const rooms: Room[] = []
  const cellW = width / cols
  const cellH = height / rows
  let n = 1
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = c * cellW
      const y0 = r * cellH
      const x1 = x0 + cellW
      const y1 = y0 + cellH
      rooms.push({
        id: `cell-${r}-${c}`,
        label: `Cell ${n}`,
        vertices: [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ],
      })
      n++
    }
  }
  return rooms
}

export function polygonCentroid(verts: Vertex[]): Vertex {
  const n = verts.length
  let area = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < n; i++) {
    const [x0, y0] = verts[i]
    const [x1, y1] = verts[(i + 1) % n]
    const cross = x0 * y1 - x1 * y0
    area += cross
    cx += (x0 + x1) * cross
    cy += (y0 + y1) * cross
  }
  area /= 2
  if (area === 0) {
    const [sx, sy] = verts.reduce(
      (acc, v) => [acc[0] + v[0], acc[1] + v[1]],
      [0, 0]
    )
    return [sx / n, sy / n]
  }
  return [cx / (6 * area), cy / (6 * area)]
}
