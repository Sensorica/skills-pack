// The release board's runtime: the plan's "today" re-read from the clock in the board's zone (the build read it from the
// measurement), a general comment box, and pins on the numbers, a workstream, a PR chip, a plan step, a rule, a call or a
// landed PR (shared/pins.js through shared/pinkeys.js). Copy my answers or Live's Send carries only what the reader wrote.
// `?ephemeral` keeps nothing.
;(function () {
  "use strict"
  var M = window.RELEASE_MODEL, KEY = window.BRAINSTORM_KEY + ":v1", E = /[?&]ephemeral\b/.test(location.search)
  var $ = function (s, r) { return (r || document).querySelector(s) }
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  var st = { other: "", pins: [], taken: {} }
  if (!E) try { var raw = localStorage.getItem(KEY); if (raw) { var o = JSON.parse(raw); for (var k in st) if (o[k] !== undefined) st[k] = o[k] } } catch (e) {}
  var savedEl = $("#saved"), toastEl = $("#toast"), toastT
  function save() {
    if (E) return
    try { localStorage.setItem(KEY, JSON.stringify(st)); savedEl.textContent = "kept in this browser" } catch (e) { savedEl.textContent = "not kept: storage blocked" }
  }
  function toast(t) { toastEl.textContent = t; toastEl.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("show") }, 1800) }
  function fit(t) { if (window.NB && window.NB.fit) window.NB.fit(t) }
  if (window.NB && window.NB.themeSwitch) window.NB.themeSwitch($("#reset"))
  if (window.NB && window.NB.toTop) window.NB.toTop()

  // ── the timeline's today, and the "now" line at the minute of the day, in the board's own zone ──
  function tick() {
    try {
      var at = new Date(), today = new Intl.DateTimeFormat("en-CA", { timeZone: M.tz }).format(at)
      var p = new Intl.DateTimeFormat("en-CA", { timeZone: M.tz, hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(at)
      var part = function (t) { for (var i = 0; i < p.length; i++) if (p[i].type === t) return Number(p[i].value); return 0 }
      var pct = (((part("hour") % 24) * 60 + part("minute")) / 1440 * 100).toFixed(2)
      $$(".tl-day").forEach(function (d) {
        var t = d.dataset.d === today, em = $("em", d)
        d.classList.toggle("today", t); d.classList.toggle("past", d.dataset.d < today)
        if (t && !em) { em = document.createElement("em"); em.textContent = "today"; d.appendChild(em) }
        if (!t && em) em.remove()
      })
      $$(".tl-bg").forEach(function (d) {
        var t = d.dataset.d === today
        d.classList.toggle("today", t)
        if (t) d.style.setProperty("--now", pct + "%"); else d.style.removeProperty("--now")
      })
      $$("[data-step]").forEach(function (s) { s.classList.toggle("done", today > s.dataset.to); s.classList.toggle("now", today <= s.dataset.to && today >= s.dataset.from) })
    } catch (e) {}
  }
  tick(); setInterval(tick, 60000)

  var other = $("#comment"); other.value = st.other || ""; fit(other)
  other.addEventListener("input", function () { st.other = other.value; fit(other); save() })

  // ── comments pinned on a part (shared/pins.js) ──
  //   k:<hash> a number  s:<stream id> a workstream  c:<stream id>:<label> a PR or issue  t:<hash> a plan step  r:<hash> a rule  q:<hash> a call  l:<n> a landed PR  p:<section>:<hash> prose
  // A key follows what the part says, never where it stands: a rule added above another keeps every pin on the others.
  function hash(t) { var h = 5381, s = String(t).toLowerCase().replace(/\s+/g, " ").trim().slice(0, 120); for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) }
  function words(el) { return el.textContent }
  function zoneOf(el) { var s = el.closest("section[id], .grid, .lower, .kpis"); var h = el.closest(".stream"); return h ? h.querySelector("h3").textContent : s && s.id === "numbers" ? "Numbers" : "Release" }
  var PN = window.NB_PINS_OFF ? null : window.NB.pinKeys({
    state: function () { return st }, save: save, fit: fit, key: KEY,
    targets: [
      { sel: ".chip[data-chip]", key: function (el) { return "c:" + el.closest(".stream").dataset.stream + ":" + el.dataset.chip }, zone: zoneOf, label: function (el) { return el.textContent.replace(/\s+/g, " ").trim() } },
      { sel: ".stream[data-stream]", key: function (el) { return "s:" + el.dataset.stream }, zone: function () { return "Workstreams" }, label: function (el) { return el.querySelector("h3").textContent } },
      { sel: ".kpi[data-kpi]", key: function (el) { return "k:" + hash(el.querySelector(".l").textContent + " " + el.querySelector(".src").textContent) }, zone: function () { return "Numbers" }, label: function (el) { return el.querySelector(".n").textContent + " " + el.querySelector(".l").textContent } },
      { sel: "[data-step]", key: function (el) { return "t:" + hash(el.querySelector("b").textContent + " " + el.dataset.from) }, zone: function () { return "The plan to the tag" }, label: function (el) { return el.querySelector("b").textContent } },
      { sel: "[data-rule]", key: function (el) { return "r:" + hash(words(el)) }, zone: function () { return "Rules we hold" }, label: function (el) { return el.textContent.slice(0, 60) } },
      { sel: "[data-call]", key: function (el) { return "q:" + hash(words(el)) }, zone: function () { return "Open calls" }, label: function (el) { return el.textContent.slice(0, 60) } },
      { sel: "[data-landed]", key: function (el) { return "l:" + el.dataset.landed }, zone: function () { return "Landed" }, label: function (el) { return "#" + el.dataset.landed } },
    ],
    prose: "header .prose",
    never: "textarea",
  })
  if (PN) window.addEventListener("keydown", function (e) { if (e.key === "Escape" && PN.escape(e)) { e.preventDefault(); e.stopImmediatePropagation() } }, true)

  function answers(all) {
    var out = []
    var o = String(st.other || "").trim()
    if (o) out.push("## Anything else", "", o, "")
    var pinned = PN ? PN.exportLines(all) : { lines: [], skipped: 0 }
    if (pinned.lines.length) out.push(pinned.lines.join("\n").replace(/^\n/, ""), "")
    if (pinned.skipped && (out.length || pinned.lines.length)) out.push("- Already received, not repeated: " + pinned.skipped + " (shift-click copy my answers for everything)", "")
    return out.length ? ["# Answers on " + M.title, ""].concat(out).join("\n").trim() + "\n" : ""
  }
  window.brainstormAnswers = answers
  window.brainstormItems = function () { return PN ? PN.items() : [] }
  window.brainstormTake = function (items) { (items || []).forEach(function (it) { if (it.key.indexOf("p:") === 0) st.taken[it.key] = it.text }); save(); if (PN) PN.draw() }
  window.brainstormEffects = function (map) { if (PN) PN.setEffects(map) }
  function copy(all) {
    var t = answers(all)
    if (!t) return toast("Nothing written yet")
    navigator.clipboard.writeText(t).then(function () { toast("Answers copied") }, function () { toast("The browser blocked the clipboard") })
  }
  $("#copyAll").addEventListener("click", function (e) { copy(e.shiftKey) })
  document.addEventListener("keydown", function (e) { if ((e.key === "Enter" || e.code === "NumpadEnter") && e.shiftKey && (e.ctrlKey || e.metaKey) && !document.getElementById("liveSend")) { e.preventDefault(); copy() } })
  $("#reset").addEventListener("click", function () {
    window.NB.dialog.confirm({ title: "Clear comments", message: "Clear every comment on this board?", confirmLabel: "Clear comments", danger: true }).then(function (ok) {
      if (!ok) return
      st = { other: "", pins: [], taken: {} }
      var emptied = null
      if (!E) {
        try { localStorage.removeItem(KEY) } catch (e) {}
        // the server's copy is emptied too, or the reload puts the cleared comments back from it
        if (typeof window.brainstormOnReset === "function") { try { emptied = window.brainstormOnReset() } catch (e) {} }
      }
      // reload once the server has the empty copy: a reload sent first is served the old one and restores the comments;
      // a server that never answers still lets the page reload after a moment
      var done = false
      function reload() { if (!done) { done = true; location.reload() } }
      if (emptied && typeof emptied.then === "function") { emptied.then(reload, reload); setTimeout(reload, 2000) } else reload()
    })
  })
  if (PN) PN.start()
})()
