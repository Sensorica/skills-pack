// shared/place.js: every popup a niceboard opens ends whole inside the viewport (the shared placement, NB.place).
// happy-dom has no layout, so the box's size is mocked and the geometry is what is under test.
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { PLACE_JS } from "./place.ts"
import { ERRS_HTML } from "../render/ErrorBanner.ts"

const W = 1000, H = 700
function setup(size: { w: number; h: number }) {
  const win = new Window({ url: "http://localhost/b.html", width: W, height: H }) as any
  win.document.write(`<div id="box" style="position:fixed">x</div>`)
  new Function("window", "document", PLACE_JS)(win, win.document)
  const box = win.document.getElementById("box")
  const dim = { ...size }
  Object.defineProperty(box, "offsetWidth", { get: () => dim.w })
  Object.defineProperty(box, "offsetHeight", { get: () => (box.style.maxHeight ? Math.min(dim.h, parseFloat(box.style.maxHeight)) : dim.h) })
  const rect = () => ({ left: parseFloat(box.style.left), top: parseFloat(box.style.top), width: box.offsetWidth, height: box.offsetHeight })
  return { win, box, dim, rect, place: win.NB.place }
}
function inside(r: { left: number; top: number; width: number; height: number }) {
  expect(r.left).toBeGreaterThanOrEqual(8)
  expect(r.top).toBeGreaterThanOrEqual(8)
  expect(r.left + r.width).toBeLessThanOrEqual(W - 8)
  expect(r.top + r.height).toBeLessThanOrEqual(H - 8)
}

describe("NB.place", () => {
  test("is inlined in every board through the error banner", () => {
    expect(ERRS_HTML).toContain("NB.place")
  })

  // an anchor 20px from each edge, then the four corners: the whole box is inside the viewport each time
  const anchors: Record<string, { left: number; top: number; right: number; bottom: number }> = {
    left: { left: 4, top: 300, right: 24, bottom: 320 },
    right: { left: W - 24, top: 300, right: W - 4, bottom: 320 },
    top: { left: 400, top: 4, right: 420, bottom: 24 },
    bottom: { left: 400, top: H - 24, right: 420, bottom: H - 4 },
    "top-left": { left: 0, top: 0, right: 10, bottom: 10 },
    "top-right": { left: W - 10, top: 0, right: W, bottom: 10 },
    "bottom-left": { left: 0, top: H - 10, right: 10, bottom: H },
    "bottom-right": { left: W - 10, top: H - 10, right: W, bottom: H },
  }
  for (const [name, a] of Object.entries(anchors)) {
    test(`a box opened at the ${name} ends inside the viewport`, () => {
      const t = setup({ w: 420, h: 260 })
      const p = t.place.apply(t.box, a)
      expect(p.maxHeight).toBeNull()
      inside(t.rect())
    })
  }

  test("flips above when there is no room below, to the left when there is none to the right", () => {
    const t = setup({ w: 420, h: 260 })
    t.place.apply(t.box, anchors["bottom-right"])
    const r = t.rect()
    expect(r.top + r.height).toBeLessThanOrEqual(anchors["bottom-right"].top)
    expect(r.left + r.width).toBeLessThanOrEqual(W - 8)
    expect(r.left).toBeLessThan(W - 420)
  })

  test("goes below the anchor when there is room, and starts at its left", () => {
    const t = setup({ w: 420, h: 260 })
    t.place.apply(t.box, { left: 100, top: 100, right: 130, bottom: 120 })
    expect(t.rect().left).toBe(100)
    expect(t.rect().top).toBe(128)
  })

  test("a box taller than the viewport gets a max-height and scrolls inside itself", () => {
    const t = setup({ w: 420, h: 1500 })
    const p = t.place.apply(t.box, anchors.bottom)
    expect(p.maxHeight).toBe(H - 16)
    expect(t.box.style.maxHeight).toBe(H - 16 + "px")
    expect(t.box.style.overflowY).toBe("auto")
    inside(t.rect())
  })

  test("a box wider than the viewport takes the viewport's width", () => {
    const t = setup({ w: 2000, h: 100 })
    const p = t.place.apply(t.box, anchors.right)
    expect(p.maxWidth).toBe(W - 16)
    expect(parseFloat(t.box.style.left)).toBe(8)
  })

  test("the limit is lifted when the box is back to a size that fits", () => {
    const t = setup({ w: 420, h: 1500 })
    t.place.apply(t.box, anchors.top)
    t.dim.h = 200
    t.place.apply(t.box, anchors.top)
    expect(t.box.style.maxHeight).toBe("")
    expect(t.box.style.overflowY).toBe("")
  })

  test("a point anchor (a pointer or a caret) is placed the same way", () => {
    const t = setup({ w: 300, h: 200 })
    t.place.apply(t.box, { x: W - 2, y: H - 2 }, { gap: 0 })
    inside(t.rect())
  })

  test("clamp keeps a dragged box inside", () => {
    const t = setup({ w: 420, h: 260 })
    expect(t.place.clamp(t.box, 5000, 5000)).toEqual({ x: W - 8 - 420, y: H - 8 - 260 })
    expect(t.place.clamp(t.box, -50, -50)).toEqual({ x: 8, y: 8 })
    t.dim.h = 1500
    t.place.clamp(t.box, 100, 400)
    expect(t.box.style.maxHeight).toBe(H - 16 + "px")
    inside(t.rect())
  })

  test("track re-places the box on a resize and on a scroll, and stops when asked", () => {
    const t = setup({ w: 420, h: 260 })
    let a = { left: 100, top: 100, right: 130, bottom: 120 }
    const stop = t.place.track(t.box, () => a)
    t.place.apply(t.box, a)
    Object.defineProperty(t.box, "getClientRects", { value: () => [1] })
    a = anchors["bottom-right"]
    t.win.dispatchEvent(new t.win.Event("resize"))
    inside(t.rect())
    a = anchors.right
    t.win.document.dispatchEvent(new t.win.Event("scroll"))
    inside(t.rect())
    stop()
    const before = t.box.style.top
    a = { left: 100, top: 10, right: 130, bottom: 20 }
    t.win.dispatchEvent(new t.win.Event("resize"))
    expect(t.box.style.top).toBe(before)
  })

  test("a viewport that shrinks pulls the box back in", () => {
    const t = setup({ w: 420, h: 260 })
    t.place.apply(t.box, anchors.right)
    t.win.innerWidth = 500; t.win.innerHeight = 300
    const stop = t.place.track(t.box, () => anchors.right)
    Object.defineProperty(t.box, "getClientRects", { value: () => [1] })
    t.win.dispatchEvent(new t.win.Event("resize"))
    stop()
    const r = t.rect()
    expect(r.left + r.width).toBeLessThanOrEqual(500 - 8)
    expect(r.top + r.height).toBeLessThanOrEqual(300 - 8)
  })
})
