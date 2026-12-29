// The editor every niceboard anchored to code shares (the PR board, the interfaces board), inlined before the
// template's runtime as window.NB.editor. It knows files and lines, never a template: what a row shows, what a
// pick opens and where the status goes are the template's.
//
//   NB.editor.tree(paths)                         the folder tree of a list of paths
//   NB.editor.treeHtml(node, fileRow)             its <li> rows; fileRow(path, depth) draws a file's button
//   NB.editor.shut(dirButton, on)                 fold a folder row or open it again
//   NB.editor.blockEnd(lines, start)              the last line of the declaration starting at `start`
//   var G = NB.editor.gutter(view, { path, pick, lines, status })
//     path()                 the file the view shows, so a Shift+click extends only within it
//     pick(side, lo, hi)     a line (lo === hi) or a block was picked: open the comment there
//     lines(side)            the file's plain-text lines on that side, for Alt+click
//     status(text)           where "selecting lines a–b" is shown while dragging
//   G.rows(side, a, b)       the rows between two lines on one side, as drawn
//
//   var S = NB.editor.search({ root, view, files, open })     (pm#107)
//     root                   the IDE: the search keys are the board's only after a pointer or focus lands in it
//     view()                 the element showing the open file, searched in place by Ctrl+F or /
//     files()                [{ path, lines, human, threads: [{ line, text }] }] for Ctrl+Shift+F and Ctrl+P;
//                            human may be HTML, its text is what is searched
//     open(path, line)       open a file, on a line when one is given
//     repo                   optional, the files the board does not carry: { paths, grep, offline }
//       paths                every path of the repository; Ctrl+P lists those that are not in files() after the
//                            changed ones, which are marked
//       grep(q, { matchCase, word })   a promise of { hits: [{ path, line, text }], capped, cap } from a server that
//                            searches the repository, or null when none answers; its hits follow files()' own in
//                            Ctrl+Shift+F, a path already in files() left out
//       offline              what the panel says when grep is null
//
// The view's line numbers are td.no[data-side][data-line], its code td.code (.L or .R in a split view). One
// line is a click; a press on a line number and a drag over others of the same side is a block; Shift+click
// extends from the last line picked; Alt+click on a declaration picks its block.
;(function (root) {
  "use strict"
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }

  function tree(paths) {
    var top = {}
    paths.forEach(function (p) { var n = top; p.split("/").forEach(function (part, i, all) { if (i === all.length - 1) (n.__files = n.__files || []).push(p); else n = n[part] = n[part] || {} }) })
    return top
  }
  // a directory with a single child directory and no files is shown as one row, a/b/c, as editors do
  function treeHtml(node, fileRow, depth, prefix) {
    depth = depth || 0; prefix = prefix || ""
    var out = ""
    Object.keys(node).filter(function (k) { return k !== "__files" }).sort().forEach(function (k) {
      var name = k, child = node[k]
      while (!child.__files && Object.keys(child).length === 1) { var only = Object.keys(child)[0]; name += "/" + only; child = child[only] }
      var path = prefix + name
      out += '<li><button type="button" class="dir" style="--depth:' + depth + '" data-dir="' + esc(path) + '">' + esc(name) + "</button><ul class=\"tree\">" + treeHtml(child, fileRow, depth + 1, path + "/") + "</ul></li>"
    })
    ;(node.__files || []).sort().forEach(function (p) { out += "<li>" + fileRow(p, depth) + "</li>" })
    return out
  }
  function shut(d, on) { d.classList.toggle("shut", on); var ul = d.nextElementSibling; if (ul) ul.hidden = on }

  // Alt+click on a declaration (a function, a struct, a class, an impl) picks its whole block: from that line to
  // the brace that closes it, or, for an indented language with no brace, to the end of its indentation. A
  // heuristic until the SCIP index gives real symbol ranges (decided 2026-10-14).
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

  function gutter(view, cfg) {
    var drag = null, lastPick = null
    var $ = function (s, r) { return (r || view).querySelector(s) }
    var $$ = function (s, r) { return Array.prototype.slice.call((r || view).querySelectorAll(s)) }
    function lineCell(t) { var no = t && t.closest && t.closest("td.no"); return no && no.dataset.line ? no : null }
    function rows(side, a, b) {
      var lo = Math.min(a, b), hi = Math.max(a, b), out = []
      for (var n = lo; n <= hi; n++) { var no = $('td.no.' + side + '[data-line="' + n + '"]'); if (no) out.push(no.parentElement) }
      return out
    }
    // the selection paints the cells of its own side (both columns in the unified view), over any diff colour
    function sideCells(row, side) { return $$("td." + side, row).concat($$("td.code:not(.L):not(.R)", row)) }
    function paint() {
      $$(".selc").forEach(function (c) { c.classList.remove("selc", "selTop", "selEnd") })
      if (!drag) return
      var rs = rows(drag.side, drag.from, drag.to)
      rs.forEach(function (r, i) { sideCells(r, drag.side).forEach(function (c) { c.classList.add("selc"); if (i === 0) c.classList.add("selTop"); if (i === rs.length - 1) c.classList.add("selEnd") }) })
      if (cfg.status) cfg.status("selecting " + (drag.side === "L" ? "old" : "new") + " lines " + Math.min(drag.from, drag.to) + "–" + Math.max(drag.from, drag.to) + " · release to comment")
    }
    function pick(side, from, to) {
      var lo = Math.min(from, to), hi = Math.max(from, to)
      lastPick = { path: cfg.path(), side: side, line: hi }
      drag = null
      cfg.pick(side, lo, hi)
    }
    view.addEventListener("mousedown", function (e) {
      var no = lineCell(e.target); if (!no || e.button !== 0) return
      e.preventDefault()
      var side = no.dataset.side, line = +no.dataset.line
      if (e.shiftKey && lastPick && lastPick.path === cfg.path() && lastPick.side === side) { pick(side, lastPick.line, line); return }
      drag = { side: side, from: line, to: line }; paint()
    })
    view.addEventListener("mouseover", function (e) {
      if (!drag) return
      var no = lineCell(e.target); if (!no || no.dataset.side !== drag.side) return
      drag.to = +no.dataset.line; paint()
    })
    root.addEventListener("mouseup", function () { if (drag) pick(drag.side, drag.from, drag.to) })
    view.addEventListener("mousedown", function (e) {
      if (!e.altKey || e.button !== 0 || !cfg.lines) return
      var code = e.target.closest && e.target.closest("td.code"); if (!code) return
      var row = code.parentElement, side = code.classList.contains("L") || row.classList.contains("ud") ? "L" : "R"
      var no = $("td.no." + side, row); if (!no || !no.dataset.line) return
      e.preventDefault()
      var line = +no.dataset.line
      pick(side, line, blockEnd(cfg.lines(side), line))
    })
    return { rows: rows }
  }


  // ── search (pm#107): Ctrl+F or / in the open file, Ctrl+Shift+F across the board, Ctrl+P a file by a fuzzy
  // name. Outside the IDE the browser keeps its own Ctrl+F and Ctrl+P. ──
  var SKIP = "textarea,input,select,button,script,style,.nb-find,.nb-pal"
  var BLOCK = /^(TD|TH|LI|P|PRE|H[1-6]|DIV|DD|DT|FIGCAPTION|SUMMARY|BLOCKQUOTE|SECTION|HEADER|ASIDE)$/
  function pattern(q, o) {
    if (!q) return null
    var src = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    if (o.word) src = "(?<!\\w)" + src + "(?!\\w)"
    return new RegExp(src, o.matchCase ? "g" : "gi")
  }
  function plain(html) {
    return String(html || "").replace(/<\/(tr|p|li|h\d|div|figcaption|dt|dd|pre)>|<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
  }
  // a match may run across highlighted tokens: the text of one block is searched whole, then each piece of a hit
  // is wrapped where it falls, all pieces of one hit sharing its data-k
  function markAll(scope, re) {
    var doc = scope.ownerDocument, groups = [], cur = null, w = doc.createTreeWalker(scope, 4)
    for (var n = w.nextNode(); n; n = w.nextNode()) {
      if (!n.nodeValue || n.parentNode.closest(SKIP)) continue
      var b = n.parentNode; while (b !== scope && !BLOCK.test(b.tagName)) b = b.parentNode
      if (!cur || cur.block !== b) { cur = { block: b, nodes: [], text: "" }; groups.push(cur) }
      cur.nodes.push({ n: n, at: cur.text.length, len: n.nodeValue.length }); cur.text += n.nodeValue
    }
    groups.forEach(function (g, gi) {
      var ms = [], m; re.lastIndex = 0
      while ((m = re.exec(g.text))) { if (!m[0].length) { re.lastIndex++; continue } ms.push([m.index, m.index + m[0].length]) }
      for (var i = ms.length - 1; i >= 0; i--) for (var j = g.nodes.length - 1; j >= 0; j--) {
        var x = g.nodes[j], a = Math.max(ms[i][0], x.at), z = Math.min(ms[i][1], x.at + x.len)
        if (a >= z) continue
        var mid = x.n.splitText(a - x.at); mid.splitText(z - a)
        var mk = doc.createElement("mark"); mk.className = "nb-hit"; mk.dataset.k = gi + ":" + i
        mid.parentNode.insertBefore(mk, mid); mk.appendChild(mid)
      }
    })
  }
  function unmark(scope) {
    Array.prototype.slice.call(scope.querySelectorAll("mark.nb-hit")).forEach(function (m) { var p = m.parentNode; while (m.firstChild) p.insertBefore(m.firstChild, m); p.removeChild(m); p.normalize() })
  }
  // a file name scores when every letter of the query appears in order; letters in the base name, at a word start
  // or one after another score higher; -1 when it does not match
  function fuzzy(q, path) {
    if (!q) return 0
    var lq = q.toLowerCase(), lp = path.toLowerCase(), base = lp.lastIndexOf("/") + 1, at = -1, score = 0, last = -2
    for (var i = 0; i < lq.length; i++) {
      at = lp.indexOf(lq[i], at + 1); if (at < 0) return -1
      score += 1 + (at === last + 1 ? 2 : 0) + (at >= base ? 2 : 0) + (at === base || /[\/._-]/.test(lp[at - 1] || "/") ? 3 : 0)
      last = at
    }
    return score - lp.length / 100
  }
  function search(cfg) {
    var doc = cfg.root.ownerDocument, inside = false, back = null, opts = { matchCase: false, word: false }
    var typing = function (t) { return !!(t && t.closest && t.closest("textarea,input,select,[contenteditable]")) }
    cfg.root.classList.add("nb-searchable")

    // in the open file
    var bar = doc.createElement("div"); bar.className = "nb-find"; bar.hidden = true
    bar.innerHTML = '<input class="nb-find-q" type="search" placeholder="find in this file" aria-label="find in this file" autocomplete="off"><span class="nb-find-n" aria-live="polite"></span><button type="button" data-find="prev" title="previous (Shift+Enter)" aria-label="previous">↑</button><button type="button" data-find="next" title="next (Enter)" aria-label="next">↓</button><button type="button" data-find="close" title="close (Esc)" aria-label="close">×</button>'
    cfg.root.appendChild(bar)
    var fq = bar.querySelector(".nb-find-q"), fn = bar.querySelector(".nb-find-n"), hits = [], at = -1, busy = false
    function find(keep) {
      var scope = cfg.view(); if (!scope) return
      busy = true; unmark(scope)
      var re = pattern(fq.value, { matchCase: false, word: false }); hits = []
      if (re) { markAll(scope, re); Array.prototype.slice.call(scope.querySelectorAll("mark.nb-hit")).forEach(function (m) { if (hits.indexOf(m.dataset.k) < 0) hits.push(m.dataset.k) }) }
      busy = false
      go(hits.length ? (keep ? Math.min(Math.max(at, 0), hits.length - 1) : 0) : -1, keep)
    }
    function go(i, still) {
      var scope = cfg.view(); at = i
      Array.prototype.slice.call(scope.querySelectorAll("mark.nb-hit.on")).forEach(function (m) { m.classList.remove("on") })
      if (i >= 0) {
        var ms = Array.prototype.slice.call(scope.querySelectorAll('mark.nb-hit[data-k="' + hits[i] + '"]'))
        ms.forEach(function (m) { m.classList.add("on") })
        // a hit in folded code opens the fold it sits in
        for (var d = ms[0].closest("details"); d; d = d.parentNode.closest("details")) if (!d.open) d.open = true
        if (!still && ms[0].scrollIntoView) ms[0].scrollIntoView({ block: "center" })
      }
      fn.textContent = !fq.value ? "" : hits.length ? i + 1 + " of " + hits.length : "no match"
    }
    function step(d) { if (hits.length) go((at + d + hits.length) % hits.length) }
    function openBar() { if (bar.hidden) back = doc.activeElement; bar.hidden = false; fq.focus(); fq.select(); if (fq.value) find() }
    function closeBar() { bar.hidden = true; var scope = cfg.view(); if (scope) { busy = true; unmark(scope); busy = false } hits = []; at = -1; if (back && back.focus && back !== doc.body) back.focus(); back = null }
    fq.addEventListener("input", function () { find() })
    fq.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1) }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeBar() }
    })
    bar.addEventListener("click", function (e) { var b = e.target.closest("[data-find]"); if (!b) return; var a = b.dataset.find; if (a === "close") closeBar(); else step(a === "next" ? 1 : -1) })
    // the template redraws the open file whenever it likes: the hits are marked again on the new view
    var view0 = cfg.view()
    if (view0 && typeof MutationObserver !== "undefined") new MutationObserver(function () { if (!busy && !bar.hidden && fq.value) find(true) }).observe(view0, { childList: true })

    // across the board, and a file by name
    var pal = doc.createElement("div"); pal.className = "nb-pal"; pal.hidden = true
    pal.innerHTML = '<div class="nb-pal-box" role="dialog" aria-label="search"><div class="nb-pal-top"><input class="nb-pal-q" type="search" autocomplete="off" aria-label="search"><button type="button" data-opt="case" aria-pressed="false" title="match case">Aa</button><button type="button" data-opt="word" aria-pressed="false" title="whole word">W</button></div><ul class="nb-pal-list" role="listbox"></ul><p class="nb-pal-foot"></p></div>'
    doc.body.appendChild(pal)
    var pq = pal.querySelector(".nb-pal-q"), list = pal.querySelector(".nb-pal-list"), foot = pal.querySelector(".nb-pal-foot"), mode = "", sel = 0
    function snippet(text, re) {
      re.lastIndex = 0; var m = re.exec(text), s = m ? Math.max(0, m.index - 50) : 0, t = text.slice(s, s + 160)
      re.lastIndex = 0
      // the hits are found in the plain text and escaped piece by piece, so a whole-word pattern (a lookbehind) is never run over escaped text
      var r2 = new RegExp(re.source, re.flags), out = "", at = 0, x
      while ((x = r2.exec(t))) { if (!x[0].length) { r2.lastIndex++; continue } out += esc(t.slice(at, x.index)) + "<mark>" + esc(x[0]) + "</mark>"; at = x.index + x[0].length }
      out += esc(t.slice(at))
      // one span, so the row's flex layout never splits a hit from its text
      return '<span class="nb-pal-s">' + (s ? "…" : "") + out + "</span>"
    }
    function row(path, line, kind, html) { return '<li><button type="button" class="nb-pal-r" data-path="' + esc(path) + '" data-line="' + (line || "") + '" data-kind="' + kind + '">' + html + "</button></li>" }
    // the repository's hits for the query on screen: one request per query and option set, started a moment after the
    // last key, and drawn after the changed files' own hits when they arrive
    var rem = { key: "", hits: null, capped: false, cap: 0, err: "", timer: null }
    function remote(q, re) {
      var r = cfg.repo
      if (!r || !re) return { html: "", note: "" }
      if (!r.grep) return { html: "", note: r.offline || "" }
      var key = q + "|" + opts.matchCase + "|" + opts.word
      if (rem.key !== key) {
        rem.key = key; rem.hits = null; rem.err = ""; clearTimeout(rem.timer)
        rem.timer = setTimeout(function () {
          var asked = key
          Promise.resolve(r.grep(q, { matchCase: opts.matchCase, word: opts.word })).then(function (res) {
            if (rem.key !== asked) return
            rem.hits = (res && res.hits) || []; rem.capped = !!(res && res.capped); rem.cap = (res && res.cap) || rem.hits.length; render(true)
          }, function (e) { if (rem.key !== asked) return; rem.hits = []; rem.err = String((e && e.message) || e); render(true) })
        }, 150)
      }
      if (!rem.hits) return { html: "", note: "searching the repository…", wait: true }
      var mine = {}, order = []
      cfg.files().forEach(function (f) { mine[f.path] = 1 })
      rem.hits.forEach(function (h) { if (mine[h.path]) return; if (!by[h.path]) { by[h.path] = []; order.push(h.path) } by[h.path].push(h) })
      var out = "", n = 0
      order.forEach(function (p) {
        out += '<li class="nb-pal-g" data-path="' + esc(p) + '"><b>' + esc(p) + "</b> <span>" + by[p].length + "</span></li>"
        by[p].forEach(function (h) { out += row(p, h.line, "repo", '<span class="nb-pal-l">' + h.line + "</span>" + snippet(h.text, re)); n++ })
      })
      return { html: out, n: n, note: rem.err ? "repository search failed: " + rem.err : rem.capped ? "repository search stopped at its first " + rem.cap + " hits: narrow the query" : "" }
    }
    var by = {}
    function render(keep) {
      var q = pq.value, out = "", n = 0, keepSel = sel
      if (mode === "files") {
        var changed = {}, items = cfg.files().map(function (f) { changed[f.path] = 1; return { p: f.path, c: true, s: fuzzy(q, f.path) } })
        if (cfg.repo) cfg.repo.paths.forEach(function (p) { if (!changed[p]) items.push({ p: p, c: false, s: fuzzy(q, p) }) })
        var ranked = items.filter(function (x) { return x.s >= 0 })
        // the changed files lead, each group ranked by its own match
        if (q) ranked.sort(function (a, b) { return b.s - a.s })
        ranked = ranked.filter(function (x) { return x.c }).concat(ranked.filter(function (x) { return !x.c }))
        ranked.slice(0, 60).forEach(function (x) { out += row(x.p, 0, "file", '<span class="nb-pal-p">' + esc(x.p) + "</span>" + (x.c ? '<span class="nb-pal-c">changed</span>' : "")); n++ })
        foot.textContent = n ? "" : "no file matches"
      } else {
        var re = pattern(q, opts); by = {}
        if (re) cfg.files().forEach(function (f) {
          var found = [], test = function (t) { re.lastIndex = 0; return re.test(t) }
          ;(f.lines || []).forEach(function (l, i) { if (test(l)) found.push(row(f.path, i + 1, "code", '<span class="nb-pal-l">' + (i + 1) + "</span>" + snippet(l, re))) })
          plain(f.human).split(/\n+/).forEach(function (l) { l = l.replace(/\s+/g, " ").trim(); if (l && test(l)) found.push(row(f.path, 0, "human", '<span class="nb-pal-l">view</span>' + snippet(l, re))) })
          ;(f.threads || []).forEach(function (t) { if (test(t.text)) found.push(row(f.path, t.line, "comment", '<span class="nb-pal-l">💬</span>' + snippet(t.text, re))) })
          if (found.length && n < 500) { out += '<li class="nb-pal-g" data-path="' + esc(f.path) + '"><b>' + esc(f.path) + "</b> <span>" + found.length + "</span></li>" + found.join(""); n += found.length }
        })
        var rm = remote(q, re)
        out += rm.html; n += rm.n || 0
        foot.textContent = !q ? "type to search every file, its human view and its comments" : [n || rm.wait ? "" : "no match", rm.note].filter(Boolean).join(" · ")
      }
      list.innerHTML = out; sel = keep ? Math.min(keepSel, Math.max(0, rows().length - 1)) : 0; mark()
    }
    function rows() { return Array.prototype.slice.call(list.querySelectorAll(".nb-pal-r")) }
    function mark() { rows().forEach(function (r, i) { r.classList.toggle("on", i === sel); r.setAttribute("aria-selected", String(i === sel)) }) }
    function palette(m) {
      if (pal.hidden) back = doc.activeElement
      mode = m; pal.hidden = false; pal.classList.toggle("files", m === "files")
      pq.placeholder = m === "files" ? "go to a file by name" : "search every file"
      pq.focus(); pq.select(); render()
    }
    function closePal(restore) { pal.hidden = true; if (restore && back && back.focus && back !== doc.body) back.focus(); back = null }
    function choose(r) { if (!r) return; closePal(false); cfg.open(r.dataset.path, Number(r.dataset.line) || null) }
    pq.addEventListener("input", render)
    pq.addEventListener("keydown", function (e) {
      var rs = rows()
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (rs.length) { sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + rs.length) % rs.length; mark(); if (rs[sel].scrollIntoView) rs[sel].scrollIntoView({ block: "nearest" }) } }
      else if (e.key === "Enter") { e.preventDefault(); choose(rs[sel]) }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePal(true) }
    })
    pal.addEventListener("click", function (e) {
      var o = e.target.closest("[data-opt]")
      if (o) { var k = o.dataset.opt === "case" ? "matchCase" : "word"; opts[k] = !opts[k]; o.setAttribute("aria-pressed", String(opts[k])); pq.focus(); render(); return }
      var r = e.target.closest(".nb-pal-r"); if (r) { choose(r); return }
      if (e.target === pal) closePal(true)
    })

    // the keys are the board's only while the reader is in the IDE, so the browser keeps them everywhere else
    function where(e) { inside = cfg.root.contains(e.target) || bar.contains(e.target) || pal.contains(e.target) }
    doc.addEventListener("pointerdown", where, true)
    doc.addEventListener("focusin", where, true)
    doc.addEventListener("keydown", function (e) {
      if (!inside) return
      // the letter in either case: Caps Lock sends F without Shift
      var mod = (e.ctrlKey || e.metaKey) && !e.altKey, k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      if (mod && e.shiftKey && k === "f") { e.preventDefault(); palette("all") }
      else if (mod && !e.shiftKey && k === "f") { e.preventDefault(); openBar() }
      else if (mod && !e.shiftKey && k === "p") { e.preventDefault(); palette("files") }
      else if (k === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e.target)) { e.preventDefault(); openBar() }
    }, true)
    return { find: openBar, palette: palette, close: function () { closeBar(); closePal(false) } }
  }

  var api = { tree: tree, treeHtml: treeHtml, shut: shut, blockEnd: blockEnd, gutter: gutter, search: search, fuzzy: fuzzy }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else { root.NB = root.NB || {}; root.NB.editor = api }
})(typeof window !== "undefined" ? window : this);
