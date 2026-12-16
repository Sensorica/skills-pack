// The corkboard's geometry. Notes never
// overlap, no string passes under a note, and the same input lays out the same way.
import { describe, expect, test } from "bun:test"
import { colsFor, layout, overlaps, slotAt, underNotes, RELS, type CorkEdge } from "./cork.ts"

// a seeded generator, so a failure names the exact graph that broke
function rng(seed: number) { return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) }
function graph(n: number, m: number, seed: number): CorkEdge[] {
  const r = rng(seed), out: CorkEdge[] = []
  while (out.length < m) {
    const a = Math.floor(r() * n), b = Math.floor(r() * n)
    if (a !== b) out.push({ from: a, to: b, rel: RELS[Math.floor(r() * RELS.length)]! })
  }
  return out
}

// Two of the sweeps below run the under-note probe on 400 boards (about 1.2 s of CPU on a quiet machine, almost all of it the
// probe: layout itself is a fraction of a millisecond a board), and bun's default 5 s timeout is spent in a few seconds on a
// loaded one (a verify running many suites at once: #494, 2026-11-16; 6 of 16 parallel copies timed out). The third sweep gets
// the same budget for symmetry. The layout is seeded and pure, so a failure here is the clock, never a seed.
const SWEEP_MS = 120_000

describe("corkboard layout", () => {
  test("no two notes overlap and no string passes under a note, on 400 random boards up to 40 notes", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const n = 2 + (seed % 39), l = layout(n, graph(n, Math.min(3 * n, 80), seed))
      expect({ seed, n, overlaps: overlaps(l) }).toEqual({ seed, n, overlaps: [] })
      expect({ seed, n, under: underNotes(l) }).toEqual({ seed, n, under: [] })
    }
  }, SWEEP_MS)
  test("every string and its label stay inside the cork, on 400 random boards", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const n = 2 + (seed % 39), l = layout(n, graph(n, Math.min(3 * n, 80), seed))
      // a label is drawn 4px above its point and is about 11px tall
      const out = l.paths.filter((p) => p.pts.some(([x, y]) => x < 0 || y < 0 || x > l.width || y > l.height) || p.label[1] - 12 < 0)
      expect({ seed, out: out.length }).toEqual({ seed, out: 0 })
    }
  }, SWEEP_MS)
  test("wherever the reader drags the notes, no overlap and no string under a note: 400 random arrangements", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const n = 2 + (seed % 39), r = rng(seed * 7 + 3), cols = colsFor(n)
      // a permutation of the reading-order slots plus the empty row a drop may reach
      const free = Array.from({ length: n + cols }, (_, i) => i)
      const slots = Array.from({ length: n }, () => free.splice(Math.floor(r() * free.length), 1)[0]!)
      const l = layout(n, graph(n, Math.min(3 * n, 80), seed), slots)
      expect({ seed, overlaps: overlaps(l), under: underNotes(l).length }).toEqual({ seed, overlaps: [], under: 0 })
    }
  }, SWEEP_MS)
  test("a point of the cork maps to the slot under it, and the grid stops one empty row below the last", () => {
    const l = layout(10, [])
    const c = l.cells[7]!
    expect(slotAt(10, c.x + 5, c.y + 5, l.rows)).toBe(7)
    expect(slotAt(10, c.x, 99999, l.rows)).toBe(l.rows * l.cols + (7 % l.cols))
  })
  test("the same notes and links lay out the same way, build after build", () => {
    const e = graph(20, 30, 7)
    expect(JSON.stringify(layout(20, e))).toBe(JSON.stringify(layout(20, structuredClone(e))))
  })
  test("the probe itself catches a string under a note", () => {
    const l = layout(4, [{ from: 0, to: 1, rel: "appuie" }])
    const c = l.cells[2]!
    l.paths[0]!.pts.push([c.x + c.w / 2, c.y + c.h / 2])
    expect(underNotes(l).length).toBeGreaterThan(0)
  })
})
