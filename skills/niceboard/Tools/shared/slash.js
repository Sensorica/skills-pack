// The / completion: the one picker of every text box on a board (shared/slash.js, demo#563), inlined in the live
// drawer's script as window.NB.slash. A / that starts a word, anywhere in a message, lists the installed skills, filtered as
// the reader types. The word is the one the caret is in.
//
//   NB.slash.install({ load, chat })
//     load()   a promise of the installed skills, [{ name, description }], asked once, on the first /
//     chat     { ta, form } for the drawer's chat box, which the list sits above; omit it when the page has no drawer
//     returns  { open() }, true while the list is shown, so the drawer's Escape leaves the key to the list first
//
// One picker serves every textarea on the page, the drawer chat and each comment, note, reply and "anything else" box alike
// (a sketch wall's own editor, .excalidraw, is the exception). It follows the box being typed in, and its keys run in the
// capture phase, so while the list is open Enter and Tab pick and Escape closes only the list, before the box's own keys see them.
//
// A pick writes /<Name> and one space over the word, puts the caret right after that space, and fires an input event, so the
// board saves it exactly as if it had been typed. The caret is set and read through the textarea's own selection API, which
// a live-markdown box (shared/mdlive.js) answers for the box the reader sees: the same keystrokes land the same caret
// in the drawer and in every popup.
;(function (root) {
  "use strict"
  function install(opts) {
    var doc = root.document, chat = opts && opts.chat, sk = { list: null, items: [], at: 0, ul: null, ta: null, fl: null }
    function open() { return !!sk.ul && !sk.ul.hidden }
    function close() { if (sk.ul) sk.ul.hidden = true }
    function load() {
      if (sk.list) return
      sk.list = []
      Promise.resolve(opts.load()).then(function (l) { sk.list = l || []; show() }).catch(function () {})
    }
    function isBox(t) { return !!t && t.tagName === "TEXTAREA" && !t.readOnly && !t.disabled && !(t.closest && t.closest(".excalidraw")) && !t.hasAttribute("data-noslash") }
    // the word the caret is in, when it starts with /: where it starts, where the caret is, and what follows the /
    function token() {
      var x = sk.ta
      if (!x) return null
      var v = x.value, end = x.selectionStart == null ? v.length : x.selectionStart, i = end
      while (i > 0 && " \t\n".indexOf(v.charAt(i - 1)) < 0) i--
      return v.charAt(i) === "/" ? { from: i, to: end, q: v.slice(i + 1, end) } : null
    }
    // in the drawer the list sits above the chat; over a comment box it floats under the box
    function place() {
      if (chat && sk.ta === chat.ta) {
        sk.fl = null
        if (sk.ul.parentNode !== chat.form) chat.form.appendChild(sk.ul)
        sk.ul.removeAttribute("style")
        return
      }
      if (sk.ul.parentNode !== doc.body) doc.body.appendChild(sk.ul)
      var vis = (sk.ta.__mdlive && sk.ta.__mdlive.box) || sk.ta, r = vis.getBoundingClientRect(), s = root.getSelection && root.getSelection()
      // live markdown hides the textarea behind its box: measure the box, and the caret inside it when there is one
      if (vis !== sk.ta && s && s.rangeCount && vis.contains(s.anchorNode)) {
        var c = s.getRangeAt(0).cloneRange()
        c.collapse(false)
        var cr = c.getBoundingClientRect()
        if (cr.height) r = { left: cr.left, top: cr.top, bottom: cr.bottom, width: r.right - cr.left }
      }
      var below = root.innerHeight - r.bottom > 220, w = Math.max(240, Math.min(r.width, 480))
      // the position is shared/place.js (flipped, clamped, scrolling when too tall), applied by show once the rows are in
      sk.fl = { r: r, below: below, w: w }
      sk.ul.style.cssText = "position:fixed;z-index:420;width:" + w + "px;right:auto;bottom:auto"
    }
    function show() {
      var t = token()
      if (!t || !sk.list) { close(); return }
      var q = t.q.toLowerCase()
      var hit = sk.list.filter(function (x) { return x.name.toLowerCase().indexOf(q) === 0 }).concat(sk.list.filter(function (x) { return x.name.toLowerCase().indexOf(q) > 0 }))
      sk.items = hit.slice(0, 8)
      if (!sk.items.length) { close(); return }
      if (!sk.ul) { sk.ul = doc.createElement("ul"); sk.ul.id = "liveSkills"; sk.ul.setAttribute("role", "listbox") }
      place()
      sk.ul.innerHTML = ""
      sk.at = Math.min(sk.at, sk.items.length - 1)
      sk.items.forEach(function (x, i) {
        var li = doc.createElement("li"), b = doc.createElement("b"), d = doc.createElement("span")
        li.setAttribute("role", "option")
        b.textContent = "/" + x.name
        d.textContent = x.description
        li.appendChild(b); li.appendChild(d)
        if (i === sk.at) li.className = "on"
        li.onmousedown = function (e) { e.preventDefault(); pick(i) }
        sk.ul.appendChild(li)
      })
      sk.ul.hidden = false
      if (sk.fl && root.NB && root.NB.place) root.NB.place.apply(sk.ul, sk.fl.r, { gap: 4, width: sk.fl.w, prefer: sk.fl.below ? "below" : "above" })
    }
    // the pick is written like typing: an input event, so the board saves a comment exactly as if the reader had typed it
    function pick(i) {
      var x = sk.items[i], t = token(), box = sk.ta
      if (!x || !t) return
      var v = box.value, ins = "/" + x.name + " "
      box.value = v.slice(0, t.from) + ins + v.slice(t.to).replace(/^ /, "")
      close()
      box.focus()
      var c = t.from + ins.length
      try { box.setSelectionRange(c, c) } catch (e) {}
      box.dispatchEvent(new root.Event("input", { bubbles: true }))
    }
    doc.addEventListener("input", function (e) {
      var t = e.target
      if (!isBox(t)) return
      if (sk.ta !== t) close()
      sk.ta = t; sk.at = 0
      if (token()) load()
      show()
    })
    doc.addEventListener("focusin", function (e) {
      var t = e.target
      if (!isBox(t)) return
      if (sk.ta !== t) close()
      sk.ta = t
      if (token()) load()
    })
    doc.addEventListener("click", function (e) {
      if (isBox(e.target) && e.target === sk.ta) show()
      else if (sk.ul && !sk.ul.contains(e.target)) close()
    })
    doc.addEventListener("keydown", function (e) {
      // a key pressed while an IME composes belongs to the IME: the Enter that commits a candidate never picks a skill
      if (!open() || e.target !== sk.ta || e.isComposing || e.keyCode === 229) return
      var n = sk.items.length
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); sk.at = (sk.at + (e.key === "ArrowDown" ? 1 : n - 1)) % n; show(); return }
      if ((e.key === "Enter" && !e.ctrlKey && !e.metaKey) || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); pick(sk.at); return }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close() }
    }, true)
    return { open: open }
  }

  var api = { install: install }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else { root.NB = root.NB || {}; root.NB.slash = api }
})(typeof window !== "undefined" ? window : this)
