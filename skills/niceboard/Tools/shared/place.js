// One placement for every popup a niceboard opens (shared/place.js), inlined through ERRS_HTML (render/ErrorBanner.ts)
// ahead of the template's own scripts, as window.NB.place. A comment box, a context menu, the list of new marks, a
// symbol popup and a hover card all land through it, so none keeps its own clamp and none can run off the screen.
//
// The rule, in one place: the whole box is inside the viewport, EDGE (8px) from every side.
//   horizontal   starts at the anchor's left; when it does not fit it flips to end at the anchor's right; then it is
//                clamped. Wider than the viewport: it starts at EDGE and takes the viewport's width as max-width.
//   vertical     below the anchor; when it does not fit it flips above; when it fits neither side it is clamped inside the
//                viewport. Taller than the viewport: it takes the viewport's height as max-height and scrolls inside.
//
//   NB.place.compute(anchor, size, vp, opts)   the pure geometry: { left, top, maxHeight, maxWidth } (maxHeight and
//                                              maxWidth are null when the box fits as it is)
//   NB.place.apply(el, anchor, opts)           measures el, places it (position:fixed is the caller's CSS), returns the result
//   NB.place.clamp(el, x, y)                   keeps a box dragged to (x, y) inside, and gives it its max-height
//   NB.place.track(el, anchorFn, opts)         re-places el on a window resize and on any scroll, until the returned stop()
//
// anchor: { left, top, right, bottom } (a rect), or { x, y } (a pointer or a caret: a zero-size rect).
// opts:   gap (px between anchor and box, default 8), edge (default 8), align "start" | "end", prefer "below" | "above",
//         width (px, when the caller fixed it).
;(function (root) {
  "use strict"
  var NB = root.NB = root.NB || {}
  if (NB.place && NB.place.installed) return

  var EDGE = 8, GAP = 8

  function rectOf(a) {
    if (a && a.x != null && a.left == null) return { left: a.x, top: a.y, right: a.x, bottom: a.y }
    a = a || {}
    var l = a.left || 0, t = a.top || 0
    return { left: l, top: t, right: a.right == null ? l : a.right, bottom: a.bottom == null ? t : a.bottom }
  }

  function compute(anchor, size, vp, opts) {
    opts = opts || {}
    var edge = opts.edge == null ? EDGE : opts.edge, gap = opts.gap == null ? GAP : opts.gap
    var a = rectOf(anchor), w = size.w || 0, h = size.h || 0
    var availW = Math.max(0, vp.w - 2 * edge), availH = Math.max(0, vp.h - 2 * edge)
    var maxWidth = null, maxHeight = null
    if (w > availW) { w = availW; maxWidth = availW }
    if (h > availH) { h = availH; maxHeight = availH }

    var left = opts.align === "end" ? a.right - w : a.left
    if (left + w > vp.w - edge) left = a.right - w // no room to the right: flip, ending at the anchor's right edge
    left = Math.max(edge, Math.min(left, vp.w - edge - w))

    var below = a.bottom + gap, above = a.top - gap - h, top
    var fitsBelow = below + h <= vp.h - edge, fitsAbove = above >= edge
    if (opts.prefer === "above") top = fitsAbove ? above : fitsBelow ? below : above
    else top = fitsBelow ? below : fitsAbove ? above : below
    top = Math.max(edge, Math.min(top, vp.h - edge - h))
    return { left: left, top: top, maxHeight: maxHeight, maxWidth: maxWidth }
  }

  function viewport() { return { w: root.innerWidth || 1024, h: root.innerHeight || 768 } }

  // the box at its natural size: a limit from an earlier placement must not be measured as the size
  function natural(el) {
    // from the corner: a fixed box that starts near the right edge shrink-wraps to what is left of the viewport and measures taller
    el.style.maxHeight = ""; el.style.maxWidth = ""; el.style.left = "0px"; el.style.top = "0px"
    var r = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 }
    return { w: el.offsetWidth || r.width || 0, h: el.offsetHeight || r.height || 0 }
  }

  function write(el, p) {
    el.style.left = p.left + "px"; el.style.top = p.top + "px"
    el.style.maxHeight = p.maxHeight == null ? "" : p.maxHeight + "px"
    el.style.maxWidth = p.maxWidth == null ? "" : p.maxWidth + "px"
    // a box taller than the viewport scrolls inside itself; one that fits keeps whatever overflow its own CSS gave it
    if (p.maxHeight != null) { el.style.overflowY = "auto"; el.style.overscrollBehavior = "contain" }
    else if (el.style.overflowY === "auto" && el.__nbPlaceOverflow) { el.style.overflowY = "" }
    el.__nbPlaceOverflow = p.maxHeight != null
  }

  function apply(el, anchor, opts) {
    if (!el) return null
    var s = natural(el)
    if (opts && opts.width) s.w = opts.width // a width the caller set itself is the width, whatever the page can measure
    var p = compute(anchor, s, viewport(), opts)
    write(el, p)
    settle(el)
    return p
  }

  // The box is measured at the corner and used at its place, and a box can lay out differently there (the text wraps
  // where the room is narrower). So once it stands, what it really occupies is read back and pulled inside.
  function settle(el) {
    var vp = viewport(), l = parseFloat(el.style.left) || 0, t = parseFloat(el.style.top) || 0
    var w = el.offsetWidth || 0, h = el.offsetHeight || 0
    var nl = Math.max(EDGE, Math.min(l, vp.w - EDGE - w)), nt = Math.max(EDGE, Math.min(t, vp.h - EDGE - h))
    if (nl !== l) el.style.left = nl + "px"
    if (nt !== t) el.style.top = nt + "px"
  }

  // a box dragged to (x, y) stays whole inside the viewport, and taller than it, it scrolls
  function clamp(el, x, y) {
    var vp = viewport(), s = natural(el)
    var p = compute({ x: x, y: y }, s, vp, { gap: 0, prefer: "below" })
    // compute flips; a drag wants the box where the pointer put it, only pulled back inside
    var h = p.maxHeight == null ? s.h : p.maxHeight, w = p.maxWidth == null ? s.w : p.maxWidth
    p.left = Math.max(EDGE, Math.min(x, vp.w - EDGE - w))
    p.top = Math.max(EDGE, Math.min(y, vp.h - EDGE - h))
    write(el, p)
    settle(el)
    p.left = parseFloat(el.style.left); p.top = parseFloat(el.style.top)
    return { x: p.left, y: p.top }
  }

  function track(el, anchorFn, opts) {
    function stop() { root.removeEventListener("resize", again); root.removeEventListener("scroll", again, true) }
    function again(e) {
      if (!el || el.isConnected === false) return stop() // a popup built per open is gone: its listeners go with it
      if (e && e.type === "scroll" && e.target && e.target.nodeType === 1 && el.contains(e.target)) return // its own scroll
      if (el.hidden || !(el.offsetWidth || el.offsetHeight || el.getClientRects().length)) return
      apply(el, anchorFn(), opts)
    }
    root.addEventListener("resize", again)
    root.addEventListener("scroll", again, true)
    return stop
  }

  NB.place = { installed: true, compute: compute, apply: apply, clamp: clamp, track: track, EDGE: EDGE }
})(typeof window !== "undefined" ? window : this);
