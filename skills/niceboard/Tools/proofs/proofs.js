// The Proofs board's runtime: a note per gate, kept in this browser under BRAINSTORM_KEY + ":v1"; copy my answers or
// Live's Send carries only what the reader wrote. `?ephemeral` keeps nothing.
;(function () {
  "use strict"
  var M = window.PROOFS_MODEL, KEY = window.BRAINSTORM_KEY + ":v1", E = /[?&]ephemeral\b/.test(location.search)
  var $ = function (s, r) { return (r || document).querySelector(s) }
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  var st = { note: {}, other: "" }
  if (!E) try { var raw = localStorage.getItem(KEY); if (raw) { var o = JSON.parse(raw); for (var k in st) if (o[k] !== undefined) st[k] = o[k] } } catch (e) {}
  var savedEl = $("#saved"), toastEl = $("#toast"), toastT
  function save() {
    if (E) return
    try { localStorage.setItem(KEY, JSON.stringify(st)); savedEl.textContent = "kept in this browser" } catch (e) { savedEl.textContent = "not kept: storage blocked" }
  }
  function toast(t) { toastEl.textContent = t; toastEl.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("show") }, 1800) }
  function fit(t) { if (window.NB && window.NB.fit) window.NB.fit(t) }
  if (window.NB && window.NB.themeSwitch) window.NB.themeSwitch($("#reset"))
  $$("textarea[data-note]").forEach(function (t) {
    var id = t.dataset.note
    t.value = st.note[id] || ""; fit(t)
    t.addEventListener("input", function () { if (t.value.trim()) st.note[id] = t.value; else delete st.note[id]; fit(t); save() })
  })
  var other = $("#comment"); other.value = st.other || ""; fit(other)
  other.addEventListener("input", function () { st.other = other.value; fit(other); save() })
  function answers() {
    var out = []
    var notes = M.gates.filter(function (g) { return (st.note[g.id] || "").trim() }).map(function (g) { return "- **" + g.id + "** " + g.title + " (" + g.state + "): " + st.note[g.id].trim().replace(/\n/g, "\n  ") })
    if (notes.length) out.push("## Notes on " + (M.key || "gates"), "", notes.join("\n"), "")
    var o = String(st.other || "").trim()
    if (o) out.push("## Anything else", "", o, "")
    return out.length ? ["# Answers on " + M.title, ""].concat(out).join("\n").trim() + "\n" : ""
  }
  window.brainstormAnswers = answers
  if (window.NB && window.NB.lifecycle) window.NB.lifecycle({ settled: function () { return M.gates.map(function (g) { return "- " + g.id + ": " + g.state }).join("\n") } })
  $("#copyAll").addEventListener("click", function () {
    var t = answers()
    if (!t) return toast("Nothing written yet")
    navigator.clipboard.writeText(t).then(function () { toast("Answers copied") }, function () { toast("The browser blocked the clipboard") })
  })
})()
