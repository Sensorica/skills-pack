// References to parts of a board in the Claude drawer's chat.
//
// A reference is { kind, label, board, anchor }, the format agreed with SoushUI:
//   kind     sticky | card | section | row | diagram | prline (SoushUI adds session | project | orient)
//   label    the element's visible title, cut to about 60 characters
//   board    the board's served path
//   anchor   the element's id (no "#"), or path:line for a PR line (a PR file header: its path)
// It goes inside the chat text as one markdown link line per reference, `[label](board#anchor)`, never as a new
// event field. In the drawer it shows as a chip beside the files (attach-client.js, its `liveAddRef`).
//
// The pure part (refOf, refLine, refsToText) is what the tests read; install() adds the drag: a grip that follows the
// pointer onto any part that has a reference, dragged from there (never from the part itself, so selecting its text,
// its context menu, its pins and the diagram zoom stay as they were), and dropped on the drawer or on its tab.
;(function (root) {
  "use strict"
  var NB = root.NB = root.NB || {}
  if (NB.chatref && NB.chatref.installed !== undefined) return

  var MIME = "application/x-niceboard-ref"
  var MAX = 60
  // what has a reference, most specific first: a PR line inside a code table, a PR file header, a table row, a sticky,
  // a decision card, a figure (diagram or compare), a section
  var SOURCES = "table.nb-code tr, .hpath[data-path], .md table tbody tr[id], .sticky:not(.add), .dec[data-d], figure.figwrap, section.zone[id]"

  function squash(t) { return String(t == null ? "" : t).replace(/​/g, "").replace(/\s+/g, " ").trim() }
  function cut(t, n) { t = squash(t); n = n || MAX; return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : t }
  function textOf(el) { return el ? squash(el.textContent) : "" }
  // the element's own id, else the nearest one above it that is not the page's frame
  var FRAME = /^(view|app|ed|side|panel|tabs|pins|errs|nbcm)$/
  function idOf(el) {
    for (var n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (/^(HTML|BODY|MAIN|ASIDE|NAV|HEADER|FOOTER)$/.test(n.tagName)) return ""
      if (n.id && !FRAME.test(n.id)) return n.id
    }
    return ""
  }
  // the text of an element without the parts named by `drop` (a section's number, a figure's number)
  function without(el, drop) {
    if (!el) return ""
    var c = el.cloneNode(true)
    Array.prototype.forEach.call(c.querySelectorAll(drop), function (x) { x.parentNode.removeChild(x) })
    return textOf(c)
  }
  function prTab(el) {
    var d = el.ownerDocument || root.document, v = d.getElementById("view"), t = (v && v.dataset && v.dataset.tab) || ""
    return /^(file|repo):/.test(t) ? t.slice(5) : ""
  }

  /** The reference of `el` (any node inside a part), or null when it is part of nothing that has one. */
  function refOf(el, board) {
    if (el && el.nodeType !== 1) el = el.parentElement
    // the add tile is a control, not a part: it never falls back to the section around it
    if (el && el.closest && el.closest(".sticky.add")) return null
    var hit = el && el.closest ? el.closest(SOURCES) : null
    if (!hit) return null
    board = board == null ? (root.location ? root.location.pathname : "") : board
    var ref = function (kind, label, anchor) { return { kind: kind, label: cut(label) || kind, board: board, anchor: anchor || "" } }
    if (hit.tagName === "TR" && hit.closest("table.nb-code")) {
      var no = hit.querySelector("td.no.R[data-line]")
      if (!no || !no.dataset.line) no = hit.querySelector("td.no[data-line]")
      var line = no && no.dataset.line, path = prTab(hit)
      if (!line || !path) return null
      var side = no.classList.contains("L") ? "L" : "R"
      var code = hit.querySelector("td.code." + side) || hit.querySelector("td.code")
      var where = path + ":" + line
      return ref("prline", where + (textOf(code) ? " " + textOf(code) : ""), where)
    }
    if (hit.classList.contains("hpath")) return ref("prline", hit.dataset.path, hit.dataset.path)
    if (hit.tagName === "TR") {
      var cells = Array.prototype.map.call(hit.children, textOf).filter(Boolean)
      return ref("row", cells.join(" · "), hit.id)
    }
    if (hit.classList.contains("sticky")) {
      var t = hit.querySelector(".t, b")
      return ref("sticky", textOf(t) || textOf(hit), idOf(hit))
    }
    if (hit.classList.contains("dec")) {
      var h = hit.querySelector("h3")
      return ref("card", textOf(h).replace(/^\d+\.\s*/, ""), idOf(hit))
    }
    if (hit.tagName === "FIGURE") return ref("diagram", without(hit.querySelector("figcaption"), ".fn") || "diagram", idOf(hit))
    return ref("section", without(hit.querySelector("h2") || hit, ".n"), hit.id)
  }

  // a label never closes its brackets early; a target never ends the link early or breaks it on a space
  function escLabel(t) { return String(t).replace(/\\/g, "\\\\").replace(/\[/g, "\\[").replace(/\]/g, "\\]") }
  function escTarget(t) { return String(t).replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29") }

  /** One reference as the chat carries it: `[label](board#anchor)`, the `#anchor` left out when it has none. */
  function refLine(r) {
    if (!r) return ""
    return "[" + escLabel(squash(r.label) || r.kind || "part") + "](" + escTarget(r.board || "") + (r.anchor ? "#" + escTarget(r.anchor) : "") + ")"
  }

  /** The message sent: one line per reference, in the order they were added, then a blank line and the typed words. */
  function refsToText(refs, text) {
    var seen = {}, lines = []
    ;(refs || []).forEach(function (r) { var l = refLine(r); if (l && !seen[l]) { seen[l] = 1; lines.push(l) } })
    var words = String(text == null ? "" : text).replace(/^\s+|\s+$/g, "")
    return lines.join("\n") + (lines.length && words ? "\n\n" : "") + words
  }

  // ── the drag ──
  var installed = false
  function install(doc) {
    doc = doc || root.document
    if (installed || !doc || !doc.body) return false
    var box = doc.getElementById("liveSay"), tab = doc.getElementById("liveTab")
    if (!box) return false
    installed = true
    NB.chatref.installed = true
    var grip = doc.createElement("button")
    grip.type = "button"; grip.id = "nbGrip"; grip.className = "nb-grip"; grip.hidden = true
    grip.setAttribute("draggable", "true")
    grip.setAttribute("aria-hidden", "true"); grip.tabIndex = -1
    grip.textContent = "⠿"
    doc.body.appendChild(grip)
    var cur = null, onGrip = false
    grip.addEventListener("mouseenter", function () { onGrip = true })
    grip.addEventListener("mouseleave", function () { onGrip = false })
    // the add tile is a control, not a part: hovering it never falls back to the section around it, so no grip and no drag
    function off(t) { return !t || !t.closest || !!t.closest("#liveSay, #liveTab, #nbGrip, #nbcm, .excalidraw, .sketch, .lb, .dv, .pinpop, .anypop, input, textarea, select, .sticky.add") }
    function place(el) {
      var r = el.getBoundingClientRect()
      if (!r.width && !r.height) { grip.hidden = true; return }
      grip.hidden = false
      grip.style.left = Math.max(2, r.left - 22) + "px"
      grip.style.top = Math.max(2, r.top + 2) + "px"
    }
    doc.addEventListener("mouseover", function (e) {
      var t = e.target && e.target.nodeType === 1 ? e.target : e.target && e.target.parentElement
      if (t === grip) return
      if (off(t)) { if (!onGrip) { grip.hidden = true; cur = null } return }
      var hit = t.closest(SOURCES)
      if (!hit || !refOf(hit, "")) { grip.hidden = true; cur = null; return }
      if (hit !== cur) { cur = hit; grip.title = "drag into the Claude chat: " + refOf(hit, "").label }
      place(hit)
    })
    root.addEventListener("scroll", function () { grip.hidden = true; cur = null }, true)
    grip.addEventListener("dragstart", function (e) {
      var r = cur && refOf(cur)
      if (!r || !e.dataTransfer) { if (e.preventDefault) e.preventDefault(); return }
      e.dataTransfer.effectAllowed = "copy"
      e.dataTransfer.setData(MIME, JSON.stringify(r))
      // anywhere else (an editor, another app) it lands as the same link line
      e.dataTransfer.setData("text/plain", refLine(r))
      try { if (e.dataTransfer.setDragImage) e.dataTransfer.setDragImage(cur, 12, 12) } catch (x) {}
      doc.body.classList.add("nb-dragging")
    })
    grip.addEventListener("dragend", function () { doc.body.classList.remove("nb-dragging"); box.classList.remove("ref-drop") })
    grip.addEventListener("click", function (e) { e.preventDefault() })
    function ours(e) { var ty = e.dataTransfer && e.dataTransfer.types; return !!ty && Array.prototype.indexOf.call(ty, MIME) >= 0 }
    function take(e) {
      if (!ours(e)) return
      e.preventDefault(); e.stopPropagation()
      box.classList.remove("ref-drop")
      var r = null
      try { r = JSON.parse(e.dataTransfer.getData(MIME)) } catch (x) { r = null }
      if (r && root.liveAddRef) root.liveAddRef(r)
    }
    // capture: the text box would otherwise take the text/plain line as typed text
    box.addEventListener("dragover", function (e) { if (ours(e)) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; box.classList.add("ref-drop") } }, true)
    box.addEventListener("dragleave", function (e) { if (!box.contains(e.relatedTarget)) box.classList.remove("ref-drop") })
    box.addEventListener("drop", take, true)
    if (tab) {
      // over the closed drawer's tab, the drawer opens to take the drop
      tab.addEventListener("dragenter", function (e) { if (ours(e) && !box.classList.contains("open")) tab.click() })
      tab.addEventListener("dragover", function (e) { if (ours(e)) e.preventDefault() })
      tab.addEventListener("drop", take)
    }
    return true
  }

  NB.chatref = { installed: false, MIME: MIME, SOURCES: SOURCES, refOf: refOf, refLine: refLine, refsToText: refsToText, install: install, cut: cut }
})(typeof window !== "undefined" ? window : this);
