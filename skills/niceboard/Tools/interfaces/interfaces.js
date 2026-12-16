// The Interfaces Niceboard's runtime: a file tree, one file at a time in the editor (shared/editor.js reads the
// gestures on the line numbers), threads under the lines (shared/threads.js), a verdict per file, and the
// lifecycle bar's Next (shared/lifecycle.js). What the reader writes stays in this browser under
// BRAINSTORM_KEY + ":v1" and leaves through copy my answers or Live's Send. `?ephemeral` reads and writes nothing.
;(function () {
  "use strict"
  var M = window.IFACE_MODEL, ED = window.NB.editor, KEY = window.BRAINSTORM_KEY + ":v1", E = /[?&]ephemeral\b/.test(location.search)
  var $ = function (s, r) { return (r || document).querySelector(s) }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }
  var blank = function () { return { verdict: {}, ranges: {}, threads: {}, taken: {}, other: "", open: "", parked: {}, pins: [], draft: null } }
  var st = blank()
  if (!E) try { var raw = localStorage.getItem(KEY); if (raw) { var o = JSON.parse(raw); for (var k in st) if (o[k] !== undefined) st[k] = o[k] } } catch (e) {}
  var byPath = {}; M.files.forEach(function (f) { byPath[f.path] = f })
  var VERB = { accept: "accepted", rework: "rework", drop: "dropped" }
  var savedEl = $("#saved"), toastEl = $("#toast"), toastT
  function save() {
    if (E) { savedEl.textContent = "ephemeral view: nothing is kept"; return }
    var json = JSON.stringify(st)
    try { localStorage.setItem(KEY, json); savedEl.textContent = "kept in this browser" } catch (e) { savedEl.textContent = "not kept: storage blocked" }
    window.NB.threads.backup(json)
  }
  function toast(t) { toastEl.textContent = t; toastEl.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("show") }, 1800) }
  window.NB.themeSwitch($("#reset"))
  // the introduction folds away once read, and stays folded for this board in this browser
  var intro = $("#intro"), IKEY = KEY + ":intro"
  if (intro) {
    try { if (localStorage.getItem(IKEY) === "closed") intro.open = false } catch (e) {}
    // a fold moves everything below it: the pins follow (PN is set further down, once the page is wired)
    intro.addEventListener("toggle", function () { try { localStorage.setItem(IKEY, intro.open ? "open" : "closed") } catch (e) {} if (typeof PN !== "undefined" && PN) PN.place() })
  }

  // ── threads: one per commented line or block, anchored on the block's last line ──
  var ACTIONS = [
    { intent: "discuss", label: "💬 Discuss", heading: "Discuss with me" },
    { intent: "rework", label: "✎ Rework this file", heading: "Rework these lines" },
  ]
  function where(anchor) {
    var m = /^f:(.+?)(?:#R(\d+))?$/.exec(anchor); if (!m) return anchor
    var r = st.ranges[anchor], hi = +m[2], f = byPath[m[1]]
    // a single line a human-table row came from is named by that row too, so the export says which field it is on
    var row = m[2] && !(r && r.lo < hi) && f && f.rows && f.rows[hi]
    return "`" + m[1] + (m[2] ? ":" + (r && r.lo < hi ? r.lo + "-" : "") + hi : "") + "`" + (row ? " (row " + codeSpan(row) + ")" : "")
  }
  // a markdown code span that holds any text: its fence is longer than the longest run of backticks inside
  function codeSpan(t) {
    var runs = String(t).match(/`+/g) || [], n = runs.reduce(function (a, r) { return Math.max(a, r.length) }, 0) + 1, f = new Array(n + 1).join("`")
    var pad = /^`|`$/.test(t) ? " " : ""
    return f + pad + t + pad + f
  }
  var T = window.NB.threads.create({
    state: function () { return st },
    save: save,
    answers: M.answers || {},
    actions: ACTIONS,
    label: function (anchor) { return where(anchor) },
    send: function () { var b = document.getElementById("liveSend"); if (b) b.click(); else copy() },
    // one anchor can be mounted twice (under a table row and under its code line): redraw the other mount
    // a comment started by mistake closes (pm#101): written words are parked with the board's state, so they
    // survive a reload, and come back when the same line is opened again; a thread with sent comments is never
    // dropped; the box goes, the selection clears, focus returns to the line
    close: function (anchor, draft) {
      if (draft) { st.parked[anchor] = draft; var t = T.thread(anchor); t.draft = ""; if (!t.entries.length) delete st.threads[anchor]; save() }
      if (openAt === anchor) openAt = ""
      drawView()
      try { getSelection().removeAllRanges() } catch (e) {}
      var m = /#R(\d+)$/.exec(anchor), back = $('.human [data-row-comment="' + anchor.replace(/"/g, '\\"') + '"]') || (m && $('#view td.no.R[data-line="' + m[1] + '"]')) || (!m && $("#view .fh [data-file-comment]"))
      if (back) { if (back.tagName !== "BUTTON") back.tabIndex = -1; back.focus() }
    },
    changed: function (anchor, from) { $$('.thr-mount[data-anchor="' + anchor.replace(/"/g, '\\"') + '"]').forEach(function (m) { if (m !== from) T.mount(m, anchor) }); drawSide() },
  })
  function hasThread(anchor) { var t = st.threads[anchor]; return !!(t && (t.entries.length || (t.draft || "").trim())) }
  function threadsIn(path) { return Object.keys(st.threads).filter(function (a) { return (a === "f:" + path || a.indexOf("f:" + path + "#") === 0) && hasThread(a) }).length }

  // ── the tree: files grouped by the component whose interface they realise ──
  function statusOf(f) { return st.verdict[f.path] ? VERB[st.verdict[f.path]] : f.status }
  function row(p, depth) {
    var f = byPath[p], s = statusOf(f), n = threadsIn(p)
    // the row's 💬 sits beside the row, never inside it: a button cannot hold a button (pm#108)
    return '<button type="button" class="file' + (st.open === p ? " on" : "") + '" style="--depth:' + depth + '" data-open="' + esc(p) + '" title="' + esc(p) + '"><span class="st s-' + esc(s) + '" title="' + esc(s) + '">' + { draft: "·", accepted: "✓", rework: "✎", dropped: "✕" }[s] + '</span><span class="fn">' + esc(p.split("/").pop()) + '</span><span class="meta">' + (f.interface ? '<span class="iface">' + esc(f.interface) + "</span>" : "") + (n ? '<span class="badge me" title="your comments">' + n + "</span>" : "") + "</span></button>" + '<button type="button" class="fcm-row" data-file-comment="' + esc(p) + '" title="comment on this file (c)" aria-label="comment on ' + esc(p) + '">💬</button>'
  }
  function drawSide() {
    var done = M.files.filter(function (f) { return st.verdict[f.path] }).length
    // one row per component, never folded into its files' folders, then each component's own path tree
    var groups = []; M.files.forEach(function (f) { if (groups.indexOf(f.group) < 0) groups.push(f.group) })
    $("#side").innerHTML = '<div class="sec-h">Files <span class="n">' + done + "/" + M.files.length + ' with your verdict</span></div><ul class="tree">' + groups.map(function (g) {
      return '<li><button type="button" class="dir grp" style="--depth:0" data-dir="' + esc(g) + '">' + esc(g) + '</button><ul class="tree">' + ED.treeHtml(ED.tree(M.files.filter(function (f) { return f.group === g }).map(function (f) { return f.path })), row, 1) + "</ul></li>"
    }).join("") + "</ul>"
    $("#verdictN").textContent = done + "/" + M.files.length + " decided"
  }
  $("#side").addEventListener("click", function (e) {
    var d = e.target.closest("[data-dir]"); if (d) { ED.shut(d, !d.classList.contains("shut")); return }
    var o = e.target.closest("[data-open]"); if (o) openFile(o.dataset.open)
  })

  // ── the editor: one file, its header, its lines, the threads under them ──
  function openFile(p) { if (!byPath[p]) return; st.open = p; save(); drawSide(); drawView(); $("#view").scrollTop = 0 }
  function drawView() {
    var f = byPath[st.open], v = $("#view")
    if (!f) { v.innerHTML = '<p class="empty">Pick a file on the left. Each one is a contract the implementation will start from; give it a verdict and comment on any line.</p>'; return }
    var band = {}
    Object.keys(st.ranges).forEach(function (a) { if (a.indexOf("f:" + f.path + "#") === 0 && hasThread(a)) for (var n = st.ranges[a].lo; n <= st.ranges[a].hi; n++) band[n] = 1 })
    // the human view leads; the code is for agents, folded unless the file has nothing else to show (pm#99)
    // the whole file's thread sits at its top, under the header (pm#108); a human-table row with no code line
    // anchors there too
    var fa = "f:" + f.path
    var h = f.header + (hasThread(fa) || openAt === fa ? '<div class="fcomm"><div class="thr-mount" data-anchor="' + esc(fa) + '"></div></div>' : "") + (f.human ? '<section class="human" id="' + humanId(f.path) + '" data-path="' + esc(f.path) + '">' + f.human + "</section>" : "")
    h += '<details class="codebox"' + (f.human && !codeOpen[f.path] ? "" : " open") + ' data-code="' + esc(f.path) + '"><summary>Code (for agents)</summary><table class="nb-code code"><colgroup><col class="no"><col></colgroup>'
    f.lines.forEach(function (l, i) {
      var n = i + 1, a = "f:" + f.path + "#R" + n
      h += '<tr id="r-R' + n + '"' + (band[n] ? ' class="inrange"' : "") + '><td class="no R" data-side="R" data-line="' + n + '">' + n + '</td><td class="code">' + (l || " ") + "</td></tr>"
      if (hasThread(a) || openAt === a) h += '<tr class="note"><td colspan="2"><div class="thr-mount" data-anchor="' + esc(a) + '"></div></td></tr>'
    })
    v.innerHTML = h + "</table></details>"
    // a row of a human table carries the code line it came from: its thread opens under the row, the same thread as
    // under that code line
    $$(".human tr[data-anchor]", v).forEach(function (tr) {
      var a = tr.dataset.anchor
      if (!hasThread(a) && openAt !== a) return
      var note = document.createElement("tr"); note.className = "note"
      note.innerHTML = '<td colspan="' + tr.children.length + '"><div class="thr-mount" data-anchor="' + esc(a) + '"></div></td>'
      tr.parentNode.insertBefore(note, tr.nextSibling)
    })
    var mine = st.verdict[f.path]
    $$("[data-verdict]", v).forEach(function (b) { b.classList.toggle("on", b.dataset.verdict === mine) })
    $$(".thr-mount", v).forEach(function (m) { T.mount(m, m.dataset.anchor) })
    // the file and its test, once they exist at the board's commit, open in the IDE (#231)
    var enc = function (p) { return p.split("/").map(encodeURIComponent).join("/") }
    var go = function (href, p, what) { return href ? ' <a class="idelink" href="' + esc(href + "#r=" + enc(p)) + '" target="_blank" rel="noopener" data-from-label="' + esc(p) + '" title="open ' + esc(p) + ' in the IDE">' + what + " ↗</a>" : "" }
    $("#pos").innerHTML = esc(f.path) + go(f.ide, f.path, "in the IDE") + go(f.ideTest, f.test, "its test")
    // the view was drawn anew: each pin finds its element again, and one on another file's view hides
    if (typeof PN !== "undefined" && PN) PN.place()
  }
  var openAt = "", codeOpen = {}
  // the id a file's human view carries, so a pin on its prose is keyed by its file (p:hv-<path>:<hash>). Injective:
  // letters and digits stay, every other character (the underscore too) becomes _<hex code>_, so ui/a_b.ts and
  // ui/a/b.ts never share an id
  function humanId(p) { return "hv-" + String(p).replace(/[^A-Za-z0-9]/g, function (c) { return "_" + c.charCodeAt(0).toString(16) + "_" }) }
  var pathOfHuman = {}; M.files.forEach(function (f) { pathOfHuman[humanId(f.path)] = f.path })
  // reopening a line whose comment was closed with words in it brings the words back
  function reopen(a) { if (st.parked[a] !== undefined) { T.setDraft(a, st.parked[a]); delete st.parked[a] } }
  $("#view").addEventListener("toggle", function (e) { var d = e.target; if (d.dataset && d.dataset.code) codeOpen[d.dataset.code] = d.open }, true)
  // a comment on a human-table row is the thread of the code line it came from (or of the file, for a row with none)
  // a quote carried by "Comment on the selection" is added to what the box already holds, with an empty line between
  function quoteInto(box, text) {
    if (!text) return
    if (!box) return toast("The comment box is not open: the quote was not added")
    box.value = box.value.trim() ? box.value.replace(/\s*$/, "\n\n") + text : text
    box.dispatchEvent(new box.ownerDocument.defaultView.Event("input", { bubbles: true }))
  }
  function rowComment(a, text) {
    var m = /#R(\d+)$/.exec(a)
    if (!m) return fileComment(a.replace(/^f:/, ""), text)
    if (!hasThread(a)) st.ranges[a] = { lo: +m[1], hi: +m[1] }
    reopen(a); openAt = a; drawView()
    var box = $('.human .thr-mount[data-anchor="' + a.replace(/"/g, '\\"') + '"] textarea') || $('#view .thr-mount[data-anchor="' + a.replace(/"/g, '\\"') + '"] textarea'); quoteInto(box, text); if (box) box.focus()
  }
  $("#view").addEventListener("click", function (e) {
    var b = e.target.closest("[data-row-comment]"); if (!b) return
    rowComment(b.dataset.rowComment)
  })
  // a comment on the whole file, from its header or its tree row, or c on the focused row (pm#108)
  function fileComment(p, text) {
    if (!byPath[p]) return
    if (st.open !== p) openFile(p)
    var a = "f:" + p
    reopen(a); openAt = a; drawView()
    var box = $('#view .fcomm .thr-mount textarea'); quoteInto(box, text); if (box) box.focus()
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-file-comment]"); if (!b) return
    e.preventDefault(); fileComment(b.dataset.fileComment)
  })
  $("#side").addEventListener("keydown", function (e) {
    if (e.key !== "c" || e.ctrlKey || e.metaKey || e.altKey) return
    var r = e.target.closest && e.target.closest("[data-open]"); if (!r) return
    e.preventDefault(); fileComment(r.dataset.open)
  })
  var gutter = ED.gutter($("#view"), {
    path: function () { return st.open },
    pick: function (side, lo, hi) {
      var a = "f:" + st.open + "#R" + hi
      if (!hasThread(a)) st.ranges[a] = { lo: lo, hi: hi }
      reopen(a); openAt = a; drawView()
      var box = $('.thr-mount[data-anchor="' + a.replace(/"/g, '\\"') + '"] textarea'); if (box) box.focus()
    },
    lines: function () { var f = byPath[st.open]; return f ? f.plain : [] },
    status: function (t) { $("#pos").textContent = t },
  })
  $("#view").addEventListener("click", function (e) {
    var b = e.target.closest("[data-verdict]"); if (!b) return
    var p = st.open, v = b.dataset.verdict
    if (st.verdict[p] === v) delete st.verdict[p]; else st.verdict[p] = v
    save(); drawView(); drawSide(); paintCoverage()
  })
  // ] and [ walk the files in tree order, as the PR board does
  addEventListener("keydown", function (e) {
    if (e.target.closest && e.target.closest("textarea, input")) return
    if (e.key !== "]" && e.key !== "[") return
    var order = $$("#side [data-open]").map(function (x) { return x.dataset.open }), i = order.indexOf(st.open)
    openFile(order[(i + (e.key === "]" ? 1 : order.length - 1)) % order.length] || order[0])
  })
  // a chip on the coverage strip opens the file that realises it
  $$("[data-cover]").forEach(function (c) { c.addEventListener("click", function (e) { e.preventDefault(); if (c.dataset.cover) openFile(c.dataset.cover) }) })

  // ── each chip's status, live from the verdicts (pm#105): rework outranks pending, pending outranks accepted, and a
  // chip with no file left is dropped, which is a gap ──
  var ICON = { accepted: "✓", pending: "⋯", rework: "✎", dropped: "✕" }
  function chipState(all) {
    var live = all.filter(function (p) { return statusOf(byPath[p]) !== "dropped" }).map(function (p) { return statusOf(byPath[p]) })
    return !live.length ? "dropped" : live.indexOf("rework") >= 0 ? "rework" : live.some(function (s) { return s !== "accepted" }) ? "pending" : "accepted"
  }
  function paintCoverage() {
    var gaps = 0, cover = M.cover || { interfaces: [], musts: [] }
    ;["interfaces", "musts"].forEach(function (kind) {
      var tally = { accepted: 0, pending: 0, rework: 0, dropped: 0 }
      cover[kind].forEach(function (c) {
        var el = $('[data-cv="' + c.id.replace(/"/g, '\\"') + '"]'); if (!el) return
        var s = chipState(c.all), live = c.all.filter(function (p) { return statusOf(byPath[p]) !== "dropped" })
        tally[s]++
        el.dataset.status = s
        el.className = "cv s-" + s + (s === "dropped" ? " gap" : "")
        el.querySelector(".cvi").textContent = ICON[s]
        el.dataset.cover = live[0] || c.all[0] || ""
        // a property, never markup: a path stays text in the tooltip
        el.title = c.title + (c.all.length ? ": " + c.all.map(function (p) { return p + " (" + statusOf(byPath[p]).replace("draft", "pending") + ")" }).join(", ") : ": realised by no file")
      })
      var n = $('[data-cvn="' + kind + '"]'); if (!n) return
      var total = cover[kind].length, miss = tally.dropped
      var head = miss ? miss + " of " + total + (kind === "musts" ? " carried by no file" : " not realised") : "all " + total + (kind === "musts" ? " carried" : " realised")
      var parts = ["accepted", "pending", "rework"].filter(function (k) { return tally[k] }).map(function (k) { return tally[k] + " " + k })
      n.textContent = head + (parts.length ? " · " + parts.join(", ") : "")
      n.classList.toggle("bad", !!miss)
      gaps += miss
    })
    var g = $("#gapN"); if (g) { g.textContent = gaps ? gaps + " gap" + (gaps === 1 ? "" : "s") : "no gap"; g.classList.toggle("warn", !!gaps); g.classList.toggle("ok", !gaps) }
  }

  // ── comments pinned on any part of the page (shared/pins.js): the introduction, a file's human view, the coverage
  // chips (pm#48; any precise zone, 2026-11-15) ──
  //   p:intro:<hash>              a block of the introduction
  //   p:hv-<path>:<hash>          a paragraph, list point, heading or table of a file's human view, named by its path
  //   hr:hv-<path>:<hash>         a row of a table in a file's human: markdown, keyed by its words (~2 for a repeat)
  //   hh:hv-<path>:<hash>         an h1 or h2 of that markdown, the same way
  //   cv:<id>                     a chip of the coverage strip
  // A part that already takes its own comment is lit like any part, and a pick opens that comment, never a pin (`own`):
  // a human-table row is its code line's thread, the file header is the file's comment. The code view's lines take
  // line comments and the tree its rows' comments, so neither is picked: one element, one comment system.
  // a row of a markdown table, or a top heading, in the human view has no id: it is keyed by its file and its words,
  // as prose is (the shared prose reading takes h3 and below; a file's own markdown may start at h1 or h2)
  function wordsOf(el) { return String(el.textContent || "").replace(/\s+/g, " ").trim().toLowerCase().slice(0, 120) }
  function humanKey(prefix, within) {
    return function (el) {
      var sec = el.closest(".human"), w = wordsOf(el), h = 5381, n = 0
      for (var i = 0; i < w.length; i++) h = ((h << 5) + h + w.charCodeAt(i)) | 0
      $$(within, sec).some(function (x) { if (wordsOf(x) === w) n++; return x === el })
      return prefix + sec.id + ":" + (h >>> 0).toString(36) + (n > 1 ? "~" + n : "")
    }
  }
  var fileOf = function (el) { return el.closest(".human").dataset.path }
  var PN = window.NB_PINS_OFF ? null : window.NB.pinKeys({
    state: function () { return st }, save: save, fit: window.NB.fit, key: KEY,
    targets: [
      { sel: "#view .human .hprose tbody tr", key: humanKey("hr:", ".hprose tbody tr"), zone: fileOf, label: function (el) { return $$("td, th", el).map(function (c) { return c.textContent.trim() }).join(" · ") } },
      { sel: "#view .human .hprose h1, #view .human .hprose h2", key: humanKey("hh:", ".hprose h1, .hprose h2"), zone: fileOf, label: function (el) { return el.textContent } },
      { sel: "#coverage [data-cv]", key: function (el) { return "cv:" + el.dataset.cv }, zone: function () { return "Coverage" }, label: function (el) { return el.title || el.dataset.cv } },
    ],
    own: [
      { sel: "#view .human tr[data-anchor]", open: function (el, text) { rowComment(el.dataset.anchor, text) } },
      { sel: "#view header.fh", open: function (el, text) { fileComment(st.open, text) } },
    ],
    prose: "#intro, #view .human",
    redraws: true,
    zone: function (sec) { return sec && sec.dataset && sec.dataset.path ? sec.dataset.path : null },
    // a pin on another file's human view is simply not drawn now: it hides until that file is open again. A pin on a
    // file the source no longer has is not offstage: it is lost, and goes to the tray
    offstage: function (key) { var m = /^(?:p|hr|hh):(hv-[^:]+):/.exec(key); return !!m && pathOfHuman[m[1]] !== undefined && humanId(st.open) !== m[1] },
    never: "table.nb-code, #side, #view .fcomm, #view .human tr.note",
    // c on a focused tree row opens that file's comment, never picking
    keyBlocked: function (e) { return !!(e.target && e.target.closest && e.target.closest("#side [data-open]")) },
  })
  // Esc ends picking and then the box before anything else closes
  if (PN) window.addEventListener("keydown", function (e) { if (e.key === "Escape" && PN.escape(e)) { e.preventDefault(); e.stopImmediatePropagation() } }, true)
  // the panes scroll on their own, so a pin follows its element
  if (PN) window.addEventListener("scroll", function () { PN.place() }, true)

  // ── what leaves: the verdicts, then every thread with its file and lines, then the pins ──
  function answers(all) {
    var out = ["# " + M.title + ": my answers", ""]
    var decided = M.files.filter(function (f) { return st.verdict[f.path] })
    if (decided.length) { out.push("## Verdicts", ""); decided.forEach(function (f) { out.push("- `" + f.path + "`: " + VERB[st.verdict[f.path]] + (f.interface ? " (" + f.interface + ")" : "")) }); out.push("") }
    var thr = T.exportMd(); if (thr) out.push(thr.replace(/\s+$/, ""), "")
    // a note that taken pins were not repeated is never an answer on its own (copy says "Nothing changed yet")
    var pinned = PN ? PN.exportLines(all) : { lines: [], skipped: 0 }, had = out.length > 2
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
    if (t.split("\n").filter(function (l) { return l.trim() }).length < 2) return toast("Nothing written yet")
    navigator.clipboard.writeText(t).then(function () { toast("Answers copied") }, function () { toast("The browser blocked the clipboard") })
  }
  $("#copyAll").addEventListener("click", function (e) { copy(e.shiftKey) })
  addEventListener("keydown", function (e) { if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "Enter" || e.code === "NumpadEnter") && !document.getElementById("liveSend")) { e.preventDefault(); copy() } })
  // the accepted files as issue seeds, as the next stage's board imports them (pm#74 b); the build writes the same
  // file beside the board from the source's accepted statuses
  $("#seeds").addEventListener("click", function () {
    // the build's own seed per file (seedOf), so the download is the file the build writes, for the reader's verdicts
    var seeds = M.files.filter(function (f) { return statusOf(f) === "accepted" }).map(function (f) { return f.seed })
    if (!seeds.length) return toast("No file accepted yet")
    var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify({ source: M.source, seeds: seeds }, null, 2) + "\n"], { type: "application/json" })); a.download = (KEY.replace(/^brainstorm:|\.html:v1$/g, "") || "interfaces") + ".issues.json"; a.click()
  })
  var resetArmed = 0
  $("#reset").addEventListener("click", function () {
    var b = $("#reset")
    if (Date.now() - resetArmed > 3000) { resetArmed = Date.now(); b.textContent = "click again to clear"; setTimeout(function () { b.textContent = "reset" }, 3000); return }
    st = blank(); if (!E) try { localStorage.removeItem(KEY) } catch (e) {}
    window.NB.threads.backupReset(); b.textContent = "reset"; save(); drawSide(); drawView(); paintCoverage()
  })

  // the title goes back to the very top: the page, the editor and the tree, the hash cleared (pm#97); a button,
  // so it takes focus and Enter like a click, and a reader who asked for less motion gets a jump
  $("#toTop").addEventListener("click", function () {
    var behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
    ;[document.scrollingElement || document.documentElement, $(".ed"), $("#side")].forEach(function (el) { if (el && el.scrollTo) el.scrollTo({ top: 0, behavior: behavior }) })
    if (location.hash) history.replaceState(null, "", location.pathname + location.search)
  })
  window.NB.lifecycle({ settled: function () { return M.files.filter(function (f) { return statusOf(f) === "accepted" }).map(function (f) { return "- `" + f.path + "` with `" + f.test + "`" }).join("\n") } })
  // #f=<path> opens that file: the Implementation board's plan cards link each file to its contract here
  var deep = /^#f=(.+)$/.exec(location.hash), want = null
  if (deep) try { want = decodeURIComponent(deep[1]) } catch (e) {}
  if (want && byPath[want]) st.open = want
  if (!st.open || !byPath[st.open]) st.open = M.files[0].path
  drawSide(); drawView(); paintCoverage()

  // search (pm#107): Ctrl+F or / in the open file, Ctrl+Shift+F across the board, Ctrl+P a file by name
  function threadsOf(p) {
    var out = [], mine = function (a) { return a === "f:" + p || a.indexOf("f:" + p + "#") === 0 }, lineOf = function (a) { var m = /#R(\d+)$/.exec(a); return m ? +m[1] : null }
    Object.keys(st.threads).forEach(function (a) { if (mine(a)) st.threads[a].entries.forEach(function (e) { out.push({ line: lineOf(a), text: e.text }) }) })
    Object.keys(M.answers || {}).forEach(function (a) { if (mine(a)) M.answers[a].forEach(function (x) { out.push({ line: lineOf(a), text: x.text }) }) })
    return out
  }
  ED.search({
    root: $(".ide"),
    view: function () { return $("#view") },
    files: function () { return M.files.map(function (f) { return { path: f.path, lines: f.plain, human: f.human || "", threads: threadsOf(f.path) } }) },
    open: function (p, line) {
      openFile(p); if (!line) return
      codeOpen[p] = true; drawView()
      var r = $("#r-R" + line); if (!r) return
      r.classList.remove("flash"); void r.offsetWidth; r.classList.add("flash")
      if (r.scrollIntoView) r.scrollIntoView({ block: "center" })
    },
  })
  if (PN) PN.start()
})()
