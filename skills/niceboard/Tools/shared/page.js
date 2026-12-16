// Page helpers every niceboard runtime shares, inlined once before them as window.NB: the brainstorm
// board (BoardRuntime.js, BoardIndex.js) and the requirements template (requirements/requirements.js).
// One copy, so a fix to the theme switch or the search folding reaches every template at once.
;(function (root) {
  "use strict"
  var MARKS = /[̀-ͯ]/g
  // accents and case ignored: what a search compares
  function fold(s) { return String(s || "").normalize("NFD").replace(MARKS, "").toLowerCase() }

  // The page is dark when its own background is, whatever the OS says: a project theme can be
  // dark in both schemes. Diagrams and Excalidraw follow that, not prefers-color-scheme.
  function isDark() {
    var c = getComputedStyle(document.body).backgroundColor.match(/\d+(\.\d+)?/g) || [255, 255, 255]
    return (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) < 128
  }

  // Sets html.dark from the background, then adds the theme switch (auto: the OS or the host
  // decides, light, dark) before `anchor` (else at the end of the body), but only when the theme
  // answers to data-theme, which is probed by setting each value and reading the background.
  // `onChange(dark)` hears every change, the first one included. The choice is kept for every board.
  function themeSwitch(anchor, onChange) {
    var html = document.documentElement, host = html.getAttribute("data-theme"), PREF = "brainstorm:theme"
    function paint() { var d = isDark(); html.classList.toggle("dark", d); if (onChange) onChange(d) }
    paint()
    if (window.matchMedia) window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paint)
    html.setAttribute("data-theme", "light"); var l = isDark()
    html.setAttribute("data-theme", "dark"); var d = isDark()
    if (host) html.setAttribute("data-theme", host); else html.removeAttribute("data-theme")
    if (l === d) return null
    var modes = ["auto", "light", "dark"], mode = "auto"
    try { mode = localStorage.getItem(PREF) || "auto" } catch (e) {}
    if (modes.indexOf(mode) < 0) mode = "auto"
    var b = document.createElement("button")
    b.className = "btn"; b.id = "themeSwitch"; b.type = "button"
    function apply() {
      if (mode === "auto") { if (host) html.setAttribute("data-theme", host); else html.removeAttribute("data-theme") }
      else html.setAttribute("data-theme", mode)
      paint()
      b.textContent = "theme: " + mode; b.title = "theme: " + mode + " (click to switch)"
    }
    b.addEventListener("click", function () {
      mode = modes[(modes.indexOf(mode) + 1) % modes.length]
      try { localStorage.setItem(PREF, mode) } catch (e) {}
      apply()
    })
    if (anchor) anchor.parentNode.insertBefore(b, anchor); else document.body.appendChild(b)
    apply()
    return b
  }

  // A text box as tall as what it holds, and never shorter than its placeholder: a placeholder that
  // wraps is measured by putting it in the box for one read, then the box gets its value back.
  // A box not displayed (a row's thread folded while the panel shows the same thread) measures 0:
  // it keeps no height of its own rather than a 2px one it would still have once shown.
  function fit(t) {
    if (t.getClientRects && !t.getClientRects().length) { t.style.height = ""; return }
    t.style.height = "auto"
    var h = t.scrollHeight
    if (!t.value && t.placeholder) { t.value = t.placeholder; h = Math.max(h, t.scrollHeight); t.value = "" }
    t.style.height = h + 2 + "px"
  }

  // The board title in the bar goes back to the very top (pm#97): the page and every pane scrolled away from
  // its top, the hash cleared without a history entry; a jump instead of a glide when the reader asked for
  // less motion. Any element marked data-top gets it; a template with its own rule (the PR board keeps its
  // hash) wires its own button instead.
  function toTop() {
    var d = root.document, reduce = root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches
    var behavior = reduce ? "auto" : "smooth"
    var scrolled = Array.prototype.filter.call(d.querySelectorAll("body *"), function (el) { return el.scrollTop > 0 })
    ;[d.scrollingElement || d.documentElement].concat(scrolled).forEach(function (el) { if (el.scrollTo) el.scrollTo({ top: 0, behavior: behavior }); else el.scrollTop = 0 })
    if (root.location.hash && root.history.replaceState) root.history.replaceState(root.history.state, "", root.location.pathname + root.location.search)
  }
  if (root.document) Array.prototype.forEach.call(root.document.querySelectorAll("[data-top]"), function (b) { b.addEventListener("click", toTop) })

  // A code ref opens in the IDE (shared/codelink.ts draws a.idelink): at the click the link learns the page and
  // the element the reader leaves, ?from=<this page>#<element>&label=<what>, which the IDE turns into its way back.
  function codeLinks(doc) {
    doc.addEventListener("click", function (e) {
      var a = e.target.closest && e.target.closest("a.idelink"); if (!a) return
      try {
        var u = new URL(a.getAttribute("href"), root.location.href), q = new URLSearchParams(u.search), f = a.dataset.from
        q.set("from", root.location.href.split("#")[0] + (f ? "#" + f : root.location.hash))
        q.set("label", (doc.title || "the board") + (a.dataset.fromLabel ? " · " + a.dataset.fromLabel : ""))
        u.search = q.toString(); a.href = u.toString()
      } catch (x) {}
    }, true)
  }
  if (root.document) codeLinks(root.document)

  var api = { fold: fold, isDark: isDark, themeSwitch: themeSwitch, fit: fit, toTop: toTop }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else { var prior = root.NB || {}; root.NB = api; for (var k in prior) if (!(k in api)) api[k] = prior[k] } // merged: NB.editor or NB.threads inlined first stay
})(typeof window !== "undefined" ? window : this);
