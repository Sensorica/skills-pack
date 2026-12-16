// The Issues Niceboard's body arithmetic, pure so a test can load it without a page, and the same rule
// project-management/Tools/IssuesBoard.ts applies on the forge:
//   proposed(current, change) -> { body, missing: [from], twice: [from] }
//     change: { body?, replace?: [{ from, to }], append? }. A full body replaces the text; otherwise each
//     `from` must occur exactly once in the current body and is replaced by its `to`, then `append` is added
//     after a blank line. A passage missing or found twice is reported and left alone: never a guess.
//   lines(a, b) -> [{ t: " " | "-" | "+", s }]   a line diff (longest common subsequence)
//   hunks(diff, context) -> the changed lines with `context` lines around each, a { t: "…" } between hunks
;(function (root) {
  "use strict"
  function count(hay, needle) { var n = 0, i = 0; while ((i = hay.indexOf(needle, i)) >= 0) { n++; i += needle.length } return n }
  function proposed(current, change) {
    var c = change || {}, body = String(current || ""), missing = [], twice = []
    if (typeof c.body === "string") return { body: c.body, missing: missing, twice: twice }
    ;(c.replace || []).forEach(function (r) {
      var n = count(body, r.from)
      if (n === 0) missing.push(r.from)
      else if (n > 1) twice.push(r.from)
      else body = body.replace(r.from, function () { return r.to })
    })
    if (typeof c.append === "string" && c.append.trim()) body = body.replace(/\s+$/, "") + (body.trim() ? "\n\n" : "") + c.append.trim() + "\n"
    return { body: body, missing: missing, twice: twice }
  }
  function lines(a, b) {
    var A = String(a || "").replace(/\r\n/g, "\n").split("\n"), B = String(b || "").replace(/\r\n/g, "\n").split("\n")
    var n = A.length, m = B.length, out = [], i, j
    // a body past a few thousand lines is shown as replaced whole rather than diffed
    if (n * m > 4e6) return A.map(function (s) { return { t: "-", s: s } }).concat(B.map(function (s) { return { t: "+", s: s } }))
    var L = []
    for (i = 0; i <= n; i++) L.push(new Array(m + 1).fill(0))
    for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
    i = 0; j = 0
    while (i < n && j < m) {
      if (A[i] === B[j]) { out.push({ t: " ", s: A[i] }); i++; j++ }
      else if (L[i + 1][j] >= L[i][j + 1]) out.push({ t: "-", s: A[i++] })
      else out.push({ t: "+", s: B[j++] })
    }
    while (i < n) out.push({ t: "-", s: A[i++] })
    while (j < m) out.push({ t: "+", s: B[j++] })
    return out
  }
  function hunks(d, context) {
    var k = context === undefined ? 1 : context, keep = d.map(function () { return false })
    d.forEach(function (x, i) { if (x.t !== " ") for (var j = Math.max(0, i - k); j <= Math.min(d.length - 1, i + k); j++) keep[j] = true })
    var out = [], gap = false
    d.forEach(function (x, i) {
      if (keep[i]) { if (gap && out.length) out.push({ t: "…", s: "" }); gap = false; out.push(x) } else gap = true
    })
    return out
  }
  var api = { proposed: proposed, lines: lines, hunks: hunks }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else root.IssuesDiff = api
})(typeof window !== "undefined" ? window : this);
