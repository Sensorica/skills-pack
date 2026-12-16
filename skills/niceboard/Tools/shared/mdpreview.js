// The Source / Preview toggle of a fenced markdown block (shared/mdpreview.js). The build writes both views, the source
// and the rendered preview (render/MarkdownPreview.ts); this file only chooses which one shows. It is MDB_SCRIPT in
// render/RenderMarkdown.ts, inlined beside COPY_SCRIPT by every page that holds a markdown block, and it is delegated on the
// document, so a block a Live patch draws after load works like the others.
//
// The markup is a tablist: two buttons with role=tab, aria-selected and aria-controls, one tabpanel each. Without this
// script the bar stays `hidden` and the preview stays `hidden`, so the block is the plain source it always was.
// Keys follow the ARIA tabs pattern: Left/Right (and Up/Down) move between the two tabs and select, Home and End jump,
// Enter and Space press the focused button. Only the selected tab is in the Tab order (roving tabindex).
;(function () {
  function tabsOf(bar) { return Array.prototype.slice.call(bar.querySelectorAll('[role="tab"]')) }

  function select(tab, focus) {
    var bar = tab.closest(".mdb-bar"), box = tab.closest(".mdb")
    if (!bar || !box) return
    var panels = Array.prototype.slice.call(box.querySelectorAll('[role="tabpanel"]'))
    tabsOf(bar).forEach(function (t) {
      var on = t === tab
      t.setAttribute("aria-selected", on ? "true" : "false")
      t.tabIndex = on ? 0 : -1
      var want = t.getAttribute("aria-controls")
      panels.forEach(function (p) { if (p.id === want) p.hidden = !on })
    })
    // a box that fills its preview at runtime (a board-reply, BoardRuntime.js) hears which panel came forward
    try { box.dispatchEvent(new window.CustomEvent("mdb-select", { detail: { name: tab.id.replace(/^.*-tab-/, "") } })) } catch (e) {}
    if (focus) tab.focus()
  }

  document.addEventListener("click", function (e) {
    var t = e.target && e.target.closest && e.target.closest('.mdb-bar [role="tab"]')
    if (t) select(t, false)
  })

  document.addEventListener("keydown", function (e) {
    var t = e.target && e.target.closest && e.target.closest('.mdb-bar [role="tab"]')
    if (!t || e.altKey || e.ctrlKey || e.metaKey) return
    var tabs = tabsOf(t.closest(".mdb-bar")), at = tabs.indexOf(t), to = -1
    if (e.key === "ArrowRight" || e.key === "ArrowDown") to = (at + 1) % tabs.length
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") to = (at - 1 + tabs.length) % tabs.length
    else if (e.key === "Home") to = 0
    else if (e.key === "End") to = tabs.length - 1
    if (to < 0) return
    e.preventDefault()
    select(tabs[to], true)
  })

  // the bar is drawn hidden: only a page that runs this script shows it, so a page without it never offers a dead button
  function reveal(root) {
    var bars = root.querySelectorAll ? root.querySelectorAll(".mdb-bar[hidden]") : []
    for (var i = 0; i < bars.length; i++) {
      // a reply box fills its preview at runtime with NB.mdPreview: without it the tabs would be dead buttons, so the bar stays hidden
      if (bars[i].closest && bars[i].closest(".mdb-reply") && !(window.NB && typeof window.NB.mdPreview === "function")) continue
      bars[i].removeAttribute("hidden")
    }
  }
  reveal(document)
  if (typeof window.MutationObserver === "function" && document.body) {
    new window.MutationObserver(function (list) {
      for (var i = 0; i < list.length; i++) for (var j = 0; j < list[i].addedNodes.length; j++) if (list[i].addedNodes[j].nodeType === 1) reveal(list[i].addedNodes[j])
    }).observe(document.body, { childList: true, subtree: true })
  }
})()
