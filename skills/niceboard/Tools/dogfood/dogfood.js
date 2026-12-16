// The Dogfooding board's runtime: matrix filters, a triage pick and a note per finding, kept in this browser under
// BRAINSTORM_KEY + ":v1"; copy my answers or Live's Send carries only what the reader picked or wrote, as a work order
// grouped by pick. Pins are shared/pins.js through shared/pinkeys.js. `?ephemeral` keeps nothing.
;(function () {
  "use strict"
  var M = window.DOGFOOD_MODEL, KEY = window.BRAINSTORM_KEY + ":v1", E = /[?&]ephemeral\b/.test(location.search)
  var $ = function (s, r) { return (r || document).querySelector(s) }
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  function blank() { return { pick: {}, note: {}, run: {}, other: "", pins: [], taken: {} } }
  var st = blank()
  if (!E) try { var raw = localStorage.getItem(KEY); if (raw) { var o = JSON.parse(raw); for (var k in st) if (o[k] !== undefined) st[k] = o[k] } } catch (e) {}
  var savedEl = $("#saved"), toastEl = $("#toast"), toastT
  function save() {
    if (E) return
    st.savedAt = new Date().toISOString()
    try { localStorage.setItem(KEY, JSON.stringify(st)); savedEl.textContent = "kept in this browser" } catch (e) { savedEl.textContent = "not kept: storage blocked" }
  }
  function toast(t) { toastEl.textContent = t; toastEl.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("show") }, 1800) }
  function fit(t) { if (window.NB && window.NB.fit) window.NB.fit(t) }
  if (window.NB && window.NB.themeSwitch) window.NB.themeSwitch($("#reset"))
  if (window.NB && window.NB.toTop) window.NB.toTop()

  // ── the matrix: OR inside a facet, AND across facets ──
  var on = { verdict: {}, area: {}, driver: {} }
  function applyFilters() {
    $$("[data-filter]").forEach(function (b) { b.classList.toggle("on", !!on[b.dataset.filter][b.dataset.v]) })
    $$("#matrix tr[data-sc]").forEach(function (r) {
      r.hidden = !["verdict", "area", "driver"].every(function (k) { var s = on[k], any = Object.keys(s).length; return !any || s[r.dataset[k]] })
    })
  }
  $$("[data-filter]").forEach(function (b) {
    b.addEventListener("click", function () { var s = on[b.dataset.filter]; if (s[b.dataset.v]) delete s[b.dataset.v]; else s[b.dataset.v] = 1; applyFilters() })
  })
  $("#clearFilters").addEventListener("click", function () { on = { verdict: {}, area: {}, driver: {} }; applyFilters() })

  // ── triage: one pick per finding, a second click on it clears it ──
  function paint() { $$(".finding").forEach(function (f) { $$("[data-pick]", f).forEach(function (b) { b.classList.toggle("on", st.pick[f.dataset.id] === b.dataset.pick) }); f.dataset.picked = st.pick[f.dataset.id] || "" }) }
  $$(".finding [data-pick]").forEach(function (b) {
    b.addEventListener("click", function () { var id = b.closest(".finding").dataset.id; if (st.pick[id] === b.dataset.pick) delete st.pick[id]; else st.pick[id] = b.dataset.pick; paint(); save() })
  })
  $$("textarea[data-note]").forEach(function (t) {
    var id = t.dataset.note
    t.value = st.note[id] || ""; fit(t)
    t.addEventListener("input", function () { if (t.value.trim()) st.note[id] = t.value; else delete st.note[id]; fit(t); save() })
  })
  // ── the baseline call (promote this board's run or keep the current baseline), one pick, a second click clears it ──
  function paintRun() { $$("[data-run-pick]").forEach(function (b) { b.classList.toggle("on", st.run.baseline === b.dataset.runPick) }) }
  $$("[data-run-pick]").forEach(function (b) {
    b.addEventListener("click", function () { if (st.run.baseline === b.dataset.runPick) delete st.run.baseline; else st.run.baseline = b.dataset.runPick; paintRun(); save() })
  })
  paint(); paintRun()
  var other = $("#comment"); other.value = st.other || ""; fit(other)
  other.addEventListener("input", function () { st.other = other.value; fit(other); save() })

  // ── comments pinned on a finding, a scenario row or the prose (shared/pins.js) ──
  //   f:<finding id>   s:<scenario id>   p:<section>:<hash>
  function zoneOf(el) { var s = el.closest("section[id]"); var h = s && s.querySelector("h2"); return h ? h.firstChild.textContent.trim() : "Introduction" }
  var PN = window.NB_PINS_OFF ? null : window.NB.pinKeys({
    state: function () { return st }, save: save, fit: fit, key: KEY,
    targets: [
      { sel: ".finding[data-id]", key: function (el) { return "f:" + el.dataset.id }, zone: zoneOf, label: function (el) { return el.querySelector("h3").textContent } },
      { sel: "#matrix tr[data-sc]", key: function (el) { return "s:" + el.dataset.sc }, zone: function () { return "Scenario matrix" }, label: function (el) { return el.dataset.sc } },
      { sel: "#answer", key: function () { return "answer" }, zone: function () { return "Release answer" }, label: function (el) { return el.textContent.slice(0, 60) } },
    ],
    prose: "header .prose",
    never: ".picks, .opts, textarea, .filters",
    away: function (el) { for (var n = el; n && n.nodeType === 1; n = n.parentNode) if (n.hidden) return true; return false },
  })
  if (PN) window.addEventListener("keydown", function (e) { if (e.key === "Escape" && PN.escape(e)) { e.preventDefault(); e.stopImmediatePropagation() } }, true)

  // ── the export: a work order, grouped by pick ──
  function answers(all) {
    var out = []
    M.picks.forEach(function (p) {
      var xs = M.findings.filter(function (f) { return st.pick[f.id] === p.id })
      if (!xs.length) return
      out.push("## " + p.label, "", xs.map(function (f) {
        var n = (st.note[f.id] || "").trim()
        return "- **" + f.id + "** (" + f.tier + ", " + f.kind + (f.driver ? ", " + f.driver : "") + "): " + f.title + (n ? "\n  " + n.replace(/\n/g, "\n  ") : "")
      }).join("\n"), "")
    })
    var R = M.run || {}, rb = st.run && st.run.baseline
    if (rb === "promote") out.push("## Baseline", "", "- **Promote run " + M.runId + " as the baseline**: `DiffRuns.ts --dir " + R.dir + " --run-id " + M.runId + " --promote-baseline` (step 6 of the Run workflow)", "")
    else if (rb === "keep") out.push("## Baseline", "", "- **Keep the current baseline** (" + (R.baseline || "none yet") + "): run " + M.runId + " is not promoted", "")
    var notes = M.findings.filter(function (f) { return !st.pick[f.id] && (st.note[f.id] || "").trim() })
    if (notes.length) out.push("## Notes, no pick", "", notes.map(function (f) { return "- **" + f.id + "** " + f.title + ": " + st.note[f.id].trim().replace(/\n/g, "\n  ") }).join("\n"), "")
    var o = String(st.other || "").trim()
    if (o) out.push("## Anything else", "", o, "")
    var pinned = PN ? PN.exportLines(all) : { lines: [], skipped: 0 }, had = out.length
    if (pinned.lines.length) out.push(pinned.lines.join("\n").replace(/^\n/, ""), "")
    if (pinned.skipped && (had || pinned.lines.length)) out.push("- Already received, not repeated: " + pinned.skipped + " (shift-click copy my answers for everything)", "")
    if (!out.length) return ""
    var left = M.findings.filter(function (f) { return !st.pick[f.id] }).length
    if (had && left) out.push("- Left open: " + left + " finding" + (left > 1 ? "s" : "") + " without a pick", "")
    return ["# Triage of dogfood run " + M.runId + ", " + M.title, ""].concat(out).join("\n").trim() + "\n"
  }
  window.brainstormAnswers = answers
  window.brainstormItems = function () { return PN ? PN.items() : [] }
  window.brainstormTake = function (items) { (items || []).forEach(function (it) { if (it.key.indexOf("p:") === 0) st.taken[it.key] = it.text }); save(); if (PN) PN.draw() }
  window.brainstormEffects = function (map) { if (PN) PN.setEffects(map) }
  function copy(all) {
    var t = answers(all)
    if (!t) return toast("Nothing picked or written yet")
    navigator.clipboard.writeText(t).then(function () { toast("Answers copied") }, function () { toast("The browser blocked the clipboard") })
  }
  $("#copyAll").addEventListener("click", function (e) { copy(e.shiftKey) })
  document.addEventListener("keydown", function (e) { if ((e.key === "Enter" || e.code === "NumpadEnter") && e.shiftKey && (e.ctrlKey || e.metaKey) && !document.getElementById("liveSend")) { e.preventDefault(); copy() } })
  $("#reset").addEventListener("click", function () {
    window.NB.dialog.confirm({ title: "Clear picks", message: "Clear every pick, note and comment on this board?", confirmLabel: "Clear picks", danger: true }).then(function (ok) {
      if (!ok) return
      st = blank(); if (!E) try { localStorage.removeItem(KEY) } catch (e) {}
      location.reload()
    })
  })
  if (!E && (Object.keys(st.pick).length || Object.keys(st.note).length)) savedEl.textContent = "kept in this browser"
  if (PN) PN.start()
})()
