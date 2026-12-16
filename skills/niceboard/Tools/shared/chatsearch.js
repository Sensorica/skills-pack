// Quick search in a thread of messages. The the agent drawer's conversation mounts it; any board's thread can reuse it.
//
// Matching is loose on case and accents (a search for a word finds it with or without its accents): both sides are folded one character at a time, so an
// offset in the folded text is an offset in the original. A match is shown by wrapping it in <mark class="nbs-hit"> inside the
// text node that holds it, and by nothing else: no element is moved, added around or removed, so the markdown rendering of a
// message is never broken. A match that spans two elements (« a <b>b</b> ») is not found: the search reads one text node at a time.
// The header line of a message, buttons, boxes, scripts and styles, and anything marked data-nosearch (the drawer's "new messages" divider), are not searched.
//
//   NB.chatsearch.fold(s) / matches(text, q) / mark(root, q) / clear(root)    the pure part, what the tests read
//   NB.chatsearch.create({ root, input, count })                              the controller: set(q), step(±1), refresh(), clear()
//
// The query is never stored: a search box is exempt from the drafts rule.
;(function (root) {
  "use strict"
  var NB = root.NB = root.NB || {}
  if (NB.chatsearch) return

  var SKIP = "small,button,textarea,input,select,script,style,mark,[data-nosearch]"

  // one character in, one character out, so folded offsets are original offsets
  function foldChar(ch) {
    var f = ch.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    return f.length ? f.charAt(0) : ch
  }
  function fold(s) {
    s = String(s == null ? "" : s)
    var out = ""
    for (var i = 0; i < s.length; i++) out += foldChar(s.charAt(i))
    return out
  }
  // [start, end] pairs of the query in the text, non-overlapping, left to right
  function matches(text, q) {
    var needle = fold(String(q == null ? "" : q).trim())
    if (!needle) return []
    var hay = fold(text), out = [], at = 0, i
    // a combining mark kept apart from its letter (e + U+0301) folds to the letter plus nothing: drop it from the haystack, remembering where it was
    var map = []
    var clean = ""
    for (var k = 0; k < hay.length; k++) {
      var c = String(text).charAt(k)
      if (/[̀-ͯ]/.test(c)) continue
      map.push(k)
      clean += hay.charAt(k)
    }
    while ((i = clean.indexOf(needle, at)) >= 0) {
      var s = map[i], e = map[i + needle.length - 1] + 1
      while (e < hay.length && /[̀-ͯ]/.test(String(text).charAt(e))) e++
      out.push([s, e])
      at = i + needle.length
    }
    return out
  }

  function textNodes(rootEl) {
    var doc = rootEl.ownerDocument, out = []
    var w = doc.createTreeWalker(rootEl, 4 /* SHOW_TEXT */, null)
    var n
    while ((n = w.nextNode())) {
      var p = n.parentElement
      if (!p || !n.nodeValue || (p.closest && p.closest(SKIP))) continue
      out.push(n)
    }
    return out
  }

  function clear(rootEl) {
    var ms = rootEl.querySelectorAll("mark.nbs-hit")
    for (var i = 0; i < ms.length; i++) {
      var m = ms[i], p = m.parentNode
      if (!p) continue
      p.replaceChild(m.ownerDocument.createTextNode(m.textContent), m)
    }
    rootEl.normalize()
  }

  // wraps every match of q under rootEl, returns the marks in document order; a previous pass is cleared first
  function mark(rootEl, q) {
    clear(rootEl)
    var doc = rootEl.ownerDocument, all = []
    if (!String(q == null ? "" : q).trim()) return all
    var nodes = textNodes(rootEl)
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i], t = n.nodeValue, ms = matches(t, q)
      if (!ms.length) continue
      var frag = doc.createDocumentFragment(), pos = 0
      for (var j = 0; j < ms.length; j++) {
        if (ms[j][0] > pos) frag.appendChild(doc.createTextNode(t.slice(pos, ms[j][0])))
        var m = doc.createElement("mark")
        m.className = "nbs-hit"
        m.appendChild(doc.createTextNode(t.slice(ms[j][0], ms[j][1])))
        frag.appendChild(m)
        all.push(m)
        pos = ms[j][1]
      }
      if (pos < t.length) frag.appendChild(doc.createTextNode(t.slice(pos)))
      n.parentNode.replaceChild(frag, n)
    }
    return all
  }

  // the controller: one query, its marks, one current match, and the "3 / 12" in the count element
  function create(o) {
    var rootEl = o.root, countEl = o.count, query = "", marks = [], cur = 0
    function show(scroll) {
      for (var i = 0; i < marks.length; i++) marks[i].classList.toggle("nbs-cur", i === cur)
      if (countEl) countEl.textContent = !query.trim() ? "" : marks.length ? (cur + 1) + " / " + marks.length : "0 / 0"
      if (scroll && marks[cur] && marks[cur].scrollIntoView) marks[cur].scrollIntoView({ block: "center" })
    }
    function run(scroll) {
      marks = mark(rootEl, query)
      if (cur >= marks.length) cur = marks.length ? marks.length - 1 : 0
      show(scroll)
    }
    return {
      set: function (q) { query = String(q == null ? "" : q); cur = 0; run(true) },
      // the thread was redrawn: highlight it again where the reader was; the view moves to the current match only when asked
      refresh: function (scroll) { if (query.trim()) run(!!scroll) },
      step: function (d) { if (!marks.length) return; cur = (cur + d + marks.length) % marks.length; show(true) },
      clear: function () { query = ""; cur = 0; marks = []; clear(rootEl); show(false) },
      query: function () { return query },
      total: function () { return marks.length },
      index: function () { return marks.length ? cur : -1 }
    }
  }

  var api = { fold: fold, matches: matches, mark: mark, clear: clear, create: create }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  NB.chatsearch = api
})(typeof window !== "undefined" ? window : this);
