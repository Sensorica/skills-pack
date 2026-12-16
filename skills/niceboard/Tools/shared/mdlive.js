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
    var lines = String(text).split("\n"), inFence = false, lang = ""
    // the code inside a tagged fence is coloured, line by line, by the page's markdown bundle (NB.mdHighlight, shared/mdclient.ts)
    // when it carries one: the same shallow rules as a chat message and the build. A line is escaped by it, and its text is the
    // line, so the box's text stays the source. Without the bundle, or for a tag it does not know, the line is plain.
    function code(l) { var H = root.NB && root.NB.mdHighlight; return H && lang ? H(l, lang) : esc(l) }
    // the page's markdown bundle reads the text with the CommonMark and GFM parser its Preview uses (NB.mdSource, shared/mdgfm.ts):
    // tables, task lists, strikethrough, nested lists, setext headings, every rule of the spec. Without the bundle, the lines below.
    var S = root.NB && root.NB.mdSource
    if (S) { try { var h = S(String(text)); if (h != null) return h } catch (e) {} }
    return lines.map(function (l) {
      var fm = /^\s*(```|~~~)\s*([\w+#.-]*)/.exec(l)
      if (fm) { inFence = !inFence; lang = inFence ? fm[2].toLowerCase() : ""; return '<span class="md-line md-fence">' + mark(l) + "</span>" }
      if (inFence) return '<span class="md-line md-pre">' + code(l) + "</span>"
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
  // [node, offset] for the n-th character of the box's text. At the boundary between two text nodes it takes the start of
  // the next one, so after a newline it sits on the new line rather than at the end of the one before
  function locate(box, n) {
    var doc = box.ownerDocument, walk = doc.createTreeWalker(box, 4), node, left = n, last = null
    while ((node = walk.nextNode())) {
      if (left < node.length) return [node, left]
      left -= node.length; last = node
    }
    var end = box.querySelector("br.md-end")
    if (last && !end) return [last, last.length]
    // On the empty last line the caret sits BEFORE the end <br>, never after it. A caret after it is a position Chrome composes
    // into badly: the first key of a composition there (a dead key, an IME) replaces the <br>, the composition is dropped
    // without a compositionend, and its character stays as plain text while the IME's commit is typed again. On a French
    // keyboard that turned every fence typed on a new line into "` ``" (the dead backtick, then the space the
    // dropped composition no longer swallowed). Measured in Chrome 158 with the IME events a dead key sends (mdlive.ime.test.ts).
    if (end) return [box, Array.prototype.indexOf.call(box.childNodes, end)]
    return [box, box.childNodes.length]
  }
  // the selection from character a to b of the box's text (a caret when they are equal)
  function setRange(box, a, b) {
    var doc = box.ownerDocument, s = doc.getSelection(), from = locate(box, a), to = a === b ? from : locate(box, b), r = doc.createRange()
    r.setStart(from[0], from[1]); r.setEnd(to[0], to[1])
    s.removeAllRanges(); s.addRange(r)
  }
  function setCaret(box, n) { setRange(box, n, n) }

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
    // the placeholder follows the textarea's, then and later: a page that renames who the box writes to sets it on the textarea
    function hint() {
      var p = ta.getAttribute("placeholder")
      if (p) { box.dataset.placeholder = p; box.setAttribute("aria-placeholder", p) } else { delete box.dataset.placeholder; box.removeAttribute("aria-placeholder") }
    }
    hint()
    var MO = doc.defaultView && doc.defaultView.MutationObserver
    if (MO) new MO(hint).observe(ta, { attributes: true, attributeFilter: ["placeholder"] })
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

    // The textarea's selection speaks for the box the reader sees. The textarea is hidden: its own caret is wherever it was
    // left, so a page that asks where the caret is, or puts it somewhere (the / picker, demo#563), would read and move a
    // caret nobody sees. Outside the box the textarea's own selection answers, as before.
    var TA = root.HTMLTextAreaElement.prototype, nStart = Object.getOwnPropertyDescriptor(TA, "selectionStart"), nEnd = Object.getOwnPropertyDescriptor(TA, "selectionEnd")
    Object.defineProperty(ta, "selectionStart", { configurable: true, get: function () { var s = selectionOf(box); return s ? s.start : nStart.get.call(ta) }, set: function (n) { ta.setSelectionRange(n, Math.max(n, ta.selectionEnd)) } })
    Object.defineProperty(ta, "selectionEnd", { configurable: true, get: function () { var s = selectionOf(box); return s ? s.end : nEnd.get.call(ta) }, set: function (n) { ta.setSelectionRange(Math.min(n, ta.selectionStart), n) } })
    ta.setSelectionRange = function (a, b, dir) {
      var len = raw().length, from = Math.max(0, Math.min(a, len)), to = Math.max(from, Math.min(b, len))
      TA.setSelectionRange.call(ta, from, to, dir)
      if (doc.activeElement === box || selectionOf(box)) setRange(box, from, to)
    }

    // the box's text is the source, character for character: what the reader typed becomes the textarea's value, then
    // the page hears `input`. While a composition is open (an IME, a dead key) the box is never redrawn, or the
    // composed character would be lost; the composition's end redraws it
    var composing = false
    function pull(e) {
      // an input outside any composition means none is open, whatever the last compositionstart said: a composition the browser
      // dropped without its compositionend must not leave the box unpainted for the rest of the session
      if (composing && e && e.isComposing === false) composing = false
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
