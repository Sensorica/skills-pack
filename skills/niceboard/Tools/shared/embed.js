// shared/embed.js: the first script of a board framed inside a design-system site (shared/embed.ts, `--embed`).
// Inlined at the end of <head>, before every script of the page, with window.NB_EMBED_SINK set to the markup the build cut.
//
// The host owns three things the board would otherwise do itself, and this script hands them over without touching
// the board's runtimes, which stay byte for byte what every other board ships:
//   the theme     `data-theme` on <html>, written by the host (a same-origin parent), or `?theme=light|dark` in the
//                 address as the first value; html.dark, color-scheme and every listener of NB.themeSwitch follow it at
//                 once. No switch is drawn and no choice is kept.
//   the comments  NB.pins.create gives an instance that does nothing; NB_PINS_OFF tells every template that asks.
//   the threads   NB.threads.create gives the real instance with mount and open doing nothing.
// The runtimes still look up what the build cut: an id the page no longer has is answered with the cut element,
// detached, and an item asked for a part the build cut from it gets a detached one, so nothing they write is seen.
;(function (root) {
  "use strict"
  var d = root.document, h = d.documentElement
  root.NB_EMBED = true
  root.NB_PINS_OFF = true
  h.setAttribute("data-embed", "")

  // ── the theme ──
  try {
    var q = new URLSearchParams(root.location.search).get("theme")
    if ((q === "light" || q === "dark") && !h.getAttribute("data-theme")) h.setAttribute("data-theme", q)
  } catch (e) {}
  function isDark() {
    // rgb(…) in a browser; a hex value where an engine keeps the authored form
    var bg = String(root.getComputedStyle(d.body).backgroundColor || ""), x = /^#([0-9a-f]{3}|[0-9a-f]{6})/i.exec(bg)
    var c = x ? (x[1].length === 3 ? x[1].replace(/./g, "$&$&") : x[1]).match(/../g).map(function (v) { return parseInt(v, 16) }) : bg.match(/\d+(\.\d+)?/g) || [255, 255, 255]
    return (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) < 128
  }
  var listeners = []
  function paint() {
    if (!d.body) return
    var k = isDark()
    h.classList.toggle("dark", k)
    h.style.colorScheme = k ? "dark" : "light"
    listeners.forEach(function (f) { try { f(k) } catch (e) {} })
  }
  if (root.MutationObserver) new root.MutationObserver(paint).observe(h, { attributes: true, attributeFilter: ["data-theme"] })
  // a same-origin host that keeps its theme as a class on its own <html> (`html.dark`, as the R&O design system does)
  // and does not write data-theme on the board is followed too, at once and on every later change; a host that writes
  // data-theme itself, or an address with ?theme=, keeps the say
  try {
    var ph = root.parent !== root && root.parent.document && root.parent.document.documentElement
    if (ph && !h.getAttribute("data-theme")) {
      var follow = function () {
        if (h.hasAttribute("data-theme") && h.getAttribute("data-host-theme") !== h.getAttribute("data-theme")) return
        var t = ph.getAttribute("data-theme") || (ph.classList.contains("dark") ? "dark" : "light")
        h.setAttribute("data-host-theme", t)
        h.setAttribute("data-theme", t)
      }
      follow()
      if (root.MutationObserver) new root.MutationObserver(follow).observe(ph, { attributes: true, attributeFilter: ["class", "data-theme"] })
    }
  } catch (e) {}
  if (root.matchMedia) root.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paint)
  d.addEventListener("DOMContentLoaded", paint)
  // NB.themeSwitch(anchor, onChange): the board's listener hears the host's theme; no button
  function themeSwitch(anchor, onChange) { if (onChange) listeners.push(onChange); paint(); return null }

  // ── links that leave the page open in a new tab ──
  // the build marks the page's own (embed.ts leavesPage); a link a runtime writes later (the spec panel's Links, its
  // GitHub code links) is marked as it is followed, so no site that refuses to be framed loads inside the host
  function leaves(a) {
    var raw = (a.getAttribute("href") || a.getAttribute("xlink:href") || "").trim()
    if (!raw || raw.charAt(0) === "#" || /^javascript:/i.test(raw) || a.hasAttribute("target")) return false
    try {
      var u = new URL(raw, root.location.href), here = root.location
      return !(u.origin === here.origin && u.pathname === here.pathname && u.search === here.search && u.hash)
    } catch (e) { return true }
  }
  function mark(e) {
    var a = e.target && e.target.closest && e.target.closest("a")
    if (a && leaves(a)) { a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener") }
  }
  d.addEventListener("click", mark, true)
  d.addEventListener("auxclick", mark, true)
  d.addEventListener("keydown", function (e) { if (e.key === "Enter") mark(e) }, true)

  // ── NB, as each shared module fills it ──
  function inertPins() {
    var no = function () {}, none = function () { return false }
    return {
      start: no, draw: no, place: no, items: function () { return [] }, exportLines: function () { return { lines: [], skipped: 0 } }, line: function () { return "" }, key: function () { return "" },
      isTaken: none, markText: function () { return "" }, hasEffect: none, setEffects: no, sendOne: no, say: no, escape: none,
      setPicking: no, picking: none, isOpen: none, close: no, openPop: no, pickableAt: function () { return null }, commentOn: no,
    }
  }
  function copyWith(api, over) { var o = {}; for (var k in api) o[k] = api[k]; for (var j in over) o[j] = over[j]; return o }
  var WRAP = {
    pins: function (api) { return copyWith(api, { create: inertPins }) },
    threads: function (api) {
      return copyWith(api, { create: function (cfg) { var t = api.create(cfg), none = function () {}; t.mount = none; t.open = none; return t } })
    },
    themeSwitch: function () { return themeSwitch },
  }
  function watch(nb) {
    if (!nb || typeof nb !== "object" || nb.__embed) return nb
    Object.defineProperty(nb, "__embed", { value: true })
    Object.keys(WRAP).forEach(function (k) {
      var v = nb[k] !== undefined ? WRAP[k](nb[k]) : undefined
      Object.defineProperty(nb, k, { configurable: true, enumerable: true, get: function () { return v }, set: function (x) { v = x === undefined ? x : WRAP[k](x) } })
    })
    return nb
  }
  var NB = watch(root.NB)
  Object.defineProperty(root, "NB", { configurable: true, get: function () { return NB }, set: function (x) { NB = watch(x) } })

  // ── what the build cut, for the runtimes that still look it up ──
  var SINK = root.NB_EMBED_SINK || "", sink = null
  function kept(id) {
    if (!SINK) return null
    if (!sink) { sink = d.createElement("div"); sink.innerHTML = SINK }
    return sink.querySelector('[id="' + String(id).replace(/["\\]/g, "") + '"]')
  }
  // on the document itself: its own lookups are the ones a runtime makes
  var gid = d.getElementById, qs = d.querySelector
  d.getElementById = function (id) { return gid.call(d, id) || kept(id) }
  d.querySelector = function (s) {
    var r = qs.call(d, s)
    if (r) return r
    var m = /^#([\w-]+)$/.exec(s)
    return m ? kept(m[1]) : null
  }
  // an item asked for a part the build cut from it (a card's note box or pick, its thread mount, its comment button) gets a
  // detached one of its own, the same one each time
  var STUB = /^(textarea(\.[\w-]+)*|input|\.thr-mount|\[data-cm\]|\.cm)$/, kinds = {}
  function cutKind(s) {
    if (!(s in kinds)) { if (!sink && SINK) { sink = d.createElement("div"); sink.innerHTML = SINK } kinds[s] = !!(sink && eqs.call(sink, s)) }
    return kinds[s]
  }
  // wrapped once over the engine's own, so a second embedded page in the same engine (a test run) replaces the first's
  var EP = root.Element.prototype, eqs = EP.__nbQuerySelector || EP.querySelector, parts = typeof WeakMap === "function" ? new WeakMap() : null
  EP.__nbQuerySelector = eqs
  root.Element.prototype.querySelector = function (s) {
    var r = eqs.call(this, s)
    // only a kind of part this page had cut: a query for anything else answers as it always did
    if (r || !parts || !STUB.test(s) || !cutKind(s)) return r
    var m = parts.get(this)
    if (!m) { m = {}; parts.set(this, m) }
    if (!m[s]) {
      var tag = /^(textarea|input)/.exec(s), t = d.createElement(tag ? tag[1] : /cm/.test(s) ? "button" : "div"), c = s.match(/\.[\w-]+/g)
      if (c) t.className = c.map(function (x) { return x.slice(1) }).join(" ")
      if (s === "[data-cm]") t.setAttribute("data-cm", "")
      m[s] = t
    }
    return m[s]
  }
})(window);
