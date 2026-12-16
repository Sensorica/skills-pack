// shared/picker.js: the entity picker a board opens with Ctrl+K or Ctrl+P, or its bar's search button: a fuzzy list
// over the board's own things (an architecture board's components, interfaces and relations), the one picked handed
// back to the template, which takes the reader there. Inlined after shared/fuzzy.js as window.NB.picker; its look is
// shared/picker.css.
//
//   var K = NB.picker({ items, choose, button, placeholder, empty })
//     items()        [{ key, label, sub, kind, words }]: label is what a row shows and what is matched first, words
//                    what else is matched (an id, a technology), sub a dim line under the label, kind a chip
//     choose(item)   the reader picked it (Enter or a click); the picker is closed by then
//     button         optional element that opens it (the bar's search button)
//     placeholder    the box's placeholder
//     empty, more    what the foot says when nothing matches, and when more than 80 match (more(n))
//   K.open(), K.close()
//
// The keys are the page's: Ctrl+P (Cmd on a Mac) opens it anywhere but in a text field, and so does Ctrl+K on a page
// with no the agent drawer (#liveTab), whose key Ctrl+K stays; Escape closes it,
// the arrows move, Enter picks. A row matches when every letter of the query is in its label, or failing that in its
// words, in order (NB.fuzzy); a label match ranks above a words match.
;(function (root) {
  "use strict"
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }
  function typing(t) { return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) }
  var CAP = 80
  function picker(cfg) {
    var doc = root.document, fuzzy = root.NB.fuzzy
    var pal = doc.createElement("div"); pal.className = "nb-pick"; pal.hidden = true
    pal.innerHTML = '<div class="nb-pick-box" role="dialog" aria-label="search"><input class="nb-pick-q" type="search" autocomplete="off" aria-label="search" placeholder="' + esc(cfg.placeholder || "search…") + '"><ul class="nb-pick-list" role="listbox"></ul><p class="nb-pick-foot"></p></div>'
    doc.body.appendChild(pal)
    var q = pal.querySelector(".nb-pick-q"), list = pal.querySelector(".nb-pick-list"), foot = pal.querySelector(".nb-pick-foot"), sel = 0, shown = [], back = null
    function rank(text) {
      var all = cfg.items(), out = []
      all.forEach(function (it) {
        var a = fuzzy(text, it.label), b = a < 0 ? fuzzy(text, it.words || "") : -1
        if (a >= 0) out.push({ it: it, s: 1000 + a }); else if (b >= 0) out.push({ it: it, s: b })
      })
      if (text) out.sort(function (x, y) { return y.s - x.s })
      return { items: out.slice(0, CAP).map(function (x) { return x.it }), more: Math.max(0, out.length - CAP) }
    }
    function render() {
      var r = rank(q.value.trim())
      shown = r.items
      list.innerHTML = shown.map(function (it, i) {
        return '<li><button type="button" class="nb-pick-r" role="option" data-i="' + i + '"><span class="nb-pick-t"><b>' + esc(it.label) + "</b>" + (it.sub ? '<span class="nb-pick-s">' + esc(it.sub) + "</span>" : "") + "</span>" + (it.kind ? '<span class="nb-pick-k">' + esc(it.kind) + "</span>" : "") + "</button></li>"
      }).join("")
      // a list cut at CAP says so, never silently
      foot.textContent = !shown.length ? cfg.empty || "nothing matches" : r.more ? (cfg.more ? cfg.more(r.more) : r.more + " more: type to narrow") : ""
      sel = 0; mark()
    }
    function rows() { return Array.prototype.slice.call(list.querySelectorAll(".nb-pick-r")) }
    function mark() {
      rows().forEach(function (r, i) { r.classList.toggle("on", i === sel); r.setAttribute("aria-selected", String(i === sel)) })
      var r = rows()[sel]; if (r && r.scrollIntoView) r.scrollIntoView({ block: "nearest" })
    }
    function open() {
      if (pal.hidden) back = doc.activeElement
      pal.hidden = false; q.value = ""; render(); q.focus()
      if (cfg.button) cfg.button.setAttribute("aria-expanded", "true")
    }
    function close(restore) {
      if (pal.hidden) return
      pal.hidden = true
      if (cfg.button) cfg.button.setAttribute("aria-expanded", "false")
      if (restore && back && back.focus && back !== doc.body) back.focus()
      back = null
    }
    function choose(i) { var it = shown[i]; if (!it) return; close(false); cfg.choose(it) }
    q.addEventListener("input", render)
    q.addEventListener("keydown", function (e) {
      var n = shown.length
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (n) { sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + n) % n; mark() } }
      else if (e.key === "Enter") { e.preventDefault(); choose(sel) }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true) }
    })
    pal.addEventListener("click", function (e) {
      var r = e.target.closest && e.target.closest(".nb-pick-r")
      if (r) { choose(Number(r.dataset.i)); return }
      if (e.target === pal) close(true)
    })
    if (cfg.button && /Mac|iPhone|iPad/.test((root.navigator && (root.navigator.platform || root.navigator.userAgent)) || "")) Array.prototype.forEach.call(cfg.button.querySelectorAll("kbd"), function (k) { k.textContent = k.textContent.replace(/^Ctrl/, "⌘") })
    if (cfg.button) { cfg.button.setAttribute("aria-haspopup", "dialog"); cfg.button.setAttribute("aria-expanded", "false"); cfg.button.addEventListener("click", function (e) { e.stopPropagation(); open() }) }
    doc.addEventListener("keydown", function (e) {
      var mod = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey, k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      // Ctrl+K is the the agent drawer's wherever the drawer is on the page (Live.ts); the picker has it only without one
      if (!mod || (k !== "p" && !(k === "k" && !doc.getElementById("liveTab"))) || (typing(e.target) && e.target !== q)) return
      e.preventDefault(); e.stopPropagation()
      if (pal.hidden) open(); else q.focus()
    }, true)
    return { open: open, close: function () { close(false) }, isOpen: function () { return !pal.hidden } }
  }
  root.NB = root.NB || {}
  root.NB.picker = picker
})(typeof window !== "undefined" ? window : this);
