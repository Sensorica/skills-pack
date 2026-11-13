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
// A template adds its own through the registry, after this module is inlined:
//
//   NB.contextmenu.context(fn)     fn(ctx) runs before the items are listed and may set what the part is:
//                                  ctx.el, ctx.anchor ("#…"), ctx.text, ctx.textLabel, ctx.ref (a short name, path:line),
//                                  ctx.comment (a function that opens the template's own comment box)
//   NB.contextmenu.register(a)     a = { id, section: "here" | "board" | "copy", when(ctx), label: string | fn(ctx), run(ctx) }
//                                  or { id, section, when, items(ctx) => [{ label, run, checked? }] } for a list (a card's
//                                  options); an id registered again replaces the first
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
  var FRAME_IDS = /^(view|app|ed|side|panel|tabs|pins|errs|nbcm)$/

  function register(a) {
    if (!a || !a.id) return
    actions = actions.filter(function (x) { return x.id !== a.id })
    actions.push(a)
  }
  function context(fn) { if (typeof fn === "function" && contexts.indexOf(fn) < 0) contexts.push(fn) }

  // ── the part under the pointer ──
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
    var t = String(s.toString() || "").trim()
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
    var ctx = { target: target, el: el, selection: sel, keyboard: !!keyboard, anchor: anchorOf(el), text: sel || textOf(el), textLabel: "", ref: "", label: "", comment: null }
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
    var W = root.innerWidth || 1024, H = root.innerHeight || 768
    if (x == null || y == null) {
      var r = target.getBoundingClientRect ? target.getBoundingClientRect() : { left: 8, top: 8, height: 0 }
      x = r.left + 8; y = r.top + Math.min(r.height || 0, 24)
    }
    box.style.left = "0px"; box.style.top = "0px"
    var w = box.offsetWidth || 0, h = box.offsetHeight || 0
    if (x + w > W - 8) x = Math.max(8, x - w)
    if (y + h > H - 8) y = Math.max(8, y - h)
    box.style.left = Math.max(8, Math.min(x, W - w - 8)) + "px"
    box.style.top = Math.max(8, Math.min(y, H - h - 8)) + "px"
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
  function askText(ctx) {
    var what = ctx.ref ? "`" + ctx.ref + "`" : ctx.selection ? "this passage" : "this part of the board"
    return "About " + what + " (" + link(ctx) + "):\n" + quote(words(ctx.text, 400)) + "\n\n"
  }
  register({ id: "comment", section: "here", when: function (c) { return !!c.comment }, label: function (c) { return c.selection ? "Comment on the selection" : "Comment here" }, run: function (c) { c.comment(c) } })
  register({
    id: "ask", section: "here", when: function () { return !!drawer() },
    label: function (c) { return c.selection ? "Ask the agent about the selection" : "Ask the agent about this" },
    run: function (c) {
      var d = drawer(); if (!d) return
      if (!d.box.classList.contains("open")) d.tab.click()
      var was = d.ta.value.replace(/\s+$/, "")
      d.ta.value = (was ? was + "\n\n" : "") + askText(c)
      d.ta.dispatchEvent(new root.Event("input", { bubbles: true }))
      d.ta.focus()
      try { d.ta.setSelectionRange(d.ta.value.length, d.ta.value.length) } catch (e) {}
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
      if (open(t, { x: e.clientX, y: e.clientY })) e.preventDefault()
    })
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
      if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return
      var t = doc.activeElement || doc.body
      if (native(t)) return
      if (open(t, { keyboard: true })) { e.preventDefault(); e.stopImmediatePropagation() }
    }, true)
    root.addEventListener("pointerdown", function (e) { if (isOpen() && !box.contains(e.target)) close(false) }, true)
    root.addEventListener("mousedown", function (e) { if (isOpen() && !box.contains(e.target)) close(false) }, true)
    root.addEventListener("scroll", function (e) { if (isOpen() && !(e.target && e.target.nodeType === 1 && box.contains(e.target))) close(false) }, true)
    root.addEventListener("resize", function () { close(false) })
    root.addEventListener("blur", function () { close(false) })
  }

  NB.contextmenu = {
    installed: true, register: register, context: context, open: open, close: close, isOpen: isOpen, say: say, copy: copy,
    // what the menu would list on `target`, for a template's tests: [{ id, label, checked? }], separators left out
    items: function (target) { var c = build(target, false); return list(c).filter(function (x) { return !x.sep }).map(function (x) { return x.checked == null ? { id: x.id, label: x.label } : { id: x.id, label: x.label, checked: !!x.checked } }) },
    ctx: function () { return cur },
  }
})(typeof window !== "undefined" ? window : this);
