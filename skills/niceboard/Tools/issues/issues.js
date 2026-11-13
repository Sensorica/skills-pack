// The Issues Niceboard's runtime. A verdict on each proposed issue (create, later, skip; the same one again
// clears it), the full text in the side panel with a rewrite, a milestone and a thread, a dependency graph
// coloured by verdict, and the open questions. What the reader does stays in this browser under
// BRAINSTORM_KEY + ":v1"; copy my answers or Live's Send carries only what changed, and ⬇ plan.json writes the
// apply plan (issues/plan.js). A comment pinned on any part of the page is the shared pin system (shared/pins.js,
// keyed by shared/pinkeys.js), on unless the source says `pins: off`. `?ephemeral` reads and writes nothing, for checks.
(function () {
  "use strict"
  var M = window.ISSUES_MODEL, KEY = window.BRAINSTORM_KEY + ":v1", E = /[?&]ephemeral\b/.test(location.search)
  var $ = function (s, r) { return (r || document).querySelector(s) }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  var blank = function () { return { verdict: {}, reword: {}, milestone: {}, pick: {}, other: "", view: "backlog", threads: {}, taken: {}, pins: [], draft: null, ext: {} } }
  var st = blank()
  if (!E) try { var raw = localStorage.getItem(KEY); if (raw) { var o = JSON.parse(raw); for (var k in st) if (o[k] !== undefined) st[k] = o[k] } } catch (e) {}
  var byId = {}; M.issues.forEach(function (i) { byId[i.id] = i })
  var qById = {}; M.questions.forEach(function (q) { qById[q.id] = q })
  var VERDICTS = ["create", "later", "skip"]
  window.NB.themeSwitch($("#reset"))
  var savedEl = $("#saved"), toastEl = $("#toast"), toastT
  function save() {
    if (!E) {
      st.savedAt = new Date().toISOString()
      var json = JSON.stringify(st)
      try { localStorage.setItem(KEY, json); savedEl.textContent = "kept in this browser" } catch (e) { savedEl.textContent = "not kept: storage blocked" }
      window.NB.threads.backup(json)
    }
  }
  function toast(t) { toastEl.textContent = t; toastEl.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("show") }, 1800) }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }
  function fit(t) { if (window.NB.fit) window.NB.fit(t) }

  // ── what the reader decided, as the page shows it ──
  function titleOf(id) { var r = st.reword[id]; return r && r.title ? r.title : byId[id].title }
  function milestoneOf(id) { return typeof st.milestone[id] === "string" ? st.milestone[id] : byId[id].milestone || "" }
  // an issue filed now or later that depends on a skipped one would be filed with a hole under it
  function skippedDeps(id) { return st.verdict[id] === "create" || st.verdict[id] === "later" ? byId[id].depends_on.filter(function (d) { return st.verdict[d] === "skip" }) : [] }

  // ── threads: one per issue and per question ──
  var T = window.NB.threads.create({
    state: function () { return st },
    save: save,
    answers: {},
    actions: [{ intent: "discuss", label: "💬 Discuss with Claude", heading: "Discuss with me" }],
    label: function (anchor) {
      var id = anchor.slice(2), i = byId[id], q = qById[id]
      return id + " " + (i ? titleOf(id) : q ? q.q : "")
    },
    // Live's Send carries every answer at once; without a listening session, the answers go to the clipboard
    send: function () { var b = document.getElementById("liveSend"); if (b) b.click(); else copy() },
    changed: function (anchor, from) { $$('.thr-mount[data-anchor="' + anchor + '"]').forEach(function (m) { if (m !== from) T.mount(m, anchor) }) },
  })

  // ── rows, the rail counter, the graph ──
  var NODE = /-flowchart-n_(\d+)-\d+$/
  function paintRow(id) {
    var row = document.getElementById("iss-" + id), v = st.verdict[id]
    if (!row) return
    $$(".verdict button", row).forEach(function (b) { b.classList.toggle("on", b.dataset.v === v) })
    VERDICTS.forEach(function (x) { row.classList.toggle("v-" + x, v === x) })
    var r = st.reword[id], t = $(".rtitle", row)
    if (r && r.title) t.textContent = r.title; else t.innerHTML = byId[id].html.title
    $(".mine", row).hidden = !(r && (r.title || r.body))
    var ms = milestoneOf(id)
    $(".ms-chip", row).innerHTML = ms ? '<span class="chip ms">' + esc(ms) + "</span>" : ""
    var bad = skippedDeps(id), flag = $(".flag", row)
    row.classList.toggle("flagged", bad.length > 0)
    flag.hidden = !bad.length
    flag.textContent = bad.length ? "filed, but depends on skipped " + bad.join(", ") : ""
  }
  // a graph node is n_<k>, the issue's index in the model (Issues.ts graphSource)
  function nodeIssue(gid) { var m = NODE.exec(gid); var i = m && M.issues[+m[1]]; return i ? i.id : null }
  function paintGraph() {
    $$("#graph svg g[id]").forEach(function (g) {
      var id = nodeIssue(g.getAttribute("id")); if (!id) return
      var v = st.verdict[id]
      VERDICTS.forEach(function (x) { g.classList.toggle("v-" + x, v === x) })
      g.classList.toggle("flag", skippedDeps(id).length > 0)
    })
  }
  // without verdicts (M.noVerdict, the implementation board) the rail counts the steps done
  function counted(i) { return M.noVerdict ? !!(M.statusOf && M.statusOf[i.id] === "done") : !!st.verdict[i.id] }
  function paintCounts() {
    var n = M.issues.filter(counted).length
    var num = document.getElementById("issN"), b = document.getElementById("issProg")
    if (num) num.textContent = String(n)
    if (b) { b.classList.toggle("ok", n === M.issues.length); b.classList.toggle("warn", n < M.issues.length) }
    $$("[data-count]").forEach(function (c) {
      var mine = M.issues.filter(function (i) { return i.epic === c.dataset.count })
      c.textContent = mine.filter(counted).length + "/" + mine.length
    })
  }
  function paintAll() { M.issues.forEach(function (i) { paintRow(i.id) }); paintGraph(); paintCounts() }

  function setVerdict(id, v) {
    if (st.verdict[id] === v) delete st.verdict[id]; else st.verdict[id] = v
    paintAll()
    if (selected) paintPanel(selected)
    save()
  }

  // ── the side panel: the full text, a rewrite, a milestone, a thread ──
  var selected = null
  var P = window.NB.panel({ el: $("#panel"), wrap: $(".rwrap"), bar: $(".bar"), onClose: function () { selected = null; $$(".row.sel").forEach(function (r) { r.classList.remove("sel") }) } })
  function bodyHtml(id) {
    var r = st.reword[id]
    if (r && r.body) return '<div class="mine-label">your wording</div><div class="yours">' + esc(r.body) + "</div>"
    // the draft's filed body opens with the disclosure (plan.js), so the reader sees it here first
    var d = M.disclosure ? '<p class="disc" title="the filed body opens with this line">' + esc(M.disclosure.replace(/^>\s*/, "").replace(/\*\*/g, "")) + "</p>" : ""
    return d + byId[id].html.body
  }
  function paintPanel(id) {
    var p = $("#panel"), i = byId[id], r = st.reword[id]
    if (!$(".ptitle", p)) return
    $(".ptitle", p).innerHTML = r && r.title ? esc(r.title) + ' <span class="mine">your wording</span>' : i.html.title
    $(".pbody", p).innerHTML = bodyHtml(id)
    $$(".verdict button", p).forEach(function (b) { b.classList.toggle("on", b.dataset.v === st.verdict[id]) })
    var f = $(".pflag", p), bad = skippedDeps(id)
    f.hidden = !bad.length; f.textContent = bad.length ? "Kept, but depends on skipped " + bad.join(", ") + "." : ""
  }
  function open(id) {
    var i = byId[id]; if (!i) return
    selected = id
    $$(".row.sel").forEach(function (r) { r.classList.remove("sel") })
    var row = document.getElementById("iss-" + id); if (row) row.classList.add("sel")
    var deps = i.depends_on.map(function (d) { return '<button type="button" class="chip dep" data-dep="' + esc(d) + '">after ' + esc(d) + "</button>" }).join("")
    var r = st.reword[id] || {}
    P.open('<div class="phead"><span class="rid">' + esc(id) + '</span><button class="x" type="button" aria-label="close the panel (Esc)" title="close (Esc)" data-close>×</button></div>' +
      '<h3 class="ptitle"></h3>' +
      (M.panelTop && M.panelTop[id] ? '<div class="ptop-boards">' + M.panelTop[id] + "</div>" : "") +
      '<div class="rmeta"><span class="chip kind k-' + esc(i.kind) + '">' + esc(i.kind) + '</span><span class="chip size">' + esc(i.size) + "</span>" + deps + ((M.panelExtra && M.panelExtra[id]) || "") + "</div>" +
      (M.noVerdict ? "" : '<div class="verdict" role="group"><button type="button" data-v="create">create</button><button type="button" data-v="later">later</button><button type="button" data-v="skip">skip</button></div>') +
      '<p class="pflag flag" hidden></p>' +
      '<div class="pbody"></div>' +
      '<p><button type="button" class="btn" data-edit title="rewrite the title and the text in your own words">✎ rewrite</button></p>' +
      '<div class="editor" hidden><label>Title<input type="text" class="ed-title"></label><label>Text (markdown)<textarea class="ed-body" data-md rows="8"></textarea></label><p class="hint">What you write here is posted as it is, with the draft\'s disclosure line left out. Clear a field to go back to the draft.</p></div>' +
      '<label class="mslab">Milestone<input type="text" class="ms-in" placeholder="none"></label>' +
      '<div class="thr-mount" data-anchor="i:' + esc(id) + '"></div>')
    var p = $("#panel")
    $(".ed-title", p).value = r.title || i.title
    $(".ed-body", p).value = r.body || i.body
    $(".ms-in", p).value = milestoneOf(id)
    paintPanel(id)
    T.mount($(".thr-mount", p), "i:" + id)
  }
  // the panel's own controls, delegated: the panel is redrawn for each issue
  $("#panel").addEventListener("click", function (e) {
    var t = e.target, id = selected
    var v = t.closest && t.closest("[data-v]"); if (v && id) { setVerdict(id, v.dataset.v); return }
    var d = t.closest && t.closest("[data-dep]"); if (d) { open(d.dataset.dep); return }
    var ed = t.closest && t.closest("[data-edit]")
    if (ed) { var box = $("#panel .editor"); box.hidden = !box.hidden; if (!box.hidden) { fit($(".ed-body", box)); $(".ed-title", box).focus() } }
  })
  $("#panel").addEventListener("input", function (e) {
    var id = selected, c = e.target.classList; if (!id || !c) return
    var i = byId[id], p = $("#panel")
    if (c.contains("ed-title") || c.contains("ed-body")) {
      var t = $(".ed-title", p).value.trim(), b = $(".ed-body", p).value.trim(), r = {}
      if (t && t !== i.title.trim()) r.title = t
      if (b && b !== i.body.trim()) r.body = b
      if (r.title || r.body) st.reword[id] = r; else delete st.reword[id]
      paintRow(id); paintPanel(id); save()
    } else if (c.contains("ms-in")) {
      var m = e.target.value.trim()
      if (m === (i.milestone || "")) delete st.milestone[id]; else st.milestone[id] = m
      paintRow(id); save()
    }
  })

  // ── the backlog rows ──
  $$(".row").forEach(function (row) {
    var id = row.dataset.id
    $$(".verdict button", row).forEach(function (b) { b.addEventListener("click", function (e) { e.stopPropagation(); setVerdict(id, b.dataset.v) }) })
    $$("[data-dep]", row).forEach(function (b) { b.addEventListener("click", function (e) { e.stopPropagation(); open(b.dataset.dep) }) })
    // a link on the row (a PR, a board) opens where it points, never the panel too
    row.addEventListener("click", function (e) { if (e.target.closest && e.target.closest("a[href]")) return; open(id) })
    row.addEventListener("keydown", function (e) { if (e.key === "Enter" && e.target === row) { e.preventDefault(); open(id) } })
  })

  // ── the graph: a click on a node opens the issue and never the zoom viewer ──
  $("#graph").addEventListener("click", function (e) {
    var fig = e.target.closest && e.target.closest(".fig"); if (!fig) return
    for (var g = e.target; g && g.getAttribute; g = g.parentNode) {
      var id = nodeIssue(g.getAttribute("id") || "")
      if (id) { e.stopPropagation(); open(id); return }
    }
  }, true)

  // ── the questions: one pick and a thread each ──
  function paintQ(q) {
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

  // ── the views: backlog, graph and questions, plus any a template adds to the bar (implementation/) ──
  var VIEWS = $$(".views [data-view]").map(function (b) { return b.dataset.view })
  function view(v) {
    st.view = VIEWS.indexOf(v) >= 0 ? v : "backlog"
    $$(".views button").forEach(function (b) { b.classList.toggle("on", b.dataset.view === st.view) })
    VIEWS.forEach(function (x) { var s = document.getElementById(x); if (s) s.hidden = st.view !== x })
  }
  // a thread a template places on the page itself, outside the panel and the questions, mounted once here
  $$(".thr-mount[data-mount]").forEach(function (m) { T.mount(m, m.dataset.anchor) })
  $$(".views button").forEach(function (b) { b.addEventListener("click", function () { view(b.dataset.view); save() }) })
  $$("[data-epic-link]").forEach(function (a) { a.addEventListener("click", function () { view("backlog") }) })
  // a link into another view (the Overview's open questions): switch to it, then go to the anchor
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("[data-view-link]"); if (!a) return
    e.preventDefault(); view(a.dataset.viewLink); save()
    var to = a.getAttribute("href"), el = to && to.charAt(0) === "#" && document.getElementById(to.slice(1))
    if (el && el.scrollIntoView) el.scrollIntoView({ block: "center" })
  })

  // ── comments pinned on any part of the page (shared/pins.js): an issue, an epic, an open question, or a block of prose ──
  //   i:<issue id>   e:<epic id>   q:<question id>   p:<section id>:<hash of its words>
  var PN = window.NB_PINS_OFF ? null : window.NB.pinKeys({
    state: function () { return st }, save: save, fit: fit, key: KEY,
    // a node of the Graph copied into the zoom viewer is pinned through its twin on the page
    partSel: "svg g[data-step]",
    targets: [
      { sel: ".row[data-id]", key: function (el) { return "i:" + el.dataset.id }, zone: function (el) { var e = el.closest(".epic"); var h = e && $("h2", e); return h ? h.textContent.replace(/\s+/g, " ").trim() : "Backlog" }, label: function (el) { return el.dataset.id + " " + titleOf(el.dataset.id) } },
      { sel: ".epic > h2", key: function (el) { return "e:" + el.parentNode.dataset.epic }, zone: function () { return "Epics" }, label: function (el) { return el.textContent.replace(/\s+/g, " ").trim() } },
      { sel: ".q[data-q]", key: function (el) { return "q:" + el.dataset.q }, zone: function () { return "Questions" }, label: function (el) { var q = qById[el.dataset.q]; return q.id + " " + q.q } },
      // a node a template drew for an issue (implementation/: the Graph's map), pinned on the issue itself
      { sel: "svg g[data-step]", key: function (el) { return "i:" + el.dataset.step }, zone: function () { return "Graph" }, label: function (el) { return byId[el.dataset.step] ? el.dataset.step + " " + titleOf(el.dataset.step) : el.dataset.step } },
    ],
    prose: "header, .epic .why, .q-ctx, #graph .lede, #questions .lede",
    // the graph and the questions are only out of sight on another tab
    away: function (el) { for (var n = el; n && n.nodeType === 1; n = n.parentNode) if (n.hidden || (n.style && n.style.display === "none")) return true; return false },
  })
  // Esc ends picking and then the box before the page closes its panel
  if (PN) window.addEventListener("keydown", function (e) { if (e.key === "Escape" && PN.escape(e)) { e.preventDefault(); e.stopImmediatePropagation() } }, true)

  // ── anything else, and the exports: only what the reader changed ──
  var other = $("#comment"); other.value = st.other || ""; fit(other)
  other.addEventListener("input", function () { st.other = other.value; fit(other); save() })
  function answers(all) {
    var out = [], lines
    lines = M.order.filter(function (id) { return st.verdict[id] }).map(function (id) { return "- **" + id + "** " + byId[id].title + ": " + st.verdict[id] })
    if (lines.length) out.push("## Verdicts", "", lines.join("\n"), "")
    lines = M.order.filter(function (id) { return st.reword[id] }).map(function (id) {
      var r = st.reword[id], bits = ["- **" + id + "** reworded"]
      if (r.title) bits.push("  title: " + r.title)
      if (r.body) bits.push("  text:", r.body.split("\n").map(function (l) { return "  > " + l }).join("\n"))
      return bits.join("\n")
    })
    if (lines.length) out.push("## Rewordings", "", lines.join("\n"), "")
    lines = M.order.filter(function (id) { return typeof st.milestone[id] === "string" }).map(function (id) { return "- **" + id + "** " + byId[id].title + ": milestone " + (st.milestone[id] || "none") })
    if (lines.length) out.push("## Milestones", "", lines.join("\n"), "")
    lines = M.questions.filter(function (q) { return st.pick[q.id] !== undefined }).map(function (q) { return "- **" + q.id + "** " + q.q + "\n  pick: " + q.options[st.pick[q.id]] + (q.lean !== undefined && q.lean !== st.pick[q.id] ? " (my lean was " + q.options[q.lean] + ")" : "") })
    if (lines.length) out.push("## Questions", "", lines.join("\n"), "")
    var other2 = String(st.other || "").trim()
    if (other2) out.push("## Anything else", "", other2, "")
    var picks = out.length ? ["# Answers on " + M.title, ""].concat(out).join("\n").trim() + "\n" : ""
    var threads = T.exportMd(), res = picks
    if (threads) res = (res || "# Answers on " + M.title + "\n\n") + (res ? "\n" : "") + threads
    var pinned = PN ? PN.exportLines(all) : { lines: [], skipped: 0 }
    // a note that taken pins were not repeated is never an answer on its own
    if (pinned.lines.length || (pinned.skipped && res)) {
      var pl = pinned.lines.slice()
      if (pinned.skipped) pl.push("- Already received, not repeated: " + pinned.skipped + " (shift-click copy my answers for everything)")
      res = (res || "# Answers on " + M.title + "\n\n") + (res ? "\n" : "") + pl.join("\n") + "\n"
    }
    return res
  }
  window.brainstormAnswers = answers
  // what a template's own runtime may call: open an issue in the panel (implementation/implementation.js)
  // an extension's runtime keeps its own choices under st.ext, saved with the rest of the board's state
  window.NB_ISSUES = { open: open, state: function () { return st }, save: save }
  window.brainstormItems = function () { return T.items().concat(PN ? PN.items() : []) }
  window.brainstormTake = function (items) { (items || []).forEach(function (it) { if (it.key.indexOf("p:") === 0) st.taken[it.key] = it.text }); T.take(items); if (PN) PN.draw() }
  window.brainstormEffects = function (map) { if (PN) PN.setEffects(map) }
  // what this board settled, for the next stage's request: every issue with its verdict
  window.NB.lifecycle({ settled: function () { return M.order.map(function (id) { return "- **" + id + "** " + titleOf(id) + ": " + (M.noVerdict ? (M.statusOf && M.statusOf[id]) || "no status" : st.verdict[id] || "undecided") }).join("\n") } })
  function copy(all) {
    var t = answers(all)
    if (!t) return toast("Nothing changed yet")
    navigator.clipboard.writeText(t).then(function () { toast("Answers copied") }, function () { toast("The browser blocked the clipboard") })
  }
  $("#copyAll").addEventListener("click", function (e) { copy(e.shiftKey) })

  // ⬇ plan.json: the issues kept, in dependency order (issues/plan.js)
  window.__issuesPlan = function () { return window.IssuesPlan.build(M, st) }
  function download(name, text) {
    if (typeof window.IssuesDownload === "function") return window.IssuesDownload(name, text)
    var url = URL.createObjectURL(new Blob([text], { type: "application/json" })), a = document.createElement("a")
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove()
    setTimeout(function () { URL.revokeObjectURL(url) }, 1000)
  }
  if ($("#planJson")) $("#planJson").addEventListener("click", function () {
    var plan = window.__issuesPlan()
    if (!plan.issues.length) return toast("Nothing kept yet: pick create or later on an issue")
    download("plan.json", JSON.stringify(plan, null, 2) + "\n")
  })

  addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === "Enter" && !document.getElementById("liveSend")) { e.preventDefault(); return copy() }
    var ae = document.activeElement, typing = !!ae && (ae.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || !!(ae.closest && ae.closest("[contenteditable]:not([contenteditable=false])")))
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === "b") { view("backlog"); save() } else if (e.key === "g") { view("graph"); save() } else if (e.key === "q") { view("questions"); save() }
    else { var kb = $$(".views [data-key]").filter(function (b) { return b.dataset.key === e.key })[0]; if (kb) { view(kb.dataset.view); save() } }
  })
  $("#reset").addEventListener("click", function () {
    st = blank()
    if (!E) { try { localStorage.removeItem(KEY) } catch (e) {} window.NB.threads.backupReset() }
    location.reload()
  })
  view(st.view)
  paintAll()
  if (savedEl && (Object.keys(st.verdict).length || Object.keys(st.reword).length || Object.keys(st.milestone).length || Object.keys(st.pick).length || Object.keys(st.threads).length || String(st.other || "").trim())) savedEl.textContent = "kept in this browser"
  if (PN) PN.start()
  var h = /^#iss-(.+)$/.exec(location.hash); if (h && byId[h[1]]) open(h[1])
})()
