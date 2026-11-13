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
;(function (root) {
  "use strict"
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
  function mark(ids) {
    var set = {}; [].concat(ids || []).forEach(function (x) { set[x] = true })
    $$("svg g[id]").forEach(function (g) { var m = NODE.exec(g.getAttribute("id")); if (m) g.classList.toggle("sel", !!set[m[1]]) })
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
  var maps = {}
  function show(v) {
    document.body.classList.toggle("show-now", v === "now"); document.body.classList.toggle("show-change", v === "change")
    $$("[data-show]").forEach(function (b) { b.classList.toggle("on", b.dataset.show === v) })
  }
  function wireMap(sec, local) {
    var id = sec.id, crumbs = $(".crumbs", sec), cur = null, view = {}, off = [], drawn = {}
    function on(t, ev, fn, o) { t.addEventListener(ev, fn, o); off.push(function () { t.removeEventListener(ev, fn, o) }) }
    function lvl(l) { return $('.lvl[data-lvl="' + l + '"]', sec) }
    function fig() { return $(".fig", lvl(cur)) }
    function apply() { var f = fig(), v = view[cur]; if (!f || !v) return; f.style.setProperty("--z", String(v.z)); f.style.setProperty("--x", v.x + "px"); f.style.setProperty("--y", v.y + "px"); moved() }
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
      $$(".lvl", sec).forEach(function (x) { x.hidden = x.dataset.lvl !== l })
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
    // a wide level opens at openScale; held at the floor, it is centred on the system boundary, and
    // fit or a drag shows the rest
    function fitIfWide() {
      var f = fig(), svg = f && $("svg", f), v = view[cur]
      var w = svg && Number(svg.getAttribute("width"))
      if (!f || !w || !f.clientWidth || w <= f.clientWidth) return
      v.z = openScale(w, f.clientWidth); v.x = 0; v.y = 0
      if (v.z === FLOOR) {
        var vis = $$("svg", f).filter(function (s) { return s.getBoundingClientRect().width > 0 })[0] || svg
        var b = $(".cluster rect", vis), cx = w / 2
        if (b) cx = Number(b.getAttribute("x")) + Number(b.getAttribute("width")) / 2
        v.x = Math.min(0, Math.max(f.clientWidth - w * v.z, f.clientWidth / 2 - cx * v.z))
      }
      apply()
    }
    // the ▸ badge on every box that holds a deeper level, in every theme's copy; and which components each level draws
    $$(".lvl", sec).forEach(function (L) {
      var d = drillOf(L.dataset.lvl), here = drawn[L.dataset.lvl] = {}
      $$("svg g[id]", L).forEach(function (g) {
        var m = NODE.exec(g.getAttribute("id")); if (!m) return
        g.setAttribute("tabindex", "0")
        if (names[m[1]]) here[m[1]] = true
        if (!d[m[1]]) return
        var b = document.createElementNS("http://www.w3.org/2000/svg", "g")
        b.setAttribute("class", "drillb"); b.setAttribute("data-drill", m[1])
        b.innerHTML = '<title>open what it holds</title><circle r="11"></circle><text text-anchor="middle" dy="4">▸</text>'
        g.appendChild(b)
      })
    })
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
  // ⧉ copy mermaid: the diagram's generated source
  $$(".copysrc").forEach(function (b) {
    b.addEventListener("click", function () {
      var t = decodeURIComponent(window.escape(window.atob(b.dataset.src)))
      navigator.clipboard.writeText(t).then(function () { cfg.toast("Mermaid copied") }, function () { cfg.toast("The browser blocked the clipboard") })
    })
  })

  return { maps: maps, wireMap: wireMap, mark: mark, nodeOf: nodeOf, reveal: reveal, mainMap: mainMap, show: show, panned: function () { return panning } }
  }
  var api = create
  if (typeof module === "object" && module.exports) module.exports = api
  else { root.NB = root.NB || {}; root.NB.c4 = api }
})(typeof window !== "undefined" ? window : globalThis)
