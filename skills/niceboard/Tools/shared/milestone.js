// shared/milestone.js: the milestone field of a board's panel, as a select over the choices the build computed
// (shared/milestones.ts), inlined as window.NB.milestone. « none » is the empty value. A current title the list
// lacks is shown selected and marked « not on GitHub », so the reader sees it and the export refuses it.
//
//   NB.milestone.select(choices, current, attrs)   the <select> markup
//   NB.milestone.unknown(choices, title)           true when the build read GitHub and the title is not a choice
;(function (root) {
  "use strict"
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }
  function label(o) { return o.title + (o.state === "closed" ? " (closed)" : o.state === "planned" ? " (renamed by " + o.from + ")" : o.state === "unread" ? " (not read from GitHub)" : "") }
  function unknown(C, title) { return !!title && !!C && C.known && !C.options.some(function (o) { return o.title === title }) }
  function select(C, current, attrs) {
    var cur = current || "", opts = (C && C.options) || []
    var html = '<option value=""' + (cur === "" ? " selected" : "") + ">none</option>"
    if (cur && !opts.some(function (o) { return o.title === cur })) html += '<option value="' + esc(cur) + '" selected data-bad>' + esc(cur) + " (not on GitHub)</option>"
    opts.forEach(function (o) { html += '<option value="' + esc(o.title) + '"' + (o.title === cur ? " selected" : "") + ' data-state="' + o.state + '">' + esc(label(o)) + "</option>" })
    return "<select " + (attrs || "") + ">" + html + "</select>"
  }
  root.NB = root.NB || {}
  root.NB.milestone = { select: select, unknown: unknown, label: label }
  if (typeof module !== "undefined" && module.exports) module.exports = root.NB.milestone
})(typeof window !== "undefined" ? window : this);
