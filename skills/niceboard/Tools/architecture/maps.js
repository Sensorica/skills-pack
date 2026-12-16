// The navigable C4 maps' runtime, shared by every template that draws a codebase's structure (the Architecture board,
// the CodeExplain board), inlined after shared/panel.js. maps.ts draws one figure per level; this walks them.
//
//   var C = NB.c4({ names, comp, open, toast })
//     names     component id → name: a box is a component only when its id is here
//     comp      component id → { level, parent }: the level a component's own diagram is on
//     open(id)  a box was clicked, or Enter on a focused one: the template opens that component
//     toast(t)  a short message from the map (copy mermaid)
//     onView()  optional: a map moved, zoomed, changed level or went full page (the comment pins re-place on it)
//   C.maps            the page's maps by section id, each { go, start, sec, drawn, pick, center, settle }
//   C.wireMap(sec, local)   wire a map copied elsewhere (the panel's); returns { dispose }
//   C.mark(ids)       ring these components in every diagram; null clears
//   C.reveal(ids, scroll)   walk the first map to the level that draws them, ring them, centre them
//   C.mainMap()       the first map on the page, the context's, which holds every level
//   C.panned()        true from the move that makes a press a pan until its click is spent: a pan is never a pick
//
// Every section[data-map] on the page is wired on creation, Back and Forward walk the levels through the hash
// (#map-<id>/<level>), and ⧉ copies a diagram's generated Mermaid. On a page whose design changes something (#235),
// all · current · change sets what every map shows (body.show-now, body.show-change), kept in step across the maps.
//
// Only what is on screen is in the live page. Each level's drawing is on the page once, in a <template> of the level
// store (maps.ts levelStore), and a map's slot for it is filled from there when the map first shows it; the theme copy
// the page is not showing, and a level the map has left, wait in a fragment until shown again; the copies swap when the
// theme does. Every map holds every level, so copying each level into each map grew the page with the square of the
// level count (22.6 MB and 268 live SVGs, each with its own stylesheet, for a board of 59 components), and every
// filter, level change and full-page toggle restyled all of them.
;(function (root) {
  "use strict"
  // what a box, an arrow, a component or an interface tagged with phase p (its index in the frontmatter's order) and
  // change c is when phase `focus` is picked and the later phases in `on` are shown: off (not there yet, or taken out),
  // plain (there, unmarked: part of the architecture as it stands) or focus (the phase picked changes it). Phase 0 is
  // the base, always shown; picking phase k turns on every phase up to k, so a view includes every earlier phase.
  function stateAt(p, c, focus, on) {
    var shown = p === 0 || !!on[p]
    if (c === "new") return shown ? (p === focus ? "focus" : "plain") : "off"
    if (c === "removed") return p > 0 && shown ? (p === focus ? "focus" : "off") : "plain"
    return p === focus && shown ? "focus" : "plain"
  }
  /** the phases a pick shows: every later phase up to k ("all": every one) */
  function onUpTo(phases, k) { var on = {}; phases.forEach(function (x, i) { if (i && (k === "all" || i <= k)) on[i] = true }); return on }
  function create(cfg) {
  var names = cfg.names, comp = cfg.comp, panning = false
  function moved() { if (cfg.onView) cfg.onView() }
  var $ = function (s, r) { return (r || document).querySelector(s) }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }
  // ── a box in a diagram is its component: Mermaid draws node <id> as <g id="…-flowchart-<id>-<n>"> ──
  var NODE = /-flowchart-([A-Za-z][A-Za-z0-9_]*)-\d+$/
  function nodeOf(el) {
    for (var g = el; g && g.getAttribute; g = g.parentNode) {
      var m = NODE.exec(g.getAttribute("id") || "")
      if (m && names[m[1]]) return m[1]
    }
    return null
  }
  // the ringed components, kept so a level or a theme copy woken later is ringed too
  var ringed = {}
  function ringIn(r) { $$("svg g[id]", r).forEach(function (g) { var m = NODE.exec(g.getAttribute("id")); if (m) g.classList.toggle("sel", !!ringed[m[1]]) }) }
  function mark(ids) {
    ringed = {}; [].concat(ids || []).forEach(function (x) { ringed[x] = true })
    ringIn(document)
  }

  // ── asleep: what is not on screen waits outside the page, out of its styles and its layout ──
  // a level's drawing is on the page once, in the level store (maps.ts levelStore): a map's slot is filled from it the
  // first time the map shows that level, under ids of its own; a slot or a theme copy put to sleep keeps its nodes in a
  // fragment of this same document, so waking it again is a move, not a parse
  var store = {}, copies = 0
  function srcOf(l) {
    if (store[l] !== undefined) return store[l]
    var t = $$("template.lvlsrc").filter(function (x) { return x.dataset.of === l })[0]
    if (!t) return (store[l] = null)
    var html = t.innerHTML, n = /data-fig="(\d+)"/.exec(html)
    return (store[l] = { tpl: t, html: html, prefix: n ? "bsvg-" + n[1] + "-" : null })
  }
  // a slot of the panel's map (local) also takes the panel's figure anchors, pnb-, as the rest of the panel's copy does
  // (architecture.js open), or its figure would carry the page's own nb-f<n>
  function fill(L, local) {
    if (L.firstChild || L.__nap) return false
    var s = srcOf(L.dataset.lvl); if (!s) return false
    var t = document.createElement("template"), n = ++copies
    var html = s.prefix ? s.html.split(s.prefix).join("bsvg-c" + n + "-").replace(/data-fig="\d+"/, 'data-fig="c' + n + '"') : s.html
    t.innerHTML = local ? html.split('id="nb-').join('id="pnb-') : html
    L.appendChild(document.importNode(t.content, true))
    return true
  }
  function sleep(el) {
    if (el.__nap || !el.firstChild) return
    var f = document.createDocumentFragment()
    while (el.firstChild) f.appendChild(el.firstChild)
    el.__nap = f
  }
  function wake(el) { var f = el.__nap; if (!f) return false; el.__nap = null; el.appendChild(f); return true }
  // what a level draws, read without waking or filling it
  function inner(L) { if (L.__nap) return L.__nap; if (L.firstChild) return L; var s = srcOf(L.dataset.lvl); return s ? s.tpl.content : L }
  // ── phases (frontmatter phases:, maps.ts phaseBar): the architecture as it stands after a phase, or with layers off ──
  // focus: the phase picked, whose own changes stay marked (null: none); on: the later phases whose layer is shown.
  // all phases (no focus, every layer on) touches nothing, so the page draws as it does without phases.
  var bar0 = $(".phbar[data-phases]"), PH = bar0 ? JSON.parse(bar0.dataset.phases) : []
  var phase = { focus: null, on: {} }
  PH.forEach(function (x, i) { if (i) phase.on[i] = true })
  function phaseActive() { return phase.focus !== null || PH.some(function (x, i) { return i && !phase.on[i] }) }
  function phaseState(p, c) { return stateAt(p, c, phase.focus, phase.on) }
  function phaseIn(r) {
    if (!PH.length) return
    var act = phaseActive()
    $$("[data-ph]", r).forEach(function (el) {
      if (el.dataset.ch === undefined) { var m = /\bch_\w+/.exec(el.getAttribute("class") || ""); el.dataset.ch = m ? m[0] : "" }
      var st = act ? phaseState(Number(el.dataset.ph), el.dataset.pc) : ""
      el.classList.toggle("ph-off", st === "off"); el.classList.toggle("ph-plain", st === "plain"); el.classList.toggle("ph-focus", st === "focus")
      // plain drops the change's marks: the box is part of the architecture as it stands by then
      if (el.dataset.ch) el.classList.toggle(el.dataset.ch, st !== "plain")
    })
  }
  function paintPhase() {
    $$(".phbar").forEach(function (b) {
      $$("[data-phase]", b).forEach(function (x) { var v = x.dataset.phase, on = v === "all" ? !phaseActive() : Number(v) === phase.focus; x.classList.toggle("on", on); x.setAttribute("aria-pressed", String(on)) })
      $$("[data-phon]", b).forEach(function (x) { x.checked = !!phase.on[Number(x.dataset.phon)] })
    })
  }
  function setPhase(focus, on) {
    phase = { focus: focus, on: on }
    phaseIn(document); paintPhase()
    document.dispatchEvent(new CustomEvent("nb:phase", { detail: { phases: PH, focus: focus, on: on, active: phaseActive() } }))
    moved()
  }
  // a phase's name shows everything up to it; all phases, the design whole; a layer's box toggles that layer alone
  function pickPhase(v) { if (v === "all") return setPhase(null, onUpTo(PH, "all")); var k = Number(v); setPhase(k, onUpTo(PH, k)) }
  if (PH.length) {
    document.addEventListener("click", function (e) { var b = e.target.closest && e.target.closest(".phbar [data-phase]"); if (b) pickPhase(b.dataset.phase) })
    document.addEventListener("change", function (e) {
      var c = e.target.closest && e.target.closest(".phbar [data-phon]"); if (!c) return
      var on = {}; Object.keys(phase.on).forEach(function (k) { on[k] = phase.on[k] }); on[Number(c.dataset.phon)] = c.checked
      Object.keys(on).forEach(function (k) { if (!on[k]) delete on[k] })
      setPhase(phase.focus !== null && on[phase.focus] === undefined && phase.focus !== 0 ? null : phase.focus, on)
    })
  }

  // the theme copy on screen awake, the other asleep (Board.ts draws each figure light and dark)
  function themeIn(L) {
    var dark = document.documentElement.classList.contains("dark"), woke = false
    $$(".fig > .m-light, .fig > .m-dark", L).forEach(function (h) { if (h.classList.contains("m-dark") === dark) woke = wake(h) || woke; else sleep(h) })
    return woke
  }

  // the level of a component's own diagram: a system on the context, a container with its siblings, a component with its own
  function homeOf(id) { var c = comp[id]; if (!c) return ""; return c.level === "system" ? "context" : (c.level === "container" ? "containers-" : "components-") + c.parent }
  // the first map is the context's, which holds every level: that is the map the panel's links and ⊙ walk
  function mainMap() { var s = $("section[data-map]"); return s && maps[s.id] }
  // walks the map to the level that draws these components (the one it is on when it draws them all), rings
  // them, brings the drawing to the middle of the figure and, when asked, scrolls the map into view; returns
  // the level it settled on, or null when no diagram draws them
  function reveal(ids, scroll) {
    var m = mainMap(); if (!m) return null
    var l = m.pick(ids)
    if (!l) return null
    m.go(l, true); mark(ids); m.center(ids)
    if (scroll && m.sec.scrollIntoView) m.sec.scrollIntoView({ block: "start", behavior: "smooth" })
    return l
  }
  // a map opens at the larger of its fit and a floor that keeps 16px node text at 14px or more (pm#82);
  // a map narrower than its column keeps its natural size
  var FLOOR = 0.875
  function openScale(svgW, figW) { return svgW <= figW ? 1 : Math.max(FLOOR, figW / svgW) }
  window.ArchMap = { openScale: openScale, FLOOR: FLOOR }

  // ── a map: one level shown, walked in place (pm#72) ──
  // a click inside a figure never reaches the viewer's own handler: it opens a box's spec or does nothing;
  // a double-click or a ▸ badge opens the level a box holds; the breadcrumb and Backspace walk back up;
  // drag pans, +, − and fit zoom (and the wheel once the figure has focus); each level has a hash for Back
  // the same wiring serves the page's maps and the one in the panel: a local map keeps out of the hash and
  // the registry, has no full-page mode, and hands back what undoes its window and document listeners
  var maps = {}, rethemes = []
  // the page's theme (shared/page.js toggles html.dark): every shown level swaps its awake copy
  if (root.MutationObserver) new root.MutationObserver(function () { rethemes.forEach(function (f) { f() }) }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  function show(v) {
    document.body.classList.toggle("show-now", v === "now"); document.body.classList.toggle("show-change", v === "change")
    $$("[data-show]").forEach(function (b) { b.classList.toggle("on", b.dataset.show === v) })
  }
  function wireMap(sec, local) {
    var id = sec.id, crumbs = $(".crumbs", sec), cur = null, view = {}, off = [], drawn = {}
    function on(t, ev, fn, o) { t.addEventListener(ev, fn, o); off.push(function () { t.removeEventListener(ev, fn, o) }) }
    function lvl(l) { return $('.lvl[data-lvl="' + l + '"]', sec) }
    // a slot for every level of the store the map does not carry yet, in the store's order, hidden and empty
    $$("template.lvlsrc").forEach(function (t) {
      if (lvl(t.dataset.of)) return
      var L = document.createElement("div"); L.className = "lvl"; L.hidden = true
      ;["lvl", "title", "parent", "drill"].forEach(function (k) { L.dataset[k] = t.dataset[k] })
      sec.appendChild(L)
    })
    function fig() { return $(".fig", lvl(cur)) }
    function apply() { var f = fig(), v = view[cur]; if (!f || !v) return; f.style.setProperty("--z", String(v.z)); f.style.setProperty("--x", v.x + "px"); f.style.setProperty("--y", v.y + "px"); paintMini(); moved() }
    function chain(l) { var out = []; for (var x = l; x && lvl(x); x = lvl(x).dataset.parent) out.unshift(x); return out }
    function paintCrumbs() {
      crumbs.innerHTML = chain(cur).map(function (l, i, a) { var t = esc(lvl(l).dataset.title); return i === a.length - 1 ? '<span class="here">' + t + "</span>" : '<button type="button" class="crumb" data-go="' + esc(l) + '">' + t + "</button>" }).join('<span class="sep">›</span>')
    }
    // a badge sits on its box's top right corner; a hidden level has no geometry, so each level is placed as it is first shown
    function placeBadges(L) {
      $$(".drillb", L).forEach(function (b) {
        var g = b.parentNode, box = null
        g.removeChild(b)
        try { box = g.getBBox() } catch (e) {}
        g.appendChild(b)
        if (box && box.width) b.setAttribute("transform", "translate(" + (box.x + box.width - 4) + "," + (box.y + 4) + ")")
      })
    }
    function go(l, push) {
      if (!lvl(l) || l === cur) return
      rouse(lvl(l))
      $$(".lvl", sec).forEach(function (x) { x.hidden = x.dataset.lvl !== l; if (x.hidden) sleep(x) })
      cur = l; view[l] = view[l] || { z: 1, x: 0, y: 0 }; apply(); paintCrumbs()
      settle(); moved()
      if (push && !local) history.pushState(null, "", "#" + id + "/" + l)
    }
    // a level opens fitted to the column when its drawing is wider, at its natural size otherwise, and its badges
    // are placed: both need a laid-out figure, so a level shown while hidden is settled when it is next shown
    var settled = {}
    function settle() {
      var f = fig()
      if (!f || !f.clientWidth || settled[cur]) return
      settled[cur] = true
      placeBadges(lvl(cur)); fitIfWide()
    }
    function drillOf(l) { try { return JSON.parse(lvl(l).dataset.drill || "{}") } catch (e) { return {} } }
    function zoom(f, cx, cy) {
      var v = view[cur], z = Math.max(0.3, Math.min(3, v.z * f))
      if (cx !== undefined) { v.x = cx - (cx - v.x) * z / v.z; v.y = cy - (cy - v.y) * z / v.z }
      v.z = z; apply()
    }
    function fit() {
      var f = fig(), svg = f && $("svg", f), v = view[cur]
      if (!svg || !f.clientWidth) { v.z = 1; v.x = 0; v.y = 0; return apply() }
      var w = Number(svg.getAttribute("width")) || svg.getBoundingClientRect().width / v.z
      v.z = Math.min(1.5, f.clientWidth / w); v.x = 0; v.y = 0; apply()
    }
    // a wide level opens at openScale; held at the floor, it opens on the view that holds the most of the drawing whole
    // (focusOf), placed so that no box the frame could show whole is cut by its edge, or on the boundary's middle when
    // no box can be measured; the minimap in the map's head shows where that view sits in the whole drawing, and fit or
    // a drag shows the rest. Pinned to the drawing's top left, the R&O Context map (4929 × 2521) opened on a strip of
    // arrow labels with no box in sight, 2026-11-20; centred on its boxes, the ND Context map opened with a box cut in
    // half at the frame's left edge, 2026-11-20.
    function fitIfWide() {
      var f = fig(), svg = f && $("svg", f), v = view[cur]
      var w = svg && Number(svg.getAttribute("width"))
      if (!f || !w || !f.clientWidth || w <= f.clientWidth) return paintMini()
      v.z = openScale(w, f.clientWidth); v.x = 0; v.y = 0
      if (v.z === FLOOR) {
        var g = geo(), h = g ? g.h : Number(svg.getAttribute("height")) || 0, at = g ? focusOf(g, f.clientWidth / v.z, (f.clientHeight || 0) / v.z) : null
        if (at) {
          v.x = Math.min(0, Math.max(f.clientWidth - w * v.z, -at.x * v.z))
          if (f.clientHeight && h * v.z > f.clientHeight) v.y = Math.min(0, Math.max(f.clientHeight - h * v.z, -at.y * v.z))
        } else {
          var b = $(".cluster rect", visSvg() || svg), cx = b ? Number(b.getAttribute("x")) + Number(b.getAttribute("width")) / 2 : w / 2
          v.x = Math.min(0, Math.max(f.clientWidth - w * v.z, f.clientWidth / 2 - cx * v.z))
        }
      }
      apply()
    }
    function visSvg() { var f = fig(); return f ? $$("svg", f).filter(function (s) { return s.getBoundingClientRect().width > 0 })[0] || null : null }
    // the level's boxes in drawing units (the svg's own width), read once from the copy on screen: each box's
    // rectangle, the boundary's, and the hub; null where nothing is laid out (a page with no diagrams, a test engine)
    var geos = {}
    function geo() {
      if (geos[cur] !== undefined) return geos[cur]
      var svg = visSvg(), w = svg && Number(svg.getAttribute("width")), sr = svg && svg.getBoundingClientRect()
      if (!svg || !w || !sr.width) return null
      var k = w / sr.width, box = function (el) { var r = el.getBoundingClientRect(); return { x: (r.left - sr.left) * k, y: (r.top - sr.top) * k, w: r.width * k, h: r.height * k } }
      var nodes = {}, deg = {}, links = []
      $$("g.node[id]", svg).forEach(function (g) { var m = NODE.exec(g.getAttribute("id")); if (m && !nodes[m[1]]) { nodes[m[1]] = box(g); deg[m[1]] = 0 } })
      // an arrow's data-id is L_<from>_<to>_<n>; ids may hold underscores, so both ends are matched against the boxes
      $$("[data-id^='L_']", svg).forEach(function (p) {
        var s = p.getAttribute("data-id").replace(/^L_/, "").replace(/_\d+$/, "")
        Object.keys(nodes).some(function (a) { var t = s.slice(a.length + 1); if (s.indexOf(a + "_") === 0 && nodes[t]) { deg[a]++; deg[t]++; links.push([a, t]); return true } return false })
      })
      var bnd = $(".cluster", svg), B = bnd ? box(bnd) : null, inB = function (n) { var cx = n.x + n.w / 2, cy = n.y + n.h / 2; return cx >= B.x && cx <= B.x + B.w && cy >= B.y && cy <= B.y + B.h }
      var ids = Object.keys(nodes), pool = B ? ids.filter(function (i) { return inB(nodes[i]) }) : ids
      if (!pool.length) pool = ids
      var hub = pool.sort(function (a, b) { return deg[b] - deg[a] })[0]
      return (geos[cur] = { w: w, h: Number(svg.getAttribute("height")) || sr.height * k, nodes: nodes, deg: deg, links: links, pool: pool, hub: hub ? nodes[hub] : null, hubId: hub || null, bnd: B })
    }
    // where the first view opens: the view (vw × vh drawing units) that holds the most of the map whole, slid over the
    // drawing in eighths of itself. A box wholly inside counts once plus half its arrows; a box the frame's edge cuts
    // takes half of that away, so the view shows whole boxes and what joins them. A view with none of the boundary's
    // boxes in it never wins. Returns the view's top left corner, in drawing units.
    function focusOf(g, vw, vh) {
      if (!g.pool.length) return null
      vh = vh || g.h
      var ids = Object.keys(g.nodes), inPool = {}, best = null, top = -Infinity
      g.pool.forEach(function (i) { inPool[i] = true })
      var sx = Math.max(1, vw / 8), sy = Math.max(1, vh / 8), mx = Math.max(0, g.w - vw), my = Math.max(0, g.h - vh)
      for (var y = 0; y <= my + 1e-6; y += sy) for (var x = 0; x <= mx + 1e-6; x += sx) {
        var sc = 0, any = false
        ids.forEach(function (i) {
          var n = g.nodes[i], wt = 1 + g.deg[i] / 2
          var inside = n.x >= x && n.y >= y && n.x + n.w <= x + vw && n.y + n.h <= y + vh
          var touch = n.x < x + vw && n.x + n.w > x && n.y < y + vh && n.y + n.h > y
          if (inside) { sc += wt; if (inPool[i]) any = true } else if (touch) sc -= wt / 2
        })
        if (any && sc > top) { top = sc; best = { x: x, y: y } }
        if (x >= mx) break
      }
      if (!best) return null
      // then placed: the boxes it holds whole stay whole, and among the places that keep them so, the one that cuts
      // the fewest boxes at the frame's edge, then holds the most whole, then sits nearest their middle. The candidates
      // are their middle and every place where the frame's edge just clears a box or just takes it in
      var S = ids.filter(function (i) { var n = g.nodes[i]; return n.x >= best.x && n.y >= best.y && n.x + n.w <= best.x + vw && n.y + n.h <= best.y + vh })
      var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      S.forEach(function (i) { var n = g.nodes[i]; x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + n.w); y1 = Math.max(y1, n.y + n.h) })
      var M = 8
      function axis(a0, a1, span, total, p, s) {
        var lo = Math.max(0, a1 - span), hi = Math.min(a0, Math.max(0, total - span))
        if (lo > hi) lo = hi = Math.max(0, Math.min(total - span, (a0 + a1) / 2 - span / 2))
        var clamp = function (t) { return Math.min(hi, Math.max(lo, t)) }, mid = clamp((a0 + a1) / 2 - span / 2), out = [mid]
        ids.forEach(function (i) { var n = g.nodes[i], q = n[p], e = n[s]; out.push(clamp(q - M), clamp(q + e + M - span), clamp(q + e + 1), clamp(q - span - 1)) })
        return { mid: mid, at: out }
      }
      var X = axis(x0, x1, vw, g.w, "x", "w"), Y = axis(y0, y1, vh, g.h, "y", "h"), pick = null
      X.at.forEach(function (x) {
        Y.at.forEach(function (y) {
          var cut = 0, whole = 0
          ids.forEach(function (i) {
            var n = g.nodes[i]
            if (n.x >= x && n.y >= y && n.x + n.w <= x + vw && n.y + n.h <= y + vh) whole++
            else if (n.x < x + vw && n.x + n.w > x && n.y < y + vh && n.y + n.h > y) cut++
          })
          var d = Math.abs(x - X.mid) + Math.abs(y - Y.mid)
          if (!pick || cut < pick.cut || (cut === pick.cut && (whole > pick.whole || (whole === pick.whole && d < pick.d)))) pick = { x: x, y: y, cut: cut, whole: whole, d: d }
        })
      })
      return { x: pick.x, y: pick.y }
    }
    // ── the minimap: the whole level in the map's head, its boxes, the hub filled, and a frame where the view is;
    // shown only while the view leaves part of the drawing out; a press on it centres the view there. It sits in the
    // head, beside the breadcrumb, and never over the figure: in the figure's corner it hid the ND Context map's
    // left box and its words at 1280, 2026-11-20 ──
    function paintMini() {
      var f = fig(), head = $(".maphead", sec); if (!f || !head) return
      // one minimap per level, each in the head; only the shown level's can show
      $$(".minimap", head).forEach(function (m) { if (m.dataset.lvl !== cur) m.hidden = true })
      var mm = $('.minimap[data-lvl="' + cur + '"]', head), g = geo(), v = view[cur]
      var out = g && v && f.clientWidth && (g.w * v.z > f.clientWidth + 1 || g.h * v.z > (f.clientHeight || 0) + 1)
      if (!out) { if (mm) mm.hidden = true; return }
      if (!mm) {
        mm = document.createElement("div"); mm.className = "minimap"; mm.dataset.lvl = cur; mm.title = "the whole map: press to look there"
        mm.setAttribute("role", "button"); mm.setAttribute("aria-label", "whole map: press to look there"); mm.tabIndex = 0
        var NS = "http://www.w3.org/2000/svg", s = document.createElementNS(NS, "svg")
        s.setAttribute("viewBox", "0 0 " + g.w + " " + g.h); s.setAttribute("preserveAspectRatio", "xMidYMid meet")
        var r = function (b, c) { var e = document.createElementNS(NS, "rect"); e.setAttribute("x", b.x); e.setAttribute("y", b.y); e.setAttribute("width", b.w); e.setAttribute("height", b.h); e.setAttribute("class", c); s.appendChild(e); return e }
        if (g.bnd) r(g.bnd, "mm-b")
        // what joins the boxes, centre to centre, under them: the minimap shows the map's shape, not only its parts
        g.links.forEach(function (l) {
          var p = g.nodes[l[0]], q = g.nodes[l[1]], e = document.createElementNS(NS, "line")
          e.setAttribute("x1", p.x + p.w / 2); e.setAttribute("y1", p.y + p.h / 2); e.setAttribute("x2", q.x + q.w / 2); e.setAttribute("y2", q.y + q.h / 2)
          e.setAttribute("class", "mm-l"); s.appendChild(e)
        })
        Object.keys(g.nodes).forEach(function (i) { r(g.nodes[i], i === g.hubId ? "mm-n mm-hub" : "mm-n") })
        r({ x: 0, y: 0, w: 1, h: 1 }, "mm-v")
        var cap = document.createElement("span"); cap.className = "mm-cap"; cap.textContent = "whole map"
        mm.appendChild(cap); mm.appendChild(s)
        mm.addEventListener("pointerdown", function (e) { e.stopPropagation() })
        // centre the view on a point of the drawing, in drawing units
        var lookAt = function (px, py) {
          var fv = fig(), vv = view[cur]; if (!fv) return
          vv.x = Math.min(0, Math.max(fv.clientWidth - g.w * vv.z, fv.clientWidth / 2 - px * vv.z))
          vv.y = Math.min(0, Math.max((fv.clientHeight || 0) - g.h * vv.z, (fv.clientHeight || 0) / 2 - py * vv.z))
          apply()
        }
        mm.addEventListener("click", function (e) {
          e.stopPropagation(); e.preventDefault()
          var q = s.getBoundingClientRect(), u = Math.max(g.w / q.width, g.h / q.height)
          lookAt((e.clientX - q.left - (q.width - g.w / u) / 2) * u, (e.clientY - q.top - (q.height - g.h / u) / 2) * u)
        })
        // from the keyboard, Enter or Space looks at the filled box, the busiest one, or at the drawing's middle
        mm.addEventListener("keydown", function (e) {
          if (e.key !== "Enter" && e.key !== " ") return
          e.stopPropagation(); e.preventDefault()
          var hub = g.hubId && g.nodes[g.hubId]
          lookAt(hub ? hub.x + hub.w / 2 : g.w / 2, hub ? hub.y + hub.h / 2 : g.h / 2)
        })
        var crumbs0 = $(".crumbs", head)
        head.insertBefore(mm, crumbs0 ? crumbs0.nextSibling : head.firstChild)
      }
      mm.hidden = false
      var fr = $(".mm-v", mm)
      fr.setAttribute("x", -v.x / v.z); fr.setAttribute("y", -v.y / v.z)
      fr.setAttribute("width", f.clientWidth / v.z); fr.setAttribute("height", (f.clientHeight || 0) / v.z)
    }
    // which components each level draws, read from the level whether it is awake or asleep
    $$(".lvl", sec).forEach(function (L) {
      var here = drawn[L.dataset.lvl] = {}
      $$("svg g[id]", inner(L)).forEach(function (g) { var m = NODE.exec(g.getAttribute("id")); if (m && names[m[1]]) here[m[1]] = true })
    })
    // the ▸ badge on every box that holds a deeper level, in each theme copy as it is first woken
    function decorate(L) {
      var d = drillOf(L.dataset.lvl)
      $$("svg:not([data-dec])", L).forEach(function (svg) {
        svg.setAttribute("data-dec", "")
        $$("g[id]", svg).forEach(function (g) {
          var m = NODE.exec(g.getAttribute("id")); if (!m) return
          g.setAttribute("tabindex", "0")
          if (!d[m[1]]) return
          var b = document.createElementNS("http://www.w3.org/2000/svg", "g")
          b.setAttribute("class", "drillb"); b.setAttribute("data-drill", m[1])
          b.innerHTML = '<title>open what it holds</title><circle r="11"></circle><text text-anchor="middle" dy="4">▸</text>'
          g.appendChild(b)
        })
      })
    }
    // a level shown: awake, its theme copy chosen, badged and ringed; a level left goes back to sleep
    function rouse(L) { wake(L) || fill(L, local); themeIn(L); decorate(L); ringIn(L); phaseIn(L) }
    // the theme changed: the shown level swaps its copies, and the newly woken one has its badges placed
    function retheme() { if (!cur) return; var L = lvl(cur); if (!themeIn(L)) return; decorate(L); ringIn(L); phaseIn(L); if (settled[cur]) placeBadges(L) }
    sec.addEventListener("click", function (e) {
      var sh = e.target.closest && e.target.closest("[data-show]")
      if (sh) { show(sh.dataset.show); return }
      var go2 = e.target.closest && e.target.closest("[data-go]")
      if (go2) { go(go2.dataset.go, true); return }
      var zb = e.target.closest && e.target.closest("[data-z]")
      if (zb) { if (zb.dataset.z === "in") zoom(1.25); else if (zb.dataset.z === "out") zoom(0.8); else fit(); return }
      if (!e.target.closest || !e.target.closest(".fig")) return
      e.stopPropagation()
      if (dragged) { dragged = false; panning = false; return }
      var badge = e.target.closest(".drillb")
      if (badge) { go(drillOf(cur)[badge.dataset.drill], true); return }
      var n = nodeOf(e.target)
      if (n) cfg.open(n)
    }, true)
    sec.addEventListener("dblclick", function (e) {
      var n = e.target.closest && e.target.closest(".fig") && nodeOf(e.target)
      if (n && drillOf(cur)[n]) { e.preventDefault(); go(drillOf(cur)[n], true) }
    })
    var drag = null, dragged = false
    sec.addEventListener("pointerdown", function (e) {
      var f = e.target.closest && e.target.closest(".fig"); if (!f || e.button !== 0) return
      drag = { x: e.clientX, y: e.clientY, vx: view[cur].x, vy: view[cur].y }
      // a drag pans the map and never selects text, even once the pointer leaves the figure
      document.body.classList.add("map-dragging")
    })
    on(window, "pointermove", function (e) {
      if (!drag) return
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y
      if (!dragged && Math.abs(dx) + Math.abs(dy) < 5) return
      dragged = true; panning = true; view[cur].x = drag.vx + dx; view[cur].y = drag.vy + dy; apply()
    })
    function endDrag() { drag = null; document.body.classList.remove("map-dragging"); setTimeout(function () { dragged = false; panning = false }, 0) }
    // a cancelled pointer or a window losing focus mid-drag ends the drag too, or the page would stay unselectable
    on(window, "pointerup", endDrag); on(window, "pointercancel", endDrag); on(window, "blur", endDrag)
    sec.addEventListener("wheel", function (e) {
      var f = e.target.closest && e.target.closest(".fig")
      if (!f || (document.activeElement !== f && !f.contains(document.activeElement) && !e.ctrlKey)) return
      e.preventDefault(); var r = f.getBoundingClientRect(); zoom(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top)
    }, { passive: false })
    sec.addEventListener("keydown", function (e) {
      if (!e.target.closest || !e.target.closest(".fig")) return
      var k = e.key, v = view[cur], n = nodeOf(e.target)
      // Enter opens a focused box's spec; it never reaches the old viewer's handler on the figure
      if (k === "Enter") { e.preventDefault(); e.stopPropagation(); if (n) cfg.open(n); return }
      if (k === "Backspace") { e.preventDefault(); var up = lvl(cur).dataset.parent; if (up && lvl(up)) go(up, true); return }
      if (k === "+" || k === "=") zoom(1.25)
      else if (k === "-") zoom(0.8)
      else if (k === "0") fit()
      else if (k === "ArrowLeft") { v.x += 40; apply() } else if (k === "ArrowRight") { v.x -= 40; apply() }
      else if (k === "ArrowUp") { v.y += 40; apply() } else if (k === "ArrowDown") { v.y -= 40; apply() }
      else return
      e.preventDefault()
    }, true)
    // ⤢ puts this same map full page (pm#78): the same SVG, clicks, levels, colours and legend, no copy
    var z = $("[data-zoomer]", sec)
    if (local && z) { z.parentNode.removeChild(z); z = null }
    function full(on) {
      sec.classList.toggle("full", on); document.body.classList.toggle("map-full", on)
      if (z) { z.textContent = on ? "✕" : "⤢"; z.title = on ? "leave full page (Esc)" : "open full page" }
      var v = view[cur]; if (v) { v.z = 1; v.x = 0; v.y = 0; apply() }
      fitIfWide(); var f = fig(); if (f && f.focus) f.focus()
      moved()
    }
    if (z) z.addEventListener("click", function (e) { e.stopPropagation(); full(!sec.classList.contains("full")) })
    // Esc closes the panel first (shared/panel.js), and only then leaves full page
    on(document, "keydown", function (e) {
      if (e.key !== "Escape" || !sec.classList.contains("full")) return
      if (!document.getElementById("panel").hidden) return
      e.preventDefault(); full(false)
    }, true)
    // the level to walk to for these components: the one it is on when it draws them all, else the one that draws
    // most of them, a component's own level counting a little more than a level that shows it as a neighbour
    function pick(ids) {
      var levels = Object.keys(drawn)
      if (cur && ids.every(function (x) { return drawn[cur][x] })) return cur
      var best = null, top = 0
      levels.forEach(function (l) {
        var s = ids.reduce(function (n, x) { return n + (drawn[l][x] ? 1 : 0) + (drawn[l][x] && homeOf(x) === l ? 0.5 : 0) }, 0)
        if (s > top) { top = s; best = l }
      })
      return best
    }
    // the first ringed box of the level shown, brought to the middle of the figure
    function center(ids) {
      var f = fig(); if (!f) return
      var g = $$("svg g.sel", f).filter(function (x) { var m = NODE.exec(x.getAttribute("id")); return m && ids.indexOf(m[1]) >= 0 && x.getBoundingClientRect().width > 0 })[0]
      if (!g) return
      var r = g.getBoundingClientRect(), fr = f.getBoundingClientRect(), v = view[cur]
      v.x += fr.left + fr.width / 2 - (r.left + r.width / 2); v.y += fr.top + fr.height / 2 - (r.top + r.height / 2); apply()
    }
    go(sec.dataset.start, false)
    // a map copied into the panel shows what the page's maps show
    var on1 = $$("[data-show].on").filter(function (b) { return !sec.contains(b) })[0]
    if (on1) $$("[data-show]", sec).forEach(function (b) { b.classList.toggle("on", b.dataset.show === on1.dataset.show) })
    if (!local) maps[id] = { go: go, start: sec.dataset.start, sec: sec, drawn: drawn, pick: pick, center: center, settle: settle }
    rethemes.push(retheme)
    // a map copied into the panel shows the phase the page shows
    if (local && PH.length) paintPhase()
    off.push(function () { rethemes = rethemes.filter(function (f) { return f !== retheme }) })
    return { dispose: function () { off.forEach(function (f) { f() }); off = [] } }
  }
  $$("section[data-map]").forEach(function (sec) { wireMap(sec, false) })
  // Back and Forward walk the levels: the hash names the map and the level
  // a hash that names no level of a map sends that map back to the level it starts on
  function fromHash() {
    var m = /^#(map-[^/]+)\/(.+)$/.exec(location.hash)
    Object.keys(maps).forEach(function (id) { maps[id].go(m && m[1] === id ? m[2] : maps[id].start, false) })
  }
  addEventListener("popstate", fromHash)
  fromHash()
  // ⧉ copy mermaid: the diagram's generated source; delegated, since a level asleep at load has its button woken later
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".copysrc"); if (!b) return
    var t = decodeURIComponent(window.escape(window.atob(b.dataset.src)))
    navigator.clipboard.writeText(t).then(function () { cfg.toast("Mermaid copied") }, function () { cfg.toast("The browser blocked the clipboard") })
  })

  return { maps: maps, wireMap: wireMap, mark: mark, nodeOf: nodeOf, reveal: reveal, mainMap: mainMap, show: show, panned: function () { return panning }, phase: function () { return { phases: PH, focus: phase.focus, on: phase.on, active: phaseActive() } }, pickPhase: pickPhase }
  }
  var api = create
  api.stateAt = stateAt; api.onUpTo = onUpTo
  if (typeof module === "object" && module.exports) module.exports = api
  else { root.NB = root.NB || {}; root.NB.c4 = api }
})(typeof window !== "undefined" ? window : globalThis)
