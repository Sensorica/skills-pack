// The CodeExplain Niceboard's runtime. Explore: the C4 maps (architecture/maps.js), where a box opens its component
// and its page in the panel (shared/panel.js). CodeMap: the shared editor's gestures (shared/editor.js) over the files
// read at the sha, a trace's steps as cards under their lines, checks answered before they are revealed, and a thread
// on any line (shared/threads.js). A citation opens the CodeMap at its lines, a step leads back to its box. What the
// reader does stays in this browser under BRAINSTORM_KEY + ":v1" and leaves through copy my answers or Live's Send.
// the agent's findings are the PR board's (shared/findings.js): a card under its line, a badge on its file, a list in the
// side, kept, dismissed or replied to, and held against each finding's identity as the PR board holds them.
;(function () {
  "use strict"
  var M = window.CX_MODEL, ED = window.NB.editor, FD = window.NB.findings, KEY = window.BRAINSTORM_KEY + ":v1", E = /[?&]ephemeral\b/.test(location.search)
  var $ = function (s, r) { return (r || document).querySelector(s) }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }
  var blank = function () { return { view: "explore", open: "", trace: M.traces.length ? M.traces[0].id : "", step: "", picks: {}, ranges: {}, threads: {}, taken: {}, other: "", pins: [], draft: null, findings: {}, findingIds: {}, orphans: {} } }
  var st = blank()
  if (!E) try { var raw = localStorage.getItem(KEY); if (raw) { var o = JSON.parse(raw); for (var k in st) if (o[k] !== undefined) st[k] = o[k] } } catch (e) {}
  var names = {}, comp = {}; M.components.forEach(function (c) { names[c.id] = c.name; comp[c.id] = c })
  var traceById = {}; M.traces.forEach(function (t) { traceById[t.id] = t })
  var text = function (html) { var d = document.createElement("div"); d.innerHTML = html || ""; return d.textContent || "" }
  var findings = M.findings || []
  FD.reconcile(st, findings, text)
  if (!traceById[st.trace]) st.trace = M.traces.length ? M.traces[0].id : ""
  var specs = {}; $$("section.spec").forEach(function (s) { specs[s.dataset.spec] = s.innerHTML })
  var pages = {}; $$("article.wiki").forEach(function (a) { pages[a.dataset.pageId] = a.innerHTML })
  var concepts = {}; $$("section.cpt").forEach(function (c) { concepts[c.dataset.conceptKey] = c.innerHTML })
  // a concept named on a step or a trace: the same button a page draws, opening the concept beside the page
  var chipsOf = function (xs) { return xs && xs.length ? '<span class="concepts">' + xs.map(function (c) { return '<button type="button" class="concept" data-concept="' + esc(c.key) + '" title="where else ' + esc(c.name) + ' lives">' + esc(c.name) + "</button>" }).join("") + "</span>" : "" }
  var savedEl = $("#saved"), toastEl = $("#toast"), toastT
  function save() {
    FD.stamp(st, findings, text)
    if (E) { savedEl.textContent = "ephemeral view: nothing is kept"; return }
    var json = JSON.stringify(st)
    try { localStorage.setItem(KEY, json); savedEl.textContent = "kept in this browser" } catch (e) { savedEl.textContent = "not kept: storage blocked" }
    window.NB.threads.backup(json)
  }
  function toast(t) { toastEl.textContent = t; toastEl.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("show") }, 1800) }
  function fit(t) { if (window.NB.fit) window.NB.fit(t) }
  window.NB.themeSwitch($("#reset"))

  // ── the maps: a box opens its component, with its page under it ──
  var C = window.NB.c4({ names: names, comp: comp, open: function (id) { openComponent(id) }, toast: toast })
  var P = window.NB.panel({ el: $("#panel"), wrap: $(".rwrap"), bar: $(".bar"), onClose: function () { C.mark(null) } })
  function openComponent(id) {
    if (specs[id] === undefined) return
    var pg = M.pageOf[id]
    P.open('<div class="phead"><span class="rid">' + esc(names[id]) + '</span><button class="x" type="button" aria-label="close the panel (Esc)" title="close (Esc)" data-close>×</button></div>' + specs[id] + (pg && pages[pg] !== undefined ? '<div class="pwiki">' + pages[pg] + "</div>" : ""))
    mountThreads($("#panel"))
    C.mark(id)
  }
  function openConcept(key) {
    if (concepts[key] === undefined) return
    P.open('<div class="phead"><span class="rid">concept</span><button class="x" type="button" aria-label="close the panel (Esc)" title="close (Esc)" data-close>×</button></div><section class="cpt">' + concepts[key] + "</section>")
    C.mark(null)
  }
  function openTrace(id, n) {
    if (!traceById[id]) return
    st.trace = id; st.step = ""; view("codemap"); save(); drawSteps(); drawSide()
    var s = n ? stepOf(n) : trace().steps[0]; if (s) pickStep(s.n)
  }
  var noteView = window.NB.viewHistory(function (v) { view(v); save() })
  function view(v) {
    st.view = v === "codemap" ? "codemap" : "explore"
    $$(".views button").forEach(function (b) { b.classList.toggle("on", b.dataset.view === st.view) })
    $("#explore").hidden = st.view !== "explore"; $("#codemap").hidden = st.view !== "codemap"
    if (st.view === "explore") Object.keys(C.maps).forEach(function (k) { C.maps[k].settle() })
    else { drawSide(); drawView(); drawSteps(); var c = $("#codemap"); if (c.scrollIntoView) c.scrollIntoView({ block: "start" }); centerHit() }
    noteView(st.view)
    if (PN) PN.draw()
  }
  $$(".views button").forEach(function (b) { b.addEventListener("click", function () { view(b.dataset.view); save() }) })
  function toBox(ids) {
    view("explore"); save()
    if (!C.reveal(ids, true)) { C.mark(ids); toast("No diagram draws " + ids.map(function (x) { return names[x] || x }).join(", ")) }
  }
  document.addEventListener("click", function (e) {
    var t = e.target.closest ? e.target : null; if (!t) return
    var a = t.closest("[data-open]")
    if (a && !a.closest("#side")) { e.preventDefault(); var inPanel = !!a.closest("#panel"); openComponent(a.dataset.open); if (st.view === "explore") C.reveal([a.dataset.open], inPanel); return }
    var k = t.closest("[data-concept]")
    if (k) { e.preventDefault(); e.stopPropagation(); openConcept(k.dataset.concept); return }
    var tl = t.closest("[data-trace-link]")
    // view("codemap") brings the CodeMap into view and centres the step (main's view switch): no scroll to the top after it
    if (tl) { e.preventDefault(); openTrace(tl.dataset.traceLink, tl.dataset.stepN); return }
    var pg = t.closest("[data-page]")
    if (pg) { e.preventDefault(); view("explore"); var el = document.getElementById("p-" + pg.dataset.page); if (el) el.scrollIntoView({ block: "start", behavior: "smooth" }); return }
    var c = t.closest("[data-cite]")
    if (c) { e.preventDefault(); openCite(c.dataset.cite); return }
    var r = t.closest("[data-ring]")
    if (r) { e.preventDefault(); toBox(r.dataset.ring.split(",")); return }
    var vl = t.closest("[data-view-link]")
    if (vl) { e.preventDefault(); view(vl.dataset.viewLink); save(); if (st.view !== "codemap") scrollTo(0, 0) }
  })

  // ── the CodeMap: files at the sha, the selected trace's steps under their lines ──
  var ACTIONS = [
    { intent: "explain", label: "❓ Explain this", heading: "Explain these lines" },
    { intent: "discuss", label: "💬 Discuss", heading: "Discuss with me" },
  ]
  function where(anchor) {
    if (anchor.indexOf("c:") === 0) return names[anchor.slice(2)] || anchor.slice(2)
    var m = /^l:(.+?)#R(\d+)$/.exec(anchor); if (!m) return anchor
    var r = st.ranges[anchor], hi = +m[2]
    return "`" + m[1] + ":" + (r && r.lo < hi ? r.lo + "-" : "") + hi + "`"
  }
  var T = window.NB.threads.create({
    state: function () { return st },
    save: save,
    answers: M.answers || {},
    actions: ACTIONS,
    label: function (anchor) { return where(anchor) },
    send: function () { var b = document.getElementById("liveSend"); if (b) b.click(); else copy() },
    // a component's thread is mounted on its page section and in the panel: the other mount follows
    changed: function (anchor, from) {
      drawSide()
      $$(".thrbox .thr-mount").forEach(function (m) { if (m === from || m.dataset.anchor !== anchor) return; if (hasThread(anchor)) m.hidden = false; if (!m.hidden) T.mount(m, anchor) })
    },
  })
  function hasThread(anchor) { var t = st.threads[anchor]; return !!(t && (t.entries.length || (t.draft || "").trim())) }
  // a thread with something in it is open; the others wait behind their 💬 button
  function mountThreads(root) {
    $$(".thrbox .thr-mount", root).forEach(function (m) { if (hasThread(m.dataset.anchor)) { m.hidden = false; T.mount(m, m.dataset.anchor) } })
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-thr-open]"); if (!b) return
    e.preventDefault(); e.stopPropagation()
    var m = b.parentNode.querySelector(".thr-mount"); m.hidden = false; T.mount(m, m.dataset.anchor)
    var box = $("textarea.thr-in", m); if (box) { fit(box); box.focus() }
  })
  function trace() { return traceById[st.trace] || null }
  function findingsIn(path) { return findings.filter(function (f) { return f.file === path }) }
  function stepsIn(path) { var t = trace(); return t ? t.steps.filter(function (s) { return s.path === path }) : [] }
  function drawSide() {
    var t = trace(), on = {}; if (t) t.steps.forEach(function (s) { on[s.path] = (on[s.path] || 0) + 1 })
    var row = function (p, depth) {
      var n = Object.keys(st.threads).filter(function (a) { return a.indexOf("l:" + p + "#") === 0 && hasThread(a) }).length
      return '<button type="button" class="file' + (st.open === p ? " on" : "") + '" style="--depth:' + depth + '" data-file="' + esc(p) + '" title="' + esc(p) + '">' + esc(p.split("/").pop()) + (on[p] ? '<span class="sn" title="steps of this trace in the file">' + on[p] + "</span>" : "") + (n ? '<span class="tn" title="your threads">💬' + n + "</span>" : "") + FD.badge(findingsIn(p)) + "</button>"
    }
    $("#side").innerHTML = '<div class="sec-h">Files at <code>' + esc(M.sha.slice(0, 8)) + '</code></div><ul class="tree">' + ED.treeHtml(ED.tree(Object.keys(M.files)), row) + "</ul>"
  }
  $("#side").addEventListener("click", function (e) {
    var d = e.target.closest("[data-dir]"); if (d) { ED.shut(d, !d.classList.contains("shut")); return }
    var f = e.target.closest("[data-file]"); if (f) openFile(f.dataset.file)
  })
  var openAt = "", hit = null
  function openFile(p, lo, hi) {
    if (!M.files[p]) return
    st.open = p; hit = lo ? { lo: lo, hi: hi || lo } : null; save(); drawSide(); drawView()
    if (!centerHit()) $("#view").scrollTop = 0
  }
  // the highlighted lines, a third of the way down the code pane, scrolling only the pane: the page stays where it is;
  // when the pane does not scroll (a short file, or the narrow layout where it grows to the whole file), the page brings
  // them to the centre, and only when they are off screen or under the sticky bar, so a short file never pulls the CodeMap
  // back under the introduction; the bar is measured because it wraps onto two lines on a narrow screen
  function centerHit() {
    var v = $("#view"), r = v.querySelector("tr.hit"); if (!r) return false
    if (v.scrollHeight <= v.clientHeight) { var b = r.getBoundingClientRect(), bar = $(".bar"), top = bar ? bar.getBoundingClientRect().bottom : 0; if ((b.top < top || b.bottom > document.documentElement.clientHeight) && r.scrollIntoView) r.scrollIntoView({ block: "center" }); return true }
    v.scrollTop += r.getBoundingClientRect().top - v.getBoundingClientRect().top - v.clientHeight / 3
    return true
  }
  function drawView() {
    var f = M.files[st.open], v = $("#view")
    if (!f) { v.innerHTML = '<p class="empty">Pick a trace on the right, or a file on the left.</p>'; $("#pos").textContent = ""; return }
    var cards = {}, band = {}, cur = null, fcards = {}
    findingsIn(st.open).forEach(function (x) { (fcards[x.line] = fcards[x.line] || []).push(x) })
    stepsIn(st.open).forEach(function (s) { (cards[s.to] = cards[s.to] || []).push(s); if (s.n === st.step) cur = s })
    var lo = cur ? cur.from : hit && hit.lo, hi = cur ? cur.to : hit && hit.hi
    Object.keys(st.ranges).forEach(function (a) { if (a.indexOf("l:" + st.open + "#") === 0 && hasThread(a)) for (var n = st.ranges[a].lo; n <= st.ranges[a].hi; n++) band[n] = 1 })
    var h = '<table class="nb-code code"><colgroup><col class="no"><col></colgroup>'
    f.lines.forEach(function (l, i) {
      var n = i + 1, a = "l:" + st.open + "#R" + n, cls = (band[n] ? "inrange" : "") + (lo && n >= lo && n <= hi ? " hit" : "")
      h += '<tr id="L' + n + '"' + (cls.trim() ? ' class="' + cls.trim() + '"' : "") + '><td class="no R" data-side="R" data-line="' + n + '">' + n + '</td><td class="code">' + (l || " ") + "</td></tr>"
      ;(cards[n] || []).forEach(function (s) {
        h += '<tr class="stepcard' + (s.n === st.step ? " on" : "") + '"><td colspan="2"><div class="sc" data-step="' + esc(s.n) + '"><span class="sn">' + esc(s.n) + '</span> <code>' + esc(s.ref) + "</code> " + s.note + (s.component ? ' <button type="button" class="btn ring" data-box="' + esc(s.component) + '" title="its box on the map">⊙ ' + esc(names[s.component]) + "</button>" : "") + chipsOf(s.concepts) + "</div></td></tr>"
      })
      // the agent's findings on this line, the PR board's card, right under it
      if (fcards[n]) h += '<tr class="note fcard"><td colspan="2">' + fcards[n].map(function (x) { return FD.card(x, st.findings[x.id]) }).join("") + "</td></tr>"
      if (hasThread(a) || openAt === a) h += '<tr class="note"><td colspan="2"><div class="thr-mount" data-anchor="' + esc(a) + '"></div></td></tr>'
    })
    v.innerHTML = h + "</table>"
    $$(".thr-mount", v).forEach(function (m) { T.mount(m, m.dataset.anchor) })
    var at = st.open + (lo ? ":" + lo + (hi > lo ? "-" + hi : "") : "")
    // the same file in the IDE, at the board's sha, for the whole repository around it (#231)
    var ide = M.ide ? ' <a class="idelink" href="' + esc(M.ide + "#r=" + st.open.split("/").map(encodeURIComponent).join("/") + (lo ? ":" + lo + (hi > lo ? "-" + hi : "") : "")) + '" target="_blank" rel="noopener" data-from-label="' + esc(at) + '" title="open ' + esc(at) + ' in the IDE">open in the IDE ↗</a>' : M.ideNote ? ' <span class="idenote' + (M.ideHint ? ' soft" title="' + esc(M.ideNote + ": " + M.ideHint) : "") + '">' + esc(M.ideNote) + "</span>" : ""
    $("#pos").innerHTML = esc(at) + ide
  }
  function tidyFinding(id) { var s = st.findings[id]; if (s && !s.react && !(s.note || "").trim() && !s.open) delete st.findings[id] }
  $("#view").addEventListener("input", function (e) {
    var t = e.target; if (!t.dataset || !t.dataset.fnote) return
    var fs = st.findings[t.dataset.fnote] = st.findings[t.dataset.fnote] || {}
    fs.note = t.value; fs.open = true; fit(t); save(); drawSteps()
  })
  // a finding of the list opens its file on its line, its card in view
  function gotoFinding(id) {
    var f = findings.filter(function (x) { return x.id === id })[0]; if (!f) return
    if (st.view !== "codemap") view("codemap")
    st.step = ""; drawSteps(); openFile(f.file, f.line)
    var c = document.getElementById("ann-" + id); if (c && c.scrollIntoView) c.scrollIntoView({ block: "nearest" })
  }
  ED.gutter($("#view"), {
    path: function () { return st.open },
    pick: function (side, lo, hi) {
      var a = "l:" + st.open + "#R" + hi
      if (!hasThread(a)) st.ranges[a] = { lo: lo, hi: hi }
      openAt = a; drawView()
      var box = $('.thr-mount[data-anchor="' + a.replace(/"/g, '\\"') + '"] textarea'); if (box) box.focus()
    },
    lines: function () { var f = M.files[st.open]; return f ? f.plain : [] },
    status: function (t) { $("#pos").textContent = t },
  })
  $("#view").addEventListener("click", function (e) {
    if (e.target.closest("[data-concept]")) return
    var b = e.target.closest("[data-box]"); if (b) { e.stopPropagation(); toBox([b.dataset.box]); return }
    var fold = e.target.closest(".ann.dismissed .ann-h b"); if (fold) { fold.closest(".ann").classList.toggle("open"); return }
    var ann = e.target.closest(".ann[data-f]")
    if (ann) {
      var id = ann.dataset.f, fs = st.findings[id] = st.findings[id] || {}
      var r = e.target.closest("[data-react]")
      if (r) { fs.react = fs.react === r.dataset.react ? "" : r.dataset.react; tidyFinding(id); save(); drawView(); drawSteps(); return }
      if (e.target.closest("[data-reply]")) { fs.open = true; save(); drawView(); var ta = document.querySelector('#view [data-fnote="' + id.replace(/"/g, "") + '"]'); if (ta) ta.focus(); return }
      if (e.target.closest("[data-fclose]")) { fs.open = false; tidyFinding(id); save(); drawView(); drawSteps(); return }
      return
    }
    var s = e.target.closest("[data-step]"); if (s) pickStep(s.dataset.step)
  })

  // ── the steps: one trace at a time, numbered and nested, its checks where they are asked ──
  function stepOf(n) { var t = trace(); return t && t.steps.filter(function (s) { return s.n === n })[0] }
  function pickStep(n) {
    var s = stepOf(n); if (!s) return
    st.step = n; save(); drawSteps(); openFile(s.path, s.from, s.to)
  }
  function checkHtml(c) {
    var got = st.picks[c.id]
    return '<div class="ck' + (got === undefined ? "" : got === c.answer ? " right" : " wrong") + '" data-check="' + esc(c.id) + '"><div class="ckq"><b>Predict:</b> ' + c.q + '</div><div class="opts">' + c.options.map(function (o, i) {
      var cls = got === undefined ? "" : i === c.answer ? "ans" : i === got ? "miss" : ""
      return '<button type="button" data-pick="' + i + '"' + (cls ? ' class="' + cls + '"' : "") + (got !== undefined ? " disabled" : "") + ">" + o + "</button>"
    }).join("") + "</div>" + (got !== undefined ? '<p class="ckr">' + (got === c.answer ? "Right." : "Not this time: the answer is " + c.options[c.answer] + ".") + (c.why ? " " + c.why : "") + "</p>" : "") + "</div>"
  }
  // the findings, worst first, above the trace: each opens its card, and says what the reader did on it
  function findingsHtml() {
    if (!findings.length) return ""
    return '<div class="sec-h">Findings <b>' + findings.length + '</b></div><ul class="flist">' + findings.map(function (f) { return FD.item(f, st.findings[f.id]) }).join("") + "</ul>"
  }
  function drawSteps() {
    var t = trace(), el = $("#steps")
    if (!t) { el.innerHTML = findingsHtml() + '<p class="empty">No trace in the source.</p>'; return }
    var picker = M.traces.length > 1 ? '<div class="tpick" role="group" aria-label="traces">' + M.traces.map(function (x) { return '<button type="button" data-trace="' + esc(x.id) + '"' + (x.id === t.id ? ' class="on"' : "") + ">" + x.title + "</button>" }).join("") + "</div>" : ""
    var after = {}; t.checks.forEach(function (c) { (after[c.after || "end"] = after[c.after || "end"] || []).push(c) })
    var body = t.steps.map(function (s) {
      return '<li class="st' + (s.n === st.step ? " on" : "") + '" style="--depth:' + s.depth + '"><button type="button" class="sgo" data-step="' + esc(s.n) + '"><span class="sn">' + esc(s.n) + '</span><code>' + esc(s.ref) + "</code></button><div class=\"snote\">" + s.note + (s.component ? ' <button type="button" class="btn ring" data-box="' + esc(s.component) + '" title="its box on the map">⊙ ' + esc(names[s.component]) + "</button>" : "") + chipsOf(s.concepts) + "</div>" + (after[s.n] || []).map(checkHtml).join("") + "</li>"
    }).join("")
    el.innerHTML = findingsHtml() + picker + '<h3 class="ttl">' + t.title + "</h3>" + (t.question ? '<p class="tq">' + t.question + "</p>" : "") + (t.concepts && t.concepts.length ? '<p class="tconcepts">' + chipsOf(t.concepts) + "</p>" : "") + (t.guide ? '<details class="tguide"><summary>Why these steps</summary><div class="prose">' + t.guide + "</div></details>" : "") + '<ol class="trace">' + body + "</ol>" + (after.end || []).map(checkHtml).join("")
    if (PN) PN.draw()
  }
  $("#steps").addEventListener("click", function (e) {
    var gf = e.target.closest("[data-goto-f]"); if (gf) { gotoFinding(gf.dataset.gotoF); return }
    if (e.target.closest("[data-concept]")) return
    var b = e.target.closest("[data-box]"); if (b) { toBox([b.dataset.box]); return }
    var tr = e.target.closest("[data-trace]"); if (tr) { st.trace = tr.dataset.trace; st.step = ""; save(); drawSteps(); drawSide(); var f = trace().steps[0]; if (f) pickStep(f.n); return }
    var p = e.target.closest("[data-pick]"), ck = p && p.closest("[data-check]")
    // a prediction is made once: the first pick is the one revealed and the one that leaves with the answers
    if (ck) { if (st.picks[ck.dataset.check] === undefined) { st.picks[ck.dataset.check] = Number(p.dataset.pick); save(); drawSteps() } return }
    var s = e.target.closest("[data-step]"); if (s) pickStep(s.dataset.step)
  })
  // a citation opens its file at its lines, on the step of the selected trace that covers them when there is one
  function openCite(text) {
    var m = /^(.+?):(\d+)(?:-(\d+))?$/.exec(text); if (!m) return
    var p = m[1], lo = +m[2], hi = m[3] ? +m[3] : lo
    view("codemap"); save()
    // the tightest step that holds the cited lines, in the trace shown first, then in any other
    function best(t) { return t.steps.filter(function (x) { return x.path === p && x.from <= lo && x.to >= hi }).sort(function (a, b) { return (a.to - a.from) - (b.to - b.from) })[0] }
    var t = trace(), s = t && best(t)
    if (!s) M.traces.some(function (x) { var y = best(x); if (y) { st.trace = x.id; s = y } return !!y })
    if (s) { st.step = s.n; drawSteps() } else { st.step = ""; drawSteps() }
    openFile(p, lo, hi)
  }

  // ── comments pinned on any part of the page (shared/pins.js): a page, a component, a trace or one of its steps, or a block of the prose ──
  //   box:<map box id>   pg:<page id>   c:<component id>   tr:<trace id>   s:<trace id>:<step n>   p:<section id>:<hash of its words>
  // The CodeMap's code view is never picked (its lines take their own threads). A trace and its steps are on the page
  // only while that trace is the one shown; a pin on another trace hides (offstage) until that trace is selected again.
  var PN = window.NB_PINS_OFF ? null : window.NB.pinKeys({
    state: function () { return st }, save: save, fit: fit, key: KEY,
    targets: [
      { sel: "section.map svg g.node", key: function (el) { return "box:" + C.nodeOf(el) }, zone: function () { return "Map" }, label: function (el) { return names[C.nodeOf(el)] || C.nodeOf(el) } },
      { sel: "#steps li.st", key: function (el) { return "s:" + st.trace + ":" + el.querySelector(".sgo").dataset.step }, zone: function () { var t = trace(); return "Trace: " + (t ? t.plain : "") }, label: function (el) { var g = el.querySelector(".sgo"); return "step " + g.dataset.step + " " + g.querySelector("code").textContent } },
      { sel: "#steps h3.ttl", key: function () { return "tr:" + st.trace }, zone: function () { return "Traces" }, label: function (el) { return el.textContent } },
      { sel: "article.wiki[data-page-id]", key: function (el) { return "pg:" + el.dataset.pageId }, zone: function () { return "Pages" }, label: function (el) { return el.querySelector("h3").textContent } },
      { sel: "section.spec[data-spec]", key: function (el) { return "c:" + el.dataset.spec }, zone: function () { return "Components" }, label: function (el) { return names[el.dataset.spec] || el.dataset.spec } },
      { sel: "#concepts section.cpt[data-concept-key]", key: function (el) { return "k:" + el.dataset.conceptKey }, zone: function () { return "Concepts" }, label: function (el) { return el.querySelector("h3").firstChild.textContent.trim() } },
    ],
    // a step and a trace title are drawn only while their trace is selected: another trace's pins wait, hidden, never
    // in the tray (pm#57)
    offstage: function (k) { var m = /^(?:s|tr):([^:]+)/.exec(k); return !!m && m[1] !== st.trace },
    prose: "main header .prose, #explore .prose",
    never: "table.nb-code",
  })
  // "Ask the agent about this" (shared/contextmenu.js, the drawer's own action, never a second one) names what it is asked
  // about: a step by its lines and its trace, a trace, a page, a concept
  if (window.NB.contextmenu) window.NB.contextmenu.context(function (ctx) {
    var t = ctx.target && ctx.target.closest ? ctx.target : null; if (!t) return
    var tr = trace()
    var sc = t.closest("#view .sc[data-step], #steps li.st")
    if (sc) { var n = sc.dataset.step || (sc.querySelector(".sgo") || {}).dataset.step, s = n && stepOf(n); if (s) { ctx.ref = s.ref; ctx.label = "step " + n + " of the trace " + (tr ? tr.plain : "") } return }
    if (t.closest("#steps h3.ttl, #steps .tq, #steps .tguide")) { if (tr) ctx.label = "the trace " + tr.plain; return }
    var k = t.closest("section.cpt"); if (k) { var h = k.querySelector("h3"); if (h) ctx.label = "the concept " + h.firstChild.textContent.trim(); return }
    var pg = t.closest("article.wiki[data-page-id]"); if (pg) { var ph = pg.querySelector("h3"); if (ph) ctx.label = "the page " + ph.textContent.trim() }
  })
  // Esc ends picking and then the box before the page closes its panel
  if (PN) window.addEventListener("keydown", function (e) { if (e.key === "Escape" && PN.escape(e)) { e.preventDefault(); e.stopImmediatePropagation() } }, true)
  // the panes scroll on their own, so a pin follows its element
  if (PN) window.addEventListener("scroll", function () { PN.place() }, true)

  // ── what leaves: the checks missed first (they drive the next round), then the threads, then the pins ──
  var other = $("#comment"); other.value = st.other || ""; fit(other)
  other.addEventListener("input", function () { st.other = other.value; fit(other); save() })
  function answers(all) {
    var out = ["# " + M.title + ": my answers", "", "Read at `" + M.sha + "`.", ""]
    var picked = []; M.traces.forEach(function (t) { t.checks.forEach(function (c) { if (st.picks[c.id] !== undefined) picked.push({ t: t, c: c, got: st.picks[c.id] }) }) })
    var miss = picked.filter(function (x) { return x.got !== x.c.answer }), hit = picked.filter(function (x) { return x.got === x.c.answer })
    if (miss.length) { out.push("## Checks I missed", ""); miss.forEach(function (x) { out.push("- **" + x.t.plain + "**: " + x.c.plainQ + " I predicted \"" + x.c.plain[x.got] + "\"; it is \"" + x.c.plain[x.c.answer] + "\".") }); out.push("") }
    if (hit.length) { out.push("## Checks I got", ""); hit.forEach(function (x) { out.push("- **" + x.t.plain + "**: " + x.c.plainQ) }); out.push("") }
    var fl = findings.filter(function (f) { var s = st.findings[f.id]; return s && (s.react || (s.note || "").trim()) }).map(function (f) { var s = st.findings[f.id]; return FD.line(f, f.severity, s, (s.note || "").trim(), text) })
    if (fl.length) out.push("## On the agent's findings", "", fl.join("\n"), "")
    var thr = T.exportMd(); if (thr) out.push(thr.replace(/\s+$/, ""), "")
    var t = String(st.other || "").trim(); if (t) out.push("## Anything else", "", t, "")
    // a note that taken pins were not repeated is never an answer on its own (copy says "Nothing changed yet")
    var pinned = PN ? PN.exportLines(all) : { lines: [], skipped: 0 }, had = out.length > 4
    if (pinned.lines.length || (pinned.skipped && had)) {
      out.push.apply(out, pinned.lines)
      if (pinned.skipped) out.push("- Already received, not repeated: " + pinned.skipped + " (shift-click copy my answers for everything)")
      out.push("")
    }
    return out.join("\n").replace(/\n{3,}/g, "\n\n")
  }
  window.brainstormAnswers = answers
  window.brainstormItems = function () { return T.items().concat(PN ? PN.items() : []) }
  window.brainstormTake = function (items) { (items || []).forEach(function (it) { if (it.key.indexOf("p:") === 0) st.taken[it.key] = it.text }); if (T.take) T.take(items); if (PN) PN.draw() }
  window.brainstormEffects = function (map) { if (PN) PN.setEffects(map) }
  function copy(all) {
    var t = answers(all)
    if (t.split("\n").filter(function (l) { return l.trim() }).length < 3) return toast("Nothing answered yet")
    navigator.clipboard.writeText(t).then(function () { toast("Answers copied") }, function () { toast("The browser blocked the clipboard") })
  }
  $("#copyAll").addEventListener("click", function (e) { copy(e.shiftKey) })
  addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "Enter" || e.code === "NumpadEnter") && !document.getElementById("liveSend")) { e.preventDefault(); return copy(false) }
    var ae = document.activeElement, typing = !!ae && (ae.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || !!(ae.closest && ae.closest("[contenteditable]:not([contenteditable=false])")))
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === "e") { view("explore"); save() } else if (e.key === "m") { view("codemap"); save() }
    else if ((e.key === "j" || e.key === "k") && st.view === "codemap" && trace()) {
      var ss = trace().steps, i = ss.map(function (s) { return s.n }).indexOf(st.step)
      var nx = ss[Math.max(0, Math.min(ss.length - 1, i + (e.key === "j" ? 1 : -1)))]; if (nx) pickStep(nx.n)
    }
  })
  var resetArmed = 0
  $("#reset").addEventListener("click", function () {
    var b = $("#reset")
    if (Date.now() - resetArmed > 3000) { resetArmed = Date.now(); b.textContent = "click again to clear"; setTimeout(function () { b.textContent = "reset" }, 3000); return }
    st = blank(); if (!E) try { localStorage.removeItem(KEY) } catch (e) {}
    window.NB.threads.backupReset(); b.textContent = "reset"; other.value = ""; save(); view(st.view)
  })
  var top = $("[data-top]"); if (top) top.addEventListener("click", function () { scrollTo(0, 0) })
  if (!st.open || !M.files[st.open]) { var first = trace() && trace().steps[0]; st.open = first ? first.path : Object.keys(M.files)[0] || ""; if (first && !st.step) st.step = first.n }
  view(st.view)
  // the steps are drawn even while the Explore view is up, so a pin on one is found rather than waiting in the tray
  if (st.view === "explore") drawSteps()
  mountThreads(document)
  if (PN) PN.start()
  var h = /^#c-(.+)$/.exec(location.hash); if (h && names[h[1]]) openComponent(h[1])
})()
