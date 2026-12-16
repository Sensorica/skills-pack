// shared/panel.js: the side panel of a spec-shaped niceboard, inlined after shared/page.js as
// window.NB.panel. A template hands it the panel element and the grid it opens beside; the panel sits
// under the bar's real height (--bar-h), opens with the template's HTML, closes on its × or on Escape,
// and tells the template when it closed. The architecture and requirements pages both run on it.
//
//   var P = NB.panel({ el: panelEl, wrap: gridEl, bar: barEl, onClose: fn })
//   P.open(html)  P.close()  P.isOpen()
;(function (root) {
  "use strict"
  function panel(cfg) {
    var el = cfg.el, wrap = cfg.wrap, bar = cfg.bar, doc = el.ownerDocument, win = doc.defaultView
    // the zoom viewer floats this panel above itself and lets its Esc close it first (render/DiagramViewer.ts); a panel that
    // is part of the layout and never closes on Esc (the PR board's review panel) carries no mark, so it never holds the viewer open
    el.setAttribute("data-nb-panel", "")
    function barHeight() { doc.documentElement.style.setProperty("--bar-h", (bar ? bar.offsetHeight : 64) + "px") }
    barHeight(); win.addEventListener("resize", barHeight)
    if (win.ResizeObserver && bar) new win.ResizeObserver(barHeight).observe(bar)
    function isOpen() { return !el.hidden }
    // shown before it is filled: whatever the template sizes inside measures a laid-out box, never a hidden one
    function open(html) {
      var was = !el.hidden
      el.hidden = false; if (wrap) wrap.classList.add("open")
      el.innerHTML = html
      // a new item starts at the top; the same panel redrawn (a pick made inside it) keeps its place
      if (!was) el.scrollTop = 0
    }
    function close() {
      if (el.hidden) return
      el.hidden = true; if (wrap) wrap.classList.remove("open")
      if (cfg.onClose) cfg.onClose()
    }
    el.addEventListener("click", function (e) { if (e.target.closest && e.target.closest("[data-close]")) close() })
    win.addEventListener("keydown", function (e) {
      if (e.key !== "Escape" || !isOpen()) return
      var t = doc.activeElement && doc.activeElement.tagName
      // Esc typed in a text box (a live Markdown box is contenteditable) leaves the box alone, never the panel
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(t || "") || (doc.activeElement && doc.activeElement.isContentEditable)) return
      close()
    })
    return { open: open, close: close, isOpen: isOpen }
  }
  root.NB = root.NB || {}
  root.NB.panel = panel
})(typeof window !== "undefined" ? window : this);
