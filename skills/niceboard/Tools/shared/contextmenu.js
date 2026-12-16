// The context menu every niceboard carries (shared/contextmenu.js), inlined by the compiler through render/ErrorBanner.ts's
// ERRS_HTML, the one block every template emits, ahead of the template's own scripts, as window.NB.contextmenu.
//
// It opens on a right-click, on the ContextMenu key and on Shift+F10 over the focused element, and closes on Escape
// (focus goes back where it was), a click outside, a scroll, a resize or the window losing focus. Arrow keys, Home and
// End move inside it, Enter and Space run an item. It never leaves the viewport. The browser's own menu stays one
// gesture away: Shift+right-click, or a right-click in a text field, a select, an editable element or a widget that
// handles its own menu (the Excalidraw sketch wall), all of which this module leaves alone.
//
// Its actions are the board's own features, never a second implementation of them:
//   comment        "Comment here": the shared pin box (NB.pins.active.commentOn), or what a template names in ctx.comment
//   ask            "Ask the agent about this": the Live drawer (#liveTab, #liveChat), opened with a reference to the part
//   copy-link      "Copy link to this": the page's address with the part's anchor
//   copy-text      "Copy text": the part's words; the selection when one is on the part
//   quote          "Quote" (« Citer »): a selection in a part marked data-cm-quote (the agent's messages in the drawer)
//                  goes into the drawer's chat as a markdown blockquote, the caret after it; nothing is sent
//
// The selection chip: selecting text inside a data-cm-quote part shows a small bar beside the selection with the
// actions registered with `chip: true` that apply there (Quote, Ask the agent), the same actions as the menu's, run
// through the same registry. It never takes focus, so the selection and Ctrl+C stay the reader's.
// A template adds its own through the registry, after this module is inlined:
//
//   NB.contextmenu.context(fn)     fn(ctx) runs before the items are listed and may set what the part is:
//                                  ctx.el, ctx.anchor ("#…"), ctx.text, ctx.textLabel, ctx.ref (a short name, path:line),
//                                  ctx.comment (a function that opens the template's own comment box)
//   NB.contextmenu.register(a)     a = { id, section: "here" | "board" | "copy", when(ctx), label: string | fn(ctx), run(ctx) }
//                                  or { id, section, when, items(ctx) => [{ label, run, checked? }] } for a list (a card's
//                                  options); an id registered again replaces the first; `chip: true` also puts it on
//                                  the selection chip
//   NB.contextmenu.quoteInDrawer(t) puts t into the drawer's chat as a blockquote ("> " on each line), then a blank line
//
// ctx = { target, el, selection, text, anchor, ref, label, keyboard }. With a text selection on the part, every action
// applies to it: the comment box starts with it quoted, the agent is asked about it, Copy text copies it.
;(function (root) {
  "use strict"
  var doc = root.document
  var NB = root.NB = root.NB || {}
  if (NB.contextmenu && NB.contextmenu.installed) return // inlined once per page; a second run changes nothing

  var actions = [], contexts = []
  var SECTIONS = ["here", "board", "copy"]
  var NATIVE = "input, textarea, select, [contenteditable=''], [contenteditable='true'], .excalidraw, [data-native-menu]"
  var BLOCK = "[data-cm], .sticky, .dec, .ann, figure, pre, li, p, td, th, h1, h2, h3, h4, h5, h6, blockquote, dt, dd, section, article"
  // ids of a page's frame, never the anchor of a part: a link to them says nothing the bare address does not
  var FRAME_TAGS = /^(HTML|BODY|MAIN|ASIDE|NAV|HEADER|FOOTER)$/
  // the drawer's own frame too: a link to #liveMsgs says nothing the page's address does not
  var FRAME_IDS = /^(view|app|ed|side|panel|tabs|pins|errs|nbcm|liveSay|liveMsgs|liveChat)$/

  function register(a) {
    if (!a || !a.id) return
    actions = actions.filter(function (x) { return x.id !== a.id })
    actions.push(a)
  }
  function context(fn) { if (typeof fn === "function" && contexts.indexOf(fn) < 0) contexts.push(fn) }

  // ── the part under the pointer ──
  // the words with their lines kept (a quote that keeps its shape), trailing blanks and runs of empty lines dropped
  function lines(t, n) {
    var s = String(t || "").replace(/\r\n?/g, "\n").replace(/\u200b/g, "").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\s+$/g, "")
    return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : s
  }
  // the text of a cloned fragment with a line break around each block (a blockquote, a paragraph, a list item, a <br>),
  // which textContent drops: "quoted" then "my reply" stays two lines, never "quotedmy reply"
  var BLOCKS = /^(P|DIV|BLOCKQUOTE|LI|UL|OL|PRE|H[1-6]|TR|TABLE|SECTION|ARTICLE|DD|DT|FIGURE|HEADER|FOOTER)$/
  function fragText(node) {
    var out = ""
    for (var n = node.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) { out += n.nodeValue; continue }
      if (n.nodeType !== 1) continue
      if (n.tagName === "BR") { out += "\n"; continue }
      var block = BLOCKS.test(n.tagName)
      if (block && out && out.slice(-1) !== "\n") out += "\n"
      out += fragText(n)
      if (block && out.slice(-1) !== "\n") out += "\n"
    }
    return out
  }
  // what is selected, minus the parts marked data-cm-skip (a drawer message's "the agent · time" line and its Reply button);
  // empty when nothing else was selected
  function selText(s) {
    var t = String(s.toString() || "")
    try {
      // a selection lying wholly inside a skipped part (the header alone) selects nothing worth quoting
      var box = s.getRangeAt(0).commonAncestorContainer
      if (box && box.nodeType !== 1) box = box.parentNode
      if (box && box.closest && box.closest("[data-cm-skip]")) return ""
      var f = s.getRangeAt(0).cloneContents(), skip = f.querySelectorAll ? f.querySelectorAll("[data-cm-skip]") : []
      if (skip.length) { Array.prototype.forEach.call(skip, function (n) { n.parentNode.removeChild(n) }); t = fragText(f) }
    } catch (e) {}
    return t.trim()
  }
  function words(t, n) { var w = String(t || "").replace(/\s+/g, " ").trim(); return w.length > n ? w.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : w }
  function textOf(el) {
    if (!el) return ""
    var t = el.innerText != null && el.innerText !== "" ? el.innerText : el.textContent
    return String(t || "").replace(/​/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim()
  }
  function anchorOf(el) {
    for (var n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.id && !FRAME_TAGS.test(n.tagName) && !FRAME_IDS.test(n.id)) return "#" + n.id
    }
    return ""
  }
  // read at open time: shared/page.js replaces window.NB with its own object (keeping what was there) after this runs
  function pins() { var nb = root.NB || {}, p = nb.pins && nb.pins.active; return p && p.pickableAt && p.commentOn ? p : null }
  // the selection, when there is one and the part is in it (a right-click elsewhere leaves it out)
  function selectionOn(target) {
    var s = root.getSelection && root.getSelection()
    if (!s || s.isCollapsed || !s.rangeCount) return ""
    var t = selText(s)
    if (!t) return ""
    var r = s.getRangeAt(0), box = r.commonAncestorContainer
    if (box && box.nodeType !== 1) box = box.parentNode
    // the selection is inside the part, or the part is (partly) inside the selection; one elsewhere on the page is not its
    // (the two ranges overlap; Selection.containsNode is not used, happy-dom answers it wrongly)
    var on = !!(box && target.contains && target.contains(box))
    if (!on) try {
      var tr = doc.createRange(); tr.selectNodeContents(target)
      on = r.compareBoundaryPoints(root.Range.START_TO_END, tr) > 0 && r.compareBoundaryPoints(root.Range.END_TO_START, tr) < 0
    } catch (e) { on = false }
    return on ? t : ""
  }

  function build(target, keyboard) {
    var sel = selectionOn(target), P = pins(), pick = P ? P.pickableAt(target) : null
    var el = pick || (target.closest && target.closest(BLOCK)) || target
    var src = target.closest && target.closest("[data-cm-source]")
    var ctx = { target: target, el: el, selection: sel, keyboard: !!keyboard, anchor: anchorOf(el), text: sel || textOf(el), textLabel: "", ref: "", label: "", source: src ? src.getAttribute("data-cm-source") : "", comment: null }
    if (pick) ctx.comment = function (c) { P.commentOn(c.target, c.selection ? quote(c.selection) + "\n\n" : "") }
    contexts.forEach(function (fn) { try { fn(ctx) } catch (e) {} })
    if (sel) ctx.text = sel
    if (!ctx.label) ctx.label = words(ctx.text, 60)
    return ctx
  }
  function quote(t) { return String(t).split("\n").map(function (l) { return "> " + l }).join("\n") }
  function link(ctx) { return root.location.href.split("#")[0] + (ctx.anchor || "") }

  // the items for one part, in sections, each with what it runs
  function list(ctx) {
    var out = []
    SECTIONS.forEach(function (sec) {
      var here = []
      actions.forEach(function (a) {
        if ((a.section || "board") !== sec) return
        var ok = false
        try { ok = !a.when || a.when(ctx) } catch (e) { ok = false }
        if (!ok) return
        if (a.items) (a.items(ctx) || []).forEach(function (it, i) { here.push({ id: a.id + ":" + i, label: it.label, run: it.run, checked: it.checked }) })
        else here.push({ id: a.id, label: typeof a.label === "function" ? a.label(ctx) : a.label, run: a.run })
      })
      if (here.length && out.length) out.push({ sep: true })
      out = out.concat(here)
    })
    return out
  }

  // ── the menu ──
  var box = null, ul = null, cur = null, items = [], back = null, opened = 0
  function make() {
    if (box) return
    box = doc.createElement("div")
    box.className = "nbcm"; box.id = "nbcm"; box.hidden = true
    box.innerHTML = '<ul role="menu" aria-label="Actions on this part of the board"></ul><p class="nbcm-note">Shift+right-click for the browser’s own menu</p>'
    ul = box.firstChild
    doc.body.appendChild(box)
    box.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-i]"); if (!b) return
      e.preventDefault(); e.stopPropagation()
      run(+b.getAttribute("data-i"))
    })
    box.addEventListener("contextmenu", function (e) { e.preventDefault() })
    box.addEventListener("mousemove", function (e) { var b = e.target.closest && e.target.closest("[data-i]"); if (b && doc.activeElement !== b) b.focus() })
  }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }

  function open(target, opts) {
    opts = opts || {}
    if (!target || !doc.body) return false
    make()
    cur = build(target, opts.keyboard)
    items = list(cur)
    if (!items.length) { cur = null; return false }
    back = opts.keyboard ? target : doc.activeElement
    ul.innerHTML = items.map(function (it, i) {
      if (it.sep) return '<li role="separator"></li>'
      var radio = it.checked != null
      return '<li role="none"><button type="button" tabindex="-1" role="' + (radio ? "menuitemradio" : "menuitem") + '"' + (radio ? ' aria-checked="' + !!it.checked + '"' : "") + ' data-i="' + i + '" data-act="' + esc(it.id) + '">' + esc(it.label) + "</button></li>"
    }).join("")
    box.hidden = false
    place(opts.x, opts.y, target)
    opened = Date.now()
    var first = ul.querySelector("[data-i]"); if (first) first.focus()
    return true
  }
  // at the pointer, or at the focused element for a keyboard open; turned back inside the viewport, never off it
  function place(x, y, target) {
    if (x == null || y == null) {
      var r = target.getBoundingClientRect ? target.getBoundingClientRect() : { left: 8, top: 8, height: 0 }
      x = r.left + 8; y = r.top + Math.min(r.height || 0, 24)
    }
    // one placement for every popup (shared/place.js): flipped when there is no room, clamped, scrolling when too tall
    NB.place.apply(box, { x: x, y: y }, { gap: 0 })
  }
  function isOpen() { return !!box && !box.hidden }
  // `restore`: give focus back to where it was (Escape, an item run); a click elsewhere keeps its own focus
  function close(restore) {
    if (!isOpen()) return
    box.hidden = true; ul.innerHTML = ""
    var b = back; back = null; cur = null; items = []
    if (restore && b && b.focus && b !== doc.body) { try { b.focus({ preventScroll: true }) } catch (e) { b.focus() } }
  }
  function run(i) {
    var it = items[i], c = cur
    if (!it || it.sep) return
    close(true)
    try { it.run(c) } catch (e) { say("that did not work: " + (e && e.message || e)) }
  }
  function buttons() { return Array.prototype.slice.call(ul.querySelectorAll("[data-i]")) }
  function move(by, abs) {
    var bs = buttons(); if (!bs.length) return
    var at = bs.indexOf(doc.activeElement)
    var n = abs != null ? (abs < 0 ? bs.length - 1 : 0) : (at + by + bs.length) % bs.length
    if (at < 0 && abs == null) n = by > 0 ? 0 : bs.length - 1
    bs[n].focus()
  }

  // ── what the page says back ──
  var toastEl = null, toastT = 0
  function say(msg) {
    if (typeof root.liveToast === "function") { root.liveToast(msg, 4000); return }
    if (!toastEl) { toastEl = doc.createElement("div"); toastEl.className = "nbcm-toast"; toastEl.setAttribute("role", "status"); doc.body.appendChild(toastEl) }
    toastEl.textContent = msg; toastEl.classList.add("on")
    clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("on") }, 2200)
  }
  function fallbackCopy(t) {
    var ta = doc.createElement("textarea")
    ta.value = t; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0"
    doc.body.appendChild(ta); ta.select()
    var ok = false
    try { ok = doc.execCommand && doc.execCommand("copy") } catch (e) { ok = false }
    ta.parentNode.removeChild(ta)
    return !!ok
  }
  function copy(t, what) {
    var done = function (ok) { say(ok ? "copied " + what : "not copied: the browser kept the clipboard closed") }
    var cb = root.navigator && root.navigator.clipboard
    if (cb && cb.writeText) { cb.writeText(t).then(function () { done(true) }, function () { done(fallbackCopy(t)) }); return }
    done(fallbackCopy(t))
  }

  // ── the actions every board has ──
  function drawer() {
    var tab = doc.getElementById("liveTab"), side = doc.getElementById("liveSay"), ta = doc.querySelector("#liveChat textarea")
    return tab && side && ta ? { tab: tab, box: side, ta: ta } : null
  }
  function fr() { return /^fr/i.test((doc.body && doc.body.getAttribute("data-lang")) || "") }
  // the one way text goes into the drawer's draft: opened, added after what is there with a blank line between, the
  // caret at the end and the draft kept (its input event); never sent, sending stays the reader's own key
  function toDrawer(text) {
    var d = drawer(); if (!d) return null
    if (!d.box.classList.contains("open")) d.tab.click()
    var was = d.ta.value.replace(/\s+$/, "")
    d.ta.value = (was ? was + "\n\n" : "") + text
    d.ta.dispatchEvent(new root.Event("input", { bubbles: true }))
    d.ta.focus()
    try { d.ta.setSelectionRange(d.ta.value.length, d.ta.value.length) } catch (e) {}
    // the box grows to show what came in (its CSS caps it), and shows the end, where the caret is
    try { d.ta.style.height = "auto"; d.ta.style.height = (d.ta.scrollHeight + 2) + "px"; d.ta.scrollTop = d.ta.scrollHeight } catch (e) {}
    return d
  }
  // one format for Quote and Ask: "> " on each line, the lines kept, then an empty line for the reply
  function quoteInDrawer(t) { var s = lines(t, 4000); return s ? !!toDrawer(quote(s) + "\n\n") : false }
  function askText(ctx) {
    var what = ctx.ref ? "`" + ctx.ref + "`" : ctx.source ? ctx.source : ctx.selection ? "this passage" : "this part of the board"
    return "About " + what + (ctx.source && !ctx.anchor ? "" : " (" + link(ctx) + ")") + ":\n" + quote(lines(ctx.text, 1500)) + "\n\n"
  }
  function quotable(t) { return !!(t && t.closest && t.closest("[data-cm-quote]")) }
  // A chat message quoted (Ask on a drawer message): its words (the selection, or the whole message without its time line) as a blockquote,
  // lines kept, then a small link back to that message by its id, named by who and when so the session reads which message it is.
  // Typed as written: a real `>`.
  function quoteMessage(ctx, msg) {
    // its header's buttons (Reply…, the reactions) and the skipped parts (the reaction row) are no part of who or of the words
    var head = msg.querySelector("small"), hc = head ? head.cloneNode(true) : null
    if (hc) Array.prototype.forEach.call(hc.querySelectorAll("button"), function (n) { n.parentNode.removeChild(n) })
    var who = hc ? words(hc.textContent, 40).replace(/\s*·\s*/, " ") : "message"
    var body = ctx.selection
    if (!body) { var cp = msg.cloneNode(true); Array.prototype.forEach.call(cp.querySelectorAll("small, [data-cm-skip]"), function (n) { if (n.parentNode) n.parentNode.removeChild(n) }); body = textOf(cp) }
    return quote(lines(body, 1500)) + " [↩ " + who + "](#" + msg.id + ")"
  }
  // the reference Ask the agent puts in the drawer: a code line by its path:line, any other part as a drag would give it,
  // and a part with no reference of its own (a paragraph, a list item) as the section it sits in, at its own anchor
  function askRef(ctx) {
    var CR = (root.NB || {}).chatref
    if (!CR) return null
    var board = root.location.pathname
    if (ctx.ref) return { kind: "prline", label: CR.cut(ctx.ref), board: board, anchor: ctx.ref }
    var r = CR.refOf(ctx.el, board)
    if (r && ctx.anchor && r.anchor !== ctx.anchor.slice(1) && r.kind === "section") r = { kind: "section", label: ctx.label || r.label, board: board, anchor: ctx.anchor.slice(1) }
    return r || { kind: "section", label: ctx.label || "this part of the board", board: board, anchor: (ctx.anchor || "").slice(1) }
  }
  register({ id: "comment", section: "here", when: function (c) { return !!c.comment }, label: function (c) { return c.selection ? "Comment on the selection" : "Comment here" }, run: function (c) { c.comment(c) } })
  register({
    id: "quote", section: "here", chip: true, when: function (c) { return !!c.selection && quotable(c.target) && !!drawer() },
    label: function () { return fr() ? "Citer" : "Quote" },
    run: function (c) { quoteInDrawer(c.selection) },
  })
  register({
    id: "ask", section: "here", chip: true, when: function () { return !!drawer() },
    label: function (c) { return c.selection ? "Ask the agent about the selection" : "Ask the agent about this" },
    run: function (c) {
      var d = drawer(); if (!d) return
      if (!d.box.classList.contains("open")) d.tab.click()
      // with the reference chips (shared/chatref.js, the drawer's liveAddRef) the part goes in as a chip, the same one
      // a drag gives, and the box keeps only its quoted words, lines kept (nothing inside the drawer is a chip); without them, the reference is written out in the text
      // a message of the chat itself is quoted as it is: one blockquote that ends in a link to that very message. No chip and no
      // reference line, which would point at the whole conversation and show the same words a second time
      var msg = c.el && c.el.closest && c.el.closest("#liveMsgs .m[id]")
      var ref = msg || (c.target.closest && c.target.closest("#liveSay")) ? null : askRef(c), chip = !!(ref && root.liveAddRef && root.liveAddRef(ref))
      if (!toDrawer(msg ? quoteMessage(c, msg) + "\n\n" : chip ? quote(lines(c.text, 1500)) + "\n\n" : askText(c))) return
      // a part of a diagram goes with its picture: the drawing cut around it, edges included, attached as an image
      // the node under the pointer, not the block the menu speaks for (a board without part keys picks the whole figure)
      var t = c.target, part = t && t.closest && (t.closest('g.node, g.rough-node, g[id*="entity-"], g.cluster, g.edgeLabel, text.actor, text.messageText') || (t.ownerSVGElement ? t : null))
      var shot = snapshot(part || c.el)
      if (shot && root.liveAttachBlob) root.liveAttachBlob(shot.blob, shot.name).catch(function () {})
    },
  })
  // The drawing around a part of a diagram, as an SVG file: the part's box widened on every side so the edges that
  // reach it and their neighbours show, cut from a copy of the whole drawing (its own styles kept). Null off a drawing.
  function snapshot(el) {
    var svg = el && (el.ownerSVGElement || (el.closest && el.closest("svg")))
    if (!svg || el === svg || !svg.viewBox || !svg.viewBox.baseVal || !svg.viewBox.baseVal.width) return null
    var r = el.getBoundingClientRect(), sr = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal
    if (!r.width || !sr.width) return null
    var k = vb.width / sr.width, x = vb.x + (r.left - sr.left) * k, y = vb.y + (r.top - sr.top) * k, w = r.width * k, h = r.height * k
    var m = Math.max(40, Math.max(w, h) * 0.6)
    x = Math.max(vb.x, x - m); y = Math.max(vb.y, y - m)
    w = Math.min(vb.x + vb.width - x, w + 2 * m); h = Math.min(vb.y + vb.height - y, h + 2 * m)
    var copy = svg.cloneNode(true)
    copy.setAttribute("xmlns", "http://www.w3.org/2000/svg")
    copy.setAttribute("viewBox", [x, y, w, h].map(function (n) { return Math.round(n * 10) / 10 }).join(" "))
    copy.setAttribute("width", Math.round(w * 2)); copy.setAttribute("height", Math.round(h * 2))
    copy.removeAttribute("style")
    var label = String(el.textContent || "part").replace(/\s+/g, " ").trim().slice(0, 40) || "part"
    var text = new root.XMLSerializer().serializeToString(copy)
    return { blob: new root.Blob([text], { type: "image/svg+xml" }), name: label + ".svg" }
  }
  register({ id: "copy-link", section: "copy", when: function (c) { return !!c.anchor }, label: "Copy link to this", run: function (c) { copy(link(c), "the link") } })
  register({ id: "copy-text", section: "copy", when: function (c) { return !!c.text }, label: function (c) { return c.selection ? "Copy the selection" : c.textLabel || "Copy text" }, run: function (c) { copy(c.text, c.selection ? "the selection" : "the text") } })

  // ── the selection chip ──
  // Beside a selection made inside a data-cm-quote part: the chip actions that apply to it, as small buttons. It reads
  // the same registry and builds the same ctx as the menu, so Quote and Ask do here exactly what they do there.
  var chip = null, chipCtx = null, chipActs = []
  function chipMake() {
    if (chip) return
    chip = doc.createElement("div")
    chip.className = "nbcm-chip"; chip.id = "nbcmChip"; chip.hidden = true
    chip.setAttribute("role", "toolbar"); chip.setAttribute("aria-label", "On the selection")
    doc.body.appendChild(chip)
    // a press on the chip keeps the selection where it is
    chip.addEventListener("mousedown", function (e) { e.preventDefault() })
    chip.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-i]"); if (!b) return
      e.preventDefault(); e.stopPropagation()
      var a = chipActs[+b.getAttribute("data-i")], c = chipCtx
      chipHide()
      if (a) try { a.run(c) } catch (err) { say("that did not work: " + (err && err.message || err)) }
    })
  }
  function chipShown() { return !!chip && !chip.hidden }
  function chipHide() { if (chip) { chip.hidden = true; chip.innerHTML = "" } chipCtx = null; chipActs = [] }
  // the part the selection sits in, when it sits in one quotable part; null otherwise
  function chipPart() {
    var s = root.getSelection && root.getSelection()
    // a selection of only the skipped header has nothing to quote: no chip
    if (!s || s.isCollapsed || !s.rangeCount || !selText(s)) return null
    var n = s.getRangeAt(0).commonAncestorContainer
    if (n && n.nodeType !== 1) n = n.parentNode
    return n && n.closest && n.closest("[data-cm-quote]") ? n : null
  }
  function chipShow() {
    var n = chipPart()
    if (!n || isOpen()) { chipHide(); return false }
    var c = build(n, false), acts = actions.filter(function (a) {
      if (!a.chip || a.items) return false
      try { return !a.when || a.when(c) } catch (e) { return false }
    })
    if (!acts.length) { chipHide(); return false }
    chipMake()
    chipCtx = c; chipActs = acts
    chip.innerHTML = acts.map(function (a, i) { return '<button type="button" tabindex="-1" data-i="' + i + '" data-act="' + esc(a.id) + '">' + esc(typeof a.label === "function" ? a.label(c) : a.label) + "</button>" }).join("")
    chip.hidden = false
    // under the end of the selection, placed through the shared NB.place (flips above, stays inside the viewport)
    var lastRect = { left: 8, top: 8, right: 8, bottom: 8 }
    try {
      var r = root.getSelection().getRangeAt(0), rs = r.getClientRects ? r.getClientRects() : null, last = rs && rs.length ? rs[rs.length - 1] : r.getBoundingClientRect()
      lastRect = { left: last.right - 4, top: last.top, right: last.right, bottom: last.bottom }
    } catch (e) {}
    NB.place.apply(chip, lastRect, { gap: 6 })
    return true
  }

  // ── opening and closing ──
  function native(t) { return !t || !t.closest || !!t.closest(NATIVE) }
  if (doc && doc.addEventListener) {
    // bubbling: a widget that draws its own menu (it calls preventDefault) keeps it
    doc.addEventListener("contextmenu", function (e) {
      if (e.defaultPrevented || e.shiftKey) return
      var t = e.target && e.target.nodeType === 1 ? e.target : e.target && e.target.parentElement
      if (box && box.contains(t)) { e.preventDefault(); return }
      if (native(t)) return
      // the ContextMenu key and Shift+F10 also fire this event in some browsers, right after the keydown opened the menu
      if (isOpen() && Date.now() - opened < 400) { e.preventDefault(); return }
      if (open(t, { x: e.clientX, y: e.clientY })) { chipHide(); e.preventDefault() }
    })
    // the chip: once a selection is made (the mouse let go, a Shift+arrow released), gone when it collapses
    doc.addEventListener("mouseup", function (e) { if (chip && chip.contains(e.target)) return; setTimeout(chipShow, 0) })
    doc.addEventListener("keyup", function (e) { if (e.key === "Shift" || /^Arrow|^(Home|End)$/.test(e.key) || (e.key === "a" && (e.ctrlKey || e.metaKey))) setTimeout(chipShow, 0) })
    doc.addEventListener("selectionchange", function () { if (chipShown() && !chipPart()) chipHide() })
    // capture on the window, inlined before every template's script: while the menu is open its keys are its own
    root.addEventListener("keydown", function (e) {
      if (isOpen()) {
        var k = e.key
        if (k === "Escape") close(true)
        else if (k === "ArrowDown") move(1)
        else if (k === "ArrowUp") move(-1)
        else if (k === "Home") move(0, 0)
        else if (k === "End") move(0, -1)
        else if (k === "Enter" || k === " ") { var b = doc.activeElement; if (b && b.hasAttribute && b.hasAttribute("data-i")) run(+b.getAttribute("data-i")) }
        else if (k === "Tab") close(true)
        else if (k === "ContextMenu" || (k === "F10" && e.shiftKey)) close(true)
        // any other key is the menu's too: the page's own shortcuts (c, n, r…) wait until it is closed
        e.preventDefault(); e.stopImmediatePropagation()
        return
      }
      // Escape takes the chip away first, before the drawer hears it
      if (e.key === "Escape" && chipShown()) { chipHide(); e.preventDefault(); e.stopImmediatePropagation(); return }
      if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return
      var t = doc.activeElement || doc.body
      if (native(t)) return
      if (open(t, { keyboard: true })) { chipHide(); e.preventDefault(); e.stopImmediatePropagation() }
    }, true)
    root.addEventListener("pointerdown", function (e) { if (isOpen() && !box.contains(e.target)) close(false) }, true)
    root.addEventListener("mousedown", function (e) { if (isOpen() && !box.contains(e.target)) close(false) }, true)
    root.addEventListener("scroll", function (e) { if (isOpen() && !(e.target && e.target.nodeType === 1 && box.contains(e.target))) close(false); if (chipShown()) chipHide() }, true)
    root.addEventListener("resize", function () { close(false); chipHide() })
    root.addEventListener("blur", function () { close(false) })
  }

  NB.contextmenu = {
    installed: true, register: register, context: context, open: open, close: close, isOpen: isOpen, say: say, copy: copy,
    quote: quote, quoteInDrawer: quoteInDrawer,
    // the selection chip, shown for the current selection (false when it has nothing to offer) and its actions' ids
    chip: function () { return chipShow() ? chipActs.map(function (a) { return a.id }) : [] }, chipHide: chipHide,
    // what the menu would list on `target`, for a template's tests: [{ id, label, checked? }], separators left out
    items: function (target) { var c = build(target, false); return list(c).filter(function (x) { return !x.sep }).map(function (x) { return x.checked == null ? { id: x.id, label: x.label } : { id: x.id, label: x.label, checked: !!x.checked } }) },
    ctx: function () { return cur },
  }
})(typeof window !== "undefined" ? window : this);
