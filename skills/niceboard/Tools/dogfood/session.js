// The Dogfooding board's session runtime (mode: session): each tester's status and note on each scenario, findings filed
// in the page with a lane, a triage pick and a note per finding, the source's decision cards. Everything is kept in this
// browser under BRAINSTORM_KEY + ":v1"; copy my answers or Live's Send carries only what was set or written, as a work
// order grouped by pick. Pins are shared/pins.js through shared/pinkeys.js. `?ephemeral` keeps nothing.
;(function () {
  "use strict"
  // V: the visitor's board a design-system site frames (Session.ts embed): the checklist and the results only
  var M = window.DOGFOOD_MODEL, KEY = window.BRAINSTORM_KEY + ":v1", E = /[?&]ephemeral\b/.test(location.search), V = !!window.DOGFOOD_VISITOR
  var $ = function (s, r) { return (r || document).querySelector(s) }
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  // snoteAtt: the screenshots attached to a scenario note, under the same key as the note (shared/attachments.js items)
  function blank() { return { status: {}, snote: {}, snoteAtt: {}, filed: [], seq: 0, form: {}, pick: {}, note: {}, call: {}, other: "", pins: [], taken: {}, me: null } }
  var st = blank()
  if (!E) try { var raw = localStorage.getItem(KEY); if (raw) { var o = JSON.parse(raw); for (var k in st) if (o[k] !== undefined) st[k] = o[k] } } catch (e) {}
  var savedEl = $("#saved"), toastEl = $("#toast"), toastT
  // false when the browser refused to keep the state (its storage full or blocked)
  function save() {
    if (E) return true
    st.savedAt = new Date().toISOString()
    try { localStorage.setItem(KEY, JSON.stringify(st)); if (savedEl) savedEl.textContent = "kept in this browser"; return true } catch (e) { if (savedEl) savedEl.textContent = "not kept: storage blocked"; return false }
  }
  function toast(t) { toastEl.textContent = t; toastEl.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("show") }, 1800) }
  function fit(t) { if (window.NB && window.NB.fit) window.NB.fit(t) }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }
  if (window.NB && window.NB.themeSwitch) window.NB.themeSwitch($("#reset"))
  if (window.NB && window.NB.toTop) window.NB.toTop()

  var testerName = function (id) { var t = M.testers.filter(function (x) { return x.id === id })[0]; return t ? t.name : id }
  var scenarioOf = function (id) { return M.scenarios.filter(function (x) { return x.id === id })[0] }
  var laneLabel = function (id) { var l = M.lanes.filter(function (x) { return x.id === id })[0]; return l ? l.label : id }
  var statusLabel = function (id) { var s = M.statuses.filter(function (x) { return x.id === id })[0]; return s ? s.label.toLowerCase() : id }
  var allFindings = function () { return M.seeds.map(function (f) { return Object.assign({ seed: true }, f) }).concat(st.filed) }

  // ── who is marking: one tester's rows, or everyone's (the reviewer's view; a visitor is always one tester) ──
  var known = function (id) { return M.testers.some(function (t) { return t.id === id }) }
  // a tester's id; "" for everyone (the reviewer's default); null while a visitor has not said who they are
  function me() { return st.me && known(st.me) ? st.me : V ? null : "" }
  function paintMe() {
    var m = me(), all = m === ""
    document.body.dataset.me = m === null ? "none" : all ? "all" : m
    $$("[data-me]").forEach(function (b) { b.classList.toggle("on", b.dataset.me === (m === null ? "\u0000" : m)); b.setAttribute("aria-pressed", String(b.dataset.me === m)) })
    $$(".trow").forEach(function (r) { r.hidden = m === null || (!all && r.dataset.tester !== m) })
    $$(".pickme").forEach(function (p) { p.hidden = m !== null })
    $$("#progress tbody tr[data-tester], #progress .meter[data-tester]").forEach(function (r) { r.hidden = !all && m !== null && r.dataset.tester !== m })
  }
  $$("[data-me]").forEach(function (b) {
    b.addEventListener("click", function () { st.me = V && st.me === b.dataset.me ? null : b.dataset.me; paintMe(); paintStatus(); save() })
  })

  // ── the checklist: one status per scenario per tester, a second click on it clears it ──
  var cellKey = function (row) { return row.closest(".scn").dataset.sc + "|" + row.dataset.tester }
  function paintStatus() {
    $$(".trow").forEach(function (r) {
      var s = st.status[cellKey(r)] || "todo"
      r.dataset.status = s
      $$("[data-status]", r).forEach(function (b) { b.classList.toggle("on", b.dataset.status === s) })
    })
    M.testers.forEach(function (t) {
      var c = { todo: 0, passed: 0, failed: 0, blocked: 0 }
      M.scenarios.forEach(function (s) { c[st.status[s.id + "|" + t.id] || "todo"]++ })
      var tr = $('#progress tr[data-tester="' + t.id + '"]')
      if (tr) for (var k in c) $('[data-count="' + k + '"]', tr).textContent = String(c[k])
      var mt = $('#progress .meter[data-tester="' + t.id + '"]'), n = M.scenarios.length
      if (mt) {
        $$("[data-seg]", mt).forEach(function (g) { g.style.width = (100 * c[g.dataset.seg] / n) + "%" })
        $("[data-done]", mt).textContent = (n - c.todo) + " of " + n + " marked" + (c.failed ? ", " + c.failed + " failed" : "") + (c.blocked ? ", " + c.blocked + " blocked" : "")
      }
    })
    M.scenarios.forEach(function (s) {
      var c = { passed: 0, failed: 0, blocked: 0 }
      M.testers.forEach(function (t) { var v = st.status[s.id + "|" + t.id]; if (v) c[v]++ })
      var el = $('.scn[data-sc="' + s.id + '"] .sum')
      if (!el) return
      // one tester: their status as a badge; everyone: the counts
      var who = me()
      if (who) { var v = st.status[s.id + "|" + who] || "todo"; el.textContent = statusLabel(v).replace(/^./, function (x) { return x.toUpperCase() }); el.dataset.st = v; return }
      delete el.dataset.st
      el.textContent = Object.keys(c).filter(function (k) { return c[k] }).map(function (k) { return c[k] + " " + k }).join(" · ")
    })
  }
  $$(".trow [data-status]").forEach(function (b) {
    b.addEventListener("click", function () {
      var k = cellKey(b.closest(".trow"))
      if (b.dataset.status === "todo" || st.status[k] === b.dataset.status) delete st.status[k]; else st.status[k] = b.dataset.status
      paintStatus(); save()
    })
  })
  $$("textarea[data-snote]").forEach(function (t) {
    var k = cellKey(t.closest(".trow"))
    t.value = st.snote[k] || ""; fit(t)
    t.addEventListener("input", function () { if (t.value.trim()) st.snote[k] = t.value; else delete st.snote[k]; fit(t); save() })
    // screenshots: pasted, dropped or picked, shrunk and stripped of metadata, kept beside the note
    if (window.NB && window.NB.attachments) window.NB.attachments.mount(t, {
      scope: t.closest(".trow"),
      pick: { label: "Attach a screenshot", accept: "image/png,image/jpeg,image/webp,image/gif" },
      prepare: window.NB.attachments.shrink,
      persist: {
        read: function () { return st.snoteAtt[k] || null },
        write: function (items) { var was = st.snoteAtt[k]; if (items.length) st.snoteAtt[k] = items; else delete st.snoteAtt[k]; if (save()) return true; if (was) st.snoteAtt[k] = was; else delete st.snoteAtt[k]; return false },
      },
    })
  })
  // a scenario's screenshots, named after it so they read on their own in a comment
  function shotsOf(k) { var sc = k.split("|")[0]; return (st.snoteAtt[k] || []).map(function (it) { return { name: sc + "-" + it.name, type: it.type, src: it.src } }) }

  // ── findings: the source's seeds and those filed here, one card each, one pick, a note ──
  var ORDER = M.tiers
  function card(f) {
    return '<article class="finding" id="f-' + esc(f.id) + '" data-id="' + esc(f.id) + '" data-tier="' + f.tier + '" data-lane="' + f.lane + '">' +
      '<div class="ftop"><span class="chip t-' + f.tier + '">' + f.tier + '</span><span class="chip lane-' + f.lane + '" title="repository label ' + esc(laneLabel(f.lane)) + '">' + esc(f.lane) + '</span><span class="chip">' + esc(testerName(f.tester)) + '</span>' +
      (f.scenario ? '<a class="sc" href="#scn-' + esc(f.scenario) + '"><code>' + esc(f.scenario) + '</code></a>' : "") + '</div>' +
      '<h3>' + esc(f.title) + '</h3><p class="mech">' + esc(f.note).replace(/\n/g, "<br>") + '</p>' +
      '<div class="picks decision" role="group" aria-label="triage">' + M.picks.map(function (p) { return '<button type="button" class="pick" data-pick="' + p.id + '" title="' + esc(p.effect) + '">' + esc(p.label) + '</button>' }).join("") + '</div>' +
      '<textarea data-note="' + esc(f.id) + '" data-md rows="1" placeholder="A note on this finding…"></textarea>' +
      '<p class="seen dim"><code>' + esc(f.id) + '</code> · ' + (f.seed ? "from the source" : "filed in this browser") + '</p></article>'
  }
  function paintPicks() { $$(".finding").forEach(function (f) { $$("[data-pick]", f).forEach(function (b) { b.classList.toggle("on", st.pick[f.dataset.id] === b.dataset.pick) }); f.dataset.picked = st.pick[f.dataset.id] || "" }) }
  var cardsEl = $("#cards")
  function draw() {
    if (!cardsEl) return paintCalls()
    var xs = allFindings().sort(function (a, b) { return ORDER.indexOf(a.tier) - ORDER.indexOf(b.tier) })
    $("#cards").innerHTML = xs.length ? xs.map(card).join("") : '<p class="empty dim">No finding filed yet.</p>'
    $("#fcount").textContent = xs.length
    $$("#cards textarea[data-note]").forEach(function (t) { t.value = st.note[t.dataset.note] || ""; fit(t) })
    if (window.NB && window.NB.mdLive && window.NB.mdLive.auto) window.NB.mdLive.auto()
    paintPicks(); paintCalls()
  }
  if (cardsEl) cardsEl.addEventListener("click", function (ev) {
    var b = ev.target.closest && ev.target.closest("[data-pick]")
    if (!b) return
    var id = b.closest(".finding").dataset.id
    if (st.pick[id] === b.dataset.pick) delete st.pick[id]; else st.pick[id] = b.dataset.pick
    paintPicks(); paintCalls(); save()
  })
  if (cardsEl) cardsEl.addEventListener("input", function (ev) {
    var t = ev.target
    if (!t.matches || !t.matches("textarea[data-note]")) return
    var id = t.dataset.note
    if (t.value.trim()) st.note[id] = t.value; else delete st.note[id]
    fit(t); save()
  })

  // ── the form: kept as it is typed, so a reload loses nothing ──
  var form = $("#fileform"), field = function (n) { return $('[name="' + n + '"]', form) }
  if (form) Object.keys(st.form).forEach(function (n) { var el = field(n); if (el) el.value = st.form[n] })
  if (form) $$("[name]", form).forEach(function (el) {
    var keep = function () { if (el.value) st.form[el.name] = el.value; else delete st.form[el.name]; save() }
    el.addEventListener("input", keep); el.addEventListener("change", keep)
  })
  if (form) $("#fileBtn").addEventListener("click", function () {
    var title = field("title").value.trim(), note = field("note").value.trim(), err = []
    if (!title) err.push("A title is needed.")
    if (!note) err.push("Say what happened and what you expected.")
    $("#fileerr").textContent = err.join(" ")
    if (err.length) return
    var tester = field("tester").value
    st.filed.push({ id: "f" + (++st.seq) + "-" + tester, title: title, tester: tester, scenario: field("scenario").value, lane: field("lane").value, tier: field("tier").value, note: note })
    field("title").value = ""; field("note").value = ""; delete st.form.title; delete st.form.note
    draw(); save(); toast("Finding filed")
  })

  // ── the calls: the source's decision cards, leaning on the findings ──
  function unresolved() { return allFindings().some(function (f) { return f.tier === "blocker" && st.pick[f.id] !== "notbug" && st.pick[f.id] !== "known" }) }
  function paintCalls() {
    var blocked = unresolved()
    M.calls.forEach(function (c) {
      var lean = blocked && c.blocked_lean ? c.blocked_lean : c.lean, el = $('.dec[data-call="' + c.id + '"]')
      if (!el) return
      $$("[data-call-pick]", el).forEach(function (b) { b.classList.toggle("on", st.call[c.id] === b.dataset.callPick); b.classList.toggle("lean", b.dataset.callPick === lean) })
      var why = $(".why-lean", el)
      if (why) why.textContent = lean ? "★ computed lean: " + (blocked ? "a blocker finding is unresolved" : "no blocker finding is unresolved") + "." : ""
    })
  }
  $$("[data-call-pick]").forEach(function (b) {
    b.addEventListener("click", function () {
      var id = b.closest(".dec").dataset.call
      if (st.call[id] === b.dataset.callPick) delete st.call[id]; else st.call[id] = b.dataset.callPick
      paintCalls(); save()
    })
  })

  var other = $("#comment")
  if (other) { other.value = st.other || ""; fit(other); other.addEventListener("input", function () { st.other = other.value; fit(other); save() }) }
  draw(); paintStatus(); paintMe()

  // ── comments pinned on a finding, a scenario, the build, the answer or the prose (shared/pins.js) ──
  //   f:<finding id>   s:<scenario id>   build   answer   p:<section>:<hash>
  function zoneOf(el) { var s = el.closest("section[id]"); var h = s && s.querySelector("h2"); return h ? h.firstChild.textContent.trim() : "Introduction" }
  var PN = window.NB_PINS_OFF ? null : window.NB.pinKeys({
    state: function () { return st }, save: save, fit: fit, key: KEY,
    targets: [
      { sel: ".finding[data-id]", key: function (el) { return "f:" + el.dataset.id }, zone: zoneOf, label: function (el) { return el.querySelector("h3").textContent } },
      { sel: ".scn[data-sc]", key: function (el) { return "s:" + el.dataset.sc }, zone: function () { return "Scenarios" }, label: function (el) { return el.querySelector("h3").textContent } },
      { sel: "#build", key: function () { return "build" }, zone: function () { return "Build under test" }, label: function () { return "Build under test" } },
      { sel: "#answer", key: function () { return "answer" }, zone: function () { return "Answer" }, label: function (el) { return el.textContent.slice(0, 60) } },
    ],
    prose: "header .prose, section.sprose, #limits",
    never: ".picks, .opts, .sts, textarea, input, select, #fileform",
    away: function (el) { for (var n = el; n && n.nodeType === 1; n = n.parentNode) if (n.hidden) return true; return false },
  })
  if (PN) window.addEventListener("keydown", function (e) { if (e.key === "Escape" && PN.escape(e)) { e.preventDefault(); e.stopImmediatePropagation() } }, true)

  // ── the export: a work order ──
  function findingLine(f) {
    var n = (st.note[f.id] || "").trim()
    return "- **" + f.id + "** (" + f.tier + ", " + f.lane + ", label `" + laneLabel(f.lane) + "`): " + f.title + (f.scenario ? ", " + f.scenario : "") + ", " + testerName(f.tester) +
      "\n  " + f.note.replace(/\n/g, "\n  ") + (n ? "\n  Note: " + n.replace(/\n/g, "\n  ") : "")
  }
  function results(only) {
    var res = []
    M.testers.forEach(function (t) {
      if (only && t.id !== only) return
      var lines = []
      M.scenarios.forEach(function (s) {
        var k = s.id + "|" + t.id, v = st.status[k] || "todo", n = (st.snote[k] || "").trim(), sh = shotsOf(k)
        if (v === "todo" && !n && !sh.length) return
        lines.push("- **" + s.id + "** " + s.title + ": " + statusLabel(v) + (n ? ", " + n.replace(/\n/g, "\n  ") : "") +
          (sh.length ? (n ? "\n  " : ", ") + "screenshot" + (sh.length > 1 ? "s" : "") + ": " + sh.map(function (x) { return x.name }).join(", ") : ""))
      })
      if (lines.length) res.push("### " + t.name, "", lines.join("\n"), "")
    })
    return res.length ? ["## Scenario results", ""].concat(res) : []
  }
  function answers(all) {
    var out = results()
    var fs = allFindings()
    M.picks.forEach(function (p) {
      var xs = fs.filter(function (f) { return st.pick[f.id] === p.id })
      if (xs.length) out.push("## " + p.label, "", xs.map(findingLine).join("\n"), "")
    })
    var notes = fs.filter(function (f) { return !st.pick[f.id] && (st.note[f.id] || "").trim() })
    if (notes.length) out.push("## Notes, no pick", "", notes.map(function (f) { return "- **" + f.id + "** " + f.title + ": " + st.note[f.id].trim().replace(/\n/g, "\n  ") }).join("\n"), "")
    var calls = M.calls.filter(function (c) { return st.call[c.id] })
    if (calls.length) out.push("## Calls", "", calls.map(function (c) { return "- **" + c.question + "** " + c.options.filter(function (o) { return o.id === st.call[c.id] })[0].label }).join("\n"), "")
    var o = String(st.other || "").trim()
    if (o) out.push("## Anything else", "", o, "")
    var pinned = PN ? PN.exportLines(all) : { lines: [], skipped: 0 }, had = out.length
    if (pinned.lines.length) out.push(pinned.lines.join("\n").replace(/^\n/, ""), "")
    if (pinned.skipped && (had || pinned.lines.length)) out.push("- Already received, not repeated: " + pinned.skipped + " (shift-click copy my answers for everything)", "")
    if (!out.length) return ""
    var left = fs.filter(function (f) { return !st.pick[f.id] }).length
    if (had && left) out.push("- Left open: " + left + " finding" + (left > 1 ? "s" : "") + " without a pick", "")
    return ["# Dogfooding session " + M.title, ""].concat(out).join("\n").trim() + "\n"
  }
  window.brainstormAnswers = answers
  window.brainstormItems = function () { return PN ? PN.items() : [] }
  window.brainstormTake = function (items) { (items || []).forEach(function (it) { if (it.key.indexOf("p:") === 0) st.taken[it.key] = it.text }); save(); if (PN) PN.draw() }
  window.brainstormEffects = function (map) { if (PN) PN.setEffects(map) }
  function copy(all) {
    var t = answers(all)
    if (!t) return toast("Nothing set or written yet")
    navigator.clipboard.writeText(t).then(function () { toast("Answers copied") }, function () { toast("The browser blocked the clipboard") })
  }
  var copyAllEl = $("#copyAll")
  if (copyAllEl) copyAllEl.addEventListener("click", function (e) { copy(e.shiftKey) })
  // the tester's own results: what a visitor pastes in the host's Comments or in an issue
  var copyRes = $("#copyResults")
  if (copyRes) copyRes.addEventListener("click", function () {
    var m = me()
    if (m === null) return toast("Pick who you are first")
    var r = results(m || null)
    if (!r.length) return toast("Nothing marked yet")
    var t = ["# Dogfooding session " + M.title, ""].concat(r).join("\n").trim() + "\n"
    navigator.clipboard.writeText(t).then(function () { toast("Copied: paste it in Comments or in your issue") }, function () { toast("The browser blocked the clipboard") })
  })
  // framed by a design-system site: the tester's results go on the clipboard and the host opens the session's thread on
  // github.com (nb-embed-github, heard only from this frame on its own origin), where GitHub's own comment box takes the
  // words and the screenshots pasted after them; each thumbnail's copy image puts one on the clipboard
  var sendRes = $("#sendResults"), framed = window.parent && window.parent !== window
  if (sendRes && framed) {
    sendRes.hidden = false
    sendRes.addEventListener("click", function () {
      var m = me()
      if (!m) return toast("Pick who you are first")
      var r = results(m)
      if (!r.length) return toast("Nothing marked yet")
      var t = ["# Dogfooding session " + M.title, ""].concat(r).join("\n").trim() + "\n", n = 0
      M.scenarios.forEach(function (s) { n += shotsOf(s.id + "|" + m).length })
      try { window.parent.postMessage({ type: "nb-embed-github", screenshots: n }, location.origin) } catch (e) {}
      navigator.clipboard.writeText(t).then(function () {
        toast(n ? "Copied: paste it in the GitHub tab, then each screenshot (copy image on its thumbnail)" : "Copied: paste it in the GitHub tab")
      }, function () { toast("The browser blocked the clipboard: use Copy my results") })
    })
  }
  document.addEventListener("keydown", function (e) { if ((e.key === "Enter" || e.code === "NumpadEnter") && e.shiftKey && (e.ctrlKey || e.metaKey) && !document.getElementById("liveSend")) { e.preventDefault(); copy() } })
  var resetEl = $("#reset")
  if (resetEl) resetEl.addEventListener("click", function () {
    window.NB.dialog.confirm({ title: "Clear this board", message: "Clear every status, note, finding and comment on this board?", confirmLabel: "Clear", danger: true }).then(function (ok) {
      if (!ok) return
      st = blank(); if (!E) try { localStorage.removeItem(KEY) } catch (e) {}
      location.reload()
    })
  })
  if (savedEl && !E && (Object.keys(st.status).length || st.filed.length || Object.keys(st.pick).length)) savedEl.textContent = "kept in this browser"
  if (PN) PN.start()
})()
