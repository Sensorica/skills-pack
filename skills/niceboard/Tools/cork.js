// The corkboard view of a block of stickies (cork.ts builds it, cork-route.js lays it out). The cards /
// corkboard switch; strings that light up with the note under the pointer or the focus, a click keeping them lit;
// anchors that lead to a sticky of another zone; notes dragged into another slot (or moved with Alt+arrow); strings
// drawn by hand from a pin, relabelled or deleted; a reset. What the reader moved or drew lives in this browser and
// goes out with the answers. Loaded only on a board that has links.
;(function () {
  "use strict"
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  var R = window.NB_CORK, NS = "http://www.w3.org/2000/svg"
  var FR = /^fr\b/.test(document.documentElement.lang || "")
  var T = FR
    ? { del: "supprimer", cancel: "annuler", sure: "sûr ? cliquer encore" }
    : { del: "delete", cancel: "cancel", sure: "sure? click again" }
  // the export is read by the session that folds it into the source, so its shape never changes with the page's language
  var X = { drew: "### Strings I drew on the corkboard", moved: "### Notes I moved on the corkboard" }
  var KEY = (window.BRAINSTORM_KEY || "brainstorm") + ":cork"
  function load() { try { var s = JSON.parse(localStorage.getItem(KEY) || "{}"); return { view: s.view || {}, slots: s.slots || {}, hand: s.hand || {} } } catch (e) { return { view: {}, slots: {}, hand: {} } } }
  var st = load()
  function save() { try { localStorage.setItem(KEY, JSON.stringify(st)) } catch (e) {} }

  // ── cards or corkboard ──
  function parts(block) {
    var bar = document.querySelector('.viewbar[data-block="' + block + '"]')
    var cards = document.querySelector('.stickies[data-block="' + block + '"]')
    var legend = cards && cards.previousElementSibling && cards.previousElementSibling.classList.contains("legend") ? cards.previousElementSibling : null
    return { bar: bar, cards: cards, legend: legend, cork: document.querySelector('.corkwrap[data-block="' + block + '"]') }
  }
  function show(block, view, remember) {
    var p = parts(block); if (!p.bar || !p.cork) return
    var cork = view === "cork"
    p.cork.hidden = !cork; if (p.cards) p.cards.hidden = cork; if (p.legend) p.legend.hidden = cork
    $$(".vb", p.bar).forEach(function (b) { var on = b.dataset.view === view; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false") })
    // a corkboard is wide: its zone takes the whole row while it shows
    var zone = p.bar.closest(".zone"); if (zone) zone.classList.toggle("corked", !!document.querySelector("#" + zone.id + " .corkwrap:not([hidden])"))
    if (remember) { st.view[block] = view; save() }
  }
  $$(".viewbar").forEach(function (bar) {
    bar.addEventListener("click", function (e) { var b = e.target.closest(".vb"); if (b) show(bar.dataset.block, b.dataset.view, true) })
  })
  Object.keys(st.view).forEach(function (block) { show(block, st.view[block], false) })

  // ── one model per corkboard: its cells, the strings from the source, the strings drawn by hand, the slots ──
  var boards = $$(".corkwrap").map(function (w) {
    var cork = w.querySelector(".cork"), svg = w.querySelector(".cstrings")
    var cells = $$(".cnote, .canchor", cork)
    var source = $$(".cstr", svg).map(function (g) { return { from: +g.dataset.a, to: +g.dataset.b, rel: g.dataset.rel } })
    var rels = {}; try { rels = JSON.parse(w.dataset.rels || "{}") } catch (e) {}
    return { w: w, block: w.dataset.block, cork: cork, svg: svg, cells: cells, source: source, rels: rels, n: cells.length }
  })
  function keyIndex(b, key) { for (var i = 0; i < b.cells.length; i++) if (b.cells[i].dataset.key === key) return i; return -1 }
  function slotsOf(b, over) {
    var saved = st.slots[b.block] || {}
    return b.cells.map(function (c, i) { var k = c.dataset.key; return over && over[k] != null ? over[k] : saved[k] != null ? saved[k] : i })
  }
  function handOf(b) {
    // a drawn string the source now has (folded and rebuilt) is the source's: drawn once, solid, and not sent again
    return (st.hand[b.block] || []).map(function (h, n) { return { from: keyIndex(b, h.a), to: keyIndex(b, h.b), rel: h.rel, hand: true, h: n } }).filter(function (e) {
      return e.from >= 0 && e.to >= 0 && !b.source.some(function (s) { return s.from === e.from && s.to === e.to && s.rel === e.rel })
    })
  }
  // lays the corkboard out from its model and draws it: cells to their slots, every string re-routed
  function draw(b, over) {
    var hand = handOf(b), edges = b.source.concat(hand), l = R.layout(b.n, edges, slotsOf(b, over))
    b.cork.style.width = l.width + "px"; b.cork.style.height = l.height + "px"
    b.svg.setAttribute("width", l.width); b.svg.setAttribute("height", l.height)
    b.cells.forEach(function (c, i) { var r = l.cells[i]; c.style.left = r.x + "px"; c.style.top = r.y + "px" })
    b.svg.textContent = ""
    l.paths.forEach(function (p, k) {
      var e = p.e, g = document.createElementNS(NS, "g"), path = document.createElementNS(NS, "path"), t = document.createElementNS(NS, "text")
      g.setAttribute("class", "cstr" + (e.hand ? " hand" : "")); g.dataset.a = e.from; g.dataset.b = e.to; g.dataset.rel = e.rel
      if (e.hand) { g.dataset.h = e.h; g.setAttribute("role", "button"); g.setAttribute("aria-label", e.rel) }
      g.setAttribute("tabindex", "0"); g.style.setProperty("--c", (b.rels[e.rel] || ["#555"])[0])
      path.setAttribute("d", "M" + p.pts.map(function (q) { return q[0] + "," + q[1] }).join("L"))
      t.setAttribute("x", p.label[0]); t.setAttribute("y", p.label[1]); t.textContent = (b.rels[e.rel] || [0, e.rel])[1]
      g.appendChild(path); g.appendChild(t); b.svg.appendChild(g)
    })
    b.laid = l
    rest(b)
  }

  // ── strings tied to a cell light up and rise above the others; the rest fade ──
  function light(b, i, on) {
    $$(".cstr", b.svg).forEach(function (g) {
      var hit = i !== null && (g.dataset.a === String(i) || g.dataset.b === String(i))
      g.classList.toggle("lit", on && hit)
      if (on && hit) b.svg.appendChild(g)
    })
    b.cork.classList.toggle("focus", on && i !== null)
  }
  function lightOne(b, g, on) {
    $$(".cstr", b.svg).forEach(function (x) { x.classList.toggle("lit", on && x === g) })
    if (on) b.svg.appendChild(g)
    b.cork.classList.toggle("focus", on)
  }
  function rest(b) { var k = b.cork.querySelector(".cnote.kept, .canchor.kept"); if (k) light(b, k.dataset.i, true); else light(b, null, false) }

  // ── the small menu: a relation for a new or existing hand string, delete, cancel; never a browser dialog ──
  var menu = null
  function closeMenu() { if (menu) { menu.remove(); menu = null } }
  function openMenu(b, x, y, pick, canDelete) {
    closeMenu()
    menu = document.createElement("div"); menu.className = "cmenu"; menu.setAttribute("role", "menu")
    Object.keys(b.rels).forEach(function (r) {
      var o = document.createElement("button"); o.type = "button"; o.setAttribute("role", "menuitem"); o.style.setProperty("--c", b.rels[r][0]); o.textContent = b.rels[r][1]
      o.addEventListener("click", function () { closeMenu(); pick(r) }); menu.appendChild(o)
    })
    if (canDelete) { var d = document.createElement("button"); d.type = "button"; d.className = "del"; d.textContent = T.del; d.addEventListener("click", function () { closeMenu(); pick(null) }); menu.appendChild(d) }
    var c = document.createElement("button"); c.type = "button"; c.className = "cancel"; c.textContent = T.cancel; c.addEventListener("click", closeMenu); menu.appendChild(c)
    var r0 = b.cork.getBoundingClientRect()
    menu.style.left = (x - r0.left) + "px"; menu.style.top = (y - r0.top) + "px"
    b.cork.appendChild(menu)
    menu.querySelector("button").focus()
  }
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && menu) { e.stopPropagation(); closeMenu() } }, true)
  document.addEventListener("pointerdown", function (e) { if (menu && !menu.contains(e.target)) closeMenu() }, true)

  // a pointer the browser does not track (a synthetic one, a pen that lifted) cannot be captured: the drag goes on without
  function capture(el, id) { try { el.setPointerCapture(id) } catch (e) {} }
  function editHand(b, h, x, y) {
    openMenu(b, x, y, function (rel) {
      var list = st.hand[b.block] || []
      if (rel === null) list.splice(h, 1); else list[h].rel = rel
      st.hand[b.block] = list; save(); draw(b)
    }, true)
  }

  boards.forEach(function (b) {
    draw(b)
    var drag = null, wire = null, moved = false

    b.cork.addEventListener("pointerdown", function (e) {
      if (e.button !== 0 || e.target.closest(".cmenu")) return
      var c = e.target.closest(".cnote, .canchor"); if (!c) return
      var r0 = b.cork.getBoundingClientRect()
      if (e.target.closest(".cpin")) {
        // a string drawn by hand, from this pin to wherever the pointer lets go
        e.preventDefault()
        var line = document.createElementNS(NS, "line"), cr = c.getBoundingClientRect()
        line.setAttribute("class", "cwire"); line.setAttribute("x1", cr.left + cr.width / 2 - r0.left); line.setAttribute("y1", cr.top - r0.top)
        line.setAttribute("x2", e.clientX - r0.left); line.setAttribute("y2", e.clientY - r0.top)
        b.svg.appendChild(line)
        wire = { from: c, line: line }
        capture(b.cork, e.pointerId)
        return
      }
      drag = { c: c, i: +c.dataset.i, x0: e.clientX, y0: e.clientY, left: parseFloat(c.style.left), top: parseFloat(c.style.top), over: null }
      moved = false
      capture(b.cork, e.pointerId)
    })
    b.cork.addEventListener("pointermove", function (e) {
      var r0 = b.cork.getBoundingClientRect()
      if (wire) { wire.line.setAttribute("x2", e.clientX - r0.left); wire.line.setAttribute("y2", e.clientY - r0.top); return }
      if (!drag) return
      var dx = e.clientX - drag.x0, dy = e.clientY - drag.y0
      if (!moved && Math.hypot(dx, dy) < 5) return
      moved = true
      drag.c.classList.add("dragging")
      // the slot under the note's centre takes it, and the note there takes its old slot; strings follow live
      var cx = drag.left + dx, cy = drag.top + dy
      var slots = slotsOf(b), to = R.slotAt(b.n, cx, cy, b.laid.rows), from = slots[drag.i], over = {}
      over[drag.c.dataset.key] = to
      slots.forEach(function (s, j) { if (s === to && j !== drag.i) over[b.cells[j].dataset.key] = from })
      drag.over = over
      draw(b, over)
      drag.c.style.left = drag.left + dx + "px"; drag.c.style.top = drag.top + dy + "px"
    })
    function end(e) {
      if (wire) {
        var w = wire; wire = null; w.line.remove()
        var hit = document.elementFromPoint(e.clientX, e.clientY), to = hit && hit.closest && hit.closest(".cnote, .canchor")
        // two cells can stand for one sticky (an anchor in and an anchor out): a string between them would tie it to itself
        var self = function (c) { return c.dataset.for || c.dataset.goto }
        if (to && to !== w.from && self(to) !== self(w.from) && b.cork.contains(to)) {
          openMenu(b, e.clientX, e.clientY, function (rel) {
            if (!rel) return
            ;(st.hand[b.block] = st.hand[b.block] || []).push({ a: w.from.dataset.key, b: to.dataset.key, rel: rel })
            save(); draw(b)
          }, false)
        }
        return
      }
      if (!drag) return
      var d = drag; drag = null
      d.c.classList.remove("dragging")
      if (moved && d.over) {
        var s = st.slots[b.block] = st.slots[b.block] || {}
        // every cell's slot is kept, so a swap never leaves two notes on one slot after a reload
        slotsOf(b, d.over).forEach(function (v, j) { s[b.cells[j].dataset.key] = v })
        save()
      }
      draw(b)
    }
    b.cork.addEventListener("pointerup", end)
    b.cork.addEventListener("pointercancel", end)

    b.cork.addEventListener("mouseover", function (e) {
      if (drag || wire) return
      var c = e.target.closest(".cnote, .canchor"), g = e.target.closest(".cstr")
      if (c) light(b, c.dataset.i, true); else if (g) lightOne(b, g, true)
    })
    b.cork.addEventListener("mouseleave", function () { if (!drag) rest(b) })
    b.cork.addEventListener("focusin", function (e) {
      var c = e.target.closest(".cnote, .canchor"), g = e.target.closest(".cstr")
      if (c) light(b, c.dataset.i, true); else if (g) lightOne(b, g, true)
    })
    b.cork.addEventListener("focusout", function () { setTimeout(function () { if (!b.cork.contains(document.activeElement)) rest(b) }) })
    b.cork.addEventListener("click", function (e) {
      if (moved) { moved = false; return }
      if (e.target.closest(".cmenu")) return
      var g = e.target.closest(".cstr.hand")
      if (g) { editHand(b, +g.dataset.h, e.clientX, e.clientY); return }
      var a = e.target.closest(".canchor")
      if (a && !e.target.closest(".cpin")) { go(a.dataset.goto); return }
      var c = e.target.closest(".cnote")
      $$(".kept", b.cork).forEach(function (x) { if (x !== c) x.classList.remove("kept") })
      if (c) c.classList.toggle("kept")
      rest(b)
      if (c && !e.target.closest(".cpin")) openNote(b, c)
    })
    b.cork.addEventListener("keydown", function (e) {
      var g = e.target.closest && e.target.closest(".cstr.hand")
      if (g && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); var list = st.hand[b.block] || []; list.splice(+g.dataset.h, 1); st.hand[b.block] = list; save(); draw(b); return }
      if (g && e.key === "Enter") { e.preventDefault(); var gr = g.getBoundingClientRect(); editHand(b, +g.dataset.h, gr.left + gr.width / 2, gr.top + gr.height / 2); return }
      var c = e.target.closest && e.target.closest(".cnote, .canchor"); if (!c) return
      if (e.key === "Enter") { e.preventDefault(); if (c.classList.contains("cnote") && openNote(b, c)) return; go(c.dataset.for || c.dataset.goto); return }
      // Alt+arrow moves the focused note one slot, swapping with the note there
      var dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
      if (!dir || !e.altKey) return
      e.preventDefault()
      var slots = slotsOf(b), i = +c.dataset.i, cols = b.laid.cols, s0 = slots[i], col = s0 % cols, row = Math.floor(s0 / cols)
      var nc = col + dir[0], nr = row + dir[1]
      if (nc < 0 || nc >= cols || nr < 0 || nr > b.laid.rows) return
      var to = nr * cols + nc, keep = st.slots[b.block] = st.slots[b.block] || {}
      slots.forEach(function (s, j) { keep[b.cells[j].dataset.key] = s === to ? s0 : j === i ? to : s })
      save(); draw(b); c.focus()
    })
    // reset: two clicks, the first asks in the button itself
    var rb = b.w.querySelector(".creset"), armed = null
    if (rb) rb.addEventListener("click", function () {
      if (!armed) { var was = rb.textContent; rb.textContent = T.sure; rb.classList.add("armed"); armed = setTimeout(function () { rb.textContent = was; rb.classList.remove("armed"); armed = null }, 4000); rb.dataset.was = was; return }
      clearTimeout(armed); armed = null; rb.textContent = rb.dataset.was; rb.classList.remove("armed")
      delete st.slots[b.block]; delete st.hand[b.block]; save(); draw(b)
    })
  })

  // ── a note opens its whole sticky in the board's one viewer: the card as written, then the strings in and out ──
  // The corkboard clips a note to a few lines; the card is where the whole text is, so the viewer shows a copy of it
  // (never a second copy of its markdown) with the strings listed under it. Esc, the close button or a click beside it
  // close it, and the focus goes back to the note.
  var NT = FR ? { out: "ficelles sortantes", inn: "ficelles entrantes" } : { out: "strings out", inn: "strings in" }
  function openNote(b, c) {
    var lb = document.getElementById("dv"), card = document.querySelector('.stickies .sticky[data-k="' + c.dataset.for + '"]')
    if (!lb || !lb.dvOpen || !card) return false
    var copy = card.cloneNode(true)
    ;[copy].concat($$("[id],[data-nk],[data-k]", copy)).forEach(function (x) { ["id", "data-nk", "data-k", "tabindex"].forEach(function (a) { x.removeAttribute(a) }) })
    var me = +c.dataset.i, edges = b.source.concat(handOf(b)), list = document.createElement("div"); list.className = "nbstr"
    ;[["out", NT.out, function (e) { return e.from === me ? e.to : -1 }], ["in", NT.inn, function (e) { return e.to === me ? e.from : -1 }]].forEach(function (d) {
      var rows = edges.map(function (e) { var o = d[2](e); return o < 0 ? null : { rel: e.rel, other: b.cells[o], hand: e.hand } }).filter(Boolean)
      if (!rows.length) return
      var h = document.createElement("h3"), ul = document.createElement("ul"); h.textContent = d[1]; ul.className = d[0]
      rows.forEach(function (r) {
        var li = document.createElement("li"), tag = document.createElement("span"), name = document.createElement("b")
        li.style.setProperty("--c", (b.rels[r.rel] || ["#555"])[0])
        tag.className = "rel"; tag.textContent = (b.rels[r.rel] || [0, r.rel])[1]
        name.textContent = r.other.dataset.title; li.appendChild(tag); li.appendChild(document.createTextNode(" ")); li.appendChild(name)
        if (r.hand) li.classList.add("hand")
        ul.appendChild(li)
      })
      list.appendChild(h); list.appendChild(ul)
    })
    var wrap = document.createElement("div"); wrap.className = "nbnote"; wrap.appendChild(copy)
    if (list.children.length) wrap.appendChild(list)
    var fig = document.createElement("figure"); fig.setAttribute("data-zoom-html", ""); fig.setAttribute("data-zoom-outside", ""); fig.appendChild(wrap)
    lb.addEventListener("dv:close", function back() { lb.removeEventListener("dv:close", back); c.focus() })
    lb.dvOpen(fig)
    return true
  }

  // to a sticky on the board: its block shows its cards, the sticky scrolls into view and flashes
  function go(k) {
    var s = document.querySelector('.stickies .sticky[data-k="' + k + '"]'); if (!s) return
    show(s.closest(".stickies").dataset.block, "cards", true)
    s.scrollIntoView({ behavior: "smooth", block: "center" })
    s.classList.remove("newflash"); void s.offsetWidth; s.classList.add("newflash")
    setTimeout(function () { s.classList.remove("newflash") }, 1800)
  }

  // ── what goes out with the answers: strings drawn, in the shape the source takes back, and notes moved ──
  function zoneOf(b) { var z = b.w.closest(".zone"), h = z && z.querySelector("h2"); return h ? h.textContent.replace(/^\s*\d+\s*/, "").trim() : "" }
  // the board's own export is wrapped, not edited, so a board without links keeps the runtime it had, byte for byte
  var answers = window.brainstormAnswers
  if (typeof answers === "function") window.brainstormAnswers = function (all) {
    var extra = corkLines()
    return extra.length ? answers.apply(this, arguments) + "\n" + extra.join("\n") : answers.apply(this, arguments)
  }
  function corkLines() {
    var drew = [], moved = []
    boards.forEach(function (b) {
      handOf(b).forEach(function (e) {
        drew.push("- on " + JSON.stringify(b.cells[e.from].dataset.title) + ": links: [{ to: " + JSON.stringify(b.cells[e.to].dataset.title) + ", rel: " + JSON.stringify(e.rel) + " }]")
      })
      var saved = st.slots[b.block] || {}, cols = R.colsFor(b.n)
      b.cells.forEach(function (c, i) {
        var s = saved[c.dataset.key]
        if (s != null && s !== i) moved.push('- "' + c.dataset.title + '" (in ' + zoneOf(b) + "): row " + (Math.floor(s / cols) + 1) + ", column " + ((s % cols) + 1))
      })
    })
    var out = []
    if (drew.length) { out.push("", X.drew); out.push.apply(out, drew) }
    if (moved.length) { out.push("", X.moved); out.push.apply(out, moved) }
    return out
  }
})();
