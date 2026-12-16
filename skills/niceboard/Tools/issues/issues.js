// The Issues Niceboard's runtime. A verdict on each proposed issue (create, later, skip; the same one again
// clears it), the full text in the side panel with a rewrite, a milestone and a thread, a dependency graph
// coloured by verdict, and the open questions. What the reader does stays in this browser under
// BRAINSTORM_KEY + ":v1"; copy my answers or Live's Send carries only what changed, and ⬇ plan.json writes the
// apply plan (issues/plan.js). A comment pinned on any part of the page is the shared pin system (shared/pins.js,
// keyed by shared/pinkeys.js), on unless the source says `pins: off`. `?ephemeral` reads and writes nothing, for checks.
// A change to what exists (M.edits, M.projectOps, M.milestoneOps) is a row with an apply / later / skip verdict; its
// panel shows the current state the build read (M.forge) beside the proposed one, the body as a diff
// (issues/diff.js), and the text fields to rewrite, kept under st.opword.
(function () {
  "use strict"
  var M = window.ISSUES_MODEL, KEY = window.BRAINSTORM_KEY + ":v1", E = /[?&]ephemeral\b/.test(location.search), L = window.NB.t
  var $ = function (s, r) { return (r || document).querySelector(s) }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  var blank = function () { return { verdict: {}, reword: {}, opword: {}, milestone: {}, assignees: {}, pick: {}, other: "", view: "backlog", threads: {}, taken: {}, pins: [], draft: null, ext: {} } }
  var st = blank()
  if (!E) try { var raw = localStorage.getItem(KEY); if (raw) { var o = JSON.parse(raw); for (var k in st) if (o[k] !== undefined) st[k] = o[k] } } catch (e) {}
  var byId = {}; M.issues.forEach(function (i) { byId[i.id] = i })
  var qById = {}; M.questions.forEach(function (q) { qById[q.id] = q })
  var VERDICTS = ["create", "later", "skip"], OPV = ["apply", "later", "skip"]
  // the changes to what exists, by id, each knowing its kind
  var opById = {}, OPS = []
  ;(M.milestoneOps || []).forEach(function (o) { opById[o.id] = { kind: "milestone", o: o }; OPS.push(o.id) })
  ;(M.edits || []).forEach(function (o) { opById[o.id] = { kind: "edit", o: o }; OPS.push(o.id) })
  ;(M.projectOps || []).forEach(function (o) { opById[o.id] = { kind: "project", o: o }; OPS.push(o.id) })
  var F = M.forge || { mode: "none", issues: {}, milestones: [], project: null }
  var D = window.IssuesDiff
  window.NB.themeSwitch($("#reset"))
  var savedEl = $("#saved"), toastEl = $("#toast"), toastT
  function save() {
    if (!E) {
      st.savedAt = new Date().toISOString()
      var json = JSON.stringify(st)
      try { localStorage.setItem(KEY, json); savedEl.textContent = L("bar.saved") } catch (e) { savedEl.textContent = L("bar.notSaved") }
      window.NB.threads.backup(json)
    }
  }
  function toast(t) { toastEl.textContent = t; toastEl.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("show") }, 1800) }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }
  function fit(t) { if (window.NB.fit) window.NB.fit(t) }

  // ── what the reader decided, as the page shows it ──
  function titleOf(id) { var r = st.reword[id]; return r && r.title ? r.title : byId[id].title }
  // the logins a create names: the reader's box (comma separated, "" for none) when they typed one, else the source's list
  function assigneesOf(id) { return typeof st.assignees[id] === "string" ? window.IssuesPlan.logins(st.assignees[id]) : (byId[id].assignees || []) }
  function milestoneOf(id) { return typeof st.milestone[id] === "string" ? st.milestone[id] : byId[id].milestone || "" }
  // an issue filed now or later that depends on a skipped one would be filed with a hole under it
  function skippedDeps(id) { return st.verdict[id] === "create" || st.verdict[id] === "later" ? byId[id].depends_on.filter(function (d) { return st.verdict[d] === "skip" }) : [] }

  // ── threads: one per issue and per question ──
  var T = window.NB.threads.create({
    state: function () { return st },
    save: save,
    answers: {},
    actions: [{ intent: "discuss", label: L("iss.act.discuss"), heading: "Discuss with me" }],
    label: function (anchor) {
      var id = anchor.slice(2), i = byId[id], q = qById[id], o = opById[id]
      return id + " " + (i ? titleOf(id) : q ? q.q : o ? opLabel(id) : "")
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
    $(".as-chip", row).innerHTML = assigneesOf(id).map(function (a) { return '<span class="chip as">@' + esc(a) + "</span>" }).join("")
    var bad = skippedDeps(id), flag = $(".flag", row)
    row.classList.toggle("flagged", bad.length > 0)
    flag.hidden = !bad.length
    flag.textContent = bad.length ? L("iss.flag.depends", { list: bad.join(", ") }) : ""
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
  // which rail section an op counts in: its epic for an edit that names one, else its own section
  function opSection(id) { var x = opById[id]; return x.kind === "milestone" ? "_milestones" : x.kind === "project" ? "_project" : x.o.epic || "_edits" }
  function paintCounts() {
    var all = M.issues.map(function (i) { return { id: i.id, sec: i.epic, done: counted(i) } }).concat(OPS.map(function (id) { return { id: id, sec: opSection(id), done: !!st.verdict[id] } }))
    var n = all.filter(function (x) { return x.done }).length
    var num = document.getElementById("issN"), b = document.getElementById("issProg")
    if (num) num.textContent = String(n)
    if (b) { b.classList.toggle("ok", n === all.length); b.classList.toggle("warn", n < all.length) }
    $$("[data-count]").forEach(function (c) {
      var mine = all.filter(function (x) { return x.sec === c.dataset.count })
      c.textContent = mine.filter(function (x) { return x.done }).length + "/" + mine.length
    })
  }
  function paintAll() { M.issues.forEach(function (i) { paintRow(i.id) }); OPS.forEach(paintOp); paintGraph(); paintCounts() }

  // ── a change to what exists: its words as the reader left them, the body it would write ──
  // a field's words exactly as plan.js files them (IssuesPlan.filed), so the preview never differs from the plan
  function ow(id, k, draft, disclose) { return window.IssuesPlan.filed(M, st, id, k, draft, disclose).text }
  // an edit's milestone as the reader left it: their pick from the list (st.milestone, "" for none) or the draft's
  function editMilestone(id) { return typeof st.milestone[id] === "string" ? st.milestone[id] : opById[id].o.milestone || "" }
  function reworded(id) { var w = st.opword[id]; return !!w && Object.keys(w).length > 0 }
  // an item in another repository reads its own repository's state (M.forge.others) and offers its own milestones
  function repoOf(o) { return (o && o.repo) || M.repo }
  function elsewhere(o) { return repoOf(o).toLowerCase() !== M.repo.toLowerCase() }
  function forgeOf(o) { return elsewhere(o) ? ((F.others || {})[repoOf(o).toLowerCase()] || { mode: "none", issues: {} }) : F }
  function choicesOf(o) { return (elsewhere(o) && M.milestoneChoicesByRepo && M.milestoneChoicesByRepo[repoOf(o).toLowerCase()]) || M.milestoneChoices }
  function cur(n, o) { var f = forgeOf(o); return f.issues && f.issues[n] }
  function opLabel(id) {
    var x = opById[id], o = x.o
    if (x.kind === "milestone") return "milestone " + o.milestone
    if (x.kind === "project") return o.op + " #" + (o.issue || o.pull) + " on project " + M.board
    var c = cur(o.issue, o)
    return (elsewhere(o) ? repoOf(o) : "") + "#" + o.issue + " " + (o.title !== undefined ? ow(id, "title", o.title) : c ? c.title : "")
  }
  // the whole body a real run would write, from the body the build read: null when it was not read
  function bodyAfter(id) {
    var e = opById[id].o, c = cur(e.issue, e)
    var full = typeof e.body === "string" ? ow(id, "body", e.body, true) : undefined
    var change = { body: full, append: typeof e.append === "string" ? ow(id, "append", e.append) : undefined, replace: (e.replace || []).map(function (r, n) { return { from: r.from, to: ow(id, "replace_" + n, r.to) } }) }
    if (!c && full === undefined) return null
    return D.proposed(c ? c.body : "", change)
  }
  function paintOp(id) {
    var row = document.getElementById("op-" + id), v = st.verdict[id], x = opById[id]
    if (!row) return
    $$(".verdict button", row).forEach(function (b) { b.classList.toggle("on", b.dataset.v === v) })
    OPV.forEach(function (k) { row.classList.toggle("v-" + k, v === k) })
    var now = $(".now", row)
    if (now && x.o.title !== undefined) now.textContent = ow(id, "title", x.o.title)
    var mine = $(".mine", row); if (mine) mine.hidden = !reworded(id)
  }

  function setVerdict(id, v) {
    if (st.verdict[id] === v) delete st.verdict[id]; else st.verdict[id] = v
    paintAll()
    if (selected) (opById[selected] ? paintOpPanel : paintPanel)(selected)
    save()
  }

  // ── the side panel: the full text, a rewrite, a milestone, a thread ──
  var selected = null
  // what a template's runtime hears: an issue opened in the panel, and the panel closed (implementation/)
  var heard = { open: [], close: [] }
  function tell(ev, id) { heard[ev].forEach(function (fn) { try { fn(id) } catch (e) {} }) }
  var P = window.NB.panel({ el: $("#panel"), wrap: $(".rwrap"), bar: $(".bar"), onClose: function () { selected = null; $$(".row.sel").forEach(function (r) { r.classList.remove("sel") }); tell("close") } })
  function bodyHtml(id) {
    var r = st.reword[id]
    if (r && r.body) return '<div class="mine-label">' + L("iss.mine") + '</div><div class="yours">' + esc(r.body) + "</div>"
    // the draft's filed body opens with the disclosure (plan.js), so the reader sees it here first
    var d = M.disclosure ? '<p class="disc" title="' + esc(L("iss.discTitle")) + '">' + esc(M.disclosure.replace(/^>\s*/, "").replace(/\*\*/g, "")) + "</p>" : ""
    return d + byId[id].html.body
  }
  function paintPanel(id) {
    var p = $("#panel"), i = byId[id], r = st.reword[id]
    if (!$(".ptitle", p)) return
    $(".ptitle", p).innerHTML = r && r.title ? esc(r.title) + ' <span class="mine">' + L("iss.mine") + '</span>' : i.html.title
    $(".pbody", p).innerHTML = bodyHtml(id)
    $$(".verdict button", p).forEach(function (b) { b.classList.toggle("on", b.dataset.v === st.verdict[id]) })
    var f = $(".pflag", p), bad = skippedDeps(id)
    f.hidden = !bad.length; f.textContent = bad.length ? L("iss.flag.kept", { list: bad.join(", ") }) : ""
  }
  // ── the panel of a change: what is there now, what the change makes of it, and the words to rewrite ──
  function diffHtml(before, after) {
    var h = D.hunks(D.lines(before, after), 2)
    if (!h.length) return '<p class="later">The body stays as it is.</p>'
    return '<pre class="pdiff">' + h.map(function (d) { return d.t === "…" ? '<span class="d-gap">…</span>' : '<span class="' + (d.t === "+" ? "d-add" : d.t === "-" ? "d-del" : "d-ctx") + '">' + esc(d.t + " " + d.s) + "</span>" }).join("\n") + "</pre>"
  }
  function listAfter(now, add, rem) { return now.filter(function (x) { return rem.indexOf(x) < 0 }).concat(add.filter(function (x) { return now.indexOf(x) < 0 })) }
  function field(id, k, label, draft, rows) {
    var v = ow(id, k, draft), area = rows > 1
    return '<label class="owl">' + esc(label) + (area ? '<textarea class="ow" data-field="' + esc(k) + '" data-md rows="' + rows + '">' + esc(v) + "</textarea>" : '<input type="text" class="ow" data-field="' + esc(k) + '" value="' + esc(v) + '">') + "</label>"
  }
  function cmp(label, before, after) { return '<div class="cmp"><span class="cl">' + esc(label) + '</span><span class="cb">' + (before === null ? '<i class="later">not read</i>' : esc(before || "none")) + '</span><span class="ca">→ ' + esc(after || "none") + "</span></div>" }
  function opPanelBody(id) {
    var x = opById[id], o = x.o, out = []
    var notRead = forgeOf(o).mode === "none" ? '<p class="later">The current state was not read for this build; only what is proposed shows.</p>' : ""
    if (x.kind === "milestone") {
      var m = (F.milestones || []).filter(function (y) { return y.title === o.milestone })[0]
      out.push(notRead)
      if (o.title !== undefined) out.push(cmp("Title", o.milestone, ow(id, "title", o.title)), field(id, "title", "New title", o.title, 1))
      if (o.description !== undefined) {
        out.push('<div class="cl">Description</div>' + (m ? diffHtml(m.description, ow(id, "description", o.description)) : '<p class="later">Its description today was not read.</p>'))
        out.push(field(id, "description", "New description", o.description, 4))
      }
      return out.join("")
    }
    if (x.kind === "project") {
      var it = F.project ? F.project.filter(function (y) { return y.number === (o.issue || o.pull) && !!y.repo && y.repo.toLowerCase() === M.repo.toLowerCase() })[0] : undefined
      out.push(cmp("On project " + M.board, F.project ? (it ? "on the board" : "not on the board") : null, o.op === "archive" ? "archived" : "on the board"))
      Object.keys(o.set || {}).forEach(function (k) { out.push(cmp(k, F.project ? (it && it.fields[k.toLowerCase()]) || "" : null, o.set[k])) })
      return out.join("")
    }
    var c = cur(o.issue, o)
    out.push(notRead)
    if (elsewhere(o)) out.push('<p class="hint">In ' + esc(repoOf(o)) + ", not " + esc(M.repo) + ": it is read and changed there.</p>")
    if (c && c.repo && c.repo.toLowerCase() !== repoOf(o).toLowerCase()) out.push('<p class="flag">Already in ' + esc(c.repo) + ': ' + '<a href="' + esc(c.url) + '" target="_blank" rel="noopener">' + esc(c.url) + "</a></p>")
    if (o.title !== undefined) out.push(cmp("Title", c ? c.title : null, ow(id, "title", o.title)), field(id, "title", "New title", o.title, 1))
    if (o.body !== undefined || o.append !== undefined || (o.replace || []).length) {
      var b = bodyAfter(id)
      out.push('<div class="cl">Body</div>')
      if (b && c) out.push(diffHtml(c.body, b.body))
      else if (b) out.push('<pre class="pdiff">' + esc(b.body) + "</pre>")
      else out.push('<p class="later">The body today was not read, so the change cannot be shown against it.</p>')
      if (b && b.missing.length) out.push('<p class="flag">Not found in the body today, so left out: ' + b.missing.map(function (f) { return "«" + esc(f.slice(0, 80)) + "»" }).join(", ") + "</p>")
      if (b && b.twice.length) out.push('<p class="flag">Found more than once, so left out: ' + b.twice.map(function (f) { return "«" + esc(f.slice(0, 80)) + "»" }).join(", ") + "</p>")
      if (o.body !== undefined) out.push(field(id, "body", "New body (markdown)", o.body, 8))
      ;(o.replace || []).forEach(function (r, n) { out.push('<div class="rfrom"><span class="cl">Replace</span><code>' + esc(r.from) + "</code></div>" + field(id, "replace_" + n, "with", r.to, 3)) })
      if (o.append !== undefined) out.push(field(id, "append", "Appended section (markdown)", o.append, 5))
    }
    if (o.labels_add.length || o.labels_remove.length) out.push(cmp("Labels", c ? c.labels.join(", ") : null, listAfter(c ? c.labels : [], o.labels_add, o.labels_remove).join(", ")))
    if (o.assignees_add.length || o.assignees_remove.length) out.push(cmp("Assignees", c ? c.assignees.join(", ") : null, listAfter(c ? c.assignees : [], o.assignees_add, o.assignees_remove).join(", ")))
    if (o.milestone !== undefined) out.push(cmp("Milestone", c ? c.milestone || "" : null, editMilestone(id)), '<label class="mslab">New milestone' + window.NB.milestone.select(choicesOf(o), editMilestone(id), 'class="ms-op"') + "</label>")
    if (o.comment !== undefined) out.push(field(id, "comment", "Comment to post", o.comment, 4))
    if (o.close) out.push(cmp("State", c ? c.state : null, "closed (" + o.close + ")"), o.close_comment !== undefined ? field(id, "close_comment", "Closing comment", o.close_comment, 3) : "")
    if (o.transfer) out.push(cmp("Repository", c ? c.repo || repoOf(o) : null, o.transfer), '<p class="hint">Transferred last, after every other write; the new number is recorded when it lands.</p>')
    return out.join("")
  }
  function paintOpPanel(id) {
    var p = $("#panel"); if (!$(".pops", p)) return
    $$(".verdict button", p).forEach(function (b) { b.classList.toggle("on", b.dataset.v === st.verdict[id]) })
    $(".ptitle", p).innerHTML = esc(id + " · " + opLabel(id)) + (reworded(id) ? ' <span class="mine">' + L("iss.mine") + '</span>' : "")
  }
  // the diff and the comparisons follow the words as they are typed, without redrawing the box being typed in
  function paintOpDiff(id) {
    var p = $("#panel"), fresh = document.createElement("div")
    fresh.innerHTML = opPanelBody(id)
    var old = $$(".pdiff, .flag, .cmp", $(".pops", p)), now = $$(".pdiff, .flag, .cmp", fresh)
    if (old.length === now.length) old.forEach(function (el, n) { el.outerHTML = now[n].outerHTML })
  }
  function openOp(id) {
    var x = opById[id]; if (!x) return
    selected = id
    $$(".row.sel").forEach(function (r) { r.classList.remove("sel") })
    var row = document.getElementById("op-" + id); if (row) row.classList.add("sel")
    var o = x.o, n = o.issue || o.pull, c = n && cur(n, o)
    var link = n ? '<a class="chip num" href="' + esc((c && c.url) || "https://github.com/" + repoOf(o) + (o.pull ? "/pull/" : "/issues/") + n) + '" target="_blank" rel="noopener">#' + n + " on GitHub</a>" : ""
    P.open('<div class="phead"><span class="rid">' + esc(id) + '</span><button class="x" type="button" aria-label="' + esc(L("panel.closeAria")) + '" title="' + esc(L("panel.close")) + '" data-close>×</button></div>' +
      '<h3 class="ptitle"></h3>' +
      '<div class="rmeta">' + link + (x.kind === "edit" ? (o.chips || []).map(function (k) { return '<span class="chip op">' + esc(k) + "</span>" }).join("") : "") + "</div>" +
      '<div class="verdict" role="group"><button type="button" data-v="apply">' + L("iss.verdict.apply") + '</button><button type="button" data-v="later">' + L("iss.verdict.later") + '</button><button type="button" data-v="skip">' + L("iss.verdict.skip") + '</button></div>' +
      (o.whyHtml ? '<div class="owhy">' + o.whyHtml + "</div>" : "") +
      '<div class="pops">' + opPanelBody(id) + "</div>" +
      '<p class="hint">What you write in a box is applied as it is; a comment you rewrite leaves without the disclosure line. Clear a box to go back to the draft.</p>' +
      '<div class="thr-mount" data-anchor="i:' + esc(id) + '"></div>')
    $$("#panel textarea.ow").forEach(fit)
    $$("#panel select.ms-op").forEach(function (sel) { sel.value = editMilestone(id) })
    paintOpPanel(id)
    T.mount($("#panel .thr-mount"), "i:" + id)
  }
  function open(id) {
    if (opById[id]) return openOp(id)
    var i = byId[id]; if (!i) return
    selected = id
    $$(".row.sel").forEach(function (r) { r.classList.remove("sel") })
    var row = document.getElementById("iss-" + id); if (row) row.classList.add("sel")
    var deps = i.depends_on.map(function (d) { return '<button type="button" class="chip dep" data-dep="' + esc(d) + '">' + esc(L("iss.after", { id: d })) + "</button>" }).join("")
    var r = st.reword[id] || {}
    P.open('<div class="phead"><span class="rid">' + esc(id) + '</span><button class="x" type="button" aria-label="' + esc(L("panel.closeAria")) + '" title="' + esc(L("panel.close")) + '" data-close>×</button></div>' +
      '<h3 class="ptitle"></h3>' +
      (M.panelTop && M.panelTop[id] ? '<div class="ptop-boards">' + M.panelTop[id] + "</div>" : "") +
      '<div class="rmeta"><span class="chip kind k-' + esc(i.kind) + '">' + esc(i.kind) + '</span><span class="chip size">' + esc(i.size) + "</span>" + (i.repo ? '<span class="chip repo" title="' + esc(L("iss.repoFiled", { repo: i.repo })) + '">' + esc(i.repo) + "</span>" : "") + deps + ((M.panelExtra && M.panelExtra[id]) || "") + "</div>" +
      (M.noVerdict ? "" : '<div class="verdict" role="group"><button type="button" data-v="create">' + L("iss.verdict.create") + '</button><button type="button" data-v="later">' + L("iss.verdict.later") + '</button><button type="button" data-v="skip">' + L("iss.verdict.skip") + '</button></div>') +
      '<p class="pflag flag" hidden></p>' +
      '<div class="pbody"></div>' +
      '<p><button type="button" class="btn" data-edit title="' + esc(L("iss.rewriteTitle")) + '">' + L("iss.rewrite") + '</button></p>' +
      '<div class="editor" hidden><label>' + L("iss.edTitle") + '<input type="text" class="ed-title"></label><label>' + L("iss.edText") + '<textarea class="ed-body" data-md rows="8"></textarea></label><p class="hint">' + esc(L("iss.edHint")) + '</p></div>' +
      '<label class="mslab">' + L("iss.milestone") + '' + window.NB.milestone.select(choicesOf(i), milestoneOf(id), 'class="ms-in"') + "</label>" +
      '<label class="mslab">' + L("iss.assignees") + '<input type="text" class="as-in" placeholder="' + esc(L("iss.assigneesPh")) + '" autocomplete="off" spellcheck="false"></label>' +
      '<div class="thr-mount" data-anchor="i:' + esc(id) + '"></div>')
    var p = $("#panel")
    $(".ed-title", p).value = r.title || i.title
    $(".ed-body", p).value = r.body || i.body
    // the markup marks the pick selected; set it again, since a DOM may read the first `selected` wrong
    $(".ms-in", p).value = milestoneOf(id)
    $(".as-in", p).value = assigneesOf(id).join(", ")
    paintPanel(id)
    T.mount($(".thr-mount", p), "i:" + id)
    tell("open", id)
  }
  // the panel's own controls, delegated: the panel is redrawn for each issue
  $("#panel").addEventListener("click", function (e) {
    var t = e.target, id = selected
    var v = t.closest && t.closest("[data-v]"); if (v && id) { setVerdict(id, v.dataset.v); return }
    var d = t.closest && t.closest("[data-dep]"); if (d) { open(d.dataset.dep); return }
    var ed = t.closest && t.closest("[data-edit]")
    if (ed) { var box = $("#panel .editor"); box.hidden = !box.hidden; if (!box.hidden) { fit($(".ed-body", box)); $(".ed-title", box).focus() } }
  })
  function onPanelInput(e) {
    var id = selected, c = e.target.classList; if (!id || !c) return
    if (opById[id]) {
      if (c.contains("ms-op")) {
        var mv = e.target.value, md = opById[id].o.milestone || ""
        if (mv === md) delete st.milestone[id]; else st.milestone[id] = mv
        paintOp(id); paintOpDiff(id); save()
        return
      }
      if (!c.contains("ow")) return
      var k = e.target.dataset.field, x = opById[id].o, draft = /^replace_(\d+)$/.test(k) ? x.replace[+k.slice(8)].to : x[k], v = e.target.value
      var w = st.opword[id] || {}
      if (v.trim() && v.trim() !== String(draft).trim()) w[k] = v; else delete w[k]
      if (Object.keys(w).length) st.opword[id] = w; else delete st.opword[id]
      if (e.target.tagName === "TEXTAREA") fit(e.target)
      paintOp(id); paintOpPanel(id); paintOpDiff(id); save()
      return
    }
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
    } else if (c.contains("as-in")) {
      var a = window.IssuesPlan.logins(e.target.value)
      // a login is case-insensitive on GitHub: retyping alice over the source's Alice is no change
      if (a.join(",").toLowerCase() === (i.assignees || []).join(",").toLowerCase()) delete st.assignees[id]; else st.assignees[id] = a.join(", ")
      paintRow(id); save()
    }
  }
  $("#panel").addEventListener("input", onPanelInput)
  // a select reports its pick as change (and input in most browsers): the handler is idempotent, so both may run it
  $("#panel").addEventListener("change", function (e) { var c = e.target.classList; if (c && (c.contains("ms-in") || c.contains("ms-op"))) onPanelInput(e) })

  // ── the backlog rows ──
  $$(".row").forEach(function (row) {
    var id = row.dataset.id || row.dataset.op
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
  var noteView = window.NB.viewHistory(function (v) { view(v); save() })
  function view(v) {
    st.view = VIEWS.indexOf(v) >= 0 ? v : "backlog"
    $$(".views button").forEach(function (b) { b.classList.toggle("on", b.dataset.view === st.view) })
    VIEWS.forEach(function (x) { var s = document.getElementById(x); if (s) s.hidden = st.view !== x })
    noteView(st.view)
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
      { sel: ".row[data-op]", key: function (el) { return "i:" + el.dataset.op }, zone: function (el) { var e = el.closest(".epic"); var h = e && $("h2", e); return h ? h.textContent.replace(/\s+/g, " ").trim() : "Changes" }, label: function (el) { return el.dataset.op + " " + opLabel(el.dataset.op) } },
      { sel: ".row[data-id]", key: function (el) { return "i:" + el.dataset.id }, zone: function (el) { var e = el.closest(".epic"); var h = e && $("h2", e); return h ? h.textContent.replace(/\s+/g, " ").trim() : "Backlog" }, label: function (el) { return el.dataset.id + " " + titleOf(el.dataset.id) } },
      { sel: ".epic > h2", key: function (el) { return "e:" + el.parentNode.dataset.epic }, zone: function () { return "Epics" }, label: function (el) { return el.textContent.replace(/\s+/g, " ").trim() } },
      { sel: ".q[data-q]", key: function (el) { return "q:" + el.dataset.q }, zone: function () { return "Questions" }, label: function (el) { var q = qById[el.dataset.q]; return q.id + " " + q.q } },
      // a node a template drew for an issue (implementation/: the Graph's map), pinned on the issue itself
      { sel: "svg g[data-step]", key: function (el) { return "i:" + el.dataset.step }, zone: function () { return "Graph" }, label: function (el) { return byId[el.dataset.step] ? el.dataset.step + " " + titleOf(el.dataset.step) : el.dataset.step } },
    ],
    prose: "header, .epic .why, .owhy, .q-ctx, #graph .lede, #questions .lede",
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
    lines = M.order.concat(OPS).filter(function (id) { return typeof st.milestone[id] === "string" }).map(function (id) { return "- **" + id + "** " + (byId[id] ? byId[id].title : opLabel(id)) + ": milestone " + (st.milestone[id] || "none") })
    if (lines.length) out.push("## Milestones", "", lines.join("\n"), "")
    lines = M.order.filter(function (id) { return typeof st.assignees[id] === "string" }).map(function (id) { return "- **" + id + "** " + byId[id].title + ": assignees " + (assigneesOf(id).map(function (a) { return "@" + a }).join(", ") || "none") })
    if (lines.length) out.push("## Assignees", "", lines.join("\n"), "")
    lines = OPS.filter(function (id) { return st.verdict[id] }).map(function (id) { return "- **" + id + "** " + opLabel(id) + ": " + st.verdict[id] })
    if (lines.length) out.push("## Changes to what exists", "", lines.join("\n"), "")
    lines = OPS.filter(function (id) { return reworded(id) }).map(function (id) {
      var w = st.opword[id]
      return ["- **" + id + "** reworded"].concat(Object.keys(w).map(function (k) { return "  " + k + ":\n" + String(w[k]).split("\n").map(function (l) { return "  > " + l }).join("\n") })).join("\n")
    })
    if (lines.length) out.push("## Rewordings of changes", "", lines.join("\n"), "")
    // a question settled in the source (`picked` or `answer`) is never an open answer, whatever the browser still holds for it
    lines = M.questions.filter(function (q) { return q.picked === undefined && q.answer === undefined && st.pick[q.id] !== undefined }).map(function (q) { return "- **" + q.id + "** " + q.q + "\n  pick: " + q.options[st.pick[q.id]] + (q.lean !== undefined && q.lean !== st.pick[q.id] ? " (my lean was " + q.options[q.lean] + ")" : "") })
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
  window.NB_ISSUES = { open: open, state: function () { return st }, save: save, selected: function () { return selected }, on: function (ev, fn) { if (heard[ev]) heard[ev].push(fn) } }
  window.brainstormItems = function () { return T.items().concat(PN ? PN.items() : []) }
  window.brainstormTake = function (items) { (items || []).forEach(function (it) { if (it.key.indexOf("p:") === 0) st.taken[it.key] = it.text }); T.take(items); if (PN) PN.draw() }
  window.brainstormEffects = function (map) { if (PN) PN.setEffects(map) }
  // what this board settled, for the next stage's request: every issue with its verdict
  window.NB.lifecycle({ settled: function () { return M.order.map(function (id) { return "- **" + id + "** " + titleOf(id) + ": " + (M.noVerdict ? (M.statusOf && M.statusOf[id]) || "no status" : st.verdict[id] || "undecided") }).concat(OPS.map(function (id) { return "- **" + id + "** " + opLabel(id) + ": " + (st.verdict[id] || "undecided") })).join("\n") } })
  function copy(all) {
    var t = answers(all)
    if (!t) return toast(L("bar.nothing"))
    navigator.clipboard.writeText(t).then(function () { toast(L("bar.copied")) }, function () { toast(L("bar.clipboard")) })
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
    var plan
    try { plan = window.__issuesPlan() } catch (err) { return toast(err.message) }
    if (!plan.issues.length && !(plan.edits || []).length && !(plan.project || []).length && !(plan.milestones || []).length) return toast(L("iss.noKept"))
    download("plan.json", JSON.stringify(plan, null, 2) + "\n")
  })

  addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "Enter" || e.code === "NumpadEnter") && !document.getElementById("liveSend")) { e.preventDefault(); return copy() }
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
  if (savedEl && (Object.keys(st.verdict).length || Object.keys(st.reword).length || Object.keys(st.opword).length || Object.keys(st.milestone).length || Object.keys(st.assignees).length || Object.keys(st.pick).length || Object.keys(st.threads).length || String(st.other || "").trim())) savedEl.textContent = L("bar.saved")
  if (PN) PN.start()
  // `#iss-<id>` opens that issue, when the page opens on it and when a link on the page (a drawer reply) moves to it
  function fromHash() { var h = /^#iss-(.+)$/.exec(location.hash); if (h && byId[h[1]]) open(h[1]); var o = /^#op-(.+)$/.exec(location.hash); if (o && opById[o[1]]) openOp(o[1]) }
  addEventListener("hashchange", fromHash)
  fromHash()
})()
