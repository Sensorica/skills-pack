// The PR board's entries in the shared context menu (shared/contextmenu.js), inlined after pr.js. Nothing here is a
// second implementation: a code line's comment is the gutter's own (a press on its number, as the reader would), a
// finding's keep and drop are its own ✓ keep and ✕ dismiss chips, a reply its 💬 reply.
//
//   on a code line (a changed file or any file of the repo)   Copy path:line, Open on GitHub (or Gitea) at this line,
//                                                              and Comment here opens the line comment; a selection over
//                                                              several lines makes them a range
//   on a finding                                               Keep for the review, Drop from the review, and Comment
//                                                              here opens its reply
;(function (root) {
  "use strict"
  var CM = root.NB && root.NB.contextmenu, doc = root.document
  if (!CM) return
  var $$ = function (s, r) { return Array.prototype.slice.call((r || doc).querySelectorAll(s)) }
  function D() { return root.PR_DATA || {} }
  function tab() { var v = doc.getElementById("view"); return (v && v.dataset.tab) || "" }

  // the side a row is read on: the column clicked in a split view, the old side for a deleted line, else the new side
  function sideOf(row, cell) {
    if (cell && cell.classList && (cell.classList.contains("L") || cell.classList.contains("R"))) return cell.classList.contains("L") ? "L" : "R"
    if (row.classList.contains("ud")) return "L"
    var r = row.querySelector('td.no.R[data-line]')
    return r && r.dataset.line ? "R" : "L"
  }
  function lineOf(row, side) { var no = row.querySelector("td.no." + side + "[data-line]"); return no && no.dataset.line ? +no.dataset.line : 0 }
  function codeRow(n) { var tr = n && n.nodeType === 1 ? n.closest("tr") : n && n.parentElement && n.parentElement.closest("tr"); return tr && tr.querySelector("td.no[data-line]") && tr.closest("table.nb-code") ? tr : null }
  // the line or the lines under the pointer: a selection that starts or ends on a code row spans the rows between
  function linesAt(ctx) {
    var t = tab(); if (t.indexOf("file:") !== 0 && t.indexOf("repo:") !== 0) return null
    var row = codeRow(ctx.target); if (!row) return null
    var side = sideOf(row, ctx.target.closest("td")), table = row.closest("table.nb-code")
    var from = row, to = row, s = root.getSelection && root.getSelection()
    if (ctx.selection && s && s.rangeCount) {
      var r = s.getRangeAt(0), a = codeRow(r.startContainer), b = codeRow(r.endContainer)
      if (a && b && a.closest("table.nb-code") === table && b.closest("table.nb-code") === table) { from = a; to = b }
    }
    var all = $$("tr", table), i = all.indexOf(from), j = all.indexOf(to)
    if (i > j) { var x = i; i = j; j = x }
    var rows = all.slice(i, j + 1).filter(function (tr) { return lineOf(tr, side) })
    if (!rows.length) return null
    var lo = lineOf(rows[0], side), hi = lineOf(rows[rows.length - 1], side)
    var code = rows.map(function (tr) { var c = tr.querySelector("td.code." + side) || tr.querySelector("td.code:not(.L):not(.R)"); return c ? c.textContent : "" }).join("\n")
    return { kind: t.slice(0, 1) === "f" ? "f" : "r", path: t.slice(5), side: side, lo: lo, hi: hi, rows: rows, code: code }
  }
  function span(p) { return p.lo === p.hi ? String(p.lo) : p.lo + "-" + p.hi }
  function forgeName() { var f = D().forge; return f === "github" ? "GitHub" : f === "gitea" ? "Gitea" : "" }
  function forgeUrl(p) {
    var d = D(), sha = p.side === "L" ? d.baseSha : d.headSha, path = p.path.split("/").map(encodeURIComponent).join("/")
    var lines = "#L" + p.lo + (p.hi > p.lo ? "-L" + p.hi : "")
    // the repository's address is the PR's own, its /pull/N (GitHub) or /pulls/N (Gitea) taken off: no host is written here
    var repo = /^https?:\/\//.test(d.url || "") ? d.url.replace(/\/pulls?\/\d+.*$/, "") : ""
    if (!sha || !repo || repo === d.url) return ""
    if (d.forge === "github") return repo + "/blob/" + sha + "/" + path + lines
    if (d.forge === "gitea") return repo + "/src/commit/" + sha + "/" + path + lines
    return ""
  }
  // a line comment, opened the way the reader opens one: a press on the line number, a drag to the last line, a release
  function lineComment(p) {
    var view = doc.getElementById("view"), first = p.rows[0].querySelector("td.no." + p.side), last = p.rows[p.rows.length - 1].querySelector("td.no." + p.side)
    if (!view || !first) return
    first.dispatchEvent(new root.MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }))
    if (last && last !== first) last.dispatchEvent(new root.MouseEvent("mouseover", { bubbles: true, cancelable: true }))
    root.dispatchEvent(new root.MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 }))
  }
  function findingOf(t) { var a = t.closest && t.closest(".ann[data-f]"); return a && a.querySelector('[data-react="agree"]') ? a : null }

  CM.context(function (ctx) {
    var f = findingOf(ctx.target)
    if (f) {
      ctx.finding = f
      ctx.el = f
      var body = f.querySelector(".body"), title = f.querySelector(".ann-h b")
      ctx.text = ((title ? title.textContent + "\n\n" : "") + (body ? body.innerText || body.textContent : "")).trim()
      var x = ((root.PR_BOARD || {}).findings || []).filter(function (y) { return y.id === f.dataset.f })[0]
      if (x && x.file) { ctx.anchor = "#f=" + x.file + (x.line ? ":" + x.line : ""); ctx.ref = x.file + (x.line ? ":" + x.line : "") }
      var reply = f.querySelector("[data-reply]")
      ctx.comment = reply ? function () { reply.click() } : null
      return
    }
    var p = linesAt(ctx)
    if (!p) return
    ctx.pr = p
    ctx.el = p.rows[0]
    ctx.ref = p.path + ":" + span(p)
    ctx.anchor = "#" + p.kind + "=" + p.path + ":" + span(p)
    ctx.text = p.code
    ctx.textLabel = p.lo === p.hi ? "Copy the line" : "Copy lines " + span(p)
    ctx.comment = function () { lineComment(p) }
  })
  CM.register({ id: "pr-path-line", section: "board", when: function (c) { return !!c.pr }, label: "Copy path:line", run: function (c) { CM.copy(c.ref, c.ref) } })
  CM.register({
    id: "pr-forge", section: "board", when: function (c) { return !!c.pr && !!forgeUrl(c.pr) },
    label: function () { return "Open on " + forgeName() + " at this line" },
    run: function (c) { root.open(forgeUrl(c.pr), "_blank", "noopener") },
  })
  function react(kind, on, off) {
    return {
      id: "pr-" + kind, section: "board", when: function (c) { return !!c.finding && !!c.finding.querySelector('[data-react="' + kind + '"]') },
      label: function (c) { return c.finding.querySelector('[data-react="' + kind + '"]').classList.contains("on") ? off : on },
      run: function (c) { var b = c.finding.querySelector('[data-react="' + kind + '"]'); if (b) b.click() },
    }
  }
  CM.register(react("agree", "Keep for the review", "Undo keep"))
  CM.register(react("dismiss", "Drop from the review", "Undo drop"))
})(typeof window !== "undefined" ? window : this);
