// Markdown that takes shape where it is typed (shared/mdlive.js, #109), inlined after shared/page.js as
// window.NB.mdLive. Asked for as "Markdown real time preview, no split, for the replies" (#109).
//
//   NB.mdLive.html(text)   the text as HTML: every character kept, the Markdown styled in place (a heading grows,
//                          a list marker colours, emphasis, links, inline code, @mentions, quotes); its textContent
//                          is the text exactly, so nothing the reader typed is ever changed or lost
//   NB.mdLive.attach(ta, { className })   puts a live box in the textarea's place. The textarea stays the value store: its value is
//                          the source, every edit in the box fires `input` on it, a value set on it redraws the box,
//                          and its keydown listeners hear the keys pressed in the box. What a board exports is
//                          therefore what was typed, untouched.
//                          Where plaintext-only editing is not supported it returns null and leaves the textarea as it is.
//
// The markers stay on screen, dimmed: the source is what the reader writes and what leaves, so it is never hidden.
// Enter and Shift+Enter are a new line, as in every text box of the boards; Ctrl+Enter (Cmd+Enter) is the page's
// submit: it reaches the textarea's listeners and never writes a newline in the box.
;(function (root) {
  "use strict"
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }
  function mark(s) { return '<span class="md-m">' + esc(s) + "</span>" }

  // inline constructs, in one pass so they never nest into each other's markers
  var INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*|__[^_\n]+__)|(\*[^*\s][^*\n]*\*|_[^_\s][^_\n]*_)|(\[[^\]\n]+\]\([^)\s]+\))|(https?:\/\/[^\s<]+)|((?:^|(?<=[\s(]))@[\w.-]+)/g
  function inline(s) {
    var out = "", last = 0, m
    INLINE.lastIndex = 0
    while ((m = INLINE.exec(s))) {
      out += esc(s.slice(last, m.index)); last = m.index + m[0].length
      var t = m[0]
      if (m[1]) out += '<code class="md-code">' + mark("`") + esc(t.slice(1, -1)) + mark("`") + "</code>"
      else if (m[2]) out += '<b class="md-b">' + mark(t.slice(0, 2)) + esc(t.slice(2, -2)) + mark(t.slice(-2)) + "</b>"
      else if (m[3]) out += '<i class="md-i">' + mark(t[0]) + esc(t.slice(1, -1)) + mark(t.slice(-1)) + "</i>"
      else if (m[4]) { var k = t.indexOf("]("); out += '<span class="md-a">' + mark("[") + esc(t.slice(1, k)) + mark(t.slice(k, k + 2)) + '<span class="md-url">' + esc(t.slice(k + 2, -1)) + "</span>" + mark(")") + "</span>" }
      else if (m[5]) out += '<span class="md-a md-url">' + esc(t) + "</span>"
      else out += '<span class="md-at">' + esc(t) + "</span>"
    }
    return out + esc(s.slice(last))
  }

  // one line at a time: block markers lead the line, fences switch code on and off
  function html(text) {
    var lines = String(text).split("\n"), inFence = false
    return lines.map(function (l) {
      if (/^\s*(```|~~~)/.test(l)) { inFence = !inFence; return '<span class="md-line md-fence">' + mark(l) + "</span>" }
      if (inFence) return '<span class="md-line md-pre">' + esc(l) + "</span>"
      var h = /^(#{1,6})(\s+)(.*)$/.exec(l)
      if (h) return '<span class="md-line md-h md-h' + h[1].length + '">' + mark(h[1] + h[2]) + inline(h[3]) + "</span>"
      var q = /^(\s*>\s?)(.*)$/.exec(l)
      if (q) return '<span class="md-line md-q">' + mark(q[1]) + inline(q[2]) + "</span>"
      var li = /^(\s*)([-*+]|\d+[.)])(\s+)(.*)$/.exec(l)
      if (li) return '<span class="md-line md-li">' + esc(li[1]) + '<span class="md-bullet">' + esc(li[2]) + "</span>" + esc(li[3]) + inline(li[4]) + "</span>"
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) return '<span class="md-line md-hr">' + mark(l) + "</span>"
      return '<span class="md-line">' + inline(l) + "</span>"
    }).join("\n")
  }

  // the selection as character offsets into the box's text, { start, end }, equal when it is a caret; null outside the box
  function selectionOf(box) {
    var sel = box.ownerDocument.getSelection && box.ownerDocument.getSelection()
    if (!sel || !sel.rangeCount || !box.contains(sel.anchorNode)) return null
    var r = sel.getRangeAt(0), pre = r.cloneRange()
    pre.selectNodeContents(box); pre.setEnd(r.startContainer, r.startOffset)
    var start = pre.toString().length
    return { start: start, end: start + r.toString().length }
  }
  // at the boundary between two text nodes the caret takes the start of the next one, so after a newline it sits on
  // the new line rather than at the end of the one before
  function setCaret(box, n) {
    var doc = box.ownerDocument, walk = doc.createTreeWalker(box, 4), node, left = n, last = null
    while ((node = walk.nextNode())) {
      if (left < node.length) { var r = doc.createRange(); r.setStart(node, left); r.collapse(true); var s = doc.getSelection(); s.removeAllRanges(); s.addRange(r); return }
      left -= node.length; last = node
    }
    if (last && !box.querySelector("br.md-end")) { var r2 = doc.createRange(); r2.setStart(last, last.length); r2.collapse(true); var s1 = doc.getSelection(); s1.removeAllRanges(); s1.addRange(r2); return }
    var end = doc.createRange(); end.selectNodeContents(box); end.collapse(false); var s2 = doc.getSelection(); s2.removeAllRanges(); s2.addRange(end)
  }

  // a browser without plaintext-only editing (Firefox before 136) throws on it or reads it back as something else
  function plainEditable(doc) {
    var d = doc.createElement("div")
    try { d.contentEditable = "plaintext-only" } catch (e) { return false }
    return d.contentEditable === "plaintext-only"
  }
  function attach(ta, opts) {
    if (!ta || ta.__mdlive) return ta && ta.__mdlive
    var doc = ta.ownerDocument
    // without plaintext-only the box could take rich text and lose the source: the textarea stays, as it was
    if (!plainEditable(doc)) return null
    var box = doc.createElement("div")
    // the box wears its own class, never the textarea's: a page still finds the textarea by its class
    box.className = "mdlive" + (opts && opts.className ? " " + opts.className : "")
    box.setAttribute("contenteditable", "plaintext-only")
    box.setAttribute("role", "textbox"); box.setAttribute("aria-multiline", "true")
    ;["aria-label", "aria-labelledby", "aria-describedby"].forEach(function (a) { if (ta.getAttribute(a)) box.setAttribute(a, ta.getAttribute(a)) })
    if (ta.placeholder) { box.dataset.placeholder = ta.placeholder; box.setAttribute("aria-placeholder", ta.placeholder) }
    box.spellcheck = true
    // a label of the textarea (for= or wrapping it) names the box, unless the textarea already carries its own name, and a
    // click on its text puts the caret in the box; a link or a control inside the label keeps its own click
    var named = ta.getAttribute("aria-label") || ta.getAttribute("aria-labelledby")
    Array.prototype.forEach.call(ta.labels || [], function (l) {
      if (!named) {
        if (!l.id) { var base = (ta.id || "mdlive") + "-label", id = base, k = 1; while (doc.getElementById(id)) id = base + "-" + k++; l.id = id }
        box.setAttribute("aria-labelledby", ((box.getAttribute("aria-labelledby") || "") + " " + l.id).trim())
      }
      l.addEventListener("click", function (e) {
        if (box.contains(e.target) || (e.target.closest && e.target.closest("a, button, input, select, textarea, [contenteditable]"))) return
        e.preventDefault(); box.focus()
      })
    })
    ta.parentNode.insertBefore(box, ta)
    ta.hidden = true; ta.classList.add("mdlive-src")

    // the textarea's own value property, kept, so a value set from outside redraws the box
    var proto = Object.getPrototypeOf(ta), desc = Object.getOwnPropertyDescriptor(proto, "value") || Object.getOwnPropertyDescriptor(root.HTMLTextAreaElement.prototype, "value")
    function raw() { return desc.get.call(ta) }
    function paint(caret) {
      // a newline at the very end is a line a browser does not draw: an end <br>, which adds nothing to the text, makes
      // it a line the caret can sit on
      box.innerHTML = html(raw()) + (/\n$/.test(raw()) ? '<br class="md-end">' : "")
      box.classList.toggle("empty", !raw())
      if (caret != null) setCaret(box, caret)
    }

    // undo and redo of its own: a repaint replaces the box's DOM, which empties the browser's own history, so the box
    // keeps the text and caret of each step (typing within a second is one step)
    var past = [], future = [], lastAt = 0
    function remember(force) {
      var now = Date.now(), cur = { v: raw(), c: (selectionOf(box) || { end: raw().length }).end }
      if (!force && past.length && now - lastAt < 1000) { lastAt = now; return }
      if (!past.length || past[past.length - 1].v !== cur.v) past.push(cur)
      if (past.length > 200) past.shift()
      future = []; lastAt = now
    }
    function restore(from, to) {
      if (!from.length) return
      to.push({ v: raw(), c: (selectionOf(box) || { end: raw().length }).end })
      var step = from.pop()
      // the next keystroke is a new step: it is remembered and clears what redo held
      lastAt = 0
      desc.set.call(ta, step.v); paint(step.c)
      ta.dispatchEvent(new root.Event("input", { bubbles: true }))
    }
    // a whole edit made by the box itself (a newline, a paste): the text with [start, end) replaced by `t`
    function replaceSel(t) {
      var v = raw(), sel = selectionOf(box) || { start: v.length, end: v.length }
      remember(true)
      desc.set.call(ta, v.slice(0, sel.start) + t + v.slice(sel.end))
      paint(sel.start + t.length)
      ta.dispatchEvent(new root.Event("input", { bubbles: true }))
    }
    Object.defineProperty(ta, "value", { configurable: true, get: raw, set: function (v) { desc.set.call(ta, v); paint(doc.activeElement === box ? (selectionOf(box) || { end: 0 }).end : null) } })

    // the box's text is the source, character for character: what the reader typed becomes the textarea's value, then
    // the page hears `input`. While a composition is open (an IME, a dead key) the box is never redrawn, or the
    // composed character would be lost; the composition's end redraws it
    var composing = false
    function pull(e) {
      var t = box.textContent
      if (t === raw()) return
      var before = raw(), sel = selectionOf(box)
      if (past.length === 0 || Date.now() - lastAt >= 1000) { past.push({ v: before, c: sel ? sel.end : before.length }); if (past.length > 200) past.shift() }
      // typing after an undo forks the history: what redo held is gone, as in any editor
      future = []
      lastAt = Date.now()
      desc.set.call(ta, t)
      if (!(composing || (e && e.isComposing))) paint(sel ? sel.end : null)
      ta.dispatchEvent(new root.Event("input", { bubbles: true }))
    }
    box.addEventListener("compositionstart", function () { composing = true })
    box.addEventListener("compositionend", function () { composing = false; var sel = selectionOf(box); desc.set.call(ta, box.textContent); paint(sel ? sel.end : null); ta.dispatchEvent(new root.Event("input", { bubbles: true })) })
    box.addEventListener("input", pull)
    box.addEventListener("beforeinput", function (e) {
      // Enter and Shift+Enter are a new line, written as a newline character over the selection, never a <div> or <br>
      if (e.inputType === "insertParagraph" || e.inputType === "insertLineBreak") { e.preventDefault(); replaceSel("\n"); return }
      if (e.inputType === "historyUndo") { e.preventDefault(); restore(past, future); return }
      if (e.inputType === "historyRedo") { e.preventDefault(); restore(future, past) }
    })
    box.addEventListener("keydown", function (e) {
      var k = e.key && e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey
      // undo and redo from the keyboard too, for a browser that sends no historyUndo once its own history is gone
      if (mod && !e.altKey && k === "z") { e.preventDefault(); if (e.shiftKey) restore(future, past); else restore(past, future); return }
      if (mod && !e.altKey && k === "y") { e.preventDefault(); restore(future, past); return }
      // the page's own keys on the textarea (Ctrl+Enter sends, Esc closes) hear the box; the copy does not bubble, so a
      // listener on the document hears the real key once
      var ev = new root.KeyboardEvent("keydown", { key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey, repeat: e.repeat, isComposing: e.isComposing, bubbles: false, cancelable: true })
      ta.dispatchEvent(ev)
      // Ctrl+Enter (Cmd+Enter) is the page's submit and never a newline in the box; Enter and Shift+Enter are a new
      // line, the keyboard pattern of every text box on the boards
      if (ev.defaultPrevented || (e.key === "Enter" && mod)) e.preventDefault()
    })
    // a paste lands as plain text, over the selection
    box.addEventListener("paste", function (e) {
      var t = e.clipboardData && e.clipboardData.getData("text/plain")
      if (t == null) return
      e.preventDefault()
      // the textarea keeps a line break as \n alone (a Windows or old Mac clipboard brings \r\n or \r): counting the
      // caret on the text as pasted would put it one character further per line
      replaceSel(t.replace(/\r\n?/g, "\n"))
    })
    // focus on the textarea (a page focusing its reply box) focuses the box
    ta.focus = function () { box.focus() }
    paint(null)
    ta.__mdlive = { box: box, paint: paint }
    return ta.__mdlive
  }

  // The one markdown box of every board: a textarea marked data-md gets the live box, whether it is on the page at load or
  // drawn later by a panel, a popover or a thread. The value of data-md, when it has one, is the box's extra class. The
  // styles come with it (NB_MDLIVE_CSS, set by the board compiler), so no template has to remember them.
  function auto(doc) {
    doc = doc || root.document
    if (!doc || auto.on) return
    auto.on = true
    if (root.NB_MDLIVE_CSS && !doc.getElementById("mdlive-css")) {
      var s = doc.createElement("style"); s.id = "mdlive-css"; s.textContent = root.NB_MDLIVE_CSS
      ;(doc.head || doc.documentElement).appendChild(s)
    }
    function scan(node) {
      if (!node || node.nodeType !== 1) return
      if (node.matches && node.matches("textarea[data-md]")) attach(node, { className: node.getAttribute("data-md") || "" })
      if (node.querySelectorAll) Array.prototype.forEach.call(node.querySelectorAll("textarea[data-md]"), function (t) { attach(t, { className: t.getAttribute("data-md") || "" }) })
    }
    scan(doc.body || doc.documentElement)
    if (root.MutationObserver) new root.MutationObserver(function (list) { list.forEach(function (m) { Array.prototype.forEach.call(m.addedNodes, scan) }) }).observe(doc.documentElement, { childList: true, subtree: true })
  }

  var api = { html: html, attach: attach, auto: auto }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else {
    root.NB = root.NB || {}; root.NB.mdLive = api
    if (root.document) { if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", function () { auto() }); else auto() }
  }
})(typeof window !== "undefined" ? window : this);
