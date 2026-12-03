import type { LaneDef } from '../catalog/types'
import type { GEdge, GNode } from './graph'

export const NODE_W = 232
export const NODE_H = 56
const GAP_Y = 14
const STEP = NODE_H + GAP_Y
export const COL_GAP = 110
const BAND_GAP = 80
export const HEADER = 44

export interface Pos { x: number; y: number }
export interface LaneBox { lane: string; col: number; band: number; x: number; y: number; h: number; count: number }
export interface Layout { pos: Map<string, Pos>; width: number; height: number; lanes: LaneBox[] }

/**
 * Lane layout: each resource kind is a column (lane) on a grid of bands. Nodes are
 * ordered by barycentric sweeps to reduce crossings, then pulled toward their
 * neighbours while keeping order and spacing (isotonic regression).
 */
export function layout(nodes: GNode[], edges: GEdge[], specs: LaneDef[]): Layout {
  const specOf = new Map(specs.map((s) => [s.id, s]))
  const lanes = new Map<string, GNode[]>()
  for (const s of specs) lanes.set(s.id, [])
  for (const n of nodes) lanes.get(n.lane)?.push(n)

  const adj = new Map<string, string[]>()
  for (const e of edges) {
    adj.set(e.from, [...(adj.get(e.from) ?? []), e.to])
    adj.set(e.to, [...(adj.get(e.to) ?? []), e.from])
  }
  const laneOf = new Map(nodes.map((n) => [n.id, n.lane]))
  const order = [...specs].sort((a, b) => a.col - b.col || a.band - b.band)

  const rank = new Map<string, number>()
  for (const list of lanes.values()) list.forEach((n, i) => rank.set(n.id, list.length > 1 ? i / (list.length - 1) : 0.5))
  for (let it = 0; it < 8; it++) {
    const seq = it % 2 === 0 ? order : [...order].reverse()
    for (const s of seq) {
      const list = lanes.get(s.id)!
      const bary = new Map<string, number>()
      for (const n of list) {
        const ns = (adj.get(n.id) ?? []).filter((m) => laneOf.get(m) !== s.id && rank.has(m))
        bary.set(n.id, ns.length ? ns.reduce((acc, m) => acc + rank.get(m)!, 0) / ns.length : rank.get(n.id)!)
      }
      list.sort((a, b) => bary.get(a.id)! - bary.get(b.id)!)
      list.forEach((n, i) => rank.set(n.id, list.length > 1 ? i / (list.length - 1) : 0.5))
    }
  }

  const y = new Map<string, number>()
  const maxLen = Math.max(1, ...[...lanes.values()].map((l) => l.length))
  for (const list of lanes.values()) {
    const off = ((maxLen - list.length) * STEP) / 2
    list.forEach((n, i) => y.set(n.id, off + i * STEP))
  }
  for (let it = 0; it < 6; it++) {
    const seq = it % 2 === 0 ? order : [...order].reverse()
    for (const s of seq) {
      const list = lanes.get(s.id)!
      if (!list.length) continue
      const target = list.map((n, i) => {
        const ns = (adj.get(n.id) ?? []).filter((m) => laneOf.get(m) !== s.id && y.has(m) && specOf.get(laneOf.get(m)!)?.band === s.band)
        const d = ns.length ? ns.reduce((a, m) => a + y.get(m)!, 0) / ns.length : y.get(n.id)!
        return d - i * STEP
      })
      const z = isotonic(target)
      list.forEach((n, i) => y.set(n.id, z[i] + i * STEP))
    }
  }

  const bands = [...new Set(specs.map((s) => s.band))].sort((a, b) => a - b)
  const pos = new Map<string, Pos>()
  const boxes: LaneBox[] = []
  let bandTop = HEADER
  let width = 0
  for (const b of bands) {
    const bandSpecs = specs.filter((s) => s.band === b)
    const ys = bandSpecs.flatMap((s) => lanes.get(s.id)!.map((n) => y.get(n.id)!))
    const min = ys.length ? Math.min(...ys) : 0
    const max = ys.length ? Math.max(...ys) + NODE_H : NODE_H
    for (const s of bandSpecs) {
      const x = s.col * (NODE_W + COL_GAP)
      width = Math.max(width, x + NODE_W)
      const list = lanes.get(s.id)!
      for (const n of list) pos.set(n.id, { x, y: bandTop + y.get(n.id)! - min })
      const ly = list.length ? Math.min(...list.map((n) => pos.get(n.id)!.y)) : bandTop
      const lh = list.length ? Math.max(...list.map((n) => pos.get(n.id)!.y)) + NODE_H - ly : NODE_H
      boxes.push({ lane: s.id, col: s.col, band: b, x, y: ly, h: lh, count: list.length })
    }
    bandTop += max - min + BAND_GAP + HEADER
  }
  return { pos, width, height: bandTop - BAND_GAP, lanes: boxes }
}

/** Pool-adjacent-violators: closest non-decreasing sequence (least squares). */
export function isotonic(t: number[]): number[] {
  const val: number[] = []
  const w: number[] = []
  for (const v of t) {
    val.push(v); w.push(1)
    while (val.length > 1 && val[val.length - 2] > val[val.length - 1]) {
      const b = val.pop()!, wb = w.pop()!
      const a = val.pop()!, wa = w.pop()!
      val.push((a * wa + b * wb) / (wa + wb)); w.push(wa + wb)
    }
  }
  const out: number[] = []
  val.forEach((v, i) => { for (let k = 0; k < w[i]; k++) out.push(v) })
  return out
}

export function edgePath(a: Pos, b: Pos): string {
  if (Math.abs(a.x - b.x) < 1) {
    const [top, bot] = a.y < b.y ? [a, b] : [b, a]
    const x = top.x + NODE_W / 2
    return `M${x},${top.y + NODE_H} C${x},${top.y + NODE_H + 40} ${x},${bot.y - 40} ${x},${bot.y}`
  }
  const fwd = a.x < b.x
  const x1 = fwd ? a.x + NODE_W : a.x
  const x2 = fwd ? b.x : b.x + NODE_W
  const y1 = a.y + NODE_H / 2
  const y2 = b.y + NODE_H / 2
  const dx = Math.max(36, Math.abs(x2 - x1) * 0.5) * (fwd ? 1 : -1)
  return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`
}
