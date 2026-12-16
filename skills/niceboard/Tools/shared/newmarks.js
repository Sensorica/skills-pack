// shared/newmarks.js: the "new" badges of the requirements and architecture boards, inlined after their own
// script. The build (shared/newmarks.ts) stamps every element it added or changed with data-new="<content hash>"
// and keeps the stamp for as long as that version stands. A badge is one version of one element: it stays until
// the reader dismisses it, a dismissal holds for that version only, so a later change badges it again. Dismissals live
// under BRAINSTORM_KEY + ":v1:new", the key and the shape BoardRuntime.js keeps for the brainstorm board.
// The badges sit in their own layer, so their words never enter a row, a note or the reader's answers. Elements are
// found again on every redraw, because rows re-sort, threads re-mount and Live morphs the page in place.
;(function () {
  var KEY = (window.BRAINSTORM_KEY || "brainstorm") + ":v1:new"
  var EPHEMERAL = /[?&]ephemeral\b/.test(location.search)
  var T = function (k, v) { return window.NB && window.NB.t ? window.NB.t(k, v) : k }
  var W = {
    get tag() { return T("new.tag") }, get read() { return T("new.read") }, get all() { return T("new.all") }, get list() { return T("new.list") }, get head() { return T("new.head") },
    n: function (k) { return T(k > 1 ? "new.many" : "new.one", { n: k }) }
  }
  var mem = null, box = null, bar = null, count = null, list = null
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  function flat(s) { return String(s || "").replace(/​/g, "").replace(/\s+/g, " ").trim() }
  function versionOf(el) { return el.getAttribute("data-nk") + "@" + el.getAttribute("data-new") }
  function dismissed() {
    if (EPHEMERAL) return mem || {}
    try { var o = JSON.parse(localStorage.getItem(KEY) || "null"); return o && o.dismissed ? o.dismissed : {} } catch (e) { return mem || {} }
  }
  function keep(d) {
    if (EPHEMERAL) { mem = d; return }
    try { localStorage.setItem(KEY, JSON.stringify({ dismissed: d })) } catch (e) { mem = d }
  }
  // the side panel shows a copy of a spec section: the copy is not a second change
  function stamped() { return $$("[data-new][data-nk]").filter(function (el) { return !el.closest("#panel") }) }
  function open() { var gone = dismissed(); return stamped().filter(function (el) { return !gone[versionOf(el)] }) }
  // a dismissal is kept while its version is on the page; one for a version that changed or left is dropped
  function dismiss(versions) {
    var gone = dismissed(), here = {}, kept = {}
    stamped().forEach(function (el) { here[versionOf(el)] = 1 })
    Object.keys(gone).concat(versions).forEach(function (v) { if (here[v]) kept[v] = 1 })
    keep(kept); draw()
  }
  // the zone of an element: its nearest section (or the header) that carries its own heading
  function zoneOf(el) {
    for (var p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (p.tagName === "HEADER") return { el: p, h: p.querySelector("h1") }
      if (p.tagName === "SECTION") { var h = p.querySelector(":scope > h2"); if (h) return { el: p, h: h } }
    }
    return null
  }
  function zoneWords(el) {
    var z = zoneOf(el)
    return !z ? "" : z.el.tagName === "HEADER" ? W.head : flat(z.h ? z.h.textContent : "")
  }
  function shortWords(el) {
    var t = el.querySelector(".stmt, .q-head b, .adr-head b, .rtitle, :scope > h3, .ihead") || el
    return flat(t.textContent).slice(0, 60)
  }
  function draw() {
    if (!box) { box = document.createElement("div"); box.className = "newmarks"; box.setAttribute("aria-live", "polite"); document.body.appendChild(box) }
    box.innerHTML = ""
    var now = open(), heads = []
    // data-newopen marks an element whose badge is showing, for a template's own CSS: it goes with the badge, the build's data-new does not
    $$("[data-newopen]").forEach(function (el) { el.removeAttribute("data-newopen") })
    now.forEach(function (el) { el.setAttribute("data-newopen", "") })
    now.forEach(function (el) {
      var m = document.createElement("span"); m.className = "newmark"; m.newFor = el
      var t = document.createElement("span"); t.textContent = W.tag; m.appendChild(t)
      var x = document.createElement("button"); x.type = "button"; x.textContent = "×"; x.title = W.read; x.setAttribute("aria-label", W.read + ": " + flat(el.textContent).slice(0, 60))
      x.addEventListener("click", function (e) { e.stopPropagation(); dismiss([versionOf(el)]) })
      m.appendChild(x); box.appendChild(m)
      var z = zoneOf(el)
      if (z && z.h && heads.indexOf(z.h) < 0) heads.push(z.h)
    })
    heads.forEach(function (h) { var d = document.createElement("span"); d.className = "newzone"; d.newFor = h; d.title = W.tag; d.textContent = "●"; box.appendChild(d) })
    var nav = document.querySelector(".bar")
    if (nav && !bar) {
      // the count opens the quick list; marking all read keeps its own button beside it
      bar = document.createElement("span"); bar.className = "newgroup"
      count = document.createElement("button"); count.type = "button"; count.className = "btn newall"; count.id = "newAll"
      count.setAttribute("aria-haspopup", "true"); count.setAttribute("aria-expanded", "false"); count.setAttribute("aria-controls", "newList")
      count.addEventListener("click", function (e) { e.stopPropagation(); if (listOpen()) closeList(); else openList() })
      var all = document.createElement("button"); all.type = "button"; all.className = "btn newallread"; all.id = "newAllRead"; all.textContent = W.all
      all.addEventListener("click", function () { closeList(); dismiss(open().map(versionOf)) })
      bar.appendChild(count); bar.appendChild(all)
      var sp = nav.querySelector(".sp"); nav.insertBefore(bar, sp ? sp.nextSibling : null)
    }
    if (bar) { bar.hidden = !now.length; count.textContent = now.length ? W.n(now.length) : ""; count.title = W.list }
    if (listOpen()) { if (now.length) fill(false); else closeList() }
    place()
  }
  function listOpen() { return !!list && !list.hidden }
  function fill(focusFirst) {
    var ul = list.querySelector("ul"); ul.innerHTML = ""
    open().forEach(function (el) {
      var li = document.createElement("li")
      var go = document.createElement("button"); go.type = "button"; go.className = "newgo"
      var z = document.createElement("b"); z.textContent = zoneWords(el); go.appendChild(z)
      var s = document.createElement("span"); s.textContent = shortWords(el); go.appendChild(s)
      go.addEventListener("click", function () { closeList(); flash(el) })
      var x = document.createElement("button"); x.type = "button"; x.className = "newx"; x.textContent = "×"; x.title = W.read; x.setAttribute("aria-label", W.read + ": " + shortWords(el))
      x.addEventListener("click", function (e) { e.stopPropagation(); dismiss([versionOf(el)]); var b = list && list.querySelector(".newgo"); if (b) b.focus(); else if (count) count.focus() })
      li.appendChild(go); li.appendChild(x); ul.appendChild(li)
    })
    if (focusFirst) { var f = ul.querySelector(".newgo"); if (f) f.focus() }
  }
  function openList() {
    if (!list) {
      list = document.createElement("div"); list.id = "newList"; list.className = "newlist"; list.setAttribute("role", "dialog"); list.setAttribute("aria-label", W.list)
      list.appendChild(document.createElement("ul"))
      list.addEventListener("keydown", function (e) {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
        var bs = $$("button", list), i = bs.indexOf(document.activeElement)
        if (i < 0) return
        e.preventDefault(); bs[(i + (e.key === "ArrowDown" ? 1 : bs.length - 1)) % bs.length].focus()
      })
      list.addEventListener("click", function (e) { e.stopPropagation() })
      document.body.appendChild(list)
    }
    list.hidden = false; fill(true)
    var r = count.getBoundingClientRect()
    // shared/place.js: under the count, flipped above or to the left when there is no room, scrolling when too tall; kept so on resize and scroll
    window.NB.place.apply(list, r, { gap: 6 })
    if (!list.__placed) { list.__placed = true; window.NB.place.track(list, function () { return count.getBoundingClientRect() }, { gap: 6 }) }
    count.setAttribute("aria-expanded", "true")
  }
  function closeList() {
    if (!listOpen()) return
    list.hidden = true; if (count) count.setAttribute("aria-expanded", "false")
  }
  function flash(el) {
    try { el.scrollIntoView({ block: "center", behavior: "smooth" }) } catch (e) { el.scrollIntoView() }
    el.classList.remove("newflash"); void el.offsetWidth; el.classList.add("newflash")
    setTimeout(function () { el.classList.remove("newflash") }, 1800)
  }
  // Esc closes the list first and goes no further, and a click elsewhere closes it
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && listOpen()) { e.preventDefault(); e.stopImmediatePropagation(); closeList(); if (count) count.focus() }
  }, true)
  document.addEventListener("click", function () { closeList() })
  /** the box of the last line of an element's text, or null where there is no layout to measure */
  function endOf(el) {
    var range = document.createRange && document.createRange()
    if (!range || !range.getClientRects) return null
    range.selectNodeContents(el)
    var rs = range.getClientRects(), last = rs.length ? rs[rs.length - 1] : null
    return last && last.width ? last : null
  }
  function place() {
    if (!box) return
    var sx = window.scrollX || 0, sy = window.scrollY || 0, ms = Array.prototype.slice.call(box.children)
    // every read first, then every write: a read after each pill's write forced a layout per pill, 754 of them
    // on a board of 59 components each time a map changed level or went full page
    var at = ms.map(function (m) {
      var r = m.newFor && m.newFor.isConnected ? m.newFor.getBoundingClientRect() : null
      if (!r || (!r.width && !r.height)) return null
      // a one-line item (a relation) has no border to sit on: the pill follows its text instead of covering it
      return { r: r, e: !m.classList.contains("newzone") && m.newFor.tagName === "LI" ? endOf(m.newFor) : null }
    })
    ms.forEach(function (m, i) { m.hidden = !at[i] })
    var hs = ms.map(function (m, i) { return at[i] && at[i].e ? m.offsetHeight : 0 })
    ms.forEach(function (m, i) {
      var a = at[i]; if (!a) return
      var r = a.r, e = a.e
      if (m.classList.contains("newzone")) { m.style.left = (r.right + sx + 4) + "px"; m.style.top = (r.top + sy) + "px" }
      else if (e) { m.style.left = (e.right + sx + 6) + "px"; m.style.top = (e.top + sy + (e.height - hs[i]) / 2) + "px" }
      else { m.style.left = (r.left + sx - 6) + "px"; m.style.top = (r.top + sy - 10) + "px" }
    })
  }
  // a re-sort, a thread mounting or a Live morph adds or moves stamped elements: draw again on the next frame
  var due = false
  function soon() { if (due) return; due = true; (window.requestAnimationFrame || setTimeout)(function () { due = false; draw() }) }
  window.brainstormNew = { open: function () { return open().map(versionOf) }, dismiss: dismiss }
  draw()
  var main = document.querySelector("main")
  if (main && window.MutationObserver) new window.MutationObserver(function (rs) {
    if (rs.some(function (r) { return r.type === "childList" || r.attributeName === "data-new" || r.attributeName === "hidden" })) soon()
  }).observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-new", "hidden"] })
  window.addEventListener("resize", place)
  window.addEventListener("load", place)
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(place)
  if (window.ResizeObserver && main) new window.ResizeObserver(place).observe(main)
})()
