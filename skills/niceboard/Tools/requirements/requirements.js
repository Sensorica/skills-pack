// The Requirements Niceboard's runtime: everything the reader does stays in this browser (per page,
// under BRAINSTORM_KEY + ":v1", the key Live.ts recognises); copy my answers or Live's Send carries
// only what changed (ReqExport.answers, then the threads), and ⬇ REQUIREMENTS.md the settled spec
// (ReqExport.spec). What the reader writes about a row or a question lives in its thread
// (shared/threads.js); a comment pinned on any other part of the page is the shared pin system (shared/pins.js,
// keyed by shared/pinkeys.js), on unless the source says `pins: off`. `?ephemeral` reads and writes nothing, for checks.
(function () {
  "use strict"
  var M = window.REQ_MODEL, X = window.ReqExport, KEY = window.BRAINSTORM_KEY + ":v1", E = /[?&]ephemeral\b/.test(location.search), L = window.NB.t
  var $ = function (s, r) { return (r || document).querySelector(s) }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  var blank = function () { return { pri: {}, status: {}, notes: {}, pick: {}, other: "", view: "table", order: "priority", threads: {}, taken: {}, pins: [], draft: null } }
  var st = blank()
  if (!E) try { var raw = localStorage.getItem(KEY); if (raw) { var o = JSON.parse(raw); for (var k in st) if (o[k] !== undefined) st[k] = o[k] } } catch (e) {}
  var byId = {}; M.requirements.forEach(function (r) { byId[r.id] = r })
  var qById = {}; M.questions.forEach(function (q) { qById[q.id] = q })
  window.__reqState = function () { return st }
  // what the reader picked, as the page shows it; the exports read the effective status (export.js)
  function statusOf(r) { return st.status[r.id] || r.status }
  // dark follows the page's own background, and the theme switch sits before reset (shared/page.js)
  window.NB.themeSwitch($("#reset"))
  // a narrower window wraps placeholders onto more lines: every open box is sized again
  addEventListener("resize", function () { $$("textarea.thr-in, #comment").forEach(grow) })
  var savedEl = $("#saved"), toastEl = $("#toast"), toastT
  function save() {
    if (!E) {
      st.savedAt = new Date().toISOString()
      var json = JSON.stringify(st)
      try { localStorage.setItem(KEY, json); savedEl.textContent = L("bar.saved") } catch (e) { savedEl.textContent = L("bar.notSaved") }
      window.NB.threads.backup(json)
    }
    stats()
  }
  function toast(t) { toastEl.textContent = t; toastEl.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("show") }, 1800) }
  function grow(t) { window.NB.fit(t) }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }

  // ── threads: one per requirement (discuss, propose a rewording) and per question (discuss) ──
  var ACTIONS = [
    // the export headings stay as they were: the session that folds a Send reads them
    // two gestures, named for what they do to the statement: a suggestion adds to the discussion and keeps the statement; a rewording replaces all of it
    { intent: "discuss", label: L("req.act.discuss"), heading: "Discuss with me" },
    { intent: "reword", label: L("req.act.reword"), heading: "Proposed rewordings" },
  ]
  var T = window.NB.threads.create({
    state: function () { return st },
    save: save,
    answers: M.answers || {},
    actions: ACTIONS,
    actionsFor: function (anchor) { return anchor.indexOf("q:") === 0 ? [0] : statusOf(byId[anchor.slice(2)] || {}) === "reworded" ? [1, 0] : [0, 1] },
    label: function (anchor) {
      var id = anchor.slice(2), r = byId[id], q = qById[id]
      return id + " " + (r ? r.statement : q ? q.q : "")
    },
    // Live's Send carries every answer at once; without a listening session, the answers go to the clipboard
    send: function () { var b = document.getElementById("liveSend"); if (b) b.click(); else copy() },
    changed: function (anchor, from) {
      $$('.thr-mount[data-anchor="' + anchor + '"]').forEach(function (m) { if (m !== from) T.mount(m, anchor) })
      var tr = anchor.indexOf("r:") === 0 && document.getElementById(anchor.slice(2))
      if (tr) paintRow(tr, true)
      if (selected && anchor === "r:" + selected) panelHead(selected)
    },
  })
  // notes stored before threads were the first words of their thread: moved once, nothing orphaned
  Object.keys(st.notes || {}).forEach(function (id) {
    var text = String(st.notes[id] || "").trim()
    if (text) {
      var isQ = !!qById[id], reword = !isQ && st.status[id] === "reworded"
      var anchor = (isQ ? "q:" : "r:") + id, eid = "e" + Date.now().toString(36) + id
      T.thread(anchor).entries.push({ id: eid, text: text, intent: reword ? "reword" : "discuss", action: reword ? 1 : 0, at: new Date().toISOString() })
      // a note was already carried by the Send of its day: the first Send after the upgrade must not repeat it (pm#51)
      T.markSent(anchor, eid)
    }
    delete st.notes[id]
  })
  // A row whose rewording a newer build folded shows the source again: the "reworded" pick goes once no rewording
  // of the reader's is still waiting, and a status pick equal to the source's is no pick. Nothing the reader wrote is
  // lost: the folded entries stay in the thread, marked carried.
  M.requirements.forEach(function (r) {
    var s = st.status[r.id]
    if (s === r.status) delete st.status[r.id]
    else if (s === "reworded") {
      var a = "r:" + r.id, t = st.threads[a], tk = st.taken || {}
      var all = t && t.entries ? t.entries.filter(function (x) { return x.intent === "reword" }) : []
      var waiting = all.filter(function (x) { return tk["t:" + a + ":" + x.id] !== x.text })
      if (all.length && !waiting.length && !(t.draft || "").trim()) delete st.status[r.id]
    }
  })
  function hasThread(anchor) { var t = st.threads[anchor]; return !!(t && (t.entries.length || (t.draft || "").trim())) }
  function openThread(tr, inPanel) {
    var anchor = "r:" + tr.dataset.id, m = inPanel ? $('#panel .thr-mount[data-anchor="' + anchor + '"]') : $(".thr-mount", tr)
    if (!m) return
    m.hidden = false; T.mount(m, anchor)
    var box = $("textarea.thr-in", m); if (box) { grow(box); box.focus() }
  }

  // ── order inside each group: by effective priority, ties in source order, or as written (pm#41) ──
  // rows never move under the cursor: the order is set on load and on demand, and a row whose priority
  // changed since shows ↕ until the reader sorts again
  var sortedPri = {}
  function sortRows() {
    var byPri = st.order !== "source"
    $$("table.req tbody").forEach(function (tb) {
      $$("tr[data-id]", tb).map(function (tr) {
        var r = byId[tr.dataset.id]
        return { tr: tr, k: (byPri ? X.ORDER.indexOf(X.priorityOf(r, st)) * 1e6 : 0) + Number(tr.dataset.n) }
      }).sort(function (a, b) { return a.k - b.k }).forEach(function (x) { tb.appendChild(x.tr) })
    })
    M.requirements.forEach(function (r) { sortedPri[r.id] = X.priorityOf(r, st) })
    $$("table.req tr[data-id]").forEach(resortHint)
    $$("[data-order]").forEach(function (b) { b.classList.toggle("on", b.dataset.order === (byPri ? "priority" : "source")) })
  }
  function resortHint(tr) {
    var h = $(".resort", tr); if (h) h.hidden = st.order === "source" || sortedPri[tr.dataset.id] === X.priorityOf(byId[tr.dataset.id], st)
  }
  $$("[data-order]").forEach(function (b) { b.addEventListener("click", function () { st.order = b.dataset.order; save(); sortRows() }) })
  sortRows()

  // ── one row: priority, status, thread ──
  function paintRow(tr, keepPanel) {
    var id = tr.dataset.id, r = byId[id], p = X.priorityOf(r, st), s = statusOf(r), n = X.rewordOf(r, st)
    $$(".prio button", tr).forEach(function (b) { b.classList.toggle("on", b.dataset.p === p) })
    $(".prio", tr).classList.toggle("picked", !!st.pri[id] && st.pri[id] !== r.priority)
    $$(".stat button", tr).forEach(function (b) { b.classList.toggle("on", b.dataset.s === s) })
    STATUS.forEach(function (x) { tr.classList.toggle(x, s === x) })
    // a rewording shows, struck statement and new words, only once its words differ from the statement
    var changed = s === "reworded" && !!n && n !== r.statement.trim() && n !== String(r.revised || "").trim()
    tr.classList.toggle("rewritten", changed)
    var rw = $(".reword", tr)
    rw.hidden = !changed; rw.textContent = n
    var m = $(".thr-mount", tr)
    if (m && hasThread("r:" + id)) m.hidden = false
    tr.classList.toggle("has-note", !!(m && !m.hidden))
    resortHint(tr)
    if (selected === id && !keepPanel) panel(id)
  }
  var STATUS = ["proposed", "accepted", "reworded", "rejected"]
  // a click on the current status goes back to proposed; reworded opens the thread with the statement in its box
  function setStatus(tr, v, inPanel) {
    var id = tr.dataset.id, r = byId[id], anchor = "r:" + id, t = T.thread(anchor)
    if (statusOf(r) === v) v = "proposed"
    // leaving reworded with the statement untouched in the box: the copy was the page's, not the reader's
    if (v !== "reworded" && (t.draft || "").trim() === r.statement.trim()) T.setDraft(anchor, "")
    if (v === r.status) delete st.status[id]; else st.status[id] = v
    if (v === "reworded" && !X.rewordOf(r, st) && !(t.draft || "").trim()) T.setDraft(anchor, r.statement)
    paintRow(tr); save(); filter()
    $$('.thr-mount[data-anchor="' + anchor + '"]').forEach(function (m) { if (!m.hidden) T.mount(m, anchor) })
    if (v === "reworded") openThread(tr, inPanel)
  }
  // a priority equal to the lean, or the current pick clicked again, goes back to the lean
  function setPriority(tr, p) {
    var id = tr.dataset.id, r = byId[id]
    if (p === r.priority || st.pri[id] === p) delete st.pri[id]; else st.pri[id] = p
    paintRow(tr); save(); filter()
  }
  $$("table.req tr[data-id]").forEach(function (tr) {
    var id = tr.dataset.id, m = $(".thr-mount", tr)
    $$(".prio button", tr).forEach(function (b) {
      b.addEventListener("click", function (e) { e.stopPropagation(); setPriority(tr, b.dataset.p) })
    })
    $$(".stat button", tr).forEach(function (b) {
      b.addEventListener("click", function (e) { e.stopPropagation(); setStatus(tr, b.dataset.s) })
    })
    m.addEventListener("click", function (e) { e.stopPropagation() })
    $("[data-cm]", tr).addEventListener("click", function (e) { e.stopPropagation(); openThread(tr) })
    $(".resort", tr).addEventListener("click", function (e) { e.stopPropagation(); sortRows(); if (selected) select(selected, true) })
    tr.addEventListener("click", function () { select(id) })
    if (hasThread("r:" + id)) { m.hidden = false; T.mount(m, "r:" + id) }
    paintRow(tr)
  })

  // ── open questions: one pick, a thread ──
  function paintQ(q) {
    if (q.classList.contains("q-decided")) return // settled in the source: the server rendered it, a pick never touches it
    var id = q.dataset.q, i = st.pick[id]
    $$(".opts button", q).forEach(function (b) { b.classList.toggle("on", Number(b.dataset.opt) === i) })
    q.classList.toggle("settled", i !== undefined)
  }
  $$(".q").forEach(function (q) {
    var id = q.dataset.q
    T.mount($(".thr-mount", q), "q:" + id)
    $$(".opts button", q).forEach(function (b) {
      b.addEventListener("click", function () { var i = Number(b.dataset.opt); if (st.pick[id] === i) delete st.pick[id]; else st.pick[id] = i; paintQ(q); save() })
    })
    paintQ(q)
  })

  // ── the side panel: everything a row stands on ──
  // the panel itself (under the bar's real height, ×, Escape) is shared/panel.js
  var selected = null, panelEl = $("#panel")
  var P = window.NB.panel({ el: panelEl, wrap: $(".rwrap"), bar: $(".bar"), onClose: function () { select(null) } })
  function rows() { return $$("table.req tr[data-id]").filter(function (tr) { return !tr.hidden && !tr.closest("[hidden]") }) }
  function headText(r) {
    var s = statusOf(r), n = X.rewordOf(r, st)
    if (s === "reworded" && n && n !== r.statement.trim()) return esc(n)
    return r.revised ? esc(r.revised) + ' <span class="rev">' + L("req.revised") + '</span>' : r.html.statement
  }
  function panelHead(id) { var h3 = $("h3", panelEl); if (h3) h3.innerHTML = headText(byId[id]) }
  function panel(id) {
    var r = byId[id], h = r.html, list = rows().map(function (tr) { return tr.dataset.id }), at = list.indexOf(id)
    var s = statusOf(r), n = X.rewordOf(r, st), was = (s === "reworded" && n && n !== r.statement.trim()) || r.revised
    P.open('<div class="phead"><span class="rid">' + esc(r.id) + ' · ' + esc(r.group) + '</span><button class="x" type="button" aria-label="' + esc(L("panel.closeAria")) + '" title="' + esc(L("panel.close")) + '" data-close>×</button></div><h3>' + headText(r) + '</h3><dl>' +
      '<dt>' + L("req.p.priority") + '</dt><dd>' + $(".prio", document.getElementById(id)).outerHTML + (h.why ? '<div class="dim">' + L("req.p.lean", { name: L("req.pri." + r.priority) }) + h.why + '</div>' : '') + '</dd>' +
      '<dt>' + L("req.p.kind") + '</dt><dd>' + $(".kind", document.getElementById(id)).outerHTML + '</dd>' +
      '<dt>' + L("req.p.status") + '</dt><dd>' + $(".stat", document.getElementById(id)).outerHTML + '</dd>' +
      '<dt>' + L("req.p.thread") + '</dt><dd><div class="thr-mount" data-anchor="r:' + esc(id) + '"></div></dd>' +
      (was ? '<dt>' + L("req.p.was") + '</dt><dd class="dim">' + h.statement + '</dd>' : '') +
      '<dt>' + L("req.p.falsifier") + '</dt><dd class="fals">' + h.falsifier + '</dd>' +
      '<dt>' + L("req.p.source") + '</dt><dd>' + h.source + '</dd>' +
      (h.detail ? '<dt>' + L("req.p.context") + '</dt><dd>' + h.detail + '</dd>' : '') +
      '<dt>' + L("req.p.checks") + '</dt><dd>' + (h.checks.length ? '<ul>' + h.checks.map(function (c) { return '<li>' + c + '</li>' }).join("") + '</ul>' : '<span class="unc">' + L("req.p.noChecks") + '</span>') + '</dd>' +
      '<dt>' + L("req.p.code") + '</dt><dd>' + (r.code.length ? (r.snippets.length ? r.snippets.map(snippet).join("") : '<ul>' + r.code.map(function (c) { return '<li><code>' + esc(c) + '</code></li>' }).join("") + '</ul>') : '<span class="dim">' + L("req.noneNamed") + '</span>') + '</dd>' +
      '</dl><div class="nav"><a href="#" data-step="-1">' + (at > 0 ? "← " + esc(list[at - 1]) : "") + '</a><a href="#" data-step="1">' + (at >= 0 && at < list.length - 1 ? esc(list[at + 1]) + " →" : "") + '</a></div>')
    T.mount($(".thr-mount", panelEl), "r:" + id)
  }
  // a code ref: its link, then its lines coloured, the named ones marked; a file that is gone says so
  function snippet(s) {
    // the ref opens in the IDE (shared/codelink.ts); one it cannot open carries the reason, never a dead link
    // an instance not built yet is a step to take: the ref stays plain code with a soft note, never struck out (#247)
    var note = s.note ? '<span class="idenote' + (s.pending ? " soft" : "") + '">' + esc(s.note) + "</span>" : ""
    var head = s.href ? '<a class="sref idelink" href="' + esc(s.href) + '" target="_blank" rel="noopener" data-from-label="' + esc(s.ref) + '"><code>' + esc(s.ref) + "</code></a>" + note : '<span class="sref idelink ' + (s.pending ? 'pending" title="' + esc(s.note + ": " + s.hint) : "missing") + '"><code>' + esc(s.ref) + "</code></span>" + note
    if (s.missing) return '<div class="snip">' + head + (s.note ? "" : ' <span class="unc">' + L("req.p.notFound") + '</span>') + "</div>"
    return '<div class="snip">' + head + '<pre><code>' + s.lines.map(function (l, i) {
      var n = s.from + i, hit = n >= s.hit[0] && n <= s.hit[1]
      return '<span class="ln' + (hit ? " hit" : "") + '"><i>' + n + "</i>" + (l || " ") + "</span>"
    }).join("") + "</code></pre></div>"
  }
  function select(id, scroll) {
    selected = id
    $$("table.req tr.sel").forEach(function (tr) { tr.classList.remove("sel") })
    var tr = document.getElementById(id)
    if (!id || !byId[id]) { selected = null; P.close(); return }
    if (tr) { tr.classList.add("sel"); if (scroll) tr.scrollIntoView({ block: "nearest", behavior: "smooth" }) }
    // P.open shows the panel before filling it: the thread box is sized as it mounts, and a hidden box measures 0
    panel(id)
    history.replaceState(history.state, "", "#" + id)
  }
  function step(d) {
    var list = rows().map(function (tr) { return tr.dataset.id }), at = list.indexOf(selected)
    var next = list[at < 0 ? 0 : Math.max(0, Math.min(list.length - 1, at + d))]
    if (next) select(next, true)
  }
  panelEl.addEventListener("click", function (e) {
    if (e.target.closest("[data-close]")) return select(null)
    var tr = selected && document.getElementById(selected), pb = e.target.closest(".prio button"), sb = e.target.closest(".stat button")
    if (tr && pb) return setPriority(tr, pb.dataset.p)
    if (tr && sb) return setStatus(tr, sb.dataset.s, true)
    var s = e.target.closest("[data-step]"); if (s) { e.preventDefault(); step(Number(s.dataset.step)) }
  })

  // ── views and filters ──
  var noteView = window.NB.viewHistory(function (v) { view(v); save() })
  function view(v) {
    st.view = v
    $$(".views button").forEach(function (b) { b.classList.toggle("on", b.dataset.view === v) })
    $("#table").hidden = v !== "table"; $("#trace").hidden = v !== "trace"
    if (v !== "table") select(null)
    noteView(v)
  }
  $$(".views button").forEach(function (b) { b.addEventListener("click", function () { view(b.dataset.view); save() }) })
  $$("[data-open]").forEach(function (a) { a.addEventListener("click", function (e) { e.preventDefault(); view("table"); save(); select(a.dataset.open, true) }) })
  var fold = window.NB.fold
  var q = $("#q"), fp = {}, fk = {}, fu = false
  function threadWords(anchor) { var t = st.threads[anchor]; return t ? t.entries.map(function (e) { return e.text }).join(" ") : "" }
  function filter() {
    var words = fold(q.value).split(/\s+/).filter(Boolean), anyP = Object.keys(fp).length
    $$("table.req tr[data-id], table.trace tr[data-id]").forEach(function (tr) {
      var r = byId[tr.dataset.id], hay = fold([r.id, r.statement, r.revised || "", r.falsifier, r.source, r.group, threadWords("r:" + r.id)].join(" "))
      var ok = words.every(function (w) { return hay.indexOf(w) >= 0 }) && (!anyP || fp[X.priorityOf(r, st)]) && (!Object.keys(fk).length || fk[r.kind]) && (!fu || !r.checks.length)
      tr.hidden = !ok
    })
    $$("table.req").forEach(function (t) { t.hidden = !$$("tr[data-id]", t).some(function (tr) { return !tr.hidden }) })
    // a quality, then a Functional or Non-functional part, goes with its last table (pm#57)
    $$(".kq, .ksec").forEach(function (k) { k.hidden = !$$("table.req", k).some(function (t) { return !t.hidden }) })
  }
  q.addEventListener("input", filter)
  $$("[data-fp]").forEach(function (b) { b.addEventListener("click", function () { if (fp[b.dataset.fp]) delete fp[b.dataset.fp]; else fp[b.dataset.fp] = true; b.classList.toggle("on", !!fp[b.dataset.fp]); filter() }) })
  $$("[data-fk]").forEach(function (b) { b.addEventListener("click", function () { if (fk[b.dataset.fk]) delete fk[b.dataset.fk]; else fk[b.dataset.fk] = true; b.classList.toggle("on", !!fk[b.dataset.fk]); filter() }) })
  $("[data-fu]").addEventListener("click", function (e) { fu = !fu; e.currentTarget.classList.toggle("on", fu); filter() })

  // ── the rail: counts by priority, the group in view ──
  var COL = { must: "var(--p-must)", should: "var(--p-should)", could: "var(--p-could)", wont: "var(--p-wont)" }
  function stats() {
    var live = M.requirements.filter(function (r) { return statusOf(r) !== "rejected" }), n = { must: 0, should: 0, could: 0, wont: 0 }
    live.forEach(function (r) { n[X.priorityOf(r, st)]++ })
    var touched = M.requirements.filter(function (r) { var t = st.threads["r:" + r.id]; return st.pri[r.id] || st.status[r.id] || (t && t.entries.length) }).length
    var settled = M.questions.filter(function (x) { return x.picked !== undefined || x.answer !== undefined || st.pick[x.id] !== undefined }).length
    $("#stats").innerHTML = X.ORDER.map(function (p) { return '<div class="row"><span><i class="dot" style="background:' + COL[p] + '"></i>' + L("req.pri." + p) + "</span><b>" + n[p] + "</b></div>" }).join("") +
      '<div class="meter" title="' + esc(L("req.stats.meter")) + '">' + X.ORDER.map(function (p) { return '<i style="width:' + (live.length ? n[p] / live.length * 100 : 0) + "%;background:" + COL[p] + '"></i>' }).join("") + "</div>" +
      ["functional", "non-functional"].map(function (k) { return '<div class="row"><span>' + L("req.kinds." + k) + "</span><b>" + live.filter(function (r) { return r.kind === k }).length + "</b></div>" }).join("") +
      '<div class="row"><span>' + L("req.stats.touched") + "</span><b>" + touched + "/" + M.requirements.length + "</b></div>" +
      // progress, not what is left (pm#90): warn while a question is open, ok once all are answered
      (M.questions.length ? '<div class="row prog ' + (settled === M.questions.length ? "ok" : "warn") + '" id="qProg"><span>' + L("req.stats.questions") + '</span><b>' + settled + "/" + M.questions.length + L("req.stats.answered") + "</b></div>" : "") +
      '<div class="row"><span>' + L("req.stats.uncovered") + "</span><b>" + M.requirements.filter(function (r) { return !r.checks.length }).length + "</b></div>"
  }
  var links = $$(".rail nav a"), ids = links.map(function (a) { return a.getAttribute("href").slice(1) })
  function spy() {
    var cur = ids[0]
    ids.forEach(function (id) { var el = document.getElementById(id); if (el && el.getBoundingClientRect().top < 140) cur = id })
    links.forEach(function (a) { a.classList.toggle("on", a.getAttribute("href") === "#" + cur) })
  }
  addEventListener("scroll", spy, { passive: true })

  // ── anything else, keyboard ──
  var other = $("#comment"); other.value = st.other; grow(other)
  other.addEventListener("input", function () { st.other = other.value; grow(other); save() })
  addEventListener("keydown", function (e) {
    var ae = document.activeElement, typing = !!ae && (ae.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || !!(ae.closest && ae.closest("[contenteditable]:not([contenteditable=false])")))
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "Enter" || e.code === "NumpadEnter") && !document.getElementById("liveSend")) { e.preventDefault(); return copy() }
    if (e.key === "Escape") { if (typing) return document.activeElement.blur(); if (selected) return select(null) }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === "j" || e.key === "ArrowDown") { e.preventDefault(); step(1) }
    else if (e.key === "k" || e.key === "ArrowUp") { e.preventDefault(); step(-1) }
    else if (e.key === "/") { e.preventDefault(); q.focus() }
    else if (e.key === "t") view("table")
    else if (e.key === "g") view("trace")
    else if (selected && /^[pawx]$/.test(e.key)) { e.preventDefault(); setStatus(document.getElementById(selected), { p: "proposed", a: "accepted", w: "reworded", x: "rejected" }[e.key]) }
    else if (selected && /^[1-4]$/.test(e.key)) { var b = $$("#" + CSS.escape(selected) + " .prio button")[Number(e.key) - 1]; if (b) b.click() }
    else if (selected && e.key === "n") { e.preventDefault(); openThread(document.getElementById(selected)) }
  })

  // ── comments pinned on any part of the page (shared/pins.js): a row, an open question, or a block of the prose ──
  //   r:<requirement id>   q:<question id>   p:<section id>:<hash of its words>
  var PN = window.NB_PINS_OFF ? null : window.NB.pinKeys({
    state: function () { return st }, save: save, fit: grow, key: KEY,
    targets: [
      { sel: "table.req tr[data-id]", key: function (el) { return "r:" + el.dataset.id }, zone: function (el) { var g = el.closest("section.group"); return g ? g.querySelector("h2").textContent : "Requirements" }, label: function (el) { var r = byId[el.dataset.id]; return r.id + " " + (r.revised || r.statement) } },
      { sel: ".q[data-q]", key: function (el) { return "q:" + el.dataset.q }, zone: function () { return "Open questions" }, label: function (el) { var q = qById[el.dataset.q]; return q.id + " " + q.q } },
    ],
    prose: "header, .group .prose",
    // a row filtered out or the other tab is out of sight, not gone
    away: function (el) { for (var n = el; n && n.nodeType === 1; n = n.parentNode) if (n.hidden || (n.style && n.style.display === "none")) return true; return false },
  })
  // Esc ends picking and then the box before the page closes its panel
  if (PN) window.addEventListener("keydown", function (e) { if (e.key === "Escape" && PN.escape(e)) { e.preventDefault(); e.stopImmediatePropagation() } }, true)

  // ── exports: the picks first, then every thread entry not carried yet, under its heading, then the pins ──
  function answers(all) {
    var picks = X.answers(M, st), threads = T.exportMd(), out = picks || ""
    if (threads) out = (out || "# Answers on " + M.title + "\n\n") + (out ? "\n" : "") + threads
    var pinned = PN ? PN.exportLines(all) : { lines: [], skipped: 0 }
    // a note that taken pins were not repeated is never an answer on its own
    if (pinned.lines.length || (pinned.skipped && out)) {
      var lines = pinned.lines.slice()
      if (pinned.skipped) lines.push("- Already received, not repeated: " + pinned.skipped + " (shift-click copy my answers for everything)")
      out = (out || "# Answers on " + M.title + "\n\n") + (out ? "\n" : "") + lines.join("\n") + "\n"
    }
    return out
  }
  window.brainstormAnswers = answers
  // what this board settled, for the next stage's request: the spec as REQUIREMENTS.md would carry it
  window.NB.lifecycle({ settled: function () { return X.spec(M, st) } })
  window.brainstormItems = function () { return T.items().concat(PN ? PN.items() : []) }
  window.brainstormTake = function (items) { (items || []).forEach(function (it) { if (it.key.indexOf("p:") === 0) st.taken[it.key] = it.text }); T.take(items); if (PN) PN.draw() }
  window.brainstormEffects = function (map) { if (PN) PN.setEffects(map) }
  function copy(all) {
    var t = answers(all)
    if (!t) return toast(L("bar.nothing"))
    navigator.clipboard.writeText(t).then(function () { toast(L("bar.copied")) }, function () { toast(L("bar.clipboard")) })
  }
  $("#copyAll").addEventListener("click", function (e) { copy(e.shiftKey) })
  $("#spec").addEventListener("click", function () {
    var a = document.createElement("a"), url = URL.createObjectURL(new Blob([X.spec(M, st)], { type: "text/markdown" }))
    a.href = url; a.download = "REQUIREMENTS.md"; document.body.appendChild(a); a.click(); a.remove()
    setTimeout(function () { URL.revokeObjectURL(url) }, 1000); toast(L("req.downloaded"))
  })
  $("#reset").addEventListener("click", function () {
    st = blank()
    if (!E) { try { localStorage.removeItem(KEY) } catch (e) {} window.NB.threads.backupReset() }
    location.reload()
  })

  view(st.view === "trace" ? "trace" : "table"); stats(); filter(); spy()
  if (PN) PN.start()
  if (!E && Object.keys(st.threads).length) save()
  var h = location.hash.slice(1); if (h && byId[h]) select(h, true)
  if (savedEl && (Object.keys(st.pri).length + Object.keys(st.status).length + Object.keys(st.threads).length + Object.keys(st.pick).length)) savedEl.textContent = L("bar.saved")
})()
