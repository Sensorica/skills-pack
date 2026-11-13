// The AI disclosure on a review summary, shared by the PR board (inlined before pr.js) and Publish.ts (#438).
// A summary may open or close with a disclosure line, the board's own text or the default one written with other
// spacing; stripping takes them off both ends, and the text to paste puts exactly one back at the top.
function disclosureLine(line, text) {
  var norm = function (s) { return String(s || "").replace(/\s+/g, " ").trim() }
  var n = norm(line), t = norm(text)
  return !!n && ((!!t && n === t) || /^> ?\*\*AI-assisted analysis\.\*\*/.test(n))
}
function disclosureSplit(body, text) {
  var lines = String(body || "").replace(/\r\n/g, "\n").split("\n"), had = false
  var edge = function (i) { return lines[i] !== undefined && (disclosureLine(lines[i], text) ? (had = true) : !lines[i].trim()) }
  while (lines.length && edge(0)) lines.shift()
  while (lines.length && edge(lines.length - 1)) lines.pop()
  return { bare: lines.join("\n").trim(), had: had }
}
function stripDisclosure(body, text) { return disclosureSplit(body, text).bare }
// the text to paste: the disclosure once at the top when it is on (in scope, or the text went out with it), then the bare body
function pasteText(body, text, on) {
  var s = disclosureSplit(body, text)
  return s.bare ? ((on || s.had) && text ? text + "\n\n" : "") + s.bare : ""
}
if (typeof module !== "undefined" && module.exports) module.exports = { disclosureLine: disclosureLine, stripDisclosure: stripDisclosure, pasteText: pasteText };
