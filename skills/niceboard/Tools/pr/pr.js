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
  var VERDICTS = [["approve", "Approve"], ["comment", "Comment"], ["request-changes", "Request changes"]]
  var LIVE = /^https?:$/.test(location.protocol)

  // ── state ──
  var blank = function () { return { comments: {}, findings: {}, verdict: { pick: "", note: "" }, viewed: {}, viewedAt: {}, clearedAnswers: {}, replies: {}, edits: {}, other: "", taken: {}, publishAsk: "", postAsk: "", folded: {} } }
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
  viewedFromForge()
  var savedEl = $("#saved")
  function hm() { var d = new Date(); return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2) }
  function save() {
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
  var editing = {} // anchors with an open, possibly empty, comment box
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
  function commentsIn(path) { return Object.keys(st.comments).filter(function (a) { return st.comments[a].file === path && st.comments[a].text.trim() }).length }
  function findingsIn(path) { return findings.filter(function (f) { return f.file === path }) }
  var isMd = function (p) { return /\.(md|markdown|mdx)$/i.test(p) }
  var statusLetter = { added: "A", modified: "M", deleted: "D", renamed: "R" }

  // ── tabs ──
  var tabs = [{ id: "overview" }], active = "overview", mode = matchMedia("(max-width: 900px)").matches ? "unified" : "split", mdMode = "both", expanded = {}
  // the layout choices are the reader's, kept for every PR board in this browser: split or unified, and the markdown view
  var PREF = "prboard:prefs"
  try { var pf = JSON.parse(localStorage.getItem(PREF) || "{}"); if (pf.mode === "split" || pf.mode === "unified") mode = pf.mode; if (/^(source|both|preview)$/.test(pf.md || "")) mdMode = pf.md } catch (e) {}
  function savePrefs() { try { localStorage.setItem(PREF, JSON.stringify({ mode: mode, md: mdMode })) } catch (e) {} }
  function tabLabel(id) { return id === "overview" ? "Overview" : id.slice(id.indexOf(":") + 1).split("/").pop() }
  function openTab(id) { if (!tabs.some(function (t) { return t.id === id })) tabs.push({ id: id }); active = id; draw() }
  function closeTab(id) {
    var i = tabs.findIndex(function (t) { return t.id === id })
    if (i <= 0) return
    tabs.splice(i, 1)
    if (active === id) active = tabs[Math.max(0, i - 1)].id
    draw()
  }
  function drawTabs() {
    $("#tabs").innerHTML = tabs.map(function (t) {
      var f = t.id.indexOf("file:") === 0 && byPath[t.id.slice(5)]
      return '<button class="tab' + (t.id === active ? " on" : "") + '" role="tab" data-tab="' + esc(t.id) + '" title="' + esc(t.id.replace(/^\w+:/, "")) + '">' + (f ? '<span class="st ' + statusLetter[f.status] + '">' + statusLetter[f.status] + "</span>" : t.id.indexOf("repo:") === 0 ? '<span class="dim">⌥</span>' : "") + esc(tabLabel(t.id)) + (t.id !== "overview" ? '<span class="x" data-close="' + esc(t.id) + '" title="close">×</span>' : "") + "</button>"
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
    if (t && t.dataset.tab !== "overview") { e.preventDefault(); closeTab(t.dataset.tab) }
  })

  // ── side views ──
  var sideView = "files", repoFilter = ""
  function treeOf(paths) {
    var root = {}
    paths.forEach(function (p) { var n = root; p.split("/").forEach(function (part, i, all) { if (i === all.length - 1) (n.__files = n.__files || []).push(p); else n = n[part] = n[part] || {} }) })
    return root
  }
  // a directory with a single child directory and no files is shown as one row, a/b/c, as editors do
  function treeHtml(node, depth, prefix, fileRow) {
    var out = ""
    Object.keys(node).filter(function (k) { return k !== "__files" }).sort().forEach(function (k) {
      var name = k, child = node[k]
      while (!child.__files && Object.keys(child).length === 1) { var only = Object.keys(child)[0]; name += "/" + only; child = child[only] }
      var path = prefix + name
      out += '<li><button type="button" class="dir" style="--depth:' + depth + '" data-dir="' + esc(path) + '">' + esc(name) + "</button><ul class=\"tree\">" + treeHtml(child, depth + 1, path + "/", fileRow) + "</ul></li>"
    })
    ;(node.__files || []).sort().forEach(function (p) { out += "<li>" + fileRow(p, depth) + "</li>" })
    return out
  }
  function changedRow(p, depth) {
    var f = byPath[p], fs = findingsIn(p), worst = fs.length ? fs.map(function (x) { return sevOf(x.id, x.severity) }).sort(function (a, b) { return SEV[a] - SEV[b] })[0] : "", mine = commentsIn(p)
    return '<button type="button" class="file changed' + (active === "file:" + p ? " on" : "") + (st.viewed[p] ? " viewed" : "") + '" style="--depth:' + depth + '" data-open="file:' + esc(p) + '" title="' + esc(p) + '"><span class="st ' + statusLetter[f.status] + '">' + statusLetter[f.status] + '</span><span class="fn">' + esc(p.split("/").pop()) + '</span><span class="meta">' + (fs.length ? '<span class="badge ' + worst + '" title="' + fs.length + ' finding(s)">' + fs.length + "</span>" : "") + (mine ? '<span class="badge me" title="your comments">' + mine + "</span>" : "") + '<span class="add">+' + f.additions + '</span><span class="del">−' + f.deletions + "</span></span></button>"
  }
  function repoRow(p, depth) {
    if (byPath[p]) return changedRow(p, depth)
    return '<button type="button" class="file' + (active === "repo:" + p ? " on" : "") + '" style="--depth:' + depth + '" data-open="repo:' + esc(p) + '" title="' + esc(p) + '"><span class="st"></span><span class="fn">' + esc(p.split("/").pop()) + "</span></button>"
  }
  function drawSide() {
    $$(".acts [data-view]").forEach(function (b) { b.classList.toggle("on", b.dataset.view === sideView) })
    $$(".acts [data-tab-go]").forEach(function (b) { b.classList.toggle("on", active === b.dataset.tabGo) })
    var side = $("#side"), add = files.reduce(function (n, f) { return n + f.additions }, 0), del = files.reduce(function (n, f) { return n + f.deletions }, 0)
    if (sideView === "files") {
      var seen = files.filter(function (f) { return st.viewed[f.path] }).length
      side.innerHTML = '<div class="sec-h">Changed files <span class="n"><span class="add">+' + add + '</span> <span class="del">−' + del + "</span> · " + seen + "/" + files.length + ' viewed</span></div><ul class="tree">' + treeHtml(treeOf(files.map(function (f) { return f.path })), 0, "", changedRow) + "</ul>"
    } else if (sideView === "repo") {
      var shown = D.tree.filter(function (p) { return !repoFilter || p.toLowerCase().indexOf(repoFilter.toLowerCase()) >= 0 })
      side.innerHTML = '<div class="sec-h">Repository <span class="n"><code>' + esc(D.headSha.slice(0, 8)) + "</code> · " + D.tree.length + ' files</span></div><input class="filter" id="repoFilter" placeholder="filter files…" value="' + esc(repoFilter) + '"><ul class="tree">' + treeHtml(treeOf(shown.slice(0, 1500)), 0, "", repoRow) + "</ul>" + (shown.length > 1500 ? '<p class="empty">' + (shown.length - 1500) + " more: narrow the filter</p>" : "")
      var inp = $("#repoFilter"); inp.addEventListener("input", function () { repoFilter = inp.value; var pos = inp.selectionStart; drawSide(); var n = $("#repoFilter"); n.focus(); n.setSelectionRange(pos, pos) })
      if (repoFilter) return
      // collapsed by default past the first level, except the folders that hold a change
      $$(".dir", side).forEach(function (d) { var path = d.dataset.dir + "/"; if (!files.some(function (f) { return f.path.indexOf(path) === 0 }) && d.style.getPropertyValue("--depth") !== "0") shut(d, true) })
    } else {
      side.innerHTML = '<div class="sec-h">Commits <span class="n">' + D.commits.length + "</span></div>" + D.commits.map(function (c) { return '<div class="commit"><code>' + esc(c.sha.slice(0, 8)) + "</code> " + esc(c.headline) + '<div class="who">' + esc(c.author) + " · " + esc((c.date || "").slice(0, 10)) + "</div></div>" }).join("")
    }
  }
  function shut(d, on) { d.classList.toggle("shut", on); var ul = d.nextElementSibling; if (ul) ul.hidden = on }
  $("#side").addEventListener("click", function (e) {
    var d = e.target.closest("[data-dir]"); if (d) { shut(d, !d.classList.contains("shut")); return }
    var o = e.target.closest("[data-open]"); if (o) openTab(o.dataset.open)
  })
  $$(".acts [data-view]").forEach(function (b) { b.addEventListener("click", function () { sideView = b.dataset.view; drawSide() }) })
  $$(".acts [data-tab-go]").forEach(function (b) { b.addEventListener("click", function () { active = b.dataset.tabGo; draw() }) })

  // ── the editor ──
  function crumbs(id) {
    if (id === "overview") return '<span>Overview</span><span class="sp"></span><span>' + files.length + " files · " + findings.length + " findings</span>"
    var path = id.slice(id.indexOf(":") + 1), f = id.indexOf("file:") === 0 && byPath[path]
    var c = "<span>" + esc(path).split("/").join(' <span class="dim">›</span> ') + "</span>" + (f && f.oldPath ? '<span class="dim">from ' + esc(f.oldPath) + "</span>" : "") + '<span class="sp"></span>'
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
    if (LIVE && B.review) fetch("/live/pr/viewed?f=" + encodeURIComponent(location.pathname.split("/").pop()) + "&path=" + encodeURIComponent(path) + "&viewed=" + (on ? 1 : 0), { method: "POST" })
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
  function replyBox(key) {
    var r = st.replies[key] || {}, sent = r.text && (r.sentText === r.text || taken("a:" + key, r.text)), mine = (B.replies || []).filter(function (x) { return x.to === key })
    // my draft, ready to post as their reply: the text they copy, and the item's GitHub link to post it on
    var draft = mine.length ? '<div class="reply claude"><span class="who">Your reply, drafted from your note · copy it and post it on GitHub</span><div class="code"><button class="copy" type="button">Copy</button><pre>' + esc(mine[mine.length - 1].text) + "</pre></div></div>" : ""
    return '<div class="reply-box" data-areply="' + esc(key) + '">' + (sent && !r.open ? '<div class="reply you"><span class="who">Your note · sent</span><div class="body">' + esc(r.text) + "</div></div>" + (draft || '<p class="dim cnote">sent · I draft the reply from it; it comes back here for you to post</p>') + '<div class="acts-row"><button type="button" class="chip" data-areopen>✎ change my note</button></div>' : '<textarea data-atext="' + esc(key) + '" placeholder="What you want to answer: a note, I write the reply properly…">' + esc(r.text || "") + '</textarea><div class="acts-row"><button type="button" class="chip go" data-adraft>✎ Draft my reply</button></div>') + "</div>"
  }
  function addressHtml() {
    var items = toAddress(), bad = failing(), h = ""
    h += "<h2>To address <span class=\"dim\">" + items.length + " open" + (bad.length ? ", " + bad.length + " failing check" + (bad.length === 1 ? "" : "s") : "") + "</span></h2>"
    if (bad.length) h += '<ul class="checks">' + bad.map(function (c) { return '<li><span class="ico bad">✕</span>' + (c.url ? '<a href="' + esc(c.url) + '" target="_blank" rel="noopener">' + esc(c.name) + " · log ↗</a>" : esc(c.name)) + '<span class="wf">' + esc(c.workflow) + "</span></li>" }).join("") + "</ul>"
    if (!items.length && !bad.length) return h + '<p class="dim">Nothing waiting on you: no change request, no open thread, CI green.</p>'
    return h + items.map(function (x) {
      return '<div class="ann forge address"><div class="ann-h"><span class="badge ' + (x.kind === "thread" ? "gh" : "medium") + '">' + x.kind + "</span><b>" + esc(x.who || "") + "</b>" + (x.path ? ' <a href="#" data-goto-file="' + esc(x.path) + '" data-line="' + x.line + '"><code>' + esc(x.path.split("/").pop()) + ":" + x.line + "</code></a>" : "") + '<span class="who">' + esc(when(x.at)) + (x.url ? ' · <a href="' + esc(x.url) + '" target="_blank" rel="noopener">GitHub ↗</a>' : "") + "</span></div>" + (x.html ? '<div class="body">' + x.html + "</div>" : "") + replyBox(x.key) + "</div>"
    }).join("")
  }
  function overview() {
    var cs = B.claims || []
    var xn = !D.xref ? "" : D.xref.notes && D.xref.notes.length ? '<div class="notice">Go-to-definition: ' + D.xref.notes.map(esc).join("; ") + (Object.keys(D.xref.occ).length ? ". The other changed files have it: Ctrl+click a name (Cmd on a Mac)." : "") + "</div>" : ""
    if (D.xref && !xn && Object.keys(D.xref.occ).length) xn = '<p class="xhint dim">Ctrl+click a name in a changed file (Cmd on a Mac) for its definition and references, indexed at <code>' + esc(D.headSha.slice(0, 8)) + "</code> by " + D.xref.tools.map(esc).join(", ") + ".</p>"
    var h = xn + '<div class="doc"><h1>#' + D.number + " " + esc(D.title) + '</h1><p class="lede">' + esc(D.author) + " wants to merge <code>" + esc(D.head) + "</code> into <code>" + esc(D.base) + "</code> · " + D.commits.length + " commit" + (D.commits.length === 1 ? "" : "s") + " · " + files.length + " files · opened " + esc((D.createdAt || "").slice(0, 10)) + ' · <a href="' + esc(D.url) + '" target="_blank" rel="noopener">on the forge ↗</a></p>'
    if (B.stack) h += '<h2>Stack <span class="dim">' + (B.stack.at + 1) + " of " + B.stack.prs.length + "</span></h2>" + '<p class="lede">' + (B.stack.at ? "This PR builds on #" + B.stack.prs[B.stack.at - 1].number + ": its diff here is against that PR's branch, <code>" + esc(D.base) + "</code>, not against <code>" + esc(B.stack.root) + "</code>, and it merges after it." : "This PR is the bottom of the stack, on <code>" + esc(B.stack.root) + "</code>.") + (B.stack.at < B.stack.prs.length - 1 ? " " + (B.stack.prs.length - 1 - B.stack.at) + " PR" + (B.stack.prs.length - 1 - B.stack.at === 1 ? "" : "s") + " build on it." : "") + "</p>" + stackHtml(false)
    if (!reviewing()) h += addressHtml() + "<h2>Description</h2>" + (B.description || '<p class="dim">No description.</p>')
    if (B.summary && reviewing()) h += "<h2>Claude's reading</h2>" + '<div class="card">' + B.summary + "</div>"
    if (reviewing() && findings.length) h += "<h2>Findings</h2><ul>" + findings.map(function (f) { var sv = sevOf(f.id, f.severity); return '<li><span class="badge ' + sv + '">' + sv + '</span> <a href="#" data-goto-f="' + esc(f.id) + '">' + f.title + "</a> <code>" + esc(f.file.split("/").pop()) + ":" + f.line + "</code></li>" }).join("") + "</ul>"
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
    Object.keys(st.comments).concat(Object.keys(editing)).forEach(function (a) { var c = st.comments[a] || editing[a]; if (c && c.file === f.path) for (var n = c.start || c.line; n <= c.line; n++) marks[c.side + n] = 1 })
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
  function noteRow(f, anchors, cols) {
    var html = ""
    anchors.forEach(function (a) {
      ;(threadsAt[a] || []).forEach(function (t) { html += threadHtml(t) })
      ;(findingsAt[a] || []).forEach(function (x) { if (!postedFinding(x.id)) html += findingHtml(x) })
      ;(reviewing() && !posted() ? pendingAt[a] || [] : []).forEach(function (r) { html += reviewHtml(r) })
      var c = st.comments[a] || editing[a]
      // a draft I took into the review is shown once, as the review card above it
      if (c && !(pendingAt[a] && c.text && taken("c:" + a, c.text))) html += commentHtml(a, c)
      var la = (reviewing() ? answersTo(c && c.text, answersAt[a]) : []).filter(function (x) { return !(st.clearedAnswers || {})[x.id] })
      la.forEach(function (x) { html += answerHtml(x) })
      if (la.length) html += '<div class="acts-row"><button type="button" class="chip" data-aclear="' + esc(a) + '" title="Close this discussion: your comment and my answer are cleared from the board">✓ clear</button></div>'
    })
    if (!html) return ""
    // a row of cards folds to one line, so the code under it can be read; the fold is kept with their state
    var key = f.path + "|" + anchors.join(","), n = (html.match(/class="ann[ "]/g) || []).length
    if (st.folded[key]) return '<tr class="note folded"><td colspan="' + cols + '"><button type="button" class="nfold" data-nfold="' + esc(key) + '" title="Show these comments again">▸ ' + n + " comment" + (n === 1 ? "" : "s") + " folded · show</button></td></tr>"
    return '<tr class="note"><td colspan="' + cols + '"><button type="button" class="nfold" data-nfold="' + esc(key) + '" title="Fold these comments to read the code under them">▾ fold</button>' + html + "</td></tr>"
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
    return '<div class="ann ' + sv + (s.react === "dismiss" ? " dismissed" : "") + '" id="ann-' + esc(x.id) + '" data-f="' + esc(x.id) + '"><div class="ann-h">' + sevPick("f:" + x.id, sv) + "<b>" + x.title + '</b><span class="who">Claude · ' + x.status + "</span>" + (x.revised ? '<span class="badge rev" title="I rewrote this finding after your reply">revised</span><span class="dim cnote">' + x.revised + "</span>" : "") + "</div>" + textBody(x.id, x.body, x.raw) + '<div class="acts-row"><button type="button" class="chip' + (s.react === "agree" ? " on" : "") + '" data-react="agree">✓ keep</button>' + editButton(x.id) + '<button type="button" class="chip' + (s.react === "dismiss" ? " on" : "") + '" data-react="dismiss">✕ dismiss</button><button type="button" class="chip" data-reply>💬 reply</button>' + (s.note ? chip(x.revised && s.intent === "review" && taken("f:" + x.id, s.note) ? "folded" : reviewOfFinding[x.id] && taken("f:" + x.id, s.note) ? "review" : liveAnswers(x.id).length && taken("f:" + x.id, s.note) ? "answered" : taken("f:" + x.id, s.note) || s.sentNote === s.note ? "sent" : "draft") : "") + "</div>" + pastHtml(x.id) + (sentOf(x.id) && !(reviewOfFinding[x.id] && taken("f:" + x.id, s.note)) ? '<div class="reply you"><span class="who">You</span><div class="body">' + esc(sentOf(x.id)) + "</div></div>" + (liveAnswers(x.id).length ? liveAnswers(x.id).map(answerHtml).join("") + '<div class="acts-row"><button type="button" class="chip" data-fclear="' + esc(x.id) + '" title="Close this discussion: the thread and your note are cleared from the board">✓ clear</button><button type="button" class="chip" data-reply>💬 reply again</button></div>' : '<p class="dim cnote">sent · waiting for Claude\'s answer here</p>') : "") + (reviewOfFinding[x.id] && s.note && taken("f:" + x.id, s.note) ? '<p class="done-note"><span class="badge rv">✓ added to the review</span> your reply is in the pending review on ' + esc(reviewOfFinding[x.id].file.split("/").pop()) + ":" + (reviewOfFinding[x.id].start ? reviewOfFinding[x.id].start + "–" : "") + reviewOfFinding[x.id].line + ' <a href="#" data-goto-r="' + esc(reviewOfFinding[x.id].id) + '">see it</a></p>' : '') + (!(reviewOfFinding[x.id] && s.note && taken("f:" + x.id, s.note)) && !(sentOf(x.id) && s.note === sentOf(x.id) && !s.reopen) && (s.note || s.open) ? '<textarea data-fnote="' + esc(x.id) + '" placeholder="Your reply or the comment you would post…">' + esc(s.note || "") + '</textarea><div class="acts-row"><button type="button" class="chip go' + (s.intent === "review" ? " on" : "") + '" data-fintent="review" title="Claude reworks this finding with your point; the finding is what goes in the review">↻ Improve the finding</button><button type="button" class="chip go' + (s.intent === "discuss" ? " on" : "") + '" data-fintent="discuss" title="Send your reply to Claude to talk it over">💬 Discuss with Claude</button><span class="dim cnote">' + (s.intent ? (s.intent === "review" ? "to fold into the finding" : "to discuss") + (s.note && taken("f:" + x.id, s.note) ? " · sent" : "") : "") + "</span></div>" : "") + "</div>"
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
  function threadHtml(t) {
    return '<div class="ann forge' + (t.resolved ? " resolved" : "") + '"><div class="ann-h"><span class="badge gh">GitHub</span><b>Thread</b><span class="who">' + t.comments.length + " comment" + (t.comments.length === 1 ? "" : "s") + "</span>" + (t.pending ? '<span class="state-chip draft">pending review</span>' : "") + (t.resolved ? '<span class="state-chip review">resolved</span>' : "") + (t.outdated ? '<span class="state-chip sent">outdated</span>' : "") + "</div>" + t.comments.map(noteHtml).join("") + (!reviewing() && !t.resolved && !t.pending ? replyBox("t:" + t.path + "#" + t.side + t.line) : "") + "</div>"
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
  function sevPick(key, cur, none) { return '<select class="sev badge ' + (cur || "none") + '" data-sev="' + esc(key) + '" title="Severity: nit to critical">' + (none || !cur ? '<option value=""' + (cur ? "" : " selected") + ">severity…</option>" : "") + SEVS.slice().reverse().map(function (v) { return '<option value="' + v + '"' + (v === cur ? " selected" : "") + ">" + v + "</option>" }).join("") + "</select>" }
  document.addEventListener("change", function (e) {
    var sel = e.target.closest && e.target.closest("select[data-sev]"); if (!sel) return
    var k = sel.dataset.sev, v = sel.value || undefined, id = k.slice(2)
    if (k.indexOf("c:") === 0) { var c = st.comments[id] || editing[id]; if (c) c.sev = v } else st.findings[id] = Object.assign({}, st.findings[id], { sev: v })
    save(); drawView(); drawSide(); drawPanel()
  })

  function commentHtml(a, c) {
    // once sent, their comment reads as sent, not as an open box still holding it; ✎ edit opens it again
    if (c.text && !c.reopen && (c.sentText === c.text || taken("c:" + a, c.text))) return '<div class="ann mine cbox" data-c="' + esc(a) + '"><div class="ann-h">' + sevPick("c:" + a, c.sev || "", true) + '<b>Your comment</b><span class="who">' + (c.side === "L" ? "old" : "new") + (c.start ? " lines " + c.start + "–" + c.line : " line " + c.line) + "</span>" + chip(answersTo(c.text, answersAt[a]).length ? "answered" : "sent") + '<span class="sp"></span><button type="button" class="chip" data-creopen title="Edit it and send again">✎ edit</button><button type="button" class="chip" data-cdel title="delete">delete</button></div><div class="reply you"><div class="body">' + esc(c.text) + "</div></div></div>"
    return '<div class="ann mine cbox" data-c="' + esc(a) + '"><div class="ann-h">' + sevPick("c:" + a, c.sev || "", true) + '<b>Your comment</b><span class="who">' + (c.side === "L" ? "old" : "new") + (c.start ? " lines " + c.start + "–" + c.line : " line " + c.line) + "</span>" + chip(answersTo(c.text, answersAt[a]).length && c.text && taken("c:" + a, c.text) ? "answered" : c.text && (taken("c:" + a, c.text) || c.sentText === c.text) ? "sent" : "draft") + '<span class="sp"></span><button type="button" class="chip" data-cdel title="delete">delete</button></div><textarea data-ctext="' + esc(a) + '" placeholder="Comment on this line… (Esc closes, an empty comment is dropped)">' + esc(c.text || "") + '</textarea><div class="acts-row"><button type="button" class="chip go' + (c.intent === "review" ? " on" : "") + '" data-intent="review" title="A note for Claude: it writes the review comment from it, properly, and shows it here; send again to iterate">＋ Add to review</button><button type="button" class="chip go' + (c.intent === "discuss" ? " on" : "") + '" data-intent="discuss" title="Ask Claude about it first; it stays a draft">💬 Discuss with Claude</button><span class="dim cnote">' + (c.intent ? (c.intent === "review" ? "for the review" : "to discuss") + (c.text && taken("c:" + a, c.text) ? " · sent" : "") : "") + "</span></div></div>"
  }
  function diffHtml(f) {
    if (f.binary) return '<div class="notice">Binary file: not shown.</div>'
    var L = f.old || [], R = f.new || [], split = mode === "split", cols = split ? 4 : 3
    var h = '<table class="diff ' + (split ? "split" : "unified") + '">' + (split ? '<colgroup><col class="no"><col><col class="no"><col></colgroup>' : '<colgroup><col class="no"><col class="no"><col></colgroup>')
    // lines under a block comment carry a band, so the block reads as one selection after it is saved
    var band = {}
    Object.keys(st.comments).concat(Object.keys(editing)).forEach(function (k) { var c = st.comments[k] || editing[k]; if (c && c.file === f.path && c.start) for (var n = c.start; n <= c.line; n++) band[c.side + n] = 1 })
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
    if (!LIVE || !B.code) return '<div class="notice">Files outside the diff open when the board is served live (<code>bun Live.ts serve</code>), from the worktree of the head sha that <code>pr/Gather.ts</code> checked out. Opened from disk, only the changed files are here.</div>'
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
    var h = '<table class="diff unified">' + '<colgroup><col class="no"><col style="width:0"><col></colgroup>'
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
    if (active === "overview") v.innerHTML = overview()
    else if (active.indexOf("file:") === 0) v.innerHTML = withPreview(active.slice(5), diffHtml(byPath[active.slice(5)]))
    else v.innerHTML = withPreview(active.slice(5), repoHtml(active.slice(5)))
    v.dataset.tab = active
    v.scrollTop = same ? keep : 0
    if (pendingLine && "repo:" + pendingLine.path === active) { var pr = document.getElementById("r-R" + pendingLine.line); if (pr) { pendingLine = null; pr.scrollIntoView({ block: "center" }); pr.classList.add("flash") } }
    $$("textarea", v).forEach(grow)
    lockIntents()
    var p = active.slice(active.indexOf(":") + 1)
    $("#pos").textContent = active === "overview" ? "" : p
  }
  // One send per text: once a comment or a reply has gone out, its two buttons lock until they edit it, so flipping
  // between them cannot fire a send each time.
  function lockIntents() {
    $$("#view [data-intent]").forEach(function (b) { var a = b.closest("[data-c]").dataset.c, c = st.comments[a]; b.disabled = !!(c && c.text && (c.sentText === c.text || taken("c:" + a, c.text))) })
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
  function showXref(hit, e) {
    closeXref()
    var s = hit.sym, h = '<div class="xh"><b><code>' + esc(s.name) + '</code></b><span class="sp"></span><button type="button" class="x" data-xclose title="Close (Esc)">×</button></div>'
    h += '<div class="xs">Definition</div>' + (s.def ? '<div class="xl">' + locLink(s.def) + "</div>" : '<div class="xl dim">outside this repository</div>')
    h += '<div class="xs">References <span class="dim">' + (s.refs.length + (s.more || 0)) + "</span></div>" + (s.refs.length ? '<ul class="xl">' + s.refs.map(function (l) { return "<li>" + locLink(l) + "</li>" }).join("") + "</ul>" : '<div class="xl dim">none in this repository</div>') + (s.more ? '<div class="xl dim">and ' + s.more + " more</div>" : "")
    xrefEl = document.createElement("div"); xrefEl.className = "xref"; xrefEl.innerHTML = h; document.body.appendChild(xrefEl)
    var w = xrefEl.offsetWidth, ht = xrefEl.offsetHeight
    xrefEl.style.left = Math.max(8, Math.min(e.clientX, innerWidth - w - 8)) + "px"
    xrefEl.style.top = Math.max(8, e.clientY + 14 + ht > innerHeight ? e.clientY - ht - 8 : e.clientY + 14) + "px"
  }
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
    if (nf) { var fk = nf.dataset.nfold; if (st.folded[fk]) delete st.folded[fk]; else st.folded[fk] = 1; save(); drawView(); return }
    var fold = e.target.closest("[data-fold]")
    if (fold) { var ab = fold.dataset.fold.split("-"), path = active.slice(5), ex = expanded[path] = expanded[path] || {}; for (var i = +ab[0]; i < +ab[1]; i++) ex[i] = 1; drawView(); return }
    // a click on a line number is handled by the drag below (a click is a drag of one line)
    if (e.target.closest("td.no")) return
    // the author's note on a thread or a change request goes to me, to be written up as a reply
    var eo = e.target.closest("[data-edit-open]"); if (eo) { editingText[eo.dataset.editOpen] = true; drawView(); var et = $('[data-edit="' + cssEsc(eo.dataset.editOpen) + '"]'); if (et) { et.focus(); grow(et) } return }
    var ed = e.target.closest("[data-edit-done]"); if (ed) { delete editingText[ed.dataset.editDone]; drawView(); return }
    var er = e.target.closest("[data-edit-revert]"); if (er) { delete st.edits[er.dataset.editRevert]; delete editingText[er.dataset.editRevert]; save(); drawView(); return }
    var ad = e.target.closest("[data-adraft]")
    if (ad) { var ak = ad.closest("[data-areply]").dataset.areply, rs = st.replies[ak]; if (!rs || !(rs.text || "").trim()) { toast("Write your note first"); return } rs.ask = true; rs.open = false; rs.sentText = rs.text; save(); drawView(); var lsa = document.getElementById("liveSend"); if (lsa && !lsa.hidden && !lsa.disabled) lsa.click(); else copy(); return }
    var ao = e.target.closest("[data-areopen]"); if (ao) { var ok2 = ao.closest("[data-areply]").dataset.areply; (st.replies[ok2] = st.replies[ok2] || {}).open = true; save(); drawView(); return }
    var ac = e.target.closest("[data-aclear]")
    if (ac) { var k = ac.dataset.aclear; st.clearedAnswers = st.clearedAnswers || {}; (answersAt[k] || []).forEach(function (x) { st.clearedAnswers[x.id] = 1 }); delete st.comments[k]; save(); drawView(); drawPanel(); toast("Discussion cleared"); return }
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
    var ib = e.target.closest("[data-intent]")
    if (ib) {
      var ca = ib.closest("[data-c]").dataset.c, cc = st.comments[ca]
      if (!cc || !cc.text.trim()) { toast("Write the comment first"); return }
      if (ib.disabled) return
      cc.intent = ib.dataset.intent; cc.sentText = cc.text; cc.reopen = false; save(); drawView()
      // one press sends it: the live Send when a session listens, else the answers go to the clipboard
      var ls = document.getElementById("liveSend")
      if (ls && !ls.hidden && !ls.disabled) ls.click(); else copy()
      return
    }
    var cro = e.target.closest("[data-creopen]")
    if (cro) { var ck = cro.closest("[data-c]").dataset.c; if (st.comments[ck]) st.comments[ck].reopen = true; save(); drawView(); var t2 = $('[data-ctext="' + cssEsc(ck) + '"]'); if (t2) t2.focus(); return }
    var del = e.target.closest("[data-cdel]")
    if (del) { var c = del.closest("[data-c]").dataset.c; delete st.comments[c]; delete editing[c]; save(); drawView(); drawSide(); drawPanel() }
  })
  // ── comments on a block of lines: press on a line number and drag over others (same side), or
  // Shift+click to extend from the last line picked; one line is a click ──
  var drag = null, lastPick = null
  function lineCell(t) { var no = t && t.closest && t.closest("td.no"); return no && no.dataset.line ? no : null }
  function rowsBetween(side, a, b) {
    var lo = Math.min(a, b), hi = Math.max(a, b), out = []
    for (var n = lo; n <= hi; n++) { var no = $('#view td.no.' + side + '[data-line="' + n + '"]'); if (no) out.push(no.parentElement) }
    return out
  }
  // the selection paints the cells of its own side (both columns in the unified view), over any diff colour
  function sideCells(row, side) { return $$("td." + side, row).concat($$("td.code:not(.L):not(.R)", row)) }
  function paintSel() {
    $$("#view .selc").forEach(function (c) { c.classList.remove("selc", "selTop", "selEnd") })
    if (!drag) return
    var rows = rowsBetween(drag.side, drag.from, drag.to)
    rows.forEach(function (r, i) { sideCells(r, drag.side).forEach(function (c) { c.classList.add("selc"); if (i === 0) c.classList.add("selTop"); if (i === rows.length - 1) c.classList.add("selEnd") }) })
    $("#pos").textContent = "selecting " + (drag.side === "L" ? "old" : "new") + " lines " + Math.min(drag.from, drag.to) + "–" + Math.max(drag.from, drag.to) + " · release to comment"
  }
  function pick(side, from, to) {
    var path = active.slice(active.indexOf(":") + 1), lo = Math.min(from, to), hi = Math.max(from, to), a = anchorOf(path, side, hi)
    if (!st.comments[a] && !editing[a]) {
      var quote = rowsBetween(side, lo, hi).map(function (row) { var code = $(side === "L" ? "td.code.L" : "td.code.R", row) || $("td.code", row); return code ? code.textContent : "" })
      editing[a] = { file: path, side: side, line: hi, text: "", quote: quote.join("\n").trim().slice(0, 400) }
      if (lo < hi) editing[a].start = lo
    }
    lastPick = { path: path, side: side, line: hi }
    drag = null; drawView()
    var t = $('[data-ctext="' + cssEsc(a) + '"]'); if (t) t.focus()
  }
  $("#view").addEventListener("mousedown", function (e) {
    var no = lineCell(e.target); if (!no || e.button !== 0) return
    e.preventDefault()
    var side = no.dataset.side, line = +no.dataset.line, path = active.slice(active.indexOf(":") + 1)
    if (e.shiftKey && lastPick && lastPick.path === path && lastPick.side === side) { pick(side, lastPick.line, line); return }
    drag = { side: side, from: line, to: line }; paintSel()
  })
  $("#view").addEventListener("mouseover", function (e) {
    if (!drag) return
    var no = lineCell(e.target); if (!no || no.dataset.side !== drag.side) return
    drag.to = +no.dataset.line; paintSel()
  })
  addEventListener("mouseup", function () { if (drag) pick(drag.side, drag.from, drag.to) })

  // Alt+click on a declaration (a function, a struct, a class, an impl) picks its whole block: from that line to
  // the brace that closes it, or, for an indented language with no brace, to the end of its indentation. A
  // heuristic until the SCIP index gives real symbol ranges (decided 2026-10-14).
  function sideLines(path, side) {
    var f = byPath[path], html = f ? (side === "L" ? f.old : f.new) : repoCache[path]
    if (!html || !html.map) return []
    var d = document.createElement("div")
    return html.map(function (h) { d.innerHTML = h; return d.textContent })
  }
  function blockEnd(lines, start) {
    var depth = 0, opened = false, q = null
    for (var n = start; n <= Math.min(lines.length, start + 400); n++) {
      var l = lines[n - 1] || ""
      for (var i = 0; i < l.length; i++) {
        var ch = l[i]
        if (q) { if (ch === "\\") i++; else if (ch === q) q = null; continue }
        if (ch === '"' || ch === "'" || ch === "`") { q = ch; continue }
        if (ch === "/" && l[i + 1] === "/") break
        if (ch === "{") { depth++; opened = true } else if (ch === "}") { depth--; if (opened && depth <= 0) return n }
      }
      q = null
      if (!opened && n - start >= 3) break
    }
    // no brace: an indented block (Python, YAML), ending before the first line indented no deeper than the start
    var ind = function (l) { return l.length - l.replace(/^\s+/, "").length }, base = ind(lines[start - 1] || ""), end = start
    for (var k = start + 1; k <= lines.length; k++) { var t = lines[k - 1]; if (!t.trim()) continue; if (ind(t) <= base) break; end = k }
    return end
  }
  $("#view").addEventListener("mousedown", function (e) {
    if (!e.altKey || e.button !== 0) return
    var code = e.target.closest && e.target.closest("td.code"); if (!code) return
    var row = code.parentElement, side = code.classList.contains("L") || row.classList.contains("ud") ? "L" : "R"
    var no = $("td.no." + side, row); if (!no || !no.dataset.line) return
    e.preventDefault()
    var path = active.slice(active.indexOf(":") + 1), line = +no.dataset.line
    pick(side, line, blockEnd(sideLines(path, side), line))
  })

  function tidy(id) { var s = st.findings[id]; if (s && !s.react && !s.note && !s.sev && !(s.past && s.past.length)) delete st.findings[id] }
  $("#view").addEventListener("input", function (e) {
    var t = e.target
    if (t.dataset.ctext) {
      var a = t.dataset.ctext, base = st.comments[a] || editing[a]
      if (t.value.trim()) { st.comments[a] = Object.assign({}, base, { text: t.value }); delete editing[a] } else { editing[a] = Object.assign({}, base, { text: "" }); delete st.comments[a] }
      grow(t); save(); drawSide(); drawPanelMine(); lockIntents()
    } else if (t.dataset.edit) {
      st.edits[t.dataset.edit] = t.value; grow(t); save()
    } else if (t.dataset.atext) {
      var ar = st.replies[t.dataset.atext] = st.replies[t.dataset.atext] || {}
      ar.text = t.value; ar.open = true; grow(t); save()
    } else if (t.dataset.fnote) {
      var s = st.findings[t.dataset.fnote] = st.findings[t.dataset.fnote] || {}
      s.note = t.value; s.open = true; grow(t); save(); drawPanel(); lockIntents()
    }
  })
  $("#view").addEventListener("keydown", function (e) {
    if (e.key === "Escape" && e.target.dataset.ctext) { var a = e.target.dataset.ctext; delete editing[a]; if (st.comments[a] && !st.comments[a].text.trim()) delete st.comments[a]; drawView() }
  })
  $("#view").addEventListener("focusout", function (e) {
    var a = e.target.dataset && e.target.dataset.ctext
    if (a && editing[a] && !editing[a].text) setTimeout(function () { if (editing[a] && !editing[a].text && document.activeElement !== e.target) { delete editing[a]; drawView() } }, 150)
  })
  var cssEsc = function (s) { return window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&") }

  // a line in a file outside the diff: its rows exist only once the file has loaded, so drawView scrolls to it then
  var pendingLine = null
  function gotoLine(path, side, line) {
    if (!byPath[path]) { pendingLine = line ? { path: path, line: line } : null; openTab("repo:" + path); return }
    if (active !== "file:" + path) { active = "file:" + path; if (!tabs.some(function (t) { return t.id === active })) tabs.push({ id: active }) }
    navLine = line ? { id: "file:" + path, line: line } : null
    if (line) { var f = byPath[path], idx = f.rows.findIndex(function (r) { return side === "L" ? r[1] === line : r[2] === line }), ex = expanded[path] = expanded[path] || {}; if (idx >= 0) for (var i = Math.max(0, idx - 4); i <= idx + 4; i++) ex[i] = 1 }
    draw()
    if (line) {
      var row = document.getElementById("r-" + side + line) || document.getElementById("r-R" + line)
      if (row) { row.scrollIntoView({ block: "center" }); row.classList.remove("flash"); void row.offsetWidth; row.classList.add("flash") }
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
      h += '<div class="sec-h" id="publish">Review submitted</div><div class="group pub"><p><span class="badge rv">✓ ' + esc(VERB[done.state] || done.state) + "</span> by " + esc(done.author) + " · " + esc(when(done.at)) + '</p><p><a href="' + esc(Pp.url) + '" target="_blank" rel="noopener">See it on GitHub ↗</a></p><p><b>What went out</b></p><ul class="mine-list">' + (Pp.threads || []).map(function (t) { return "<li><div class=\"loc\">" + esc(t.at) + "</div>" + esc(t.from) + "</li>" }).join("") + "</ul>" + (Pp.body ? '<div class="code"><button class="copy" type="button">Copy</button><pre>' + esc(Pp.body) + "</pre></div>" : "") + '<p class="empty">This round is closed: its comments now live as the GitHub threads on their lines. Comments you write now are notes for the next round, once the PR moves.</p>'
      // kept since, and never posted: they can still go out, as a follow-up review they submit like the first
      var later = findings.filter(function (f) { return (st.findings[f.id] || {}).react === "agree" && !postedFinding(f.id) })
      if (later.length) h += '<p><b>Kept, not posted yet</b>: ' + later.map(function (f) { return esc(f.id) }).join(", ") + '</p><div class="acts-row"><button type="button" class="chip go" data-publish="prepare"' + (st.publishAsk ? " disabled" : "") + ">" + (st.publishAsk ? "✓ sent, preparing…" : "Prepare a follow-up review") + "</button></div>"
      h += "</div>"
    }
    if (reviewing() && !done) {
      var lean = B.verdict && B.verdict.lean
      h += '<div class="sec-h">Your verdict</div><div class="group"><div class="verdict">' + VERDICTS.map(function (v) { return '<button type="button" class="opt' + (st.verdict.pick === v[0] ? " on" : "") + '" data-verdict="' + v[0] + '">' + v[1] + (lean === v[0] ? '<span class="lean">★ Claude leans</span>' : "") + "</button>" }).join("") + "</div>" + (B.verdict ? '<p class="why">' + B.verdict.why + "</p>" : "") + '<textarea id="vnote" placeholder="The review\'s summary comment, in your words…">' + esc(st.verdict.note) + "</textarea>" + (B.body ? '<div class="proposal"><div class="ann-h"><span class="badge rev">proposal</span><span class="who">Claude, from your note' + (B.body.from ? " \u201c" + esc(B.body.from) + "\u201d" : "") + '</span></div><div class="ptext">' + esc(B.body.text) + '</div><div class="acts-row"><button type="button" class="chip go" data-usebody' + (st.verdict.note === B.body.text ? " disabled" : "") + ">" + (st.verdict.note === B.body.text ? "✓ in use" : "Use this") + '</button><span class="dim cnote">it replaces your text above; edit it freely after</span></div></div>' : "") + "</div>"
      var kept = findings.filter(function (f) { return (st.findings[f.id] || {}).react === "agree" })
      h += '<div class="sec-h">Pending review <span class="n">' + (pending.length + kept.length) + '</span></div><div class="group">' + (kept.length ? '<ul class="mine-list">' + kept.map(function (f) { return '<li data-goto-f="' + esc(f.id) + '"><div class="loc">' + esc(f.file.split("/").pop()) + ":" + f.line + " · finding " + f.id + "</div>" + f.title + "</li>" }).join("") + "</ul>" : "") + (pending.length ? '<ul class="mine-list">' + pending.map(function (r) { return '<li data-goto-r="' + esc(r.id) + '"><div class="loc">' + esc(r.file.split("/").pop()) + ":" + (r.start ? r.start + "–" : "") + r.line + (r.side === "old" ? " (old)" : "") + "</div>" + esc(r.text.length > 140 ? r.text.slice(0, 140) + "…" : r.text) + "</li>" }).join("") + "</ul>" : (kept.length ? "" : '<p class="empty">Nothing yet. Keep a finding, or press <b>＋ Add to review</b> on a comment.</p>')) + '<div class="acts-row"><button type="button" class="chip" data-edit-all>' + (editAll ? "✓ done editing" : "✎ Edit all comments") + '</button></div><p class="empty">Held here until you publish it; nothing is on the forge.</p></div>'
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
    h += '<div class="sec-h" id="checks">Checks <span class="n">' + D.checks.length + '</span></div><div class="group"><ul class="checks">' + D.checks.slice().sort(function (a, b) { return rank(a) - rank(b) }).map(function (c) {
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
    return '<p><b>Review body</b>, to paste when you submit</p>' + (text ? '<div class="code"><button class="copy" type="button">Copy</button><pre>' + esc(text) + "</pre></div>" : '<p class="empty">No summary yet: write it under Your verdict.</p>')
  }
  function publishHtml() {
    var P = B.publish || {}, h = '<div class="sec-h" id="publish">Publish</div><div class="group pub">'
    var r = submitted()
    if (r) { return h + '<p><span class="badge rv">✓ submitted</span> <b>' + esc(VERB[r.state] || r.state) + "</b> by " + esc(r.author) + " at " + esc(new Date(r.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })) + '.</p><p><a href="' + esc(P.url) + '" target="_blank" rel="noopener">See it on GitHub ↗</a></p>' + (P.body ? '<div class="code"><button class="copy" type="button">Copy</button><pre>' + esc(P.body) + "</pre></div>" : "") + "</div>" }
    if (deleted()) h += '<p class="empty"><b>The pending review was deleted on GitHub</b>; nothing of it is on the PR. Prepare again to post a new one.</p>'
    if (posted()) return h + '<p><span class="badge rv">✓ pending review on GitHub</span></p><p><a href="' + esc(P.url) + '" target="_blank" rel="noopener">Open it on GitHub ↗</a>, paste the summary, choose the verdict, submit. ' + esc(String(P.comments || "")) + ' comments are in it.</p>' + (P.body ? '<div class="code"><button class="copy" type="button">Copy</button><pre>' + esc(P.body) + "</pre></div>" : "") + '<p class="empty">Submitting is yours; nothing is visible to ' + esc(D.author || "the author") + ' until you do.</p></div>'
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
    h += bodyHtml(note ? (DISCLOSURE ? DISCLOSURE + "\n\n" : "") + note : "")
    if (st.verdict.pick) h += '<p class="empty">At submit, choose <b>' + esc((VERDICTS.filter(function (v) { return v[0] === st.verdict.pick })[0] || [, st.verdict.pick])[1]) + "</b>.</p>"
    return h + '<p class="empty">Prepare runs a final pass, drafts the summary if yours is empty, and creates the pending review on GitHub. Nobody sees it until you submit it there.</p></div>'
  }
  function drawPanelMine() {
    var list = Object.keys(st.comments).filter(function (a) { return st.comments[a].text.trim() })
    var ul = $("#mine"); if (!ul) return
    $("#mineN").textContent = list.length
    ul.innerHTML = list.length ? list.map(function (a) { var c = st.comments[a]; return '<li data-goto-c="' + esc(a) + '"><div class="loc">' + esc(c.file.split("/").pop()) + ":" + c.line + (c.side === "L" ? " (old)" : "") + (taken("c:" + a, c.text) ? " · ✓ sent" : "") + "</div>" + esc(c.text.length > 140 ? c.text.slice(0, 140) + "…" : c.text) + "</li>" }).join("") : '<li class="empty">Click a line number to comment on it.</li>'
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
    if (e.target.closest("[data-usebody]") && B.body) { st.verdict.note = B.body.text; save(); drawPanel(); return }
    var v = e.target.closest("[data-verdict]"); if (v) { st.verdict.pick = st.verdict.pick === v.dataset.verdict ? "" : v.dataset.verdict; save(); drawPanel(); return }
    var f = e.target.closest("[data-goto-f]"); if (f) { gotoFinding(f.dataset.gotoF); return }
    var gr = e.target.closest("[data-goto-r]"); if (gr) { var r = pending.find(function (x) { return x.id === gr.dataset.gotoR }); if (r) { gotoLine(r.file, r.side === "old" ? "L" : "R", r.line); var el = document.getElementById("rv-" + r.id); if (el) el.scrollIntoView({ block: "center" }) } return }
    var c = e.target.closest("[data-goto-c]"); if (c) { var x = st.comments[c.dataset.gotoC]; if (x) gotoLine(x.file, x.side, x.line); return }
    var g = e.target.closest("[data-goto-file]"); if (g) { e.preventDefault(); gotoLine(g.dataset.gotoFile, "R", +g.dataset.line || 0); return }
    var tb = e.target.closest("[data-goto-tab]"); if (tb) { e.preventDefault(); active = tb.dataset.gotoTab; draw() }
  })
  $("#panel").addEventListener("input", function (e) {
    if (e.target.id === "vnote") { st.verdict.note = e.target.value; grow(e.target); save() }
    if (e.target.id === "other") { st.other = e.target.value; grow(e.target); save() }
  })
  $$(".bar [data-goto-tab]").forEach(function (a) { a.addEventListener("click", function (e) { e.preventDefault(); active = a.dataset.gotoTab; draw() }) })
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
    if (e.ctrlKey && e.shiftKey && e.key === "Enter" && !document.getElementById("liveSend")) { e.preventDefault(); copy(); return }
    if ((e.target.closest && e.target.closest("textarea,input,select")) || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === "n" || e.key === "p") { if (!findings.length) return; fIndex = (fIndex + (e.key === "n" ? 1 : -1) + findings.length) % findings.length; gotoFinding(findings[fIndex].id) }
    else if (e.key === "]" || e.key === "[") { var i = files.findIndex(function (f) { return "file:" + f.path === active }); i = (i + (e.key === "]" ? 1 : -1) + files.length) % files.length; if (i < 0) i = 0; openTab("file:" + files[i].path) }
    else if (e.key === "f" || e.key === "t") { sideView = e.key === "f" ? "files" : "repo"; drawSide() }
    else if (e.key === "o") { active = "overview"; draw() }
    else if (e.key === "r") setPanel(document.body.classList.contains("panel-off"))
    else if (e.key === "P" && reviewing()) goPublish()
  })

  // ── the address says where you are, so a reload or a shared link lands there ──
  // each place they go (a tab, a file, a line they jumped to) is a history entry, so Back and Forward walk the board;
  // the first one replaces the entry the page opened on, and a redraw in the same place pushes nothing
  var navLine = null, hashReady = false
  function setHash() {
    var p = active.slice(5), h = active === "overview" ? "" : "#" + (active.indexOf("file:") === 0 ? "f=" : "r=") + encodeURIComponent(p) + (navLine && navLine.id === active ? ":" + navLine.line : "")
    if (location.hash === h) { hashReady = true; return }
    history[hashReady ? "pushState" : "replaceState"](null, "", h || location.pathname + location.search)
    hashReady = true
  }
  // #f=path or #f=path:line (a changed file), #r=path:line (any file of the repo): a line opens the file on it
  var hashLine = 0
  function fromHash() {
    if (!location.hash || location.hash === "#") { active = "overview"; navLine = null; return }
    var m = /^#([fr])=(.+?)(?::(\d+))?$/.exec(location.hash); if (!m) return
    var p = decodeURIComponent(m[2]); var id = (m[1] === "f" && byPath[p] ? "file:" : "repo:") + p
    if (!tabs.some(function (t) { return t.id === id })) tabs.push({ id: id })
    active = id; hashLine = m[3] && byPath[p] ? Number(m[3]) : 0
    navLine = hashLine ? { id: id, line: hashLine } : null
  }
  function toHashLine() { if (!hashLine) return false; var l = hashLine; hashLine = 0; gotoLine(active.slice(5), "R", l); return true }
  // a link to another file of this board (#f=… or #r=…) opens it without a reload
  addEventListener("hashchange", function () { var was = active; fromHash(); if (!toHashLine() && active !== was) draw() })

  // ── export: only what the reader did ──
  function loc(c) { return "`" + c.file + ":" + (c.start ? c.start + "-" : "") + c.line + "`" + (c.side === "L" ? " (old side)" : "") }
  window.brainstormAnswers = function () {
    var out = [], lines
    // a submitted round's verdict is on GitHub already: sending it again would ask for nothing
    if (!submitted() && (st.verdict.pick || st.verdict.note.trim())) out.push("## Verdict", "", "- " + (st.verdict.pick ? "**" + VERDICTS.find(function (v) { return v[0] === st.verdict.pick })[1] + "**" : "no pick") + (st.verdict.note.trim() ? ": " + st.verdict.note.trim() : ""), "")
    var cline = function (a) { var c = st.comments[a]; return "- " + loc(c) + (c.sev ? " [" + c.sev + "]" : "") + (c.quote ? " on `" + c.quote.split("\n")[0].trim().replace(/`/g, "'") + "`" + (c.start ? " (" + (c.line - c.start + 1) + " lines)" : "") : "") + ": " + c.text.trim() }
    var live = Object.keys(st.comments).filter(function (a) { var c = st.comments[a]; return c.text.trim() && !taken("c:" + a, c.text) }).sort()
    var by = function (want) { return live.filter(function (a) { return (st.comments[a].intent || "") === want }).map(cline) }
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
    var asks = Object.keys(st.replies).filter(function (k) { var r = st.replies[k]; return r.ask && r.text.trim() && !taken("a:" + k, r.text) })
    if (asks.length) out.push("## Draft my replies", "", "My notes as the author: write each reply properly (board-replies), for me to post.", "", asks.map(function (k) { return "- " + (k.indexOf("t:") === 0 ? "thread `" + k.slice(2) + "`" : "change request by " + k.split(":")[1]) + ": " + st.replies[k].text.trim() }).join("\n"), "")
    if (st.other.trim()) out.push("## Anything else", "", st.other.trim(), "")
    return ["# Review answers on PR #" + D.number + ": " + D.title, ""].concat(out).join("\n").trim() + "\n"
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
    Object.keys(st.comments).forEach(function (a) { var t = st.comments[a].text; if (t.trim() && !taken("c:" + a, t)) out.push({ key: "c:" + a, text: t }) })
    Object.keys(st.findings).forEach(function (id) { var n = st.findings[id].note; if (n && n.trim() && !taken("f:" + id, n)) out.push({ key: "f:" + id, text: n }) })
    if (!submitted() && st.verdict.note.trim() && !taken("v", st.verdict.note)) out.push({ key: "v", text: st.verdict.note })
    Object.keys(st.edits).forEach(function (k) { if (!taken("e:" + k, st.edits[k])) out.push({ key: "e:" + k, text: st.edits[k] }) })
    Object.keys(st.replies).forEach(function (k) { var t = st.replies[k].text; if (t && t.trim() && st.replies[k].ask && !taken("a:" + k, t)) out.push({ key: "a:" + k, text: t }) })
    if (st.other.trim()) out.push({ key: "o", text: st.other })
    if (st.publishAsk && !taken("pub", st.publishAsk)) out.push({ key: "pub", text: st.publishAsk })
    if (st.postAsk && !taken("post", st.postAsk)) out.push({ key: "post", text: st.postAsk })
    return out
  }
  // Live calls this once a session has received a send: what it carried is marked sent, and Anything else,
  // a message rather than a note on something, is emptied. The send itself stays in
  // <board>.answers-log.md, so nothing they wrote is lost; text typed after the send is kept.
  window.brainstormTake = function (items) {
    st.taken = st.taken || {}
    ;(items || []).forEach(function (it) {
      if (it.key === "o") { if (st.other === it.text) st.other = "" }
      else st.taken[it.key] = it.text
    })
    save(); drawView(); drawPanel()
  }
  function copy() {
    var t = window.brainstormAnswers()
    if (t.split("\n").filter(function (l) { return l.trim() }).length < 2) return toast("Nothing written yet")
    navigator.clipboard.writeText(t).then(function () { toast("Answers copied") }, function () { toast("The browser blocked the clipboard") })
  }
  $("#copyAll").addEventListener("click", copy)
  var resetArmed = 0
  $("#reset").addEventListener("click", function () {
    var b = $("#reset")
    if (Date.now() - resetArmed > 3000) { resetArmed = Date.now(); b.textContent = "click again to clear"; setTimeout(function () { b.textContent = "reset" }, 3000); return }
    st = blank(); editing = {}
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
    D = JSON.parse(m[1]); B = JSON.parse(m[2]); window.PR_DATA = D; window.PR_BOARD = B
    indexData(); indexPending(); applyView()
    if (active.indexOf("file:") === 0 && !byPath[active.slice(5)]) active = "overview"
    tabs = tabs.filter(function (t) { return t.id === "overview" || t.id.indexOf("repo:") === 0 || byPath[t.id.slice(5)] })
    draw(); toast("Board updated")
    return true
  }

  // the gathering time, in the reader's own clock
  var g = $("#gathered"); if (g) { var t = new Date(D.gatheredAt); g.textContent = "gathered " + t.toLocaleDateString("en-CA") + " " + ("0" + t.getHours()).slice(-2) + ":" + ("0" + t.getMinutes()).slice(-2) }
  fromHash()
  draw()
  toHashLine()
  if (Object.keys(st.comments).length + Object.keys(st.findings).length && !E) savedEl.textContent = "kept in this browser"
})()
