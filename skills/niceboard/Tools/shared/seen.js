// Which messages of a thread the reader has really seen.
//
// A message of the session counts as seen only when it was visible to the reader: the thread's drawer is open, the tab is visible
// (document.visibilityState), the window has focus, the message itself is in the thread's viewport (IntersectionObserver: at least
// half of it, or half of the viewport when it is taller than that), and all four held for a second. Any of them lost during that
// second starts it over. Each message is judged on its own, so scrolling to the bottom does not mark what sits above.
//
// What the reader sees: every unseen message carries `.unseen` and a "new" pill in its header line, a "new messages" divider sits right above
// the first unseen one, and a jump control shows (with the count and a direction) while that first one is out of the viewport. Each
// marker clears the moment its message is seen, and the divider moves down to the next unseen message, then goes.
//
// Seen state is kept per board in localStorage as an array of message ids (`key`); ids the thread no longer holds are dropped at
// each write so the array does not grow for ever. A page that must keep nothing (`persist: false`, the ephemeral page) keeps it in
// memory only. A message at or before `legacy`, the older drawer's single read mark, counts as seen.
//
//   NB.seen.create({ root, jump, storage, key, persist, legacy, delay, labels, onChange })
//     root     the thread's scroller; its children carry data-sid="<message id>"
//     jump     the button for "jump to the first new message" (optional)
//     labels   () => { divider, nw, jump(n, "up" | "down") }, read at each paint, so a language follows the page
//     onChange (unseen count) is called whenever the count may have moved
//   .setThread([{ id, at, counted }])  .observe()  .paint()  .setActive(bool)  .mark(id)  .markAll()  .isSeen(id)  .unseen()  .count()  .sweep()
//
// The thread's text is searched by shared/chatsearch.js: the pill sits in the header line it skips, and the divider says so with data-nosearch.
;(function (root) {
  "use strict"
  var NB = root.NB = root.NB || {}
  if (NB.seen) return

  var FALLBACK = { divider: "New messages", nw: "new", jump: function (n) { return n + " new" } }

  function create(o) {
    var rootEl = o.root, doc = rootEl.ownerDocument, win = doc.defaultView || root
    var delay = o.delay || 1000, legacy = o.legacy || "", jump = o.jump || null
    var thread = [], byId = {}, seen = {}, vis = {}, timers = {}, active = false, io = null
    var IO = win.IntersectionObserver

    try {
      var raw = o.storage && o.storage.getItem(o.key), arr = raw ? JSON.parse(raw) : null
      if (Array.isArray(arr)) arr.forEach(function (id) { seen[String(id)] = 1 })
    } catch (e) {}

    function labels() { var l = o.labels && o.labels(); return l || FALLBACK }
    function save() {
      if (!o.persist || !o.storage) return
      var ids = Object.keys(seen)
      if (thread.length) ids = ids.filter(function (id) { return byId[id] })
      try { o.storage.setItem(o.key, JSON.stringify(ids)) } catch (e) {}
    }
    function isSeen(id) { var e = byId[id]; return !!seen[id] || !!(e && legacy && e.at && e.at <= legacy) }
    function unseen() { return thread.filter(function (e) { return e.counted && !isSeen(e.id) }).map(function (e) { return e.id }) }
    function count() { return unseen().length }
    function changed() { if (o.onChange) o.onChange(count()) }

    // the four conditions that are not about one message
    function gate() { return active && doc.visibilityState === "visible" && (typeof doc.hasFocus !== "function" || doc.hasFocus()) }
    // at least half of the message, or half of the viewport when the message is taller than that
    function inView(en) {
      if (!en.isIntersecting) return false
      if (en.intersectionRatio >= 0.5) return true
      var rb = en.rootBounds, ir = en.intersectionRect
      return !!(rb && ir && rb.height > 0 && ir.height >= rb.height * 0.5)
    }

    function disarm(id) { if (timers[id] != null) { win.clearTimeout(timers[id]); delete timers[id] } }
    function judge(id) {
      var e = byId[id]
      if (!e || !e.counted || isSeen(id)) { disarm(id); return }
      if (gate() && vis[id]) {
        if (timers[id] == null) {
          timers[id] = win.setTimeout(function () {
            delete timers[id]
            if (gate() && vis[id] && !isSeen(id)) mark(id)
          }, delay)
        }
      } else disarm(id)
    }
    function judgeAll() { Object.keys(byId).forEach(judge); Object.keys(timers).forEach(function (id) { if (!byId[id]) disarm(id) }) }

    function mark(id) {
      id = String(id)
      seen[id] = 1
      disarm(id)
      save()
      paint()
      changed()
    }

    // one act for the whole backlog: every message still unseen is seen, kept, repainted and counted once
    function markAll() {
      var ids = unseen()
      if (!ids.length) return 0
      ids.forEach(function (id) { seen[id] = 1; disarm(id) })
      save()
      paint()
      changed()
      return ids.length
    }

    function firstUnseenEl() { return rootEl.querySelector(".unseen") }
    function paintJump(first) {
      if (!jump) return
      first = first || firstUnseenEl()
      var n = count()
      if (!n || !first || vis[first.getAttribute("data-sid")] !== false) { jump.hidden = true; return }
      var above = first.getBoundingClientRect().top < rootEl.getBoundingClientRect().top
      jump.textContent = labels().jump(n, above ? "up" : "down")
      jump.hidden = false
    }

    // the pill, the class and the divider, from the state: safe to call after every redraw and after every change
    function paint() {
      var L = labels(), els = rootEl.querySelectorAll("[data-sid]"), first = null
      Array.prototype.forEach.call(els, function (el) {
        var id = el.getAttribute("data-sid"), e = byId[id], un = !!(e && e.counted && !isSeen(id))
        el.classList.toggle("unseen", un)
        var pill = el.querySelector(".nw")
        if (un && !pill) {
          pill = doc.createElement("i")
          pill.className = "nw"
          var host = el.querySelector("small") || el
          host.insertBefore(pill, host.firstChild)
        }
        if (un) pill.textContent = L.nw
        else if (pill) pill.parentNode.removeChild(pill)
        if (un && !first) first = el
      })
      Array.prototype.forEach.call(rootEl.querySelectorAll("[data-newdiv]"), function (d) { d.parentNode.removeChild(d) })
      if (first && first.parentNode) {
        var div = doc.createElement("div")
        div.className = "newdiv"
        div.setAttribute("data-newdiv", "")
        div.setAttribute("data-nosearch", "")
        div.setAttribute("role", "separator")
        div.textContent = L.divider
        first.parentNode.insertBefore(div, first)
      }
      paintJump(first)
    }

    function onEntries(entries) {
      entries.forEach(function (en) {
        var id = en.target && en.target.getAttribute && en.target.getAttribute("data-sid")
        if (id == null) return
        vis[id] = inView(en)
        judge(id)
      })
      paintJump()
    }
    // a page without IntersectionObserver reads the same thing from the layout, on scroll and on every state change
    function sweep() {
      var rb = rootEl.getBoundingClientRect()
      Array.prototype.forEach.call(rootEl.querySelectorAll("[data-sid]"), function (el) {
        var r = el.getBoundingClientRect(), h = Math.max(0, Math.min(r.bottom, rb.bottom) - Math.max(r.top, rb.top))
        var id = el.getAttribute("data-sid")
        vis[id] = h > 0 && (h >= (r.height || 1) * 0.5 || h >= rb.height * 0.5)
        judge(id)
      })
      paintJump()
    }
    // after every redraw of the thread: watch the elements now in it
    function observe() {
      disarmAll()
      vis = {}
      if (IO) {
        if (io) io.disconnect()
        else io = new IO(onEntries, { root: rootEl, threshold: [0, 0.25, 0.5, 0.75, 1] })
        Array.prototype.forEach.call(rootEl.querySelectorAll("[data-sid]"), function (el) { io.observe(el) })
      } else sweep()
    }
    function disarmAll() { Object.keys(timers).forEach(disarm) }

    function setThread(list) {
      thread = (list || []).map(function (e) { return { id: String(e.id), at: e.at || "", counted: !!e.counted } })
      byId = {}
      thread.forEach(function (e) { byId[e.id] = e })
      judgeAll()
      changed()
    }
    function setActive(b) { active = !!b; if (!IO) sweep(); judgeAll(); paintJump() }

    doc.addEventListener("visibilitychange", judgeAll)
    win.addEventListener("focus", judgeAll)
    win.addEventListener("blur", judgeAll)
    if (!IO) rootEl.addEventListener("scroll", sweep)
    if (jump) jump.onclick = function () { var f = firstUnseenEl(); if (f && f.scrollIntoView) f.scrollIntoView({ block: "start" }) }

    return { setThread: setThread, observe: observe, paint: paint, setActive: setActive, mark: mark, markAll: markAll, isSeen: isSeen, unseen: unseen, count: count, sweep: sweep }
  }

  var api = { create: create }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  NB.seen = api
})(typeof window !== "undefined" ? window : this);
