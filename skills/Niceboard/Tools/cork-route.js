// The corkboard's geometry, one source for the build and the page: cork.ts evaluates this file to lay out a
// corkboard at build time, and the page carries the same text to lay it out again when a note is dragged or a string
// is drawn. Plain script, no module syntax, so both can run it; it sets root.NB_CORK.
//
// Cells (notes, then anchors) sit in slots of a grid in reading order; a slot is a cell's place, and dragging a note
// changes its slot, never its size. A string runs up from its source's pin into the channel above that row, along the
// channel to the column gutter on the target's side, along that gutter to the channel above the target's row, along
// it, then down to the target's pin. Channels and gutters hold no note, so no string passes under one, wherever the
// notes sit. Each string gets its own lane in the gutters so strings sharing one stay apart.
;(function (root) {
  "use strict"
  // a note's box, the gutters the strings run in, and the margin: pad leaves room above the first row for its
  // channel, its widest lane and a label (32 + 21 + 14, rounded up)
  var CORK = { w: 216, h: 132, gx: 64, gy: 64, pad: 72 }
  // columns for n cells: wide enough to stay a board, narrow enough to read without scrolling sideways on a laptop
  function colsFor(n) { return Math.max(1, Math.min(5, Math.ceil(Math.sqrt(n * 1.6)))) }
  // slots: slots[i] is the grid place of cell i; omitted, each cell sits in its own reading-order place
  function layout(n, edges, slots) {
    var w = CORK.w, h = CORK.h, gx = CORK.gx, gy = CORK.gy, pad = CORK.pad
    var cols = colsFor(n), at = []
    for (var i = 0; i < n; i++) at.push(slots && slots[i] != null ? slots[i] : i)
    var last = n - 1
    at.forEach(function (s) { if (s > last) last = s })
    var rows = Math.max(1, Math.floor(last / cols) + 1)
    var cells = at.map(function (s) { return { x: pad + (s % cols) * (w + gx), y: pad + Math.floor(s / cols) * (h + gy), w: w, h: h } })
    var lanes = Math.max(1, Math.floor((Math.min(gx, gy) - 16) / 6))
    var paths = edges.map(function (e, k) {
      var off = ((k % lanes) - (lanes - 1) / 2) * 6
      var a = cells[e.from], b = cells[e.to], sa = at[e.from], sb = at[e.to]
      var ra = Math.floor(sa / cols), rb = Math.floor(sb / cols), ca = sa % cols, cb = sb % cols
      // pins sit on each note's top edge, spread a little by lane so two strings never share a pin's exact point
      var ax = a.x + w / 2 + off, bx = b.x + w / 2 + off
      var chA = a.y - gy / 2 + off, chB = b.y - gy / 2 + off, pts
      if (ra === rb) pts = [[ax, a.y], [ax, chA], [bx, chA], [bx, b.y]]
      else {
        // the gutter beside the source's column, on the target's side (the left one when the target is to the left)
        var gxAt = cb < ca ? a.x - gx / 2 + off : a.x + w + gx / 2 + off
        pts = [[ax, a.y], [ax, chA], [gxAt, chA], [gxAt, chB], [bx, chB], [bx, b.y]]
      }
      // the label sits on the stretch along the target's channel, where the string arrives
      var p = ra === rb ? pts[1] : pts[3], q = ra === rb ? pts[2] : pts[4]
      return { pts: pts, label: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2 - 4], e: e }
    })
    return { width: pad * 2 + cols * w + (cols - 1) * gx, height: pad * 2 + rows * h + (rows - 1) * gy, cols: cols, rows: rows, cells: cells, paths: paths }
  }
  // the slot under a point of the cork, clamped to the grid plus one empty row below it, so a note can always move down
  function slotAt(n, x, y, rows) {
    var cols = colsFor(n), c = Math.round((x - CORK.pad) / (CORK.w + CORK.gx)), r = Math.round((y - CORK.pad) / (CORK.h + CORK.gy))
    c = Math.max(0, Math.min(cols - 1, c)); r = Math.max(0, Math.min(rows, r))
    return r * cols + c
  }
  root.NB_CORK = { CORK: CORK, colsFor: colsFor, layout: layout, slotAt: slotAt }
})(typeof window !== "undefined" ? window : this);
