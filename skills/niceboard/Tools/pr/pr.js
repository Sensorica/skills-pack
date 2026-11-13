// The PR Niceboard's runtime: a read-only editor over one pull request. What the reader writes (line
// comments, answers to findings, the verdict, anything else) stays in this browser under
// BRAINSTORM_KEY + ":v1", the key Live.ts reads, and leaves through "copy my answers" or Live's Send.
// `?ephemeral` reads and writes nothing, for checks.
(function () {
  "use strict"
  var D = window.PR_DATA, B = window.PR_BOARD, KEY = window.BRAINSTORM_KEY + ":v1", E = /[?&]ephemeral\b/.test(location.search)
  var $ = function (s, r) { return (r || document).querySelector(s) }
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }
  var text = function (html) { var d = document.createElement("div"); d.innerHTML = html || ""; return d.textContent || "" }
  var SEV = { critical: 0, high: 1, medium: 2, low: 3, nit: 4 }, SEVS = Object.keys(SEV)
  // a local board has no forge review to submit: its verdict is a word to the session, in words that say so
  var VERDICTS = B.local ? [["approve", "Ready for a PR"], ["comment", "Comment"], ["request-changes", "Needs work"]] : [["approve", "Approve"], ["comment", "Comment"], ["request-changes", "Request changes"]]
  var LIVE = /^https?:$/.test(location.protocol)
  var ED = window.NB.editor // the tree and the line gutter, shared with every board anchored to code
  // the IDE without a pull request (pr/Ide.ts): a repo at a sha, opened from a code ref on another board (#231)
  var IDE = D.forge === "none"

  // ── state ──
  var PN = null
  var blank = function () { return { comments: {}, findings: {}, findingIds: {}, orphans: {}, verdict: { pick: "", note: "" }, viewed: {}, viewedAt: {}, clearedAnswers: {}, replies: {}, edits: {}, other: "", taken: {}, publishAsk: "", postAsk: "", folded: {}, parked: {}, threads: {}, replyThreads: {}, pins: [], draft: null } }
  var st = blank()
  if (!E) try { var raw = localStorage.getItem(KEY); if (raw) { var o = JSON.parse(raw); for (var k in st) if (o[k] !== undefined) st[k] = o[k] } } catch (e) {}
  // GitHub's viewed ticks win over this browser's, unless a tick here is newer than the gather
  // a tick made here before the board synced (no time on it) is kept, and sent to GitHub once the page is up
  var unsynced = []
  function viewedFromForge() {
    D.files.forEach(function (f) {
      if (typeof f.viewed !== "boolean") return
      if (st.viewed[f.path] && !st.viewedAt[f.path]) { st.viewedAt[f.path] = new Date().toISOString(); if (!f.viewed) unsynced.push(f.path); return }
      if ((st.viewedAt[f.path] || "") > (D.gatheredAt || "")) return
      if (f.viewed) st.viewed[f.path] = true; else delete st.viewed[f.path]
    })
  }
  if (!st.viewedAt) st.viewedAt = {}
  if (!st.replies) st.replies = {}
  if (!st.edits) st.edits = {}
  if (!st.folded) st.folded = {}
  if (!st.findingIds) st.findingIds = {}
  if (!st.orphans) st.orphans = {}
  viewedFromForge()
  var savedEl = $("#saved")
  function hm() { var d = new Date(); return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2) }
  function save() {
    stampFindings()
    if (!E) try { localStorage.setItem(KEY, JSON.stringify(st)); savedEl.textContent = "kept in this browser · " + hm() } catch (e) { savedEl.textContent = "not kept: storage blocked" }
    else savedEl.textContent = "ephemeral view: nothing is kept"
  }
  var toastEl = $("#toast"), toastT
  function toast(t) { toastEl.textContent = t; toastEl.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("show") }, 1800) }
  function grow(t) { t.style.height = "auto"; t.style.height = t.scrollHeight + 2 + "px" }
  var taken = function (key, txt) { return st.taken && st.taken[key] === txt }

  // ── the model, indexed ──
  var files, byPath, allFindings
  function indexData() {
    files = D.files; byPath = {}
    files.forEach(function (f) { byPath[f.path] = f })
    allFindings = (B.findings || []).slice().sort(function (a, b) { return SEV[a.severity] - SEV[b.severity] || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line) })
    if (reconcileFindings()) save()
  }
  // A finding id is a position in one round's list, so a board rewritten for a new round reuses f1 for a different
  // finding. Measured on pr355 (24 Oct): their round-1 keep and note landed on the new f1. What they wrote on a finding is
  // therefore held against its identity (file, side, title) and follows the finding that carries it now. The line is
  // not part of it, since a rebase or a corrected anchor moves it; it only tells apart two findings with one title in
  // one file, the nearest wins. State whose finding is gone is set aside, never deleted, and comes back if a later
  // round restores that finding.
  function findingIdentity(f) { return { k: f.file + ":" + (f.side === "old" ? "L" : "R") + ":" + text(f.title).replace(/\s+/g, " ").trim(), line: f.line } }
  // at write time the board on screen is the one the state was written against, so that is when its identity is taken
  function stampFindings() {
    if (!allFindings) return
    var ids = {}
    allFindings.forEach(function (f) { ids[f.id] = findingIdentity(f) })
    Object.keys(st.findingIds).forEach(function (id) { if (!st.findings[id]) delete st.findingIds[id] })
    Object.keys(st.findings).forEach(function (id) { if (ids[id]) st.findingIds[id] = ids[id] })
  }
  function reconcileFindings() {
    var now = {}, byKey = {}, moved = {}, changed = false
    ;(B.findings || []).forEach(function (f) { var i = now[f.id] = findingIdentity(f); (byKey[i.k] = byKey[i.k] || []).push(f.id) })
    Object.keys(st.findings).forEach(function (id) {
      var was = st.findingIds[id]
      if (!was || typeof was !== "object") return // a review comment's state, or state from before identities were kept
      var cands = byKey[was.k] || [], to = cands.slice().sort(function (a, b) { return Math.abs(now[a].line - was.line) - Math.abs(now[b].line - was.line) || (a === id ? -1 : b === id ? 1 : 0) })[0]
      if (to === id && was.k === now[id].k) return
      var item = { s: st.findings[id], taken: st.taken["f:" + id] }
      if (to && !moved[to]) moved[to] = item
      else st.orphans[was.k] = item
      delete st.findings[id]; delete st.taken["f:" + id]; delete st.findingIds[id]; changed = true
    })
    Object.keys(moved).forEach(function (id) {
      // the finding already holds state that stays: the arrival waits aside rather than overwrite it
      if (st.findings[id]) { st.orphans[now[id].k + "#" + Date.now()] = moved[id]; return }
      st.findings[id] = moved[id].s; st.findingIds[id] = now[id]
      if (moved[id].taken !== undefined) st.taken["f:" + id] = moved[id].taken
    })
    Object.keys(now).forEach(function (id) {
      var back = st.orphans[now[id].k]
      if (back && !st.findings[id]) { st.findings[id] = back.s; if (back.taken !== undefined) st.taken["f:" + id] = back.taken; delete st.orphans[now[id].k]; changed = true }
      if (st.findings[id] && JSON.stringify(st.findingIds[id]) !== JSON.stringify(now[id])) { st.findingIds[id] = now[id]; changed = true }
    })
    return changed
  }
  indexData()
  var anchorOf = function (path, side, line) { return path + "#" + side + line }
  var fAnchor = function (f) { return anchorOf(f.file, f.side === "old" ? "L" : "R", f.line) }
  // one board for the author and the reviewers: the author view hides the review (findings, claims, verdict)
  var view = B.view
  try { var v0 = !E && localStorage.getItem(KEY + ":view"); if (B.review && (v0 === "review" || v0 === "author")) view = v0 } catch (e) {}
  var findings = [], findingsAt = {}
  var reviewing = function () { return B.review && view === "review" }
  function applyView() {
    findings = reviewing() ? allFindings : []
    findingsAt = {}
    findings.forEach(function (f) { (findingsAt[fAnchor(f)] = findingsAt[fAnchor(f)] || []).push(f) })
    document.body.classList.toggle("view-review", reviewing()); document.body.classList.toggle("view-author", !reviewing())
    $$("#viewAs [data-view-as]").forEach(function (b) { b.classList.toggle("on", b.dataset.viewAs === view) })
  }
  applyView()
  $$("#viewAs [data-view-as]").forEach(function (b) { b.addEventListener("click", function () { view = b.dataset.viewAs; if (!E) try { localStorage.setItem(KEY + ":view", view) } catch (e) {} ; applyView(); draw() }) })
  // ── line comments: one thread per anchor on shared/threads.js (#264), drawn in this board's own markup through its
  // box hook. One comment per line (oneEntry): a typed comment leaves with Send as a line comment (draftsLeave),
  // an intent pressed sends it as that intent, ✎ opens it again, and closing a box with other words parks them ──
  // threads.js sizes its box with NB.fit, which this page (no shared/page.js) takes from its own grow
  if (!window.NB.fit) window.NB.fit = function (t) { grow(t) }
  var fresh = {} // anchors picked on this page: an open box, possibly still empty, that a reload forgets
  var C_ACTIONS = [{ intent: "review", label: "＋ Add to review", heading: "Write these up as review comments" }, { intent: "discuss", label: "💬 Discuss with Claude", heading: "Discuss with me before the review" }]
  var T = window.NB.threads.create({
    state: function () { return st }, save: save, answers: {}, actions: C_ACTIONS, label: function (a) { return a },
    draftsLeave: "Line comments", oneEntry: true, wrap: "cthr", hide: function () { return true },
    box: function (a, x) { return commentHtml(a, x) },
    // one press sends it: the live Send when a session listens, else the answers go to the clipboard
    send: function () { var ls = document.getElementById("liveSend"); if (ls && !ls.hidden && !ls.disabled) ls.click(); else copy() },
    close: function (a) { closedComment(a) },
  })
  // a line comment as the board reads it: where it is, its severity, its sent entry, and the words it holds now
  function cmt(a) {
    var t = st.threads[a]; if (!t || !t.meta || !t.meta.file) return null
    var m = t.meta, e = t.entries[0] || null, open = !e || !!t.open
    return { file: m.file, side: m.side, line: m.line, start: m.start, quote: m.quote, sev: m.sev, entry: e, open: open, parked: !!t.parked, draft: t.draft || "", text: open && !t.parked ? t.draft || "" : e ? e.text : "" }
  }
  // what is on the page: a sent comment, a written one, or a box just opened; a parked one waits for its line
  function shown(a) { var c = cmt(a); return c && (c.entry || (!c.parked && (c.draft.trim() || fresh[a]))) ? c : null }
  function shownAnchors() { return Object.keys(st.threads).filter(shown) }
  // sent, and holding nothing else: what a send took, or what an intent sent
  function sentNow(c) { return !!(c && c.entry && c.text.trim() === c.entry.text.trim()) }
  function carried(a, c) { return !!(c && c.entry && taken("t:" + a + ":" + c.entry.id, c.entry.text) && sentNow(c)) }
  // the one-time move of the comments kept before #264 (st.comments, st.parked and their c: marks) onto threads,
  // keeping what was already sent, so a send never repeats it; a box opened and left empty is not kept
  function migrate() {
    var cs = st.comments || {}, pk = st.parked || {}, tk = st.taken = st.taken || {}, moved = 0
    Object.keys(cs).concat(Object.keys(pk)).forEach(function (a) {
      if (st.threads[a]) return
      var c = cs[a] || pk[a], t = T.thread(a), mark = tk["c:" + a], text = cs[a] ? c.text || "" : ""
      T.meta(a, { file: c.file, side: c.side, line: c.line, start: c.start || null, quote: c.quote || null, sev: c.sev || null })
      // the c: mark is what the session received, so it wins over the comment's own sentText when they differ
      var sent = cs[a] ? (mark != null ? mark : c.sentText) : ""
      if (sent) {
        var i = C_ACTIONS.map(function (x) { return x.intent }).indexOf(c.intent || "")
        var e = { id: "e" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text: sent, intent: i < 0 ? "" : c.intent, action: i, at: new Date().toISOString() }
        t.entries.push(e)
        if (mark === sent) tk["t:" + a + ":" + e.id] = sent
        if (text !== sent) { t.draft = text; t.open = true } else if (c.reopen) { t.draft = text; t.open = true }
      } else if (cs[a]) t.draft = text
      if (pk[a] && !(t.draft || "").trim()) { t.draft = pk[a].text || ""; t.parked = true }
      moved++
    })
    Object.keys(cs).concat(Object.keys(pk)).forEach(function (a) { delete tk["c:" + a] })
    st.comments = {}; st.parked = {}
    Object.keys(st.threads).forEach(function (a) { var t = st.threads[a]; if (!t.entries.length && !(t.draft || "").trim()) delete st.threads[a] })
    if (moved) save()
  }
  migrate()
  // Live recovers a send that was never acknowledged by writing its marks into storage before this page runs
  // (Live.ts, the :sent fold), without calling brainstormTake: a draft it marked taken is folded here, as a take would
  ;(function () {
    var due = Object.keys(st.threads).filter(function (a) { var t = st.threads[a], d = t.draft || ""; return d.trim() && st.taken && st.taken["t:" + a + ":draft"] === d })
    if (due.length) T.take(due.map(function (a) { return { key: "t:" + a + ":draft", text: st.threads[a].draft } }))
  })()
  // ── replies to the forge's open threads and change requests: one note per item on threads.js (#264 C), in this
  // board's own markup and in a store of their own (one T walks every anchor of its store). A note leaves only once
  // "Draft my reply" is pressed; a change made after that leaves with Send (leavesOnceEntered) ──
  var TR = window.NB.threads.create({
    state: function () { st.replyThreads = st.replyThreads || {}; st.taken = st.taken || {}; return { threads: st.replyThreads, taken: st.taken } },
    save: save, answers: {}, label: function (k) { return k }, leavesOnceEntered: true, oneEntry: true, wrap: "rthr", hide: function () { return true },
    actions: [{ intent: "reply", label: "✎ Draft my reply", heading: "Draft my replies" }],
    box: function (k, x) { return replyHtml(k, x) },
    // two open forge threads on one line share a key: a press redraws every box of the view, not only its own
    changed: function () { drawView() },
    send: function () { var ls = document.getElementById("liveSend"); if (ls && !ls.hidden && !ls.disabled) ls.click(); else copy() },
  })
  // the one-time move of the replies kept before (st.replies and their a: marks): what a send took stays sent; a note
  // pressed but never taken is the reply as it stands now
  ;(function () {
    var rs = st.replies || {}, tk = st.taken = st.taken || {}, moved = 0
    Object.keys(rs).forEach(function (k) {
      if (st.replyThreads[k]) return
      // a note kept closed (open false) read as sent with its own words: they are the entry, and the a: mark stays on
      // it, so words the session has not received still leave; an open note keeps the received words as its entry
      var r = rs[k] || {}, text = r.text || "", mark = tk["a:" + k], t = TR.thread(k), sent = r.ask ? (!r.open ? text : mark != null ? mark : text) : ""
      // the export lists the replies in the order their notes were first written, as the old store's keys did
      t.meta = { first: moved }
      if (sent) {
        var e = { id: "e" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text: sent, intent: "reply", action: 0, at: new Date().toISOString() }
        t.entries.push(e)
        if (mark != null && (mark === sent || !r.open)) tk["t:" + k + ":" + e.id] = mark
        if (text !== sent || r.open) { t.draft = text; t.open = true }
      } else t.draft = text
      moved++
    })
    Object.keys(rs).forEach(function (k) { delete tk["a:" + k] })
    st.replies = {}
    Object.keys(st.replyThreads).forEach(function (k) { var t = st.replyThreads[k]; if (!t.entries.length && !(t.draft || "").trim()) delete st.replyThreads[k] })
    // a note Live marked taken before this page ran (an unacknowledged send) is folded, as a take would
    var due = Object.keys(st.replyThreads).filter(function (k) { var d = st.replyThreads[k].draft || ""; return d.trim() && tk["t:" + k + ":draft"] === d })
    if (due.length) TR.take(due.map(function (k) { return { key: "t:" + k + ":draft", text: st.replyThreads[k].draft } }))
    if (moved) save()
  })()
  // the pending review: comments I added to it after they asked, by the anchor of their last line
  var pending, pendingAt, reviewOfFinding
  var answersAt, answersOf
  function indexPending() {
    answersAt = {}; answersOf = {}
    ;(B.answers || []).forEach(function (x) { if (x.finding) (answersOf[x.finding] = answersOf[x.finding] || []).push(x); else { var k = anchorOf(x.file, x.side === "old" ? "L" : "R", x.line); (answersAt[k] = answersAt[k] || []).push(x) } })
    pending = B.pending || []; pendingAt = {}; reviewOfFinding = {}
    pending.forEach(function (r) { var k = anchorOf(r.file, r.side === "old" ? "L" : "R", r.line); (pendingAt[k] = pendingAt[k] || []).push(r); if (r.finding) reviewOfFinding[r.finding] = r })
    // the forge's own line threads, on the line they were left on
    threadsAt = {}
    ;((D.conversation || {}).threads || []).forEach(function (t) { var k = anchorOf(t.path, t.side, t.line); (threadsAt[k] = threadsAt[k] || []).push(t) })
  }
  var threadsAt = {}
  indexPending()
  function commentsIn(path) { return shownAnchors().filter(function (a) { var c = cmt(a); return c.file === path && c.text.trim() }).length }
  function findingsIn(path) { return findings.filter(function (f) { return f.file === path }) }
  var isMd = function (p) { return /\.(md|markdown|mdx)$/i.test(p) }
  // git reports a rename for a file that only changed folder too; same name in another folder reads as moved
  var KINDS = [["added", "A"], ["modified", "M"], ["deleted", "D"], ["renamed", "R"], ["moved", "V"]], LETTER = {}
  KINDS.forEach(function (k) { LETTER[k[0]] = k[1] })
  var base = function (p) { return p.split("/").pop() }, dirOf = function (p) { return p.slice(0, p.length - base(p).length) }
  function kindOf(f) { return f.status === "renamed" && f.oldPath && base(f.oldPath) === base(f.path) ? "moved" : f.status }
  function stMark(f) { var k = kindOf(f); return '<span class="st ' + LETTER[k] + '" title="' + esc(k) + '" aria-label="' + esc(k) + '">' + LETTER[k] + "</span>" }
  // where a renamed or moved file came from, as short as tells it: the old folder of a move, the old name of a rename
  function fromOf(f) { var k = kindOf(f); if (!f.oldPath) return ""; return k === "moved" ? dirOf(f.oldPath) || "/" : k === "renamed" ? (dirOf(f.oldPath) === dirOf(f.path) ? base(f.oldPath) : f.oldPath) : "" }

  // ── tabs ──
  var FIXED = B.plan ? ["plan", "overview"] : ["overview"], tabs = FIXED.map(function (id) { return { id: id } }), active = FIXED[0], mode = "unified", mdMode = "both", expanded = {}
  // the layout choices are the reader's, kept for every PR board in this browser: split or unified, and the markdown view
  var PREF = "prboard:prefs"
  try { var pf = JSON.parse(localStorage.getItem(PREF) || "{}"); if (pf.mode === "split" || pf.mode === "unified") mode = pf.mode; if (/^(source|both|preview)$/.test(pf.md || "")) mdMode = pf.md } catch (e) {}
  function savePrefs() { try { localStorage.setItem(PREF, JSON.stringify({ mode: mode, md: mdMode })) } catch (e) {} }
  function tabLabel(id) { return id === "plan" ? "Plan" : id === "overview" ? "Overview" : id.slice(id.indexOf(":") + 1).split("/").pop() }
  function openTab(id) { if (!tabs.some(function (t) { return t.id === id })) tabs.push({ id: id }); active = id; draw() }
  function closeTab(id) {
    var i = tabs.findIndex(function (t) { return t.id === id })
    if (i < 0 || FIXED.indexOf(id) >= 0) return
    tabs.splice(i, 1)
    if (active === id) active = tabs[Math.max(0, i - 1)].id
    draw()
  }
  function drawTabs() {
    $("#tabs").innerHTML = tabs.map(function (t) {
      var f = t.id.indexOf("file:") === 0 && byPath[t.id.slice(5)]
      return '<button class="tab' + (t.id === active ? " on" : "") + '" role="tab" data-tab="' + esc(t.id) + '" title="' + esc(f ? t.id.slice(5) + " · " + kindOf(f) + (f.oldPath ? " from " + f.oldPath : "") : t.id.replace(/^\w+:/, "")) + '">' + (f ? stMark(f) : t.id.indexOf("repo:") === 0 ? '<span class="dim">⌥</span>' : "") + esc(tabLabel(t.id)) + (FIXED.indexOf(t.id) < 0 ? '<span class="x" data-close="' + esc(t.id) + '" title="close">×</span>' : "") + "</button>"
    }).join("")
  }
  $("#tabs").addEventListener("click", function (e) {
    var x = e.target.closest("[data-close]")
    if (x) { e.stopPropagation(); closeTab(x.dataset.close); return }
    var t = e.target.closest("[data-tab]")
    if (t) { active = t.dataset.tab; draw() }
  })
  // middle click closes a tab, as in editors; mousedown is cancelled so the browser does not start autoscroll
  $("#tabs").addEventListener("mousedown", function (e) { if (e.button === 1 && e.target.closest("[data-tab]")) e.preventDefault() })
  $("#tabs").addEventListener("auxclick", function (e) {
    if (e.button !== 1) return
    var t = e.target.closest("[data-tab]")
    if (t && FIXED.indexOf(t.dataset.tab) < 0) { e.preventDefault(); closeTab(t.dataset.tab) }
  })

  // ── side views ──
  var sideView = IDE ? "repo" : "files", repoFilter = "", kindFilter = ""
  // Batch (batch:): the batch list, a fourth view of the side panel, compiled into the board as the batchList template
  var batchTpl = document.getElementById("batchList"), beforeBatch = sideView
  function setSide(v) { if (v === "batch" && !batchTpl) return; if (v === "batch" && sideView !== "batch") beforeBatch = sideView; sideView = v; drawSide() }
  function changedRow(p, depth) {
    var f = byPath[p], fs = findingsIn(p), worst = fs.length ? fs.map(function (x) { return sevOf(x.id, x.severity) }).sort(function (a, b) { return SEV[a] - SEV[b] })[0] : "", mine = commentsIn(p)
    var k = kindOf(f), from = fromOf(f)
    return '<button type="button" class="file changed ' + esc(k) + (active === "file:" + p ? " on" : "") + (st.viewed[p] ? " viewed" : "") + '" style="--depth:' + depth + '" data-open="file:' + esc(p) + '" title="' + esc(p + " · " + k + (f.oldPath ? " from " + f.oldPath : "")) + '">' + stMark(f) + '<span class="fn">' + esc(p.split("/").pop()) + (from ? '<span class="from">from ' + esc(from) + "</span>" : "") + '</span><span class="meta">' + (fs.length ? '<span class="badge ' + worst + '" title="' + fs.length + ' finding(s)">' + fs.length + "</span>" : "") + (mine ? '<span class="badge me" title="your comments">' + mine + "</span>" : "") + '<span class="add">+' + f.additions + '</span><span class="del">−' + f.deletions + "</span></span></button>"
  }
  function repoRow(p, depth) {
    if (byPath[p]) return changedRow(p, depth)
    return '<button type="button" class="file' + (active === "repo:" + p ? " on" : "") + '" style="--depth:' + depth + '" data-open="repo:' + esc(p) + '" title="' + esc(p) + '"><span class="st"></span><span class="fn">' + esc(p.split("/").pop()) + "</span></button>"
  }
  var openDirs = {}, revealed = ""
  function drawSide() {
    $$(".acts [data-view]").forEach(function (b) { b.classList.toggle("on", b.dataset.view === sideView) })
    $$(".acts [data-tab-go]").forEach(function (b) { b.classList.toggle("on", active === b.dataset.tabGo) })
    var side = $("#side"), add = files.reduce(function (n, f) { return n + f.additions }, 0), del = files.reduce(function (n, f) { return n + f.deletions }, 0)
    if (sideView === "files") {
      var seen = files.filter(function (f) { return st.viewed[f.path] }).length
      var count = {}; files.forEach(function (f) { var k = kindOf(f); count[k] = (count[k] || 0) + 1 })
      if (!count[kindFilter]) kindFilter = ""
      var kinds = KINDS.filter(function (k) { return count[k[0]] }).map(function (k) { return '<button type="button" class="kc ' + k[1] + (kindFilter === k[0] ? " on" : "") + '" data-kind="' + k[0] + '" aria-pressed="' + (kindFilter === k[0]) + '" title="' + (kindFilter === k[0] ? "show every changed file" : "show only the " + k[0] + " files") + '">' + count[k[0]] + " " + k[0] + "</button>" }).join("")
      var listed = files.filter(function (f) { return !kindFilter || kindOf(f) === kindFilter })
      side.innerHTML = '<div class="sec-h files">Changed files <span class="n"><span class="add">+' + add + '</span> <span class="del">−' + del + "</span> · " + seen + "/" + files.length + ' viewed</span><div class="kinds" role="group" aria-label="filter by change">' + kinds + '</div></div><ul class="tree">' + ED.treeHtml(ED.tree(listed.map(function (f) { return f.path })), changedRow) + "</ul>"
    } else if (sideView === "repo") {
      var shown = D.tree.filter(function (p) { return !repoFilter || p.toLowerCase().indexOf(repoFilter.toLowerCase()) >= 0 })
      side.innerHTML = '<div class="sec-h">Repository <span class="n"><code>' + esc(D.headSha.slice(0, 8)) + "</code> · " + D.tree.length + ' files</span><button type="button" class="collapse-all" id="collapseAll" title="Collapse all" aria-label="Collapse all"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5h6.5V12H4z"/><path d="M6 3.5h6.5V10"/><path d="M5.8 8.75h3"/></svg></button></div><input class="filter" id="repoFilter" placeholder="filter files…" value="' + esc(repoFilter) + '"><ul class="tree">' + ED.treeHtml(ED.tree(repoFilter ? shown.slice(0, 1500) : shown), repoRow) + "</ul>" + (repoFilter && shown.length > 1500 ? '<p class="empty">' + (shown.length - 1500) + " more: narrow the filter</p>" : "")
      var inp = $("#repoFilter"); inp.addEventListener("input", function () { repoFilter = inp.value; var pos = inp.selectionStart; drawSide(); var n = $("#repoFilter"); n.focus(); n.setSelectionRange(pos, pos) })
      $("#collapseAll").addEventListener("click", function () { openDirs = {}; revealed = active; drawSide() })
      if (repoFilter) return
      // every folder starts collapsed; a folder opens when the reader opened it, or when the open file sits inside it
      if (active !== revealed) { revealed = active; var cur = active.replace(/^(repo|file):/, ""), segs = cur.split("/").slice(0, -1); for (var i = 1; i <= segs.length; i++) openDirs[segs.slice(0, i).join("/")] = 1 }
      $$(".dir", side).forEach(function (d) { if (!openDirs[d.dataset.dir]) shut(d, true) })
    } else if (sideView === "batch") {
      // drawn once per visit: a redraw of the board must not take the focus or the scroll out of the list
      if (!side.querySelector(".batchlist")) { side.textContent = ""; side.appendChild(batchTpl.content.cloneNode(true)) }
    } else {
      side.innerHTML = '<div class="sec-h">Commits <span class="n">' + D.commits.length + "</span></div>" + D.commits.map(function (c) { return '<div class="commit"><code>' + esc(c.sha.slice(0, 8)) + "</code> " + esc(c.headline) + '<div class="who">' + esc(c.author) + " · " + esc((c.date || "").slice(0, 10)) + "</div></div>" }).join("")
    }
  }
  var shut = ED.shut
  $("#side").addEventListener("click", function (e) {
    var kc = e.target.closest("[data-kind]"); if (kc) { kindFilter = kindFilter === kc.dataset.kind ? "" : kc.dataset.kind; drawSide(); return }
    var d = e.target.closest("[data-dir]"); if (d) { var on = !d.classList.contains("shut"); shut(d, on); if (sideView === "repo") { if (on) delete openDirs[d.dataset.dir]; else openDirs[d.dataset.dir] = 1 } return }
    var o = e.target.closest("[data-open]"); if (o) openTab(o.dataset.open)
  })
  $$(".acts [data-view]").forEach(function (b) { b.addEventListener("click", function () { setSide(b.dataset.view) }) })
  // inside the batch list the rows are one list across lanes: the arrows walk it, Home and End jump to its ends, Escape
  // hands the focus to the Batch entry of the activity bar
  $("#side").addEventListener("keydown", function (e) {
    if (sideView !== "batch") return
    var items = $$(".br-item", $("#side")), i = items.indexOf(document.activeElement)
    if (i < 0) return
    var to = e.key === "ArrowDown" ? Math.min(items.length - 1, i + 1) : e.key === "ArrowUp" ? Math.max(0, i - 1) : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : -1
    if (to >= 0) { e.preventDefault(); e.stopPropagation(); items[to].focus(); if (items[to].scrollIntoView) items[to].scrollIntoView({ block: "nearest" }); return }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); var b = $(".acts [data-view=batch]"); if (b) b.focus() }
  })
  // b: the Batch view with the focus on this PR, or back to the view it replaced when Batch is already open
  function toggleBatch() {
    if (sideView === "batch") { setSide(beforeBatch); return }
    setSide("batch")
    var cur = $("#side .br-item.cur") || $("#side .br-item")
    if (cur) { cur.focus(); if (cur.scrollIntoView) cur.scrollIntoView({ block: "nearest" }) }
  }
  $$(".acts [data-tab-go]").forEach(function (b) { b.addEventListener("click", function () { active = b.dataset.tabGo; draw() }) })

  // ── the editor ──
  function crumbs(id) {
    if (id === "plan") return '<span>Plan</span><span class="sp"></span><span>' + B.plan.cards.length + " files · " + planDone() + " done</span>"
    if (id === "overview") return '<span>Overview</span><span class="sp"></span><span>' + files.length + " files · " + findings.length + " findings</span>"
    var path = id.slice(id.indexOf(":") + 1), f = id.indexOf("file:") === 0 && byPath[path]
    // the path from the project root, as a path: the folders dimmed, the file name stressed; it keeps one line and loses its left end first
    var cut = path.lastIndexOf("/") + 1
    var c = '<span class="hpath" data-path="' + esc(path) + '" title="' + esc(path) + '"><bdi><span class="hdir">' + esc(path.slice(0, cut)) + '</span><b class="hbase">' + esc(path.slice(cut)) + "</b></bdi></span>" + (f && f.oldPath ? '<span class="dim">from ' + esc(f.oldPath) + "</span>" : "") + '<span class="sp"></span>'
    if (isMd(path)) c += '<span class="seg" role="group" aria-label="markdown view">' + [["source", "source"], ["both", "source + preview"], ["preview", "preview"]].map(function (m) { return '<button type="button" data-md="' + m[0] + '"' + (mdMode === m[0] ? ' class="on"' : "") + ">" + m[1] + "</button>" }).join("") + "</span>"
    if (f && isMd(path) && mdMode === "preview") c += '<label><input type="checkbox" data-viewed="' + esc(path) + '"' + (st.viewed[path] ? " checked" : "") + "> viewed</label>"
    else if (f) c += '<span class="seg" role="group" aria-label="diff layout"><button type="button" data-mode="split"' + (mode === "split" ? ' class="on"' : "") + '>split</button><button type="button" data-mode="unified"' + (mode === "unified" ? ' class="on"' : "") + '>unified</button></span><label><input type="checkbox" data-viewed="' + esc(path) + '"' + (st.viewed[path] ? " checked" : "") + "> viewed</label>"
    else c += '<span class="dim">read-only at ' + esc(D.headSha.slice(0, 8)) + "</span>"
    // from a diff, the whole file at the head commit (a deleted file has none); from that file, back to its diff
    if (f && f.status !== "deleted") c += '<button type="button" class="chip" data-whole="repo:' + esc(path) + '" title="Open the whole file at ' + esc(D.headSha.slice(0, 8)) + ' in the Repo tab">⤢ whole file</button>'
    else if (!f && byPath[path] && byPath[path].status !== "deleted") c += '<button type="button" class="chip" data-whole="file:' + esc(path) + '" title="Back to this file\'s diff">± diff</button>'
    return c
  }
  $("#crumbs").addEventListener("click", function (e) {
    var m = e.target.closest("[data-mode]"); if (m) { mode = m.dataset.mode; savePrefs(); drawView() }
    var md = e.target.closest("[data-md]"); if (md) { mdMode = md.dataset.md; savePrefs(); drawView() }
    var wh = e.target.closest("[data-whole]"); if (wh) openTab(wh.dataset.whole)
  })
  $("#crumbs").addEventListener("change", function (e) {
    var v = e.target.closest("[data-viewed]"); if (!v) return
    var path = v.dataset.viewed, on = v.checked
    if (on) st.viewed[path] = true; else delete st.viewed[path]
    st.viewedAt[path] = new Date().toISOString()
    save(); drawSide(); syncViewed(path, on)
  })
  function syncViewed(path, on) {
    // served live, the tick goes to GitHub too: the viewed state there is yours alone, and unticking undoes it
    if (LIVE && B.review && !B.local) fetch("/live/pr/viewed?f=" + encodeURIComponent(location.pathname.split("/").pop()) + "&path=" + encodeURIComponent(path) + "&viewed=" + (on ? 1 : 0), { method: "POST" })
      .then(function (r) { return r.json() }).then(function (j) { toast(j.ok ? (on ? "✓ viewed on GitHub too" : "unviewed on GitHub too") : "not synced to GitHub: " + (j.error || "unknown")) })
      .catch(function () { toast("not synced to GitHub: the live server did not answer") })
  }
  unsynced.forEach(function (p) { syncViewed(p, true) })

  // the stack, top PR first as a stack is drawn, this one marked; each links to its board when built, and to the forge
  function stackHtml(compact) {
    var S = B.stack; if (!S) return ""
    var items = S.prs.map(function (p, i) { return { p: p, i: i } }).reverse()
    return '<ol class="stack' + (compact ? " compact" : "") + '">' + items.map(function (x) {
      var p = x.p, me = x.i === S.at, rel = x.i < S.at ? "below" : x.i > S.at ? "above" : "this PR"
      var title = me ? "<b>#" + p.number + "</b> " + esc(p.title) : (p.board ? '<a href="' + esc(p.board) + '" target="_blank" rel="noopener">#' + p.number + "</a> " : "#" + p.number + " ") + esc(p.title)
      return '<li class="' + (me ? "me" : "") + '"><span class="dot"></span><span class="t">' + title + (p.draft ? ' <span class="pill warn">draft</span>' : "") + '</span><span class="meta"><code>' + esc(p.base) + "</code> ← <code>" + esc(p.head) + "</code> · " + rel + (compact ? "" : ' · <a href="' + esc(p.url) + '" target="_blank" rel="noopener">forge ↗</a>') + "</span></li>"
    }).join("") + '<li class="root"><span class="dot"></span><span class="t">base <code>' + esc(S.root) + "</code></span></li></ol>"
  }
  // ── the author's view: what is left to do on the PR ──
  // every change request still standing (the latest review of each reviewer) and every open thread on a line
  function toAddress() {
    var C = D.conversation || { reviews: [], threads: [] }, last = {}
    C.reviews.forEach(function (r) { if (r.author !== D.author) last[r.author] = r })
    var asks = Object.keys(last).map(function (k) { return last[k] }).filter(function (r) { return r.state === "CHANGES_REQUESTED" })
    var open = C.threads.filter(function (t) { return !t.resolved && !t.pending })
    return asks.map(function (r) { return { key: "rv:" + r.author + ":" + r.at, kind: "change request", who: r.author, at: r.at, html: r.html, url: r.url } })
      .concat(open.map(function (t) { var c = t.comments[t.comments.length - 1] || {}; return { key: "t:" + t.path + "#" + t.side + t.line, kind: "thread", who: (t.comments[0] || {}).author, at: c.at, html: c.html, url: c.url, path: t.path, line: t.line, side: t.side, n: t.comments.length } }))
  }
  function failing() { return D.checks.filter(function (c) { return /FAILURE|ERROR|TIMED_OUT|CANCELLED/.test(c.conclusion) }) }
  function replyBox(key) { return '<div class="rmount" data-rm="' + esc(key) + '">' + TR.html(key) + "</div>" }
  // the box hook: the reply note in this board's own markup, as it looked before threads (#264 C)
  function replyHtml(key, x) {
    var e = x.entry, mine = (B.replies || []).filter(function (r) { return r.to === key })
    // my draft, ready to post as their reply: the text they copy, and the item's GitHub link to post it on
    var draft = mine.length ? '<div class="reply claude"><span class="who">Your reply, drafted from your note · copy it and post it on GitHub</span><div class="code"><button class="copy" type="button">Copy</button><pre>' + esc(mine[mine.length - 1].text) + "</pre></div></div>" : ""
    return '<div class="reply-box" data-areply="' + esc(key) + '">' + (e && !x.open ? '<div class="reply you"><span class="who">Your note · sent</span><div class="body">' + esc(e.text) + "</div></div>" + (draft || '<p class="dim cnote">sent · I draft the reply from it; it comes back here for you to post</p>') + '<div class="acts-row"><button type="button" class="chip" data-areopen>✎ change my note</button></div>' : '<textarea class="thr-in" data-atext="' + esc(key) + '" placeholder="What you want to answer: a note, I write the reply properly…">' + esc(x.draft || "") + '</textarea><div class="acts-row">' + x.offered.map(function (o) { return '<button type="button" class="chip go" data-adraft data-act="' + o.intent + '" data-i="' + o.i + '">' + esc(o.label) + "</button>" }).join("") + "</div>") + "</div>"
  }
  function addressHtml() {
    var items = toAddress(), bad = failing(), h = ""
    h += "<h2>To address <span class=\"dim\">" + items.length + " open" + (bad.length ? ", " + bad.length + " failing check" + (bad.length === 1 ? "" : "s") : "") + "</span></h2>"
    if (bad.length) h += '<ul class="checks">' + bad.map(function (c) { return '<li><span class="ico bad">✕</span>' + (c.url ? '<a href="' + esc(c.url) + '" target="_blank" rel="noopener">' + esc(c.name) + " · log ↗</a>" : esc(c.name)) + '<span class="wf">' + esc(c.workflow) + "</span></li>" }).join("") + "</ul>"
    if (!items.length && !bad.length) return h + (B.local ? '<p class="dim">Nothing waiting on you: no comment open on this branch.</p>' : '<p class="dim">Nothing waiting on you: no change request, no open thread, CI green.</p>')
    return h + items.map(function (x) {
      return '<div class="ann forge address"><div class="ann-h"><span class="badge ' + (x.kind === "thread" ? "gh" : "medium") + '">' + x.kind + "</span><b>" + esc(x.who || "") + "</b>" + (x.path ? ' <a href="#" data-goto-file="' + esc(x.path) + '" data-line="' + x.line + '"><code>' + esc(x.path.split("/").pop()) + ":" + x.line + "</code></a>" : "") + '<span class="who">' + esc(when(x.at)) + (x.url ? ' · <a href="' + esc(x.url) + '" target="_blank" rel="noopener">GitHub ↗</a>' : "") + "</span></div>" + (x.html ? '<div class="body">' + x.html + "</div>" : "") + replyBox(x.key) + "</div>"
    }).join("")
  }
  // the plan step: one card per accepted file of the interfaces board, its status read off the branch at build
  var PLAN_WORD = { "not-started": "not started", "in-branch": "in the branch", tested: "tested", passing: "passing", failing: "failing" }
  function planDone() { return B.plan.cards.filter(function (c) { return c.status === "passing" }).length }
  function planView() {
    var P = B.plan, by = {}, ifaceUrl = /^https?:$/.test(location.protocol) && P.live ? P.live : P.contract
    P.cards.forEach(function (c) { by[c.status] = (by[c.status] || 0) + 1 })
    var tally = ["not-started", "in-branch", "tested", "passing", "failing"].filter(function (k) { return by[k] }).map(function (k) { return '<span class="pst ps-' + k + '">' + by[k] + " " + PLAN_WORD[k] + "</span>" }).join(" ")
    var h = '<div class="doc plan"><h1>Plan</h1><p class="lede">' + P.cards.length + " file" + (P.cards.length === 1 ? "" : "s") + " accepted on the interfaces board" + (P.source ? " (<code>" + esc(P.source) + "</code>)" : "") + ", read against <code>" + esc(D.headSha.slice(0, 8)) + "</code>" + (P.report ? "" : "; no test report named, so nothing is marked passing") + ". " + tally + "</p>"
    h += '<ul class="plan-cards">' + P.cards.map(function (c) {
      var open = c.changed ? "file:" + c.path : c.atHead ? "repo:" + c.path : ""
      var name = open ? '<button type="button" class="pc-path" data-plan-open="' + esc(open) + '" title="open ' + esc(c.path) + ' at ' + esc(D.headSha.slice(0, 8)) + '">' + esc(c.path) + "</button>" : '<span class="pc-path dim" title="not at the head yet">' + esc(c.path) + "</span>"
      var test = c.test ? (c.testAtHead ? '<button type="button" class="pc-test" data-plan-open="' + esc((byPath[c.test] ? "file:" : "repo:") + c.test) + '">' + esc(c.test) + "</button>" : '<span class="pc-test dim" title="not at the head yet">' + esc(c.test) + "</span>") : ""
      // every card is a file of the interfaces board: it links there whether or not it realises an IF
      var contract = ifaceUrl ? '<a class="iface" href="' + esc(ifaceUrl) + "#f=" + encodeURIComponent(c.path) + '" target="_blank" rel="noopener" title="its contract on the interfaces board">' + esc(c.interface || "contract") + " ↗</a>" : c.interface ? '<span class="iface">' + esc(c.interface) + "</span>" : ""
      var led = c.ledger ? '<div class="pc-ledger dim" title="latest ledger record naming this path">' + esc(c.ledger.agent) + "#" + esc(String(c.ledger.seq)) + " " + esc(c.ledger.type) + ": " + esc(c.ledger.what) + "</div>" : ""
      return '<li class="pc ps-' + c.status + '" data-plan="' + esc(c.path) + '"><div class="pc-h"><span class="pst ps-' + c.status + '">' + PLAN_WORD[c.status] + "</span>" + contract + name + "</div>" + (test ? '<div class="pc-t">test ' + test + "</div>" : "") + (c.requirements.length ? '<div class="pc-r dim">' + c.requirements.map(esc).join(" · ") + "</div>" : "") + led + "</li>"
    }).join("") + "</ul></div>"
    return h
  }
  $("#view").addEventListener("click", function (e) { var o = e.target.closest("[data-plan-open]"); if (o) openTab(o.dataset.planOpen) })

  function overview() {
    if (IDE) return '<div class="ide-home"><h2>' + esc(D.repo) + ' <span class="dim">at <code>' + esc(D.headSha.slice(0, 10)) + "</code></span></h2><p>Pick a file in the tree (<kbd>t</kbd>), search a symbol (<kbd>s</kbd>), or follow a code reference from a board: it opens here at its lines" + (D.xref && D.xref.tools && D.xref.tools.length ? ", and Ctrl+click on a name (Cmd on a Mac) lists its definition and references, indexed by " + D.xref.tools.map(esc).join(", ") : "") + ".</p></div>"
    var cs = B.claims || []
    var xn = !D.xref ? "" : D.xref.notes && D.xref.notes.length ? '<div class="notice">Go-to-definition: ' + D.xref.notes.map(esc).join("; ") + (Object.keys(D.xref.occ).length ? ". The other changed files have it: Ctrl+click a name (Cmd on a Mac)." : "") + "</div>" : ""
    if (D.xref && !xn && Object.keys(D.xref.occ).length) xn = '<p class="xhint dim">Rest the pointer on a name for its declaration and doc, Ctrl+click it (Cmd on a Mac) for its definition and references, press <kbd>s</kbd> to search every symbol, indexed at <code>' + esc(D.headSha.slice(0, 8)) + "</code> by " + D.xref.tools.map(esc).join(", ") + ".</p>"
    var h = xn + '<div class="doc"><h1>' + (B.local ? "" : "#" + D.number + " ") + esc(D.title) + '</h1><p class="lede">' + esc(D.author) + (B.local ? " is building <code>" : " wants to merge <code>") + esc(D.head) + (B.local ? "</code> on <code>" : "</code> into <code>") + esc(D.base) + "</code> · " + D.commits.length + " commit" + (D.commits.length === 1 ? "" : "s") + " · " + files.length + " files · " + (B.local ? "first commit " : "opened ") + esc((D.createdAt || "").slice(0, 10)) + (B.local ? " · local branch, no forge PR</p>" : ' · <a href="' + esc(D.url) + '" target="_blank" rel="noopener">on the forge ↗</a></p>')
    if (B.stack) h += '<h2>Stack <span class="dim">' + (B.stack.at + 1) + " of " + B.stack.prs.length + "</span></h2>" + '<p class="lede">' + (B.stack.at ? "This PR builds on #" + B.stack.prs[B.stack.at - 1].number + ": its diff here is against that PR's branch, <code>" + esc(D.base) + "</code>, not against <code>" + esc(B.stack.root) + "</code>, and it merges after it." : "This PR is the bottom of the stack, on <code>" + esc(B.stack.root) + "</code>.") + (B.stack.at < B.stack.prs.length - 1 ? " " + (B.stack.prs.length - 1 - B.stack.at) + " PR" + (B.stack.prs.length - 1 - B.stack.at === 1 ? "" : "s") + " build on it." : "") + "</p>" + stackHtml(false)
    if (!reviewing()) h += addressHtml() + "<h2>Description</h2>" + (B.description || '<p class="dim">No description.</p>')
    if (B.summary && reviewing()) h += "<h2>Claude's reading</h2>" + '<div class="card">' + B.summary + "</div>"
    if (reviewing() && findings.length) h += "<h2>Findings</h2><ul>" + findings.map(function (f) { var sv = sevOf(f.id, f.severity); return '<li data-f="' + esc(f.id) + '"><span class="badge ' + sv + '">' + sv + '</span> <a href="#" data-goto-f="' + esc(f.id) + '">' + f.title + "</a> <code>" + esc(f.file.split("/").pop()) + ":" + f.line + "</code></li>" }).join("") + "</ul>"
    if (cs.length && reviewing()) h += "<h2>What the description claims</h2>" + cs.map(claimHtml).join("")
    if (reviewing()) h += "<h2>Description</h2>" + (B.description || '<p class="dim">No description.</p>')
    h += conversationHtml()
    h += "<h2>Commits</h2><ul>" + D.commits.map(function (c) { return "<li><code>" + esc(c.sha.slice(0, 8)) + "</code> " + esc(c.headline) + ' <span class="dim">' + esc(c.author) + "</span></li>" }).join("") + "</ul>"
    h += "<h2>Files</h2><ul>" + files.map(function (f) { return '<li><a href="#" data-goto-file="' + esc(f.path) + '">' + esc(f.path) + '</a> <span class="add">+' + f.additions + '</span> <span class="del">−' + f.deletions + "</span></li>" }).join("") + "</ul></div>"
    return h
  }
  function claimHtml(c) { return '<div class="claim"><span class="v ' + c.verdict + '">' + c.verdict + "</span> " + c.claim + (c.file ? ' <a href="#" data-goto-file="' + esc(c.file) + '"' + (c.line ? ' data-line="' + c.line + '"' : "") + "><code>" + esc(c.file.split("/").pop()) + (c.line ? ":" + c.line : "") + "</code></a>" : "") + '<div class="ev">' + c.evidence + "</div></div>" }

  // which rows of a file are shown: every change and annotated line with 4 lines around it; the rest folds
  function visibleRows(f) {
    var rows = f.rows, keep = new Array(rows.length), CTX = 4, ex = expanded[f.path] || {}
    var marks = {}
    findingsIn(f.path).forEach(function (x) { marks[(x.side === "old" ? "L" : "R") + x.line] = 1 })
    pending.forEach(function (r) { if (r.file === f.path) for (var n = r.start || r.line; n <= r.line; n++) marks[(r.side === "old" ? "L" : "R") + n] = 1 })
    ;((D.conversation || {}).threads || []).forEach(function (t) { if (t.path === f.path) marks[t.side + t.line] = 1 })
    shownAnchors().forEach(function (a) { var c = cmt(a); if (c.file === f.path) for (var n = c.start || c.line; n <= c.line; n++) marks[c.side + n] = 1 })
    rows.forEach(function (r, i) {
      if (r[0] !== "c" || marks["L" + r[1]] || marks["R" + r[2]]) for (var j = Math.max(0, i - CTX); j <= Math.min(rows.length - 1, i + CTX); j++) keep[j] = 1
    })
    var out = [], i = 0
    while (i < rows.length) {
      if (keep[i] || ex[i]) { out.push(i); i++; continue }
      var start = i
      while (i < rows.length && !keep[i] && !ex[i]) i++
      out.push({ fold: start, end: i })
    }
    return out
  }
  // a fold the reader set wins (1 folded, 0 unfolded); without one, the row or thread takes its default
  function isFolded(k, dflt) { return Object.prototype.hasOwnProperty.call(st.folded, k) ? !!st.folded[k] : !!dflt }
  function noteRow(f, anchors, cols) {
    var html = ""
    // a resolved forge thread opens folded (#436): the whole row when nothing else is on it, else the thread alone
    var cardsOn = 0, resolvedOn = 0
    anchors.forEach(function (a) {
      ;(threadsAt[a] || []).forEach(function (t) { cardsOn++; if (t.resolved && !t.pending) resolvedOn++ })
      ;(findingsAt[a] || []).forEach(function (x) { if (!postedFinding(x.id)) cardsOn++ })
      ;(reviewing() && !posted() ? pendingAt[a] || [] : []).forEach(function () { cardsOn++ })
      if (shown(a)) cardsOn++
    })
    var allResolved = cardsOn > 0 && resolvedOn === cardsOn
    anchors.forEach(function (a) {
      ;(threadsAt[a] || []).forEach(function (t) {
        // keyed on the thread itself, never on its line, which moves when it goes outdated
        var c0 = t.comments[0], tk = "thr|" + (t.id || (c0 && c0.url) || (c0 ? c0.author + "@" + c0.at : a))
        if (allResolved || !(t.resolved && !t.pending)) { html += threadHtml(t); return }
        if (isFolded(tk, true)) { html += '<div class="ann forge resolved folded"><button type="button" class="nfold" data-nfold="' + esc(tk) + '" data-nfold-default="1" aria-expanded="false" aria-label="Show this resolved thread" title="Show this resolved thread">▸ resolved thread folded · show</button></div>'; return }
        html += threadHtml(t, '<button type="button" class="nfold" data-nfold="' + esc(tk) + '" data-nfold-default="1" aria-expanded="true" aria-label="Fold this resolved thread" title="Fold this resolved thread">▾</button>')
      })
      ;(findingsAt[a] || []).forEach(function (x) { if (!postedFinding(x.id)) html += findingHtml(x) })
      ;(reviewing() && !posted() ? pendingAt[a] || [] : []).forEach(function (r) { html += reviewHtml(r) })
      var c = shown(a)
      // a draft I took into the review is shown once, as the review card above it
      if (c && !(pendingAt[a] && carried(a, c))) html += '<div class="cmount" data-cm="' + esc(a) + '">' + T.html(a) + "</div>"
      var la = (reviewing() ? answersTo(c && (c.entry ? c.entry.text : c.text), answersAt[a]) : []).filter(function (x) { return !(st.clearedAnswers || {})[x.id] })
      la.forEach(function (x) { html += answerHtml(x) })
      if (la.length) html += '<div class="acts-row"><button type="button" class="chip" data-aclear="' + esc(a) + '" title="Close this discussion: your comment and my answer are cleared from the board">✓ clear</button></div>'
    })
    if (!html) return ""
    // a row of cards folds to one line, so the code under it can be read; the fold is kept with their state
    var key = f.path + "|" + anchors.join(","), n = (html.match(/class="ann[ "]/g) || []).length
    if (isFolded(key, allResolved)) return '<tr class="note folded"><td colspan="' + cols + '"><button type="button" class="nfold" data-nfold="' + esc(key) + '" data-nfold-default="' + (allResolved ? 1 : 0) + '" aria-expanded="false" title="Show these comments again">▸ ' + n + " comment" + (n === 1 ? "" : "s") + " folded · show</button></td></tr>"
    return '<tr class="note"><td colspan="' + cols + '"><button type="button" class="nfold" data-nfold="' + esc(key) + '" data-nfold-default="' + (allResolved ? 1 : 0) + '" aria-expanded="true" title="Fold these comments to read the code under them">▾ fold</button>' + html + "</td></tr>"
  }
  // their own wording for a comment: edited in place, sent as written, never rewritten by me
  var editingText = {}, editAll = false
  function textBody(id, html, raw) {
    var e = st.edits[id], open = editAll || editingText[id]
    if (open) return '<textarea class="edit-text" data-edit="' + esc(id) + '">' + esc(e !== undefined ? e : raw || "") + '</textarea><div class="acts-row"><button type="button" class="chip" data-edit-done="' + esc(id) + '">✓ done</button>' + (e !== undefined ? '<button type="button" class="chip" data-edit-revert="' + esc(id) + '">↺ back to Claude\'s text</button>' : "") + '<span class="dim cnote">your wording goes out exactly as written</span></div>'
    if (e !== undefined) return '<div class="body edited"><span class="state-chip review">your wording' + (taken("e:" + id, e) ? " · sent" : "") + '</span><pre class="mine-text">' + esc(e) + "</pre></div>"
    return html ? '<div class="body">' + html + "</div>" : ""
  }
  function editButton(id) { return editAll || editingText[id] ? "" : '<button type="button" class="chip" data-edit-open="' + esc(id) + '" title="Edit this comment\'s text yourself">✎ edit</button>' }
  function findingHtml(x) {
    var s = st.findings[x.id] || {}
    var sv = sevOf(x.id, x.severity)
    return '<div class="ann ' + sv + (s.react === "dismiss" ? " dismissed" : "") + '" id="ann-' + esc(x.id) + '" data-f="' + esc(x.id) + '"><div class="ann-h">' + sevPick("f:" + x.id, sv) + "<b>" + x.title + '</b><span class="who">Claude · ' + x.status + "</span>" + (x.revised ? '<span class="badge rev" title="I rewrote this finding after your reply">revised</span><span class="dim cnote">' + x.revised + "</span>" : "") + "</div>" + textBody(x.id, x.body, x.raw) + '<div class="acts-row"><button type="button" class="chip' + (s.react === "agree" ? " on" : "") + '" data-react="agree">✓ keep</button>' + editButton(x.id) + '<button type="button" class="chip' + (s.react === "dismiss" ? " on" : "") + '" data-react="dismiss">✕ dismiss</button><button type="button" class="chip" data-reply>💬 reply</button>' + (s.note ? chip(x.revised && s.intent === "review" && taken("f:" + x.id, s.note) ? "folded" : reviewOfFinding[x.id] && taken("f:" + x.id, s.note) ? "review" : liveAnswers(x.id).length && taken("f:" + x.id, s.note) ? "answered" : taken("f:" + x.id, s.note) || s.sentNote === s.note ? "sent" : "draft") : "") + "</div>" + pastHtml(x.id) + (sentOf(x.id) && !(reviewOfFinding[x.id] && taken("f:" + x.id, s.note)) ? '<div class="reply you"><span class="who">You</span><div class="body">' + esc(sentOf(x.id)) + "</div></div>" + (liveAnswers(x.id).length ? liveAnswers(x.id).map(answerHtml).join("") + '<div class="acts-row"><button type="button" class="chip" data-fclear="' + esc(x.id) + '" title="Close this discussion: the thread and your note are cleared from the board">✓ clear</button><button type="button" class="chip" data-reply>💬 reply again</button></div>' : '<p class="dim cnote">sent · waiting for Claude\'s answer here</p>') : "") + (reviewOfFinding[x.id] && s.note && taken("f:" + x.id, s.note) ? '<p class="done-note"><span class="badge rv">✓ added to the review</span> your reply is in the pending review on ' + esc(reviewOfFinding[x.id].file.split("/").pop()) + ":" + (reviewOfFinding[x.id].start ? reviewOfFinding[x.id].start + "–" : "") + reviewOfFinding[x.id].line + ' <a href="#" data-goto-r="' + esc(reviewOfFinding[x.id].id) + '">see it</a></p>' : '') + (!(reviewOfFinding[x.id] && s.note && taken("f:" + x.id, s.note)) && !(sentOf(x.id) && s.note === sentOf(x.id) && !s.reopen) && (s.note || s.open) ? '<textarea data-fnote="' + esc(x.id) + '" placeholder="Your reply or the comment you would post…">' + esc(s.note || "") + '</textarea><div class="acts-row"><button type="button" class="chip go' + (s.intent === "review" ? " on" : "") + '" data-fintent="review" title="Claude reworks this finding with your point; the finding is what goes in the review">↻ Improve the finding</button><button type="button" class="chip go' + (s.intent === "discuss" ? " on" : "") + '" data-fintent="discuss" title="Send your reply to Claude to talk it over">💬 Discuss with Claude</button><button type="button" class="chip" data-cclose>Cancel</button><span class="dim cnote">' + (s.intent ? (s.intent === "review" ? "to fold into the finding" : "to discuss") + (s.note && taken("f:" + x.id, s.note) ? " · sent" : "") : "") + "</span></div>" : "") + "</div>"
  }
  // what they actually sent on a finding, the text a thread shows as theirs; a draft is not part of the thread yet
  // my answers on a finding that they have not cleared
  // an answer belongs to the note it names in `to`: one written for an earlier note, or with no `to`, never shows as the answer to a new one (an old answer once appeared the instant a new question was sent)
  function norm(t) { return String(t || "").replace(/\s+/g, " ").trim() }
  function answersTo(note, list) { var n = norm(note); return n ? (list || []).filter(function (a) { var to = norm(a.to); return !!to && n.indexOf(to) === 0 }) : [] }
  // earlier exchanges of a thread, oldest first: their note, then the answers that name it
  function pastHtml(id) { var s = st.findings[id] || {}, c = s.cleared || []; return (s.past || []).map(function (n) { return '<div class="reply you"><span class="who">You</span><div class="body">' + esc(n) + "</div></div>" + answersTo(n, answersOf[id]).filter(function (a) { return c.indexOf(a.id) < 0 }).map(answerHtml).join("") }).join("") }
  function liveAnswers(id) { var c = (st.findings[id] || {}).cleared || []; return answersTo(sentOf(id), answersOf[id]).filter(function (a) { return c.indexOf(a.id) < 0 }) }
  function sentOf(id) { var f = st.findings[id]; if (!f || !f.note) return ""; return f.sentNote || (taken("f:" + id, f.note) ? f.note : "") }
  function answerHtml(x) { return '<div class="reply claude"><span class="who">Claude answered</span><div class="body">' + x.html + "</div></div>" }
  // one status per thread, read from what is on the page: draft, sent, answered, in the review
  function chip(state) { var L = { draft: "draft", sent: "sent", answered: "answered", review: "✓ in the review", revised: "revised", folded: "✓ folded into the finding" }; return '<span class="state-chip ' + state + '">' + L[state] + "</span>" }
  // a thread from GitHub, read-only: who said what, and whether it is resolved, outdated or still a pending review
  var STATE = { APPROVED: "approved", CHANGES_REQUESTED: "changes requested", COMMENTED: "commented", DISMISSED: "dismissed", PENDING: "pending" }
  function when(s) { var d = new Date(s); return isNaN(d) ? "" : d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) }
  function noteHtml(n) { return '<div class="reply forge"><span class="who">' + esc(n.author) + " · " + esc(when(n.at)) + (n.url ? ' · <a href="' + esc(n.url) + '" target="_blank" rel="noopener">GitHub ↗</a>' : "") + '</span><div class="body">' + (n.html || '<p class="dim">(no text)</p>') + "</div></div>" }
  function threadHtml(t, prefix) {
    return '<div class="ann forge' + (t.resolved ? " resolved" : "") + '"><div class="ann-h">' + (prefix || "") + '<span class="badge gh">GitHub</span><b>Thread</b><span class="who">' + t.comments.length + " comment" + (t.comments.length === 1 ? "" : "s") + "</span>" + (t.pending ? '<span class="state-chip draft">pending review</span>' : "") + (t.resolved ? '<span class="state-chip review">resolved</span>' : "") + (t.outdated ? '<span class="state-chip sent">outdated</span>' : "") + "</div>" + t.comments.map(noteHtml).join("") + (!reviewing() && !t.resolved && !t.pending ? replyBox("t:" + t.path + "#" + t.side + t.line) : "") + "</div>"
  }
  function conversationHtml() {
    var C = D.conversation; if (!C) return ""
    var items = C.comments.map(function (c) { return { at: c.at, html: noteHtml(c) } }).concat(C.reviews.map(function (r) { return { at: r.at, html: '<div class="ann forge"><div class="ann-h"><span class="badge gh">review</span><b>' + esc(STATE[r.state] || r.state) + '</b><span class="who">' + esc(r.author) + " · " + esc(when(r.at)) + (r.url ? ' · <a href="' + esc(r.url) + '" target="_blank" rel="noopener">GitHub ↗</a>' : "") + "</span></div>" + (r.html ? '<div class="body">' + r.html + "</div>" : "") + "</div>" } }))
    items.sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0 })
    var open = C.threads.filter(function (t) { return !t.resolved }).length
    var h = "<h2>Conversation on GitHub <span class=\"dim\">" + C.comments.length + " comment" + (C.comments.length === 1 ? "" : "s") + ", " + C.reviews.length + " review" + (C.reviews.length === 1 ? "" : "s") + ", " + C.threads.length + " line thread" + (C.threads.length === 1 ? "" : "s") + (C.threads.length ? " (" + open + " open)" : "") + "</span></h2>"
    if (C.threads.length) h += "<ul>" + C.threads.map(function (t) { return '<li><a href="#" data-goto-file="' + esc(t.path) + '" data-line="' + t.line + '"><code>' + esc(t.path.split("/").pop()) + ":" + t.line + "</code></a> " + esc(t.comments[0] ? t.comments[0].author : "") + (t.resolved ? ' <span class="dim">resolved</span>' : "") + (t.pending ? ' <span class="dim">pending</span>' : "") + "</li>" }).join("") + "</ul>"
    return h + (items.length ? items.map(function (i) { return i.html }).join("") : '<p class="dim">Nobody has written on the PR yet.</p>')
  }
  // a review comment I wrote from their note: they can still have me rework it, or talk it over, as with a finding
  function reviewHtml(r) {
    var s = st.findings[r.id] || {}, sent = sentOf(r.id), open = !(sent && s.note === sent && !s.reopen) && (s.note || s.open)
    return '<div class="ann inreview" id="rv-' + esc(r.id) + '" data-f="' + esc(r.id) + '"><div class="ann-h"><span class="badge rv">in the review</span>' + sevPick("f:" + r.id, sevOf(r.id, r.severity), true) + '<b>Review comment</b><span class="who">' + (r.side === "old" ? "old" : "new") + (r.start ? " lines " + r.start + "–" + r.line : " line " + r.line) + ' · pending, not published</span>' + (s.note ? chip(liveAnswers(r.id).length && sent ? "answered" : sent ? "sent" : "draft") : "") + '</div>' + textBody(r.id, r.html, r.raw) + (editButton(r.id) ? '<div class="acts-row">' + editButton(r.id) + "</div>" : "") + (r.from ? '<div class="reply you"><span class="who">from your note</span><div class="body">' + esc(r.from) + "</div></div>" : "") +
      pastHtml(r.id) + (sent ? '<div class="reply you"><span class="who">You</span><div class="body">' + esc(sent) + "</div></div>" + (liveAnswers(r.id).length ? liveAnswers(r.id).map(answerHtml).join("") + '<div class="acts-row"><button type="button" class="chip" data-fclear="' + esc(r.id) + '" title="Close this discussion: the thread and your note are cleared from the board">✓ clear</button><button type="button" class="chip" data-reply>💬 reply again</button></div>' : '<p class="dim cnote">sent · ' + (s.intent === "review" ? "I am reworking the comment" : "waiting for Claude's answer here") + "</p>") : "") +
      (open ? '<textarea data-fnote="' + esc(r.id) + '" placeholder="What should change in this comment, or what you want to talk over…">' + esc(s.note || "") + '</textarea><div class="acts-row"><button type="button" class="chip go' + (s.intent === "review" ? " on" : "") + '" data-fintent="review" title="Claude rewrites this review comment with your point">↻ Improve the comment</button><button type="button" class="chip go' + (s.intent === "discuss" ? " on" : "") + '" data-fintent="discuss" title="Talk it over with Claude first; the comment stays as it is">💬 Discuss with Claude</button></div>' : !sent ? '<div class="acts-row"><button type="button" class="chip" data-reply>💬 reply</button></div>' : "") + "</div>"
  }

  // severity: their pick overrides mine; a comment of theirs, or a review comment, has none until one is picked
  function sevOf(id, base) { var s = st.findings[id]; return (s && s.sev) || base || "" }
  // a badge button that opens a small list beside it, inside the box it belongs to, so picking never takes the focus out of the box
  function sevPick(key, cur, none) { return '<span class="sevp"><button type="button" class="sev badge ' + (cur || "none") + '" data-sev="' + esc(key) + '" data-sev-cur="' + esc(cur || "") + '"' + (none || !cur ? " data-sev-none" : "") + ' aria-haspopup="listbox" aria-expanded="false" title="Severity: nit to critical">' + (cur || "severity") + ' <span aria-hidden="true">▾</span></button></span>' }
  function sevClose(focusBtn) { var pop = document.querySelector(".sev-pop"); if (!pop) return; var b = pop.parentNode.querySelector("[data-sev]"); pop.remove(); if (b) { b.setAttribute("aria-expanded", "false"); b.removeAttribute("aria-controls"); if (focusBtn) b.focus() } }
  // one option in the tab order at a time (roving tabindex)
  function sevFocus(o) { if (!o) return; Array.prototype.forEach.call(o.parentNode.children, function (x) { x.tabIndex = x === o ? 0 : -1 }); o.focus() }
  function sevOpen(b) {
    sevClose(false)
    var cur = b.dataset.sevCur || "", opts = SEVS.slice().reverse().concat(b.hasAttribute("data-sev-none") ? [""] : [])
    var pop = document.createElement("span"); pop.className = "sev-pop"; pop.setAttribute("role", "listbox"); pop.setAttribute("aria-label", "Severity")
    pop.id = "sev-pop"
    pop.innerHTML = opts.map(function (v) { return '<button type="button" role="option" tabindex="-1" class="sev-opt ' + (v || "none") + (cur && v === cur ? " on" : "") + '" aria-selected="' + (!!cur && v === cur) + '" data-sev-pick="' + v + '">' + (v || "no severity") + "</button>" }).join("")
    b.parentNode.appendChild(pop); b.setAttribute("aria-expanded", "true"); b.setAttribute("aria-controls", "sev-pop")
    sevFocus(pop.querySelector(".on") || pop.querySelector("[data-sev-pick]"))
  }
  function sevSet(k, v) {
    var id = k.slice(2), ta = k.indexOf("c:") === 0 && document.querySelector('[data-ctext="' + cssEsc(id) + '"]'), sel = ta ? [ta.selectionStart, ta.selectionEnd] : null
    if (k.indexOf("c:") === 0) { if (st.threads[id]) T.meta(id, { sev: v || null }) } else st.findings[id] = Object.assign({}, st.findings[id], { sev: v })
    save(); drawView(); drawSide(); drawPanel()
    // the focus goes back to the comment being written, caret where it was, or to the badge
    var back = k.indexOf("c:") === 0 && document.querySelector('[data-ctext="' + cssEsc(id) + '"]') || document.querySelector('[data-sev="' + cssEsc(k) + '"]')
    if (back) { back.focus(); if (sel && back.setSelectionRange) try { back.setSelectionRange(sel[0], sel[1]) } catch (e) {} }
  }
  document.addEventListener("click", function (e) {
    var o = e.target.closest && e.target.closest("[data-sev-pick]")
    if (o) { var k = o.closest(".sevp").querySelector("[data-sev]").dataset.sev; sevSet(k, o.dataset.sevPick || undefined); return }
    var b = e.target.closest && e.target.closest("button[data-sev]")
    if (b) { if (b.getAttribute("aria-expanded") === "true") sevClose(true); else sevOpen(b); return }
    if (!(e.target.closest && e.target.closest(".sev-pop"))) sevClose(false)
  })
  window.addEventListener("keydown", function (e) {
    var t = e.target
    if (t.matches && t.matches("button[data-sev]") && (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopImmediatePropagation(); sevOpen(t); return }
    var pop = t.closest && t.closest(".sev-pop"); if (!pop) return
    var all = Array.prototype.slice.call(pop.querySelectorAll("[data-sev-pick]")), i = all.indexOf(t)
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopImmediatePropagation(); sevFocus(all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]) }
    else if (e.key === "Home" || e.key === "End") { e.preventDefault(); e.stopImmediatePropagation(); sevFocus(all[e.key === "Home" ? 0 : all.length - 1]) }
    // a letter jumps to the level it starts (c, h, m, l, n), and is never a board shortcut
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); e.stopImmediatePropagation(); var l = e.key.toLowerCase(), hit = all.filter(function (x) { return (x.textContent || "").toLowerCase().indexOf(l) === 0 }); if (hit.length) sevFocus(hit[(hit.indexOf(t) + 1) % hit.length]) }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopImmediatePropagation(); sevSet(pop.parentNode.querySelector("[data-sev]").dataset.sev, t.dataset.sevPick || undefined) }
    else if (e.key === "Escape" || e.key === "Tab") { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation() } sevClose(e.key === "Escape") }
  }, true)

  // the box hook: the comment in this board's own markup, as it looked before threads (#264)
  function commentHtml(a, x) {
    var c = cmt(a), e = x.entry, where = '<b>Your comment</b><span class="who">' + (c.side === "L" ? "old" : "new") + (c.start ? " lines " + c.start + "–" + c.line : " line " + c.line) + "</span>"
    // once sent, their comment reads as sent, not as an open box still holding it; ✎ edit opens it again
    if (e && !x.open) return '<div class="ann mine cbox" data-c="' + esc(a) + '"><div class="ann-h">' + sevPick("c:" + a, c.sev || "", true) + where + chip(answersTo(e.text, answersAt[a]).length ? "answered" : "sent") + '<span class="sp"></span><button type="button" class="chip" data-creopen title="Edit it and send again">✎ edit</button><button type="button" class="chip" data-cdel title="delete">delete</button></div><div class="reply you"><div class="body">' + esc(e.text) + "</div></div></div>"
    var d = x.draft, same = !!(e && d && d.trim() === e.text.trim()), took = same && carried(a, c), intent = e ? e.intent : ""
    var act = function (o, icon) { return '<button type="button" class="chip go' + (intent === o.intent ? " on" : "") + '" data-intent="' + o.intent + '" data-act="' + o.intent + '" data-i="' + o.i + '"' + (same ? " disabled" : "") + ' title="' + (o.intent === "review" ? "A note for Claude: it writes the review comment from it, properly, and shows it here; send again to iterate" : "Ask Claude about it first; it stays a draft") + '">' + esc(o.label) + "</button>" }
    return '<div class="ann mine cbox" data-c="' + esc(a) + '"><div class="ann-h">' + sevPick("c:" + a, c.sev || "", true) + where + chip(same && answersTo(e.text, answersAt[a]).length && took ? "answered" : same ? "sent" : "draft") + '<span class="sp"></span><button type="button" class="chip" data-cdel title="delete">delete</button><button type="button" class="cx" data-close data-cclose aria-label="close this comment (Esc)" title="close (Esc): an empty comment is dropped, a written one is kept for when you reopen this line">×</button></div><textarea class="thr-in" data-ctext="' + esc(a) + '" placeholder="Comment on this line… (Esc closes, an empty comment is dropped)">' + esc(d) + '</textarea><div class="acts-row">' + x.offered.map(act).join("") + '<button type="button" class="chip" data-close data-cclose>Cancel</button><span class="dim cnote">' + (intent ? (intent === "review" ? "for the review" : "to discuss") + (took ? " · sent" : "") : "") + "</span></div></div>"
  }
  function diffHtml(f) {
    if (f.binary) return '<div class="notice">Binary file: not shown.</div>'
    var L = f.old || [], R = f.new || [], split = mode === "split", cols = split ? 4 : 3
    var h = '<table class="diff nb-code ' + (split ? "split" : "unified") + '">' + (split ? '<colgroup><col class="no"><col><col class="no"><col></colgroup>' : '<colgroup><col class="no"><col class="no"><col></colgroup>')
    // lines under a block comment carry a band, so the block reads as one selection after it is saved
    var band = {}
    shownAnchors().forEach(function (k) { var c = cmt(k); if (c.file === f.path && c.start) for (var n = c.start; n <= c.line; n++) band[c.side + n] = 1 })
    var inr = function (o, n) { return band["L" + o] || band["R" + n] ? " inrange" : "" }
    var noL = function (n) { return '<td class="no L" data-side="L" data-line="' + (n || "") + '">' + (n || "") + "</td>" }
    var noR = function (n) { return '<td class="no R" data-side="R" data-line="' + (n || "") + '">' + (n || "") + "</td>" }
    visibleRows(f).forEach(function (v) {
      if (typeof v === "object") { h += '<tr class="fold" data-fold="' + v.fold + "-" + v.end + '"><td colspan="' + cols + '">⋯ ' + (v.end - v.fold) + " unchanged line" + (v.end - v.fold === 1 ? "" : "s") + " · click to show</td></tr>"; return }
      var r = f.rows[v], k = r[0], o = r[1], n = r[2]
      var id = ' id="r-' + (n ? "R" + n : "L" + o) + '"'
      if (split) h += '<tr class="' + k + inr(o, n) + '"' + id + ">" + noL(o) + '<td class="code L">' + (o ? L[o - 1] || "" : "") + "</td>" + noR(n) + '<td class="code R">' + (n ? R[n - 1] || "" : "") + "</td></tr>"
      else {
        if (k === "c") h += '<tr class="c"' + id + ">" + noL(o) + noR(n) + '<td class="code">' + (R[n - 1] || "") + "</td></tr>"
        if (k === "d" || k === "m") h += '<tr class="ud"' + (k === "d" ? id : "") + ">" + noL(o) + noR(0) + '<td class="code">' + (L[o - 1] || "") + "</td></tr>"
        if (k === "a" || k === "m") h += '<tr class="ua"' + (k === "a" || k === "m" ? id : "") + ">" + noL(0) + noR(n) + '<td class="code">' + (R[n - 1] || "") + "</td></tr>"
      }
      h += noteRow(f, [o ? anchorOf(f.path, "L", o) : "", n ? anchorOf(f.path, "R", n) : ""].filter(Boolean), cols)
    })
    return h + "</table>"
  }
  // a file outside the diff, fetched from the head-sha worktree the live server serves
  var repoCache = {}
  function repoHtml(path) {
    // served live but with no head worktree: the cause is the gather, not the server
    if (LIVE && !B.code) return '<div class="notice">Files outside the diff need the head worktree, and this board has none: it was gathered with <code>--no-code</code>, its source names no <code>code:</code>, or it is a public build, which never carries one. For a review board, gather again without <code>--no-code</code> and name the worktree in the source (<code>code: &lt;name&gt;.code</code>).</div>'
    if (!LIVE) return '<div class="notice">Files outside the diff open when the board is served live (<code>bun Live.ts serve</code>), from the worktree of the head sha that <code>pr/Gather.ts</code> checked out. Opened from disk, only the changed files are here.</div>'
    var got = repoCache[path]
    if (got === undefined) {
      repoCache[path] = null
      var enc = path.split("/").map(encodeURIComponent).join("/")
      var raw = function () { return fetch(B.code + "/" + enc, { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.text() }).then(function (t) { var l = t.split("\n"); if (l[l.length - 1] === "") l.pop(); return l.map(esc) }) }
      // the highlighted copy Gather wrote, else the raw file from the worktree, escaped
      // its go-to-definition comes with it: the file's own index, written by Gather beside the highlighted tree
      if (X && B.xr && !X.occ[path]) fetch(B.xr + "/" + enc + ".json", { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json() }).then(function (x) {
        if (X.occ[path]) return
        var base = X.syms.length
        X.syms = X.syms.concat(x.syms)
        X.occ[path] = (x.occ[path] || []).map(function (o) { return [o[0], o[1], o[2], o[3] + base] })
      }).catch(function () {})
      ;(B.hl ? fetch(B.hl + "/" + enc + ".json", { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json() }).catch(raw) : raw()).then(function (t) { repoCache[path] = t; if (active === "repo:" + path) drawView() }, function (e) { repoCache[path] = { err: String(e.message || e) }; if (active === "repo:" + path) drawView() })
      return '<div class="notice">Loading ' + esc(path) + "…</div>"
    }
    if (got === null) return '<div class="notice">Loading ' + esc(path) + "…</div>"
    if (got.err) return '<div class="notice">Could not read ' + esc(path) + " from the worktree (" + esc(got.err) + ").</div>"
    var lines = got.slice(); if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop()
    var fake = { path: path, rows: lines.map(function (_, i) { return ["c", 0, i + 1] }), new: lines, old: [] }
    var h = '<table class="diff nb-code unified">' + '<colgroup><col class="no"><col style="width:0"><col></colgroup>'
    lines.forEach(function (l, i) { var n = i + 1; h += '<tr class="c" id="r-R' + n + '"><td class="no R" data-side="R" data-line="' + n + '">' + n + '</td><td></td><td class="code">' + l + "</td></tr>" + noteRow(fake, [anchorOf(path, "R", n)], 3) })
    return h + "</table>"
  }
  // markdown: the source (diff or file) and its rendered page side by side, as Zed's preview does
  var previewCache = {}
  function previewOf(path) {
    var f = byPath[path]
    if (f && f.preview) return f.preview.new != null ? f.preview.new : '<p class="dim">Deleted in this PR.</p>'
    if (!LIVE || !B.hl) return '<p class="dim">The preview of a file outside the diff needs the live server.</p>'
    var got = previewCache[path]
    if (got === undefined) {
      previewCache[path] = null
      fetch(B.hl + "/" + path.split("/").map(encodeURIComponent).join("/") + ".preview.html", { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.text() }).then(function (t) { previewCache[path] = t; drawView() }, function (e) { previewCache[path] = '<p class="dim">No preview (' + esc(e.message || e) + ").</p>"; drawView() })
    }
    return got || '<p class="dim">Loading the preview…</p>'
  }
  function withPreview(path, source) {
    if (!isMd(path) || mdMode === "source") return source
    var pv = '<article class="md-preview doc">' + previewOf(path) + "</article>"
    return mdMode === "preview" ? pv : '<div class="md-both"><div class="md-src">' + source + "</div>" + pv + "</div>"
  }
  function drawView() {
    $("#crumbs").innerHTML = crumbs(active)
    var v = $("#view"), keep = v.scrollTop, same = v.dataset.tab === active
    if (active === "plan") v.innerHTML = planView()
    else if (active === "overview") v.innerHTML = overview()
    else if (active.indexOf("file:") === 0) v.innerHTML = withPreview(active.slice(5), diffHtml(byPath[active.slice(5)]))
    else v.innerHTML = withPreview(active.slice(5), repoHtml(active.slice(5)))
    v.dataset.tab = active
    v.scrollTop = same ? keep : 0
    if (pendingLine && "repo:" + pendingLine.path === active) { var pr = document.getElementById("r-R" + pendingLine.line); if (pr) { var pl = pendingLine; pendingLine = null; pr.scrollIntoView({ block: "center" }); lightSpan("R", pl.line, pl.end) } }
    // each comment's box is a threads.js mount, which reads its keys, its ×, Cancel and Esc, and its intents
    $$("[data-cm]", v).forEach(function (m) { T.mount(m, m.dataset.cm) })
    $$("[data-rm]", v).forEach(function (m) { TR.mount(m, m.dataset.rm) })
    $$("textarea", v).forEach(grow)
    lockIntents()
    // every redraw of the view moves what is under the pins (a severity, a fold, a reply): they follow
    if (PN) PN.place()
    var p = active.slice(active.indexOf(":") + 1)
    $("#pos").textContent = FIXED.indexOf(active) >= 0 ? "" : p
  }
  // One send per text: once a comment or a reply has gone out, its two buttons lock until they edit it, so flipping
  // between them cannot fire a send each time.
  function lockIntents() {
    $$("#view .cbox [data-act]").forEach(function (b) { var box = b.closest(".cbox").querySelector("textarea"), c = cmt(b.closest("[data-c]").dataset.c); b.disabled = !!(c && c.entry && box && box.value.trim() === c.entry.text.trim()) })
    $$("#view [data-fintent]").forEach(function (b) { var id = b.closest("[data-f]").dataset.f, f = st.findings[id]; b.disabled = !!(f && f.note && (f.sentNote === f.note || taken("f:" + id, f.note))) })
  }
  function draw() { drawTabs(); drawSide(); drawView(); drawPanel(); setHash() }

  // ── go to definition: Ctrl+click (Cmd on a Mac) on a name in the new side, from the SCIP index Gather built ──
  var X = D.xref, xrefEl = null
  function closeXref() { if (xrefEl) { xrefEl.remove(); xrefEl = null } }
  function xrefAt(e) {
    var td = e.target.closest && e.target.closest("td.code"), tr = td && td.parentElement
    if (!X || !td || td.classList.contains("L") || tr.classList.contains("ud")) return null
    var no = tr.querySelector("td.no.R"), line = no && +no.dataset.line, path = active.slice(active.indexOf(":") + 1)
    var list = line && X.occ[path]; if (!list) return null
    var r = document.caretRangeFromPoint ? document.caretRangeFromPoint(e.clientX, e.clientY) : null
    if (!r && document.caretPositionFromPoint) { var cp = document.caretPositionFromPoint(e.clientX, e.clientY); if (cp) { r = document.createRange(); r.setStart(cp.offsetNode, cp.offset) } }
    if (!r || !td.contains(r.startContainer)) return null
    var pre = document.createRange(); pre.selectNodeContents(td); pre.setEnd(r.startContainer, r.startOffset)
    var col = pre.toString().length
    for (var i = 0; i < list.length; i++) { var o = list[i]; if (o[0] === line && o[1] <= col && col < o[2]) return { sym: X.syms[o[3]], line: line, path: path } }
    return null
  }
  function locLink(l) { return '<a href="#" data-xgo="' + esc(l[0]) + '" data-line="' + l[1] + '"><code>' + esc(l[0]) + ":" + l[1] + "</code></a>" }
  // the hover text the indexer gave: the declaration, then the doc comment, both as plain text
  function hoverHtml(s) { return (s.sig ? '<pre class="xsig">' + esc(s.sig) + "</pre>" : "") + (s.doc ? '<div class="xdoc">' + esc(s.doc) + "</div>" : "") }
  function showXref(hit, e) {
    closeXref(); closeHover()
    var s = hit.sym, h = '<div class="xh"><b><code>' + esc(s.name) + '</code></b><span class="sp"></span><button type="button" class="x" data-xclose title="Close (Esc)">×</button></div>'
    h += hoverHtml(s)
    h += '<div class="xs">Definition</div>' + (s.def ? '<div class="xl">' + locLink(s.def) + "</div>" : '<div class="xl dim">outside this repository</div>')
    h += '<div class="xs">References <span class="dim">' + (s.refs.length + (s.more || 0)) + "</span></div>" + (s.refs.length ? '<ul class="xl">' + s.refs.map(function (l) { return "<li>" + locLink(l) + "</li>" }).join("") + "</ul>" : '<div class="xl dim">none in this repository</div>') + (s.more ? '<div class="xl dim">and ' + s.more + " more</div>" : "")
    xrefEl = document.createElement("div"); xrefEl.className = "xref"; xrefEl.innerHTML = h; document.body.appendChild(xrefEl)
    var w = xrefEl.offsetWidth, ht = xrefEl.offsetHeight
    xrefEl.style.left = Math.max(8, Math.min(e.clientX, innerWidth - w - 8)) + "px"
    xrefEl.style.top = Math.max(8, e.clientY + 14 + ht > innerHeight ? e.clientY - ht - 8 : e.clientY + 14) + "px"
    // the definition and the references are one list they walk with the arrows: Enter opens, Escape closes
    var first = xrefEl.querySelector("[data-xgo]"); if (first) first.focus()
  }
  // Up and Down move between the links of whichever list has the focus, the references popup or the symbol search
  function walk(box, e) {
    var items = Array.prototype.slice.call(box.querySelectorAll("[data-xgo]")); if (!items.length) return false
    var i = items.indexOf(document.activeElement)
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); i = e.key === "ArrowDown" ? Math.min(items.length - 1, i + 1) : Math.max(0, i - 1); items[i].focus(); items[i].scrollIntoView({ block: "nearest" }); return true }
    if (e.key === "Enter" && i >= 0) { e.preventDefault(); items[i].click(); return true }
    return false
  }
  document.addEventListener("keydown", function (e) { if (xrefEl && xrefEl.contains(document.activeElement)) walk(xrefEl, e) })

  // ── hover: rest the pointer on a name for its declaration and doc comment, as an editor shows them ──
  var hoverEl = null, hoverTimer = 0, hoverKey = ""
  function closeHover() { clearTimeout(hoverTimer); hoverKey = ""; if (hoverEl) { hoverEl.remove(); hoverEl = null } }
  function showHover(hit, x, y) {
    closeHover()
    var s = hit.sym; if (!s.sig && !s.doc) return
    hoverEl = document.createElement("div"); hoverEl.className = "xref xhov"; hoverEl.setAttribute("role", "tooltip")
    hoverEl.innerHTML = hoverHtml(s) + '<div class="xs dim">Ctrl+click for the definition and references</div>'
    document.body.appendChild(hoverEl)
    var w = hoverEl.offsetWidth, ht = hoverEl.offsetHeight
    hoverEl.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + "px"
    hoverEl.style.top = Math.max(8, y - ht - 10 < 8 ? y + 18 : y - ht - 10) + "px"
  }
  if (X) $("#view").addEventListener("mousemove", function (e) {
    if (e.ctrlKey || e.metaKey || xrefEl) { closeHover(); return }
    var hit = xrefAt(e), key = hit ? hit.path + ":" + hit.line + ":" + hit.sym.name : ""
    if (key === hoverKey) return
    closeHover(); if (!hit) return
    hoverKey = key
    var x = e.clientX, y = e.clientY
    hoverTimer = setTimeout(function () { if (hoverKey === key) { showHover(hit, x, y); hoverKey = key } }, 350)
  })
  if (X) $("#view").addEventListener("mouseleave", closeHover)

  // ── symbol search: `s` opens a search over every symbol the index defines, Enter opens its definition ──
  // where the table came from: the repository's, or only the changed files' when the repository's is unreachable
  var symbols = null, searchEl = null, symbolsScope = "in the repository"
  function loadSymbols() {
    if (symbols) return Promise.resolve(symbols)
    // the changed files' own definitions answer when the repo's table is not reachable (opened from disk, no index folder)
    var local = function () { symbolsScope = "in the changed files"; var seen = {}; return X.syms.filter(function (s) { if (!s.def || s.name.indexOf("local ") === 0 || seen[s.name + s.def]) return false; return (seen[s.name + s.def] = true) }).map(function (s) { return [s.name, 0, s.def[0], s.def[1]] }) }
    var p = B.xr ? fetch(B.xr + "/.symbols", { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json() }).then(function (t) { return t.length ? t : local() }, local) : Promise.resolve(local())
    return p.then(function (t) { return (symbols = t) })
  }
  // a name that starts with what they typed ranks before one that only contains it, then the shorter name first
  function searchSymbols(table, q) {
    q = q.trim().toLowerCase(); if (!q) return table.slice(0, 50)
    var pre = [], mid = []
    for (var i = 0; i < table.length && pre.length < 50; i++) { var n = table[i][0].toLowerCase(), at = n.indexOf(q); if (at === 0) pre.push(table[i]); else if (at > 0 && mid.length < 50) mid.push(table[i]) }
    var by = function (a, b) { return a[0].length - b[0].length }
    return pre.sort(by).concat(mid.sort(by)).slice(0, 50)
  }
  function closeSearch() { if (searchEl) { searchEl.remove(); searchEl = null } }
  function openSearch() {
    closeSearch(); closeXref(); closeHover()
    searchEl = document.createElement("div"); searchEl.className = "xref xsearch"; searchEl.setAttribute("role", "dialog"); searchEl.setAttribute("aria-label", "Go to symbol")
    searchEl.innerHTML = '<input type="search" placeholder="Go to symbol in the repository…" aria-label="Symbol name"><div class="xs dim xcount">Loading the symbol table…</div><ul class="xl xres"></ul>'
    document.body.appendChild(searchEl)
    var input = searchEl.querySelector("input"), list = searchEl.querySelector(".xres"), count = searchEl.querySelector(".xcount")
    var render = function () {
      if (!symbols) return
      var hits = searchSymbols(symbols, input.value)
      count.textContent = symbols.length + " symbols " + symbolsScope + " at " + D.headSha.slice(0, 8) + (hits.length ? "" : ", none matches")
      list.innerHTML = hits.map(function (r) { return '<li><a href="#" data-xgo="' + esc(r[2]) + '" data-line="' + r[3] + '"><code>' + esc(r[0]) + '</code> <span class="dim">' + esc(r[2]) + ":" + r[3] + "</span></a></li>" }).join("")
    }
    input.addEventListener("input", render)
    searchEl.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSearch(); return }
      if (e.key === "Enter" && document.activeElement === input) { var a = list.querySelector("[data-xgo]"); if (a) { e.preventDefault(); a.click() }; return }
      if (e.key === "ArrowDown" && document.activeElement === input) { var f = list.querySelector("[data-xgo]"); if (f) { e.preventDefault(); f.focus() }; return }
      if (e.key === "ArrowUp" && list.querySelector("[data-xgo]") === document.activeElement) { e.preventDefault(); input.focus(); return }
      walk(list, e)
    })
    searchEl.addEventListener("click", function (e) { var g = e.target.closest("[data-xgo]"); if (g) { e.preventDefault(); closeSearch(); gotoLine(g.dataset.xgo, "R", +g.dataset.line) } })
    input.focus()
    loadSymbols().then(render)
  }
  document.addEventListener("mousedown", function (e) { if (searchEl && !searchEl.contains(e.target)) closeSearch() }, true)
  document.addEventListener("click", function (e) {
    if (xrefEl && xrefEl.contains(e.target)) {
      var g = e.target.closest("[data-xgo]"); if (g) { e.preventDefault(); closeXref(); gotoLine(g.dataset.xgo, "R", +g.dataset.line); return }
      if (e.target.closest("[data-xclose]")) closeXref()
      return
    }
    if (xrefEl) closeXref()
  }, true)
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && xrefEl) { closeXref(); e.stopPropagation() } }, true)
  if (X) $("#view").addEventListener("click", function (e) {
    if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return
    var hit = xrefAt(e); if (!hit) return
    e.preventDefault(); e.stopPropagation()
    if (hit.sym.def && !(hit.sym.def[0] === hit.path && hit.sym.def[1] === hit.line) && e.shiftKey) { gotoLine(hit.sym.def[0], "R", hit.sym.def[1]); return }
    showXref(hit, e)
  }, true)
  if (X) $("#view").addEventListener("mousemove", function (e) { var td = e.target.closest && e.target.closest("td.code"); if (td) td.classList.toggle("xhover", (e.ctrlKey || e.metaKey) && !!xrefAt(e)) })

  // ── interactions in the editor ──
  $("#view").addEventListener("click", function (e) {
    var cp = e.target.closest("button.copy")
    if (cp) { var pre = cp.parentElement.querySelector("pre"); navigator.clipboard.writeText(pre ? pre.innerText : "").then(function () { cp.textContent = "Copied"; setTimeout(function () { cp.textContent = "Copy" }, 1200) }, function () { toast("The browser blocked the clipboard") }); return }
    var nf = e.target.closest("[data-nfold]")
    if (nf) { var fk = nf.dataset.nfold; var dflt = nf.dataset.nfoldDefault === "1", want = !isFolded(fk, dflt)
      // a fold equal to the default is not stored, so a later default applies
      if (want === dflt) delete st.folded[fk]; else st.folded[fk] = want ? 1 : 0
      save(); drawView(); var again = document.querySelector('[data-nfold="' + cssEsc(fk) + '"]'); if (again) again.focus(); return }
    var fold = e.target.closest("[data-fold]")
    if (fold) { var ab = fold.dataset.fold.split("-"), path = active.slice(5), ex = expanded[path] = expanded[path] || {}; for (var i = +ab[0]; i < +ab[1]; i++) ex[i] = 1; drawView(); return }
    // a click on a line number is handled by the drag below (a click is a drag of one line)
    if (e.target.closest("td.no")) return
    // the author's note on a thread or a change request goes to me, to be written up as a reply
    var eo = e.target.closest("[data-edit-open]"); if (eo) { editingText[eo.dataset.editOpen] = true; drawView(); var et = $('[data-edit="' + cssEsc(eo.dataset.editOpen) + '"]'); if (et) { et.focus(); grow(et) } return }
    var ed = e.target.closest("[data-edit-done]"); if (ed) { delete editingText[ed.dataset.editDone]; drawView(); return }
    var er = e.target.closest("[data-edit-revert]"); if (er) { delete st.edits[er.dataset.editRevert]; delete editingText[er.dataset.editRevert]; save(); drawView(); return }
    var ao = e.target.closest("[data-areopen]"); if (ao) { var ok2 = ao.closest("[data-areply]").dataset.areply; TR.open(ok2); drawView(); var at = $('[data-atext="' + cssEsc(ok2) + '"]'); if (at) at.focus(); return }
    var ac = e.target.closest("[data-aclear]")
    if (ac) { var k = ac.dataset.aclear; st.clearedAnswers = st.clearedAnswers || {}; (answersAt[k] || []).forEach(function (x) { st.clearedAnswers[x.id] = 1 }); T.remove(k); save(); drawView(); drawPanel(); toast("Discussion cleared"); return }
    var gf = e.target.closest("[data-goto-f]"); if (gf) { e.preventDefault(); gotoFinding(gf.dataset.gotoF); return }
    var gfile = e.target.closest("[data-goto-file]"); if (gfile) { e.preventDefault(); gotoLine(gfile.dataset.gotoFile, "R", +gfile.dataset.line || 0); return }
    var fold = e.target.closest(".ann.dismissed .ann-h b"); if (fold) { fold.closest(".ann").classList.toggle("open"); return }
    var ann = e.target.closest("[data-f]")
    if (ann) {
      var id = ann.dataset.f, s = st.findings[id] = st.findings[id] || {}
      var r = e.target.closest("[data-react]")
      if (r) { s.react = s.react === r.dataset.react ? "" : r.dataset.react; tidy(id); save(); drawView(); drawPanel(); return }
      // clear: the discussion is over; its answers stay hidden and their note is emptied, their keep or dismiss stays
      if (e.target.closest("[data-fclear]")) { s.cleared = (s.cleared || []).concat((answersOf[id] || []).map(function (a) { return a.id })); s.past = []; s.note = ""; s.intent = ""; s.sentNote = ""; s.open = false; s.reopen = false; tidy(id); save(); drawView(); drawPanel(); toast("Discussion cleared"); return }
      if (e.target.closest("[data-reply]")) { var was = sentOf(id); if (was) { s.past = (s.past || []).concat([was]); s.note = ""; s.sentNote = ""; s.intent = "" } s.open = true; s.reopen = !was; save(); drawView(); var ta = $('[data-fnote="' + cssEsc(id) + '"]'); if (ta) ta.focus(); return }
    }
    var fb = e.target.closest("[data-fintent]")
    if (fb) {
      var fid = fb.closest("[data-f]").dataset.f, fs = st.findings[fid]
      if (!fs || !(fs.note || "").trim()) { toast("Write your reply first"); return }
      if (fb.disabled) return
      fs.intent = fb.dataset.fintent; fs.sentNote = fs.note; fs.reopen = false; save(); drawView()
      var ls2 = document.getElementById("liveSend")
      if (ls2 && !ls2.hidden && !ls2.disabled) ls2.click(); else copy()
      return
    }
    var cro = e.target.closest("[data-creopen]")
    if (cro) { var ck = cro.closest("[data-c]").dataset.c; T.open(ck); fresh[ck] = 1; drawView(); var t2 = $('[data-ctext="' + cssEsc(ck) + '"]'); if (t2) t2.focus(); return }
    var del = e.target.closest("[data-cdel]")
    if (del) { var c = del.closest("[data-c]").dataset.c; T.remove(c); delete fresh[c]; drawView(); drawSide(); drawPanel() }
  })
  // ── comments on a line or a block of lines: shared/editor.js reads the gestures (a click on a line number, a
  // drag over others of the same side, Shift+click to extend, Alt+click on a declaration); a pick opens the box here ──
  var gutter
  function pick(side, lo, hi) {
    var path = active.slice(active.indexOf(":") + 1), a = anchorOf(path, side, hi)
    // a parked comment comes back when its line is opened again
    if (st.threads[a] && !st.threads[a].entries.length) T.open(a)
    if (!st.threads[a]) {
      var quote = gutter.rows(side, lo, hi).map(function (row) { var code = $(side === "L" ? "td.code.L" : "td.code.R", row) || $("td.code", row); return code ? code.textContent : "" })
      T.meta(a, { file: path, side: side, line: hi, start: lo < hi ? lo : null, quote: quote.join("\n").trim().slice(0, 400) })
    }
    fresh[a] = 1
    drawView()
    var t = $('[data-ctext="' + cssEsc(a) + '"]'); if (t) t.focus()
  }
  // a file's lines on one side as plain text, for Alt+click's block heuristic
  function sideLines(path, side) {
    var f = byPath[path], html = f ? (side === "L" ? f.old : f.new) : repoCache[path]
    if (!html || !html.map) return []
    var d = document.createElement("div")
    return html.map(function (h) { d.innerHTML = h; return d.textContent })
  }
  var openPath = function () { return active.slice(active.indexOf(":") + 1) }
  gutter = ED.gutter($("#view"), { path: openPath, pick: pick, lines: function (side) { return sideLines(openPath(), side) }, status: function (t) { $("#pos").textContent = t } })

  function tidy(id) { var s = st.findings[id]; if (s && !s.react && !s.note && !s.sev && !(s.past && s.past.length)) delete st.findings[id] }
  $("#view").addEventListener("input", function (e) {
    var t = e.target
    if (t.dataset.ctext) {
      // threads.js keeps the words (its input listener runs first); the rest of the board follows them
      grow(t); drawSide(); drawPanelMine(); lockIntents()
    } else if (t.dataset.edit) {
      st.edits[t.dataset.edit] = t.value; grow(t); save()
    } else if (t.dataset.atext) {
      // threads.js keeps the note (its input listener runs first); the first keystroke dates it, for the export's order
      if (TR.meta(t.dataset.atext).first == null) TR.meta(t.dataset.atext, { first: Date.now() })
      grow(t)
    } else if (t.dataset.fnote) {
      var s = st.findings[t.dataset.fnote] = st.findings[t.dataset.fnote] || {}
      s.note = t.value; s.open = true; grow(t); save(); drawPanel(); lockIntents()
    }
  })
  // a comment started by mistake closes (pm#101): ×, Cancel or Esc. Written words are parked with the board's
  // state, so they survive a reload, and come back when the same line is opened again. A comment already sent is
  // never deleted: closing its reopened box keeps it as sent, and the unsent edit comes back on the next ✎.
  // The selection clears and focus returns to the line
  // threads.js has closed the box (×, Cancel or Esc): an empty comment is gone, other words are parked
  function closedComment(a) {
    delete fresh[a]
    drawView(); drawSide(); drawPanel()
    try { getSelection().removeAllRanges() } catch (e) {}
    var m = /#([LR])(\d+)$/.exec(a), no = m && $('#view td.no.' + m[1] + '[data-line="' + m[2] + '"]')
    if (no) { no.tabIndex = -1; no.focus() }
  }
  // a reply pressed on an empty note says so, as before
  $("#view").addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".reply-box [data-act]"), box = b && b.closest(".reply-box").querySelector("textarea")
    if (box && !box.value.trim()) toast("Write your note first")
  }, true)
  // an intent pressed on an empty box says so, as before
  $("#view").addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".cbox [data-act]"), box = b && b.closest(".cbox").querySelector("textarea")
    if (box && !box.value.trim()) toast("Write the comment first")
  }, true)
  // a box opened and left empty goes when the focus leaves the whole box: its severity, its buttons and its picker are inside it
  function inBox(a) { var box = document.querySelector('[data-c="' + cssEsc(a) + '"]'), f = document.activeElement; return !!(box && f && box.contains(f)) }
  $("#view").addEventListener("focusout", function (e) {
    var box = e.target.closest && e.target.closest("[data-c]"), a = box && box.dataset.c
    if (a && fresh[a]) setTimeout(function () {
      var t = st.threads[a]
      if (!(fresh[a] && t && !t.entries.length && !(t.draft || "").trim() && !inBox(a))) return
      delete fresh[a]; T.remove(a)
      // another box's open picker survives: only this box leaves the page until the next redraw
      if (document.querySelector(".sev-pop")) { var el = document.querySelector('[data-cm="' + cssEsc(a) + '"]') || document.querySelector('[data-c="' + cssEsc(a) + '"]'); if (el) el.remove() } else drawView()
    }, 150)
  })
  var cssEsc = function (s) { return window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&") }

  // a line in a file outside the diff: its rows exist only once the file has loaded, so drawView scrolls to it then
  var pendingLine = null
  // every row of a span lit, a link from a board naming lines a-b
  function lightSpan(side, line, end) {
    for (var n = line; n <= Math.max(line, end || line); n++) { var r = document.getElementById("r-" + side + n) || document.getElementById("r-R" + n); if (r) { r.classList.remove("flash"); void r.offsetWidth; r.classList.add("flash", "span") } }
  }
  function gotoLine(path, side, line, end) {
    if (!byPath[path]) { pendingLine = line ? { path: path, line: line, end: end || 0 } : null; navLine = line ? { id: "repo:" + path, line: line, end: end || 0 } : null; openTab("repo:" + path); return }
    if (active !== "file:" + path) { active = "file:" + path; if (!tabs.some(function (t) { return t.id === active })) tabs.push({ id: active }) }
    navLine = line ? { id: "file:" + path, line: line, end: end || 0 } : null
    if (line) { var f = byPath[path], idx = f.rows.findIndex(function (r) { return side === "L" ? r[1] === line : r[2] === line }), ex = expanded[path] = expanded[path] || {}; if (idx >= 0) for (var i = Math.max(0, idx - 4); i <= idx + 4; i++) ex[i] = 1 }
    draw()
    if (line) {
      var row = document.getElementById("r-" + side + line) || document.getElementById("r-R" + line)
      if (row) { row.scrollIntoView({ block: "center" }); lightSpan(side, line, end) }
    }
  }
  var fIndex = -1
  function gotoFinding(id) {
    var f = findings.find(function (x) { return x.id === id }); if (!f) return
    fIndex = findings.indexOf(f)
    gotoLine(f.file, f.side === "old" ? "L" : "R", f.line)
    var a = document.getElementById("ann-" + id); if (a) a.scrollIntoView({ block: "center" })
  }

  // ── the review panel ──
  function drawPanel() {
    var p = $("#panel"), h = ""
    if (B.stack) h += '<div class="sec-h">Stack <span class="n">' + (B.stack.at + 1) + "/" + B.stack.prs.length + '</span></div><div class="group">' + stackHtml(true) + "</div>"
    var done = reviewing() && submitted()
    if (done) {
      var Pp = B.publish || {}
      h += '<div class="sec-h" id="publish">Review submitted</div><div class="group pub"><p><span class="badge rv">✓ ' + esc(VERB[done.state] || done.state) + "</span> by " + esc(done.author) + " · " + esc(when(done.at)) + '</p><p><a href="' + esc(Pp.url) + '" target="_blank" rel="noopener">See it on GitHub ↗</a></p><p><b>What went out</b></p><ul class="mine-list">' + (Pp.threads || []).map(function (t) { return "<li><div class=\"loc\">" + esc(t.at) + "</div>" + esc(t.from) + "</li>" }).join("") + "</ul>" + (Pp.body ? '<div class="code"><button class="copy" type="button">Copy</button><pre>' + esc(summaryOf(Pp.body)) + "</pre></div>" : "") + '<p class="empty">This round is closed: its comments now live as the GitHub threads on their lines. Comments you write now are notes for the next round, once the PR moves.</p>'
      // kept since, and never posted: they can still go out, as a follow-up review they submit like the first
      var later = findings.filter(function (f) { return (st.findings[f.id] || {}).react === "agree" && !postedFinding(f.id) })
      if (later.length) h += '<p><b>Kept, not posted yet</b>: ' + later.map(function (f) { return esc(f.id) }).join(", ") + '</p><div class="acts-row"><button type="button" class="chip go" data-publish="prepare"' + (st.publishAsk ? " disabled" : "") + ">" + (st.publishAsk ? "✓ sent, preparing…" : "Prepare a follow-up review") + "</button></div>"
      h += "</div>"
    }
    if (reviewing() && !done) {
      var lean = B.verdict && B.verdict.lean
      h += '<div class="sec-h">Your verdict</div><div class="group"><div class="verdict">' + VERDICTS.map(function (v) { return '<button type="button" class="opt' + (st.verdict.pick === v[0] ? " on" : "") + '" data-verdict="' + v[0] + '">' + v[1] + (lean === v[0] ? '<span class="lean">★ Claude leans</span>' : "") + "</button>" }).join("") + "</div>" + (B.verdict ? '<p class="why">' + B.verdict.why + "</p>" : "") + bodyHtml(posted() ? summaryOf((B.publish || {}).body) : summaryOf(st.verdict.note)) + '<textarea id="vnote" placeholder="The review\'s summary comment, in your words…">' + esc(st.verdict.note) + "</textarea>" + (B.body ? '<div class="proposal"><div class="ann-h"><span class="badge rev">proposal</span><span class="who">Claude, from your note' + (B.body.from ? " \u201c" + esc(B.body.from) + "\u201d" : "") + '</span></div><div class="ptext">' + esc(summaryOf(B.body.text)) + '</div><div class="acts-row"><button type="button" class="chip go" data-usebody' + (bareOf(st.verdict.note) === bareOf(B.body.text) ? " disabled" : "") + ">" + (bareOf(st.verdict.note) === bareOf(B.body.text) ? "✓ in use" : "Use this") + '</button><span class="dim cnote">it replaces your text above; edit it freely after</span></div></div>' : "") + "</div>"
      var kept = findings.filter(function (f) { return (st.findings[f.id] || {}).react === "agree" })
      h += '<div class="sec-h">Pending review <span class="n">' + (pending.length + kept.length) + '</span></div><div class="group">' + (kept.length ? '<ul class="mine-list">' + kept.map(function (f) { return '<li data-goto-f="' + esc(f.id) + '"><div class="loc">' + esc(f.file.split("/").pop()) + ":" + f.line + " · finding " + f.id + "</div>" + f.title + "</li>" }).join("") + "</ul>" : "") + (pending.length ? '<ul class="mine-list">' + pending.map(function (r) { return '<li data-goto-r="' + esc(r.id) + '"><div class="loc">' + esc(r.file.split("/").pop()) + ":" + (r.start ? r.start + "–" : "") + r.line + (r.side === "old" ? " (old)" : "") + "</div>" + esc(r.text.length > 140 ? r.text.slice(0, 140) + "…" : r.text) + "</li>" }).join("") + "</ul>" : (kept.length ? "" : '<p class="empty">Nothing yet. Keep a finding, or press <b>＋ Add to review</b> on a comment.</p>')) + '<div class="acts-row"><button type="button" class="chip" data-edit-all>' + (editAll ? "✓ done editing" : "✎ Edit all comments") + '</button></div>' + (B.local ? '<p class="empty">Held here; it reaches the session through Send.</p></div>' : '<p class="empty">Held here until you publish it; nothing is on the forge.</p></div>')
      h += publishHtml()
    }
    if (reviewing()) {
      h += '<div class="sec-h">Findings <span class="n">' + findings.length + '</span></div><div class="group"><ul class="flist">' + (findings.length ? findings.map(function (f) { var s = st.findings[f.id] || {}; return '<li><button type="button" class="fitem' + (s.react === "dismiss" ? " dismissed" : "") + '" data-goto-f="' + esc(f.id) + '"><span class="badge ' + sevOf(f.id, f.severity) + '">' + sevOf(f.id, f.severity) + '</span><span class="t">' + f.title + '</span><span class="loc">' + esc(f.file) + ":" + f.line + " · " + f.status + "</span>" + (s.react || s.note ? '<span class="state">' + (s.react === "agree" ? "✓ kept" : s.react === "dismiss" ? "✕ dismissed" : "") + (s.note ? (s.react ? " · " : "") + "replied" : "") + "</span>" : "") + "</button></li>" }).join("") : '<li class="empty">No findings.</li>') + "</ul></div>"
      var cs = B.claims || [], bad = cs.filter(function (c) { return c.verdict !== "confirmed" }).length
      if (cs.length) h += '<div class="sec-h">Claims <span class="n">' + (cs.length - bad) + "/" + cs.length + ' confirmed</span></div><div class="group"><a href="#" data-goto-tab="overview" class="empty">' + (bad ? bad + " not confirmed: read them on the Overview" : "All confirmed: details on the Overview") + "</a></div>"
    }
    if (!reviewing()) { var ta = toAddress(), fb = failing().length; h += '<div class="sec-h">To address <span class="n">' + ta.length + '</span></div><div class="group"><a href="#" data-goto-tab="overview" class="empty">' + (ta.length || fb ? ta.length + " open (change requests and threads)" + (fb ? ", " + fb + " failing check" + (fb === 1 ? "" : "s") : "") + ": answer them on the Overview" : "Nothing waiting on you") + "</a></div>" }
    // failures first: they are what needs a look
    var rank = function (c) { return /FAILURE|ERROR|TIMED_OUT|CANCELLED/.test(c.conclusion) ? 0 : c.conclusion === "SUCCESS" ? 2 : 1 }
    if (!B.local) h += '<div class="sec-h" id="checks">Checks <span class="n">' + D.checks.length + '</span></div><div class="group"><ul class="checks">' + D.checks.slice().sort(function (a, b) { return rank(a) - rank(b) }).map(function (c) {
      var k = c.conclusion === "SUCCESS" ? ["ok", "✓"] : /FAILURE|ERROR|TIMED_OUT|CANCELLED/.test(c.conclusion) ? ["bad", "✕"] : /SKIPPED|NEUTRAL/.test(c.conclusion) ? ["skip", "–"] : ["warn", "●"]
      return '<li title="' + esc(c.name + " · " + (c.conclusion || c.status)) + '"><span class="ico ' + k[0] + '">' + k[1] + "</span>" + (c.url ? '<a href="' + esc(c.url) + '" target="_blank" rel="noopener">' + esc(c.name) + "</a>" : "<span>" + esc(c.name) + "</span>") + '<span class="wf">' + esc(c.workflow) + "</span></li>"
    }).join("") + "</ul></div>"
    h += '<div class="sec-h">Your comments <span class="n" id="mineN"></span></div><div class="group"><ul class="mine-list" id="mine"></ul></div>'
    h += '<div class="sec-h">Anything else</div><div class="group"><textarea id="other" placeholder="General comments on the PR or this board…">' + esc(st.other) + "</textarea></div>"
    var keep = p.scrollTop; p.innerHTML = h; p.scrollTop = keep
    $$("textarea", p).forEach(grow)
    drawPanelMine()
  }
  // The forge step, in two presses: Prepare sends what they kept and their summary, Claude answers with the exact
  // plan (board-publish, status planned); Post sends their go, and the board then shows the review on GitHub.
  // the summary they paste when they submit: the disclosure, then their own text, the same one Publish.ts writes to its body file
  var DISCLOSURE = B.disclosure || ""
  // the text to paste, in every state: the disclosure once at the top, in scope or when the text went out with it (#438, disclosure.js)
  var DTEXT = B.disclosureText || DISCLOSURE
  // outside the scope only a body that went out with the disclosure (posted with --disclosure) keeps it; a proposal never does
  var CARRIED = !!((B.publish || {}).body && disclosureSplit(B.publish.body, DTEXT).had)
  function summaryOf(text) { return pasteText(text, DTEXT, !!DISCLOSURE || CARRIED) }
  function bareOf(text) { return stripDisclosure(text, DTEXT) }
  var VERB = { APPROVED: "Approved", CHANGES_REQUESTED: "Changes requested", COMMENTED: "Commented", DISMISSED: "Dismissed" }
  // the review they submitted on GitHub after this board posted it: once there, this round of the review is closed
  function submitted() {
    var P = B.publish || {}; if (!posted()) return null
    var subs = (B.reviews || []).filter(function (r) { return P.postedAt ? r.at >= P.postedAt : true })
    return subs.length ? subs[subs.length - 1] : null
  }
  // a comment or finding that went out is shown once, as the GitHub thread, never again as the board's own card
  // posted means on GitHub now, read from the gathered data: a pending review they deleted there is no longer posted here
  function onForge() { var P = B.publish || {}, mine = (D.conversation || {}).mine; return !mine || !P.url || mine.some(function (r) { return r.url === P.url }) }
  function deleted() { var P = B.publish || {}; return P.status === "posted" && !onForge() }
  function posted() { var P = B.publish || {}; return P.status === "posted" && onForge() }
  function postedFinding(id) { return posted() && ((B.publish || {}).threads || []).some(function (t) { return t.from === "finding " + id }) }
  function bodyHtml(text) {
    return '<p><b>Review body</b>, to paste when you submit</p><div class="code vbody"' + (text ? "" : " hidden") + '><button class="copy" type="button">Copy</button><pre>' + esc(text) + '</pre></div><p class="empty vbody-none"' + (text ? " hidden" : "") + ">No summary yet: write it below.</p>"
  }
  function publishHtml() {
    // a local board has no forge to post to: its comments reach the session through Send, as on every board
    if (B.local) return '<div class="sec-h" id="publish">Publish</div><div class="group pub"><p class="empty">This board was gathered from local git: there is no forge PR to publish to. Your comments and picks reach the session through Send.</p></div>'

    var P = B.publish || {}, h = '<div class="sec-h" id="publish">Publish</div><div class="group pub">'
    if (deleted()) h += '<p class="empty"><b>The pending review was deleted on GitHub</b>; nothing of it is on the PR. Prepare again to post a new one.</p>'
    if (posted()) return h + '<p><span class="badge rv">✓ pending review on GitHub</span></p><p><a href="' + esc(P.url) + '" target="_blank" rel="noopener">Open it on GitHub ↗</a>, paste the summary, choose the verdict, submit. ' + esc(String(P.comments || "")) + ' comments are in it.</p>' + '<p class="empty">The body to paste is under Your verdict.</p>' + '<p class="empty">Submitting is yours; nothing is visible to ' + esc(D.author || "the author") + ' until you do.</p></div>'
    var kept = findings.filter(function (f) { return (st.findings[f.id] || {}).react === "agree" }).length
    h += '<p class="empty">' + kept + " kept finding" + (kept === 1 ? "" : "s") + " + " + pending.length + " review comment" + (pending.length === 1 ? "" : "s") + (st.verdict.pick ? ", verdict <b>" + esc(st.verdict.pick) + "</b>" : ", no verdict yet") + ".</p>"
    var note = (st.verdict.note || "").trim()
    if (P.status === "planned") {
      h += '<p><b>What would be posted</b></p><ul class="mine-list">' + (P.threads || []).map(function (t) { return "<li><div class=\"loc\">" + esc(t.at) + "</div>" + esc(t.from) + "</li>" }).join("") + "</ul>"
      if ((P.refused || []).length) h += '<p class="empty">Cannot be anchored: ' + P.refused.map(function (r) { return esc(r.id + " (" + r.why + ")") }).join(", ") + "</p>"
      h += '<div class="acts-row"><button type="button" class="chip go" data-publish="prepare"' + (st.publishAsk ? " disabled" : "") + ">" + (st.publishAsk ? "✓ sent, preparing…" : "Prepare again") + "</button></div>"
    } else {
      h += '<div class="acts-row"><button type="button" class="chip go" data-publish="prepare"' + (st.publishAsk ? " disabled" : "") + ">" + (st.publishAsk ? "✓ sent, preparing…" : "Prepare the pending review") + "</button></div>"
    }
    h += '<p class="empty">The review body to copy is under Your verdict, above your summary.</p>'
    if (st.verdict.pick) h += '<p class="empty">At submit, choose <b>' + esc((VERDICTS.filter(function (v) { return v[0] === st.verdict.pick })[0] || [, st.verdict.pick])[1]) + "</b>.</p>"
    return h + '<p class="empty">Prepare runs a final pass, drafts the summary if yours is empty, and creates the pending review on GitHub. Nobody sees it until you submit it there.</p></div>'
  }
  function drawPanelMine() {
    var list = shownAnchors().filter(function (a) { return cmt(a).text.trim() })
    var ul = $("#mine"); if (!ul) return
    $("#mineN").textContent = list.length
    ul.innerHTML = list.length ? list.map(function (a) { var c = cmt(a); return '<li data-goto-c="' + esc(a) + '"><div class="loc">' + esc(c.file.split("/").pop()) + ":" + c.line + (c.side === "L" ? " (old)" : "") + (carried(a, c) ? " · ✓ sent" : "") + "</div>" + esc(c.text.length > 140 ? c.text.slice(0, 140) + "…" : c.text) + "</li>" }).join("") : '<li class="empty">Click a line number to comment on it.</li>'
  }
  $("#panel").addEventListener("click", function (e) {
    var cp = e.target.closest("button.copy")
    if (cp) { var pre = cp.parentElement.querySelector("pre"); navigator.clipboard.writeText(pre ? pre.innerText : "").then(function () { cp.textContent = "Copied"; setTimeout(function () { cp.textContent = "Copy" }, 1200) }); return }
    var pb = e.target.closest("[data-publish]")
    if (pb && !pb.disabled) {
      if (pb.dataset.publish === "prepare") { st.publishAsk = new Date().toISOString(); st.postAsk = "" } else st.postAsk = new Date().toISOString()
      save(); drawPanel()
      var lsp = document.getElementById("liveSend")
      if (lsp && !lsp.hidden && !lsp.disabled) lsp.click(); else copy()
      return
    }
    if (e.target.closest("[data-edit-all]")) { editAll = !editAll; drawView(); drawPanel(); return }
    if (e.target.closest("[data-usebody]") && B.body) { st.verdict.note = bareOf(B.body.text); save(); drawPanel(); return }
    var v = e.target.closest("[data-verdict]"); if (v) { st.verdict.pick = st.verdict.pick === v.dataset.verdict ? "" : v.dataset.verdict; save(); drawPanel(); return }
    var f = e.target.closest("[data-goto-f]"); if (f) { gotoFinding(f.dataset.gotoF); return }
    var gr = e.target.closest("[data-goto-r]"); if (gr) { var r = pending.find(function (x) { return x.id === gr.dataset.gotoR }); if (r) { gotoLine(r.file, r.side === "old" ? "L" : "R", r.line); var el = document.getElementById("rv-" + r.id); if (el) el.scrollIntoView({ block: "center" }) } return }
    var c = e.target.closest("[data-goto-c]"); if (c) { var x = cmt(c.dataset.gotoC); if (x) gotoLine(x.file, x.side, x.line); return }
    var g = e.target.closest("[data-goto-file]"); if (g) { e.preventDefault(); gotoLine(g.dataset.gotoFile, "R", +g.dataset.line || 0); return }
    var tb = e.target.closest("[data-goto-tab]"); if (tb) { e.preventDefault(); active = tb.dataset.gotoTab; draw() }
  })
  $("#panel").addEventListener("input", function (e) {
    if (e.target.id === "vnote") { st.verdict.note = e.target.value; grow(e.target); save(); var vb = !posted() && $("#panel .code.vbody"), vt = summaryOf(st.verdict.note); if (vb) { vb.querySelector("pre").textContent = vt; vb.hidden = !vt; var vn = $("#panel .vbody-none"); if (vn) vn.hidden = !!vt } }
    if (e.target.id === "other") { st.other = e.target.value; grow(e.target); save() }
  })
  // the title opens the Overview and goes back to its very top, the tree too (pm#97); the hash follows the tab, as
  // every tab change here does; a reader who asked for less motion gets a jump
  $$(".bar [data-goto-tab]").forEach(function (a) { a.addEventListener("click", function (e) {
    e.preventDefault(); active = a.dataset.gotoTab; draw()
    if (!a.classList.contains("name")) return
    var behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
    ;[$("#view"), $("#side")].forEach(function (el) { if (el && el.scrollTo) el.scrollTo({ top: 0, behavior: behavior }) })
  }) })
  $$(".bar [data-goto]").forEach(function (a) { a.addEventListener("click", function (e) { e.preventDefault(); var el = document.getElementById(a.dataset.goto); if (el) el.scrollIntoView({ block: "start" }) }) })

  // ── the right panel folds away; the choice is kept per board in this browser ──
  var tgl = $("#panelToggle")
  // the bar's Prepare: open the panel on the Publish group and send the prepare, once
  function goPublish() {
    var pp = document.querySelector('#panel [data-publish="prepare"]')
    if (pp && !pp.disabled && !posted() && !submitted()) pp.click()
    setPanel(true); var g = document.getElementById("publish"); if (g) { g.scrollIntoView({ block: "start", behavior: "smooth" }); g.classList.add("flash"); setTimeout(function () { g.classList.remove("flash") }, 1200) } }
  var pg = document.getElementById("publishGo"); if (pg) pg.addEventListener("click", goPublish)
  function setPanel(on) {
    document.body.classList.toggle("panel-off", !on)
    tgl.setAttribute("aria-expanded", String(on)); tgl.textContent = on ? "panel ▸" : "◂ panel"
    if (!E) try { localStorage.setItem(KEY + ":panel", on ? "1" : "0") } catch (e) {}
  }
  try { if (localStorage.getItem(KEY + ":panel") === "0") setPanel(false) } catch (e) {}
  tgl.addEventListener("click", function () { setPanel(document.body.classList.contains("panel-off")) })

  // ── keys ──
  addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === "Enter" && !document.getElementById("liveSend")) { e.preventDefault(); copy(); return }
    // the references popup and the symbol search own the keyboard while they hold the focus
    if ((e.target.closest && e.target.closest("textarea,input,select,.xref,.sev-pop")) || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === "n" || e.key === "p") { if (!findings.length) return; fIndex = (fIndex + (e.key === "n" ? 1 : -1) + findings.length) % findings.length; gotoFinding(findings[fIndex].id) }
    else if (e.key === "]" || e.key === "[") { var walk = files.filter(function (f) { return !kindFilter || kindOf(f) === kindFilter }); if (!walk.length) return; var i = walk.findIndex(function (f) { return "file:" + f.path === active }); i = (i + (e.key === "]" ? 1 : -1) + walk.length) % walk.length; if (i < 0) i = 0; openTab("file:" + walk[i].path) }
    else if (e.key === "f" || e.key === "t") setSide(e.key === "f" ? "files" : "repo")
    else if (e.key === "o") { active = "overview"; draw() }
    else if (e.key === "s" && X) { e.preventDefault(); openSearch() }
    else if (e.key === "r") setPanel(document.body.classList.contains("panel-off"))
    else if (e.key === "b" && batchTpl) { e.preventDefault(); toggleBatch() }
    else if (e.key === "P" && reviewing() && !B.local) goPublish()
  })

  // search (pm#107): Ctrl+F or / in the open diff, Ctrl+Shift+F across the changed files, Ctrl+P a file by name.
  // A changed file's lines are highlighted HTML (Gather), so the search reads their text, never their tags or
  // entities; each file is converted once
  var searchText = {}
  function textOf(f) { if (!searchText[f.path]) searchText[f.path] = sideLines(f.path, "R"); return searchText[f.path] }
  ED.search({
    root: $(".ide"),
    view: function () { return $("#view") },
    files: function () { return files.map(function (f) { return { path: f.path, lines: textOf(f), human: "", threads: [] } }) },
    open: function (p, line) { gotoLine(p, "R", line || 0) },
    // the rest of the repository: its names from the board's own tree, its contents from the live server's git grep
    repo: {
      paths: D.tree,
      grep: LIVE && B.code ? function (q, o) {
        return fetch("/live/grep?f=" + encodeURIComponent(location.pathname.split("/").pop()) + "&q=" + encodeURIComponent(q) + (o.matchCase ? "&case=1" : "") + (o.word ? "&word=1" : ""), { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json() })
      } : null,
      offline: LIVE ? "this board has no head worktree, so repo-wide content search is off; only the changed files are searched" : "repo-wide content search needs the live board (bun Live.ts serve); only the changed files are searched here",
    },
  })

  // ── the address says where you are, so a reload or a shared link lands there ──
  // each place they go (a tab, a file, a line they jumped to) is a history entry, so Back and Forward walk the board;
  // the first one replaces the entry the page opened on, and a redraw in the same place pushes nothing
  var navLine = null, hashReady = false
  function setHash() {
    var p = active.slice(5), h = active === FIXED[0] ? "" : active === "plan" ? "#plan" : active === "overview" ? "#overview" : "#" + (active.indexOf("file:") === 0 ? "f=" : "r=") + encodeURIComponent(p) + (navLine && navLine.id === active ? ":" + navLine.line + (navLine.end > navLine.line ? "-" + navLine.end : "") : "")
    if (location.hash === h) { hashReady = true; return }
    history[hashReady ? "pushState" : "replaceState"](null, "", h || location.pathname + location.search)
    hashReady = true
  }
  // #f=path or #f=path:line (a changed file), #r=path:line (any file of the repo): a line opens the file on it
  var hashLine = 0, hashEnd = 0
  function fromHash() {
    if (!location.hash || location.hash === "#") { active = FIXED[0]; navLine = null; return }
    if ((location.hash === "#plan" || location.hash === "#overview") && FIXED.indexOf(location.hash.slice(1)) >= 0) { active = location.hash.slice(1); navLine = null; return }
    var m = /^#([fr])=(.+?)(?::(\d+)(?:-(\d+))?)?$/.exec(location.hash); if (!m) return
    var p = decodeURIComponent(m[2]); var id = (m[1] === "f" && byPath[p] ? "file:" : "repo:") + p
    if (!tabs.some(function (t) { return t.id === id })) tabs.push({ id: id })
    // a line of a repo file is kept too: the file loads later, and the line is shown once it has (pendingLine)
    active = id; hashLine = m[3] ? Number(m[3]) : 0; hashEnd = m[4] ? Number(m[4]) : 0
    // the span's end travels too, or the first draw writes #…:a and the walk to the lines pushes #…:a-b (#247)
    navLine = hashLine ? { id: id, line: hashLine, end: hashEnd } : null
  }
  function toHashLine() { if (!hashLine) return false; var l = hashLine, e = hashEnd; hashLine = 0; hashEnd = 0; gotoLine(active.slice(5), "R", l, e); return true }
  // a link to another file of this board (#f=… or #r=…) opens it without a reload
  addEventListener("hashchange", function () { var was = active; fromHash(); if (!toHashLine() && active !== was) draw() })

  // ── export: only what the reader did ──
  function loc(c) { return "`" + c.file + ":" + (c.start ? c.start + "-" : "") + c.line + "`" + (c.side === "L" ? " (old side)" : "") }
  window.brainstormAnswers = function (all) {
    var out = [], lines
    // a submitted round's verdict is on GitHub already: sending it again would ask for nothing
    if (!submitted() && (st.verdict.pick || st.verdict.note.trim())) out.push("## Verdict", "", "- " + (st.verdict.pick ? "**" + VERDICTS.find(function (v) { return v[0] === st.verdict.pick })[1] + "**" : "no pick") + (st.verdict.note.trim() ? ": " + st.verdict.note.trim() : ""), "")
    // what leaves is what threads.js says leaves: a written comment, or a sent one changed since
    var leaving = {}
    T.items().forEach(function (it) { var m = /^t:(.*):(?:draft|e[^:]*)$/.exec(it.key), c = m && cmt(m[1]); if (c) leaving[m[1]] = { file: c.file, side: c.side, line: c.line, start: c.start, quote: c.quote, sev: c.sev, text: it.text, intent: c.entry ? c.entry.intent : "" } })
    var cline = function (a) { var c = leaving[a]; return "- " + loc(c) + (c.sev ? " [" + c.sev + "]" : "") + (c.quote ? " on `" + c.quote.split("\n")[0].trim().replace(/`/g, "'") + "`" + (c.start ? " (" + (c.line - c.start + 1) + " lines)" : "") : "") + ": " + c.text.trim() }
    var live = Object.keys(leaving).sort()
    var by = function (want) { return live.filter(function (a) { return (leaving[a].intent || "") === want }).map(cline) }
    if (by("review").length) out.push("## Write these up as review comments", "", "My notes, not final wording: write each one properly, or rework the comment already on those lines.", "", by("review").join("\n"), "")
    if (by("discuss").length) out.push("## Discuss with me before the review", "", by("discuss").join("\n"), "")
    lines = by("")
    if (lines.length) out.push("## Line comments", "", lines.join("\n"), "")
    var fline = function (f) { var s = st.findings[f.id], n = (s.note || "").trim(), sent = n && taken("f:" + f.id, s.note); return "- " + f.id + " (" + sevOf(f.id, f.severity) + ", `" + f.file + ":" + f.line + "`) " + text(f.title) + ": " + (s.react === "agree" ? "keep" : s.react === "dismiss" ? "dismiss" : "reply") + (n && !sent ? ". " + n : "") }
    var fr = function (want) { return findings.filter(function (f) { var s = st.findings[f.id]; return s && (s.note || "").trim() && !taken("f:" + f.id, s.note) && (s.intent || "") === want }) }
    if (fr("review").length) out.push("## Improve these findings with my point", "", "Fold each into the finding itself (no new comment on the same lines).", "", fr("review").map(fline).join("\n"), "")
    if (fr("discuss").length) out.push("## Discuss these findings with me", "", fr("discuss").map(fline).join("\n"), "")
    // their notes on the review comments I wrote: rework one, or talk it over first
    var rline = function (r) { var n = st.findings[r.id].note.trim(); return "- " + r.id + " (`" + r.file + ":" + (r.start ? r.start + "-" : "") + r.line + "`) " + text(r.text.split("\n")[0]).slice(0, 90) + ": " + n }
    var rr = function (want) { return pending.filter(function (r) { var s = st.findings[r.id]; return s && (s.note || "").trim() && !taken("f:" + r.id, s.note) && (s.intent || "") === want }) }
    if (rr("review").length) out.push("## Rework these review comments with my point", "", "Rewrite the comment itself (board-review), keeping its lines.", "", rr("review").map(rline).join("\n"), "")
    if (rr("discuss").length) out.push("## Discuss these review comments with me", "", rr("discuss").map(rline).join("\n"), "")
    var sevs = sevChanges()
    if (sevs.length) out.push("## Severity I set", "", "Use these levels for the comments, mine or yours.", "", sevs.map(function (x) { return "- " + x.id + " (`" + x.at + "`): " + x.sev + (x.was ? ", was " + x.was : "") }).join("\n"), "")
    lines = findings.filter(function (f) { var s = st.findings[f.id]; if (!s) return false; var n = (s.note || "").trim(); return !!s.react || (n && !s.intent && !taken("f:" + f.id, s.note)) }).map(function (f) { var s = st.findings[f.id]; return s.intent ? fline(f).replace(/^(.*?: (?:keep|dismiss|reply))\..*$/, "$1") : fline(f) })
    if (lines.length) out.push("## On Claude's findings", "", lines.join("\n"), "")
    if (st.publishAsk && !taken("pub", st.publishAsk)) out.push("## Prepare the pending review", "", "Go, all of it now: final pass over every comment, draft the summary body if mine is empty, then create the pending review on GitHub with this plan and read it back.", "", "```json", JSON.stringify({ keep: findings.filter(function (f) { return (st.findings[f.id] || {}).react === "agree" && !postedFinding(f.id) }).map(function (f) { return f.id }), verdict: st.verdict.pick || null, body: st.verdict.note }), "```", "")
    if (st.postAsk && !taken("post", st.postAsk)) out.push("## Post the pending review now", "", "Go: post the planned review as a pending review on GitHub, with exactly this plan.", "", "```json", JSON.stringify({ keep: findings.filter(function (f) { return (st.findings[f.id] || {}).react === "agree" && !postedFinding(f.id) }).map(function (f) { return f.id }), verdict: st.verdict.pick || null, body: st.verdict.note }), "```", "")
    var eds = Object.keys(st.edits).filter(function (k) { return !taken("e:" + k, st.edits[k]) })
    if (eds.length) out.push("## Use my wording for these comments", "", "Post each exactly as written below: no rewrite, typos and obvious errors only.", "", eds.map(function (k) { return "### " + k + "\n\n```text\n" + st.edits[k] + "\n```" }).join("\n\n"), "")
    // what leaves is what threads.js says leaves, one line per item: a pressed note, or one changed since
    var rleave = {}
    TR.items().forEach(function (it) { var m = /^t:(.*):(draft|e[^:]*)$/.exec(it.key); if (m && (!rleave[m[1]] || m[2] === "draft")) rleave[m[1]] = it.text })
    var firstOf = function (k) { var m = (st.replyThreads[k] || {}).meta || {}; return m.first == null ? Infinity : m.first }
    var asks = Object.keys(rleave).sort(function (a, b) { return firstOf(a) - firstOf(b) })
    if (asks.length) out.push("## Draft my replies", "", "My notes as the author: write each reply properly (board-replies), for me to post.", "", asks.map(function (k) { return "- " + (k.indexOf("t:") === 0 ? "thread `" + k.slice(2) + "`" : "change request by " + k.split(":")[1]) + ": " + rleave[k].trim() }).join("\n"), "")
    if (st.other.trim()) out.push("## Anything else", "", st.other.trim(), "")
    // the comments pinned on the page around the code (#232), in the brainstorm's own lines
    var pinned = PN ? PN.exportLines(all) : { lines: [], skipped: 0 }
    if (pinned.lines.length) out.push(pinned.lines.join("\n").replace(/^\n/, ""), "")
    if (pinned.skipped && (out.length || pinned.lines.length)) out.push("- Already received, not repeated: " + pinned.skipped + " (shift-click copy my answers for everything)", "")
    return ["# Review answers on " + (B.local ? "branch " + D.head : "PR #" + D.number) + ": " + D.title, ""].concat(out).join("\n").trim() + "\n"
  }
  // a severity they picked on a finding or a review comment, not yet received
  function sevChanges() {
    return findings.map(function (f) { return { id: f.id, at: f.file + ":" + f.line, base: f.severity } }).concat(pending.map(function (r) { return { id: r.id, at: r.file + ":" + (r.start ? r.start + "-" : "") + r.line, base: r.severity || "" } }))
      .filter(function (x) { var s = st.findings[x.id]; return s && s.sev && s.sev !== x.base && !taken("s:" + x.id, s.sev) })
      .map(function (x) { return { id: x.id, at: x.at, sev: st.findings[x.id].sev, was: x.base } })
  }
  window.brainstormItems = function () {
    var out = []
    sevChanges().forEach(function (x) { out.push({ key: "s:" + x.id, text: x.sev }) })
    T.items().forEach(function (it) { out.push(it) })
    Object.keys(st.findings).forEach(function (id) { var n = st.findings[id].note; if (n && n.trim() && !taken("f:" + id, n)) out.push({ key: "f:" + id, text: n }) })
    if (!submitted() && st.verdict.note.trim() && !taken("v", st.verdict.note)) out.push({ key: "v", text: st.verdict.note })
    Object.keys(st.edits).forEach(function (k) { if (!taken("e:" + k, st.edits[k])) out.push({ key: "e:" + k, text: st.edits[k] }) })
    TR.items().forEach(function (it) { out.push(it) })
    if (st.other.trim()) out.push({ key: "o", text: st.other })
    if (st.publishAsk && !taken("pub", st.publishAsk)) out.push({ key: "pub", text: st.publishAsk })
    if (st.postAsk && !taken("post", st.postAsk)) out.push({ key: "post", text: st.postAsk })
    return PN ? out.concat(PN.items()) : out
  }
  // Live calls this once a session has received a send: what it carried is marked sent, and Anything else,
  // a message rather than a note on something, is emptied. The send itself stays in
  // <board>.answers-log.md, so nothing they wrote is lost; text typed after the send is kept.
  window.brainstormTake = function (items) {
    st.taken = st.taken || {}
    ;(items || []).forEach(function (it) {
      if (it.key === "o") { if (st.other === it.text) st.other = "" }
      else if (it.key.indexOf("t:") !== 0) st.taken[it.key] = it.text
    })
    // a line comment a send took is that line's comment now (threads.js folds it)
    // each store takes only its own keys: a reply's anchor is a forge thread (t:…) or a change request (rv:…), so
    // its keys read t:t:… or t:rv:…; everything else under t: is a line comment. A take marks every key it is
    // handed, so handing one store the other's keys would write back a mark the other just folded away
    var mine = function (it) { return /^t:(t|rv):/.test(it.key) }, tk = (items || []).filter(function (it) { return it.key.indexOf("t:") === 0 })
    T.take(tk.filter(function (it) { return !mine(it) })); TR.take(tk.filter(mine))
    save(); drawView(); drawPanel(); if (PN) PN.draw()
  }
  window.brainstormEffects = function (map) { if (PN) PN.setEffects(map) }
  function copy(all) {
    var t = window.brainstormAnswers(all)
    if (t.split("\n").filter(function (l) { return l.trim() }).length < 2) return toast("Nothing written yet")
    navigator.clipboard.writeText(t).then(function () { toast("Answers copied") }, function () { toast("The browser blocked the clipboard") })
  }
  $("#copyAll").addEventListener("click", function (e) { copy(e.shiftKey) })
  // ── comments pinned on the page around the code (#232): the Overview's reading, keyed p:<section>:<hash of its words> ──
  // The code view, the tree, the tabs and the panel keep their own comments (line comments, finding notes, replies),
  // so none of them is ever picked: one element, one comment system. A pin on the Overview hides while a file is open.
  PN = window.NB_PINS_OFF || !window.NB || !window.NB.pinKeys ? null : window.NB.pinKeys({
    state: function () { return st }, save: save, fit: grow, key: KEY,
    // a finding is keyed by its id, never by its words: its severity badge changes as the reader picks one (pm#57)
    targets: [{ sel: "#view > .doc li[data-f]", key: function (el) { return "fd:" + el.dataset.f }, zone: function () { return "Findings" }, label: function (el) { var a = el.querySelector("a[data-goto-f]"); return el.dataset.f + " " + (a ? a.textContent : "") } }],
    // the Overview's reading, a direct child of the view: a file's markdown preview is a .doc too, and never picked
    prose: "#view > .doc",
    redraws: true,
    never: "table.nb-code, .md-preview, #side, #tabs, #crumbs, #panel, .acts, #status",
    offstage: function (k) { return (k.indexOf("p:") === 0 || k.indexOf("fd:") === 0) && active !== "overview" },
    away: function (el) { return !el.isConnected || !!el.closest("[hidden]") },
  })
  if (PN) {
    // Esc ends picking and then the box before the page's own Esc closes a comment or the search
    window.addEventListener("keydown", function (e) { if (e.key === "Escape" && PN.escape(e)) { e.preventDefault(); e.stopImmediatePropagation() } }, true)
    // the views scroll on their own, so a pin follows its element
    window.addEventListener("scroll", function () { PN.place() }, true)
    PN.start()
  }
  // Next: issues, tests… opens the next board of the chain, or asks the watching session to start it (shared/lifecycle.js)
  if (window.NB && window.NB.lifecycle) window.NB.lifecycle({ settled: function () { return (B.local ? "branch " + D.head : "PR #" + D.number) + " " + D.title + " (" + (B.view === "author" ? "author view" : "review") + ")" } })
  var resetArmed = 0
  $("#reset").addEventListener("click", function () {
    var b = $("#reset")
    if (Date.now() - resetArmed > 3000) { resetArmed = Date.now(); b.textContent = "click again to clear"; setTimeout(function () { b.textContent = "reset" }, 3000); return }
    st = blank(); fresh = {}
    if (!E) try { localStorage.removeItem(KEY) } catch (e) {}
    b.textContent = "reset"; save(); draw()
  })

  // Hot reload: Live hands over the rebuilt page; when only the data changed (a new finding, a review comment,
  // a re-gathered PR) the board takes it in place and redraws, keeping the open tab, the scroll and every draft.
  // When the runtime itself changed, it declines and Live reloads the page.
  window.brainstormSwap = function (nb, na) {
    var runtime = function (d) { var l = Array.prototype.slice.call(d.querySelectorAll("body script")).filter(function (x) { return x.textContent.indexOf("window.PR_DATA=") < 0 && x.textContent.indexOf("(function(){var D=") < 0 }); return l.map(function (x) { return x.textContent }).join("|") }
    if (runtime(nb) !== runtime(na)) return false
    var data = Array.prototype.slice.call(nb.querySelectorAll("body script")).filter(function (x) { return x.textContent.indexOf("window.PR_DATA=") >= 0 })[0]
    if (!data) return false
    var m = /^window\.PR_DATA=([\s\S]*);window\.PR_BOARD=([\s\S]*);$/.exec(data.textContent.trim())
    if (!m) return false
    var nb2 = JSON.parse(m[2]); if (!!nb2.plan !== !!B.plan) return false
    D = JSON.parse(m[1]); B = nb2; window.PR_DATA = D; window.PR_BOARD = B
    indexData(); indexPending(); applyView()
    if (active.indexOf("file:") === 0 && !byPath[active.slice(5)]) active = "overview"
    tabs = tabs.filter(function (t) { return FIXED.indexOf(t.id) >= 0 || t.id.indexOf("repo:") === 0 || byPath[t.id.slice(5)] })
    draw(); toast("Board updated")
    return true
  }

  // the gathering time, in the reader's own clock
  var g = $("#gathered"); if (g) { var t = new Date(D.gatheredAt); g.textContent = "gathered " + t.toLocaleDateString("en-CA") + " " + ("0" + t.getHours()).slice(-2) + ":" + ("0" + t.getMinutes()).slice(-2) }
  // the way back (#231): a board that sent the reader here says so with ?from=<its address>&label=<what it was>
  ;(function () {
    var q = new URLSearchParams(location.search), from = q.get("from"), back = $("#ideBack")
    if (!back || !from || !/^(https?|file):\/\//i.test(from)) return
    back.href = from; back.hidden = false
    back.textContent = "← " + (q.get("label") || "back to the board")
    back.title = "back to " + from
  })()
  fromHash()
  draw()
  toHashLine()
  if (Object.keys(st.threads).length + Object.keys(st.findings).length && !E) savedEl.textContent = "kept in this browser"
})()
