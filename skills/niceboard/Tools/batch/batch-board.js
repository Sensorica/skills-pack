// The batch board's runtime: a note per PR and the membership pick, kept in this browser under BRAINSTORM_KEY +
// ":v1"; copy my answers or Live's Send carries only what the reader wrote or picked. `?ephemeral` keeps nothing.
;(function () {
  "use strict"
  var M = window.BATCH_MODEL, KEY = window.BRAINSTORM_KEY + ":v1", E = /[?&]ephemeral\b/.test(location.search)
  var $ = function (s, r) { return (r || document).querySelector(s) }
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  var st = { note: {}, member: { pick: "", off: {} }, other: "" }
  if (!E) try { var raw = localStorage.getItem(KEY); if (raw) { var o = JSON.parse(raw); for (var k in st) if (o[k] !== undefined) st[k] = o[k] } } catch (e) {}
  if (!st.member.off) st.member.off = {}
  var savedEl = $("#saved"), toastEl = $("#toast"), toastT
  function save() {
    if (E) return
    st.savedAt = new Date().toISOString()
    try { localStorage.setItem(KEY, JSON.stringify(st)); savedEl.textContent = "kept in this browser" } catch (e) { savedEl.textContent = "not kept: storage blocked" }
  }
  function toast(t) { toastEl.textContent = t; toastEl.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("show") }, 1800) }
  function fit(t) { if (window.NB && window.NB.fit) window.NB.fit(t) }
  if (window.NB && window.NB.themeSwitch) window.NB.themeSwitch($("#reset"))
  var title = {}; M.prs.forEach(function (p) { title[p.number] = p.title })

  // ── a note per PR ──
  $$("textarea[data-note]").forEach(function (t) {
    var n = t.dataset.note
    t.value = st.note[n] || ""; fit(t)
    t.addEventListener("input", function () { if (t.value.trim()) st.note[n] = t.value; else delete st.note[n]; fit(t); save() })
  })

  // ── a reason folds to one line; a click opens the whole of it ──
  $$(".reason").forEach(function (r) { r.addEventListener("click", function () { r.classList.toggle("open") }) })

  // ── the membership card: tag the milestone on the checked PRs, or leave them out ──
  function paintMember() {
    $$("[data-mpick]").forEach(function (b) { b.classList.toggle("on", st.member.pick === b.dataset.mpick) })
    $$("[data-member]").forEach(function (c) { c.checked = !st.member.off[c.dataset.member] })
  }
  $$("[data-mpick]").forEach(function (b) { b.addEventListener("click", function () { st.member.pick = st.member.pick === b.dataset.mpick ? "" : b.dataset.mpick; paintMember(); save() }) })
  $$("[data-member]").forEach(function (c) { c.addEventListener("change", function () { if (c.checked) delete st.member.off[c.dataset.member]; else st.member.off[c.dataset.member] = 1; save() }) })
  paintMember()

  // ── anything else, and the export: only what the reader wrote or picked ──
  var other = $("#comment"); other.value = st.other || ""; fit(other)
  other.addEventListener("input", function () { st.other = other.value; fit(other); save() })
  function answers() {
    var out = []
    if (M.membership && st.member.pick) {
      var on = M.membership.propose.filter(function (n) { return !st.member.off[n] }).map(function (n) { return "#" + n })
      out.push("## Membership", "", st.member.pick === "tag" ? "- tag " + M.milestone + " on " + (on.join(", ") || "none") : "- leave " + M.membership.propose.map(function (n) { return "#" + n }).join(", ") + " out of " + M.milestone, "")
    }
    var notes = M.prs.filter(function (p) { return (st.note[p.number] || "").trim() }).map(function (p) { return "- **#" + p.number + "** " + p.title + ": " + st.note[p.number].trim().replace(/\n/g, "\n  ") })
    if (notes.length) out.push("## Notes on PRs", "", notes.join("\n"), "")
    var o = String(st.other || "").trim()
    if (o) out.push("## Anything else", "", o, "")
    return out.length ? ["# Answers on " + M.title, ""].concat(out).join("\n").trim() + "\n" : ""
  }
  window.brainstormAnswers = answers
  if (window.NB && window.NB.lifecycle) window.NB.lifecycle({ settled: function () { return M.prs.map(function (p) { return "- #" + p.number + " " + p.title }).join("\n") } })
  $("#copyAll").addEventListener("click", function () {
    var t = answers()
    if (!t) return toast("Nothing written yet")
    navigator.clipboard.writeText(t).then(function () { toast("Answers copied") }, function () { toast("The browser blocked the clipboard") })
  })
  document.addEventListener("keydown", function (e) { if ((e.key === "Enter" || e.code === "NumpadEnter") && e.shiftKey && (e.ctrlKey || e.metaKey) && !document.getElementById("liveSend")) { e.preventDefault(); $("#copyAll").click() } })
  if (!E && (Object.keys(st.note).length || st.member.pick || String(st.other || "").trim())) savedEl.textContent = "kept in this browser"
})()
