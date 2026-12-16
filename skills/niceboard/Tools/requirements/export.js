// The Requirements Niceboard's two exports, pure functions of the page's model and the reader's state,
// so the page and the test suite run the same code: inlined into the page (window.ReqExport), and
// required by requirements.test.ts.
//   answers(model, st): only what the reader changed, for copy my answers and Live's Send.
//   spec(model, st):    REQUIREMENTS.md, the settled spec, with one acceptance claim per Must and Should.
// st = { pri: {id: priority}, status: {id: status}, threads: {anchor: {entries}}, pick: {qid: index}, other: text }
// What the reader wrote in threads goes out through the threads module (shared/threads.js), not here;
// a rewording is read from the requirement's thread, its last entry sent with the reword action.
;(function (root) {
  "use strict"
  var NAMES = { must: "Must", should: "Should", could: "Could", wont: "Won't now" }
  var ORDER = ["must", "should", "could", "wont"]
  // pm#57: the spec is split as the page is, Functional then Non-functional by ISO/IEC 25010 quality
  var QUALITIES = ["security", "performance", "reliability", "usability", "maintainability", "compatibility", "portability"]
  function kinds() {
    var cap = function (s) { return s.charAt(0).toUpperCase() + s.slice(1) }
    return [{ label: "Functional requirements", has: function (r) { return r.kind === "functional" } }]
      .concat(QUALITIES.map(function (q) { return { label: "Non-functional requirements: " + cap(q), has: function (r) { return r.kind === "non-functional" && r.quality === q } } }))
      .concat([{ label: "Non-functional requirements: other qualities", has: function (r) { return r.kind === "non-functional" && !r.quality } }])
  }
  function trim(s) { return String(s || "").trim() }
  function priorityOf(r, st) { return (st.pri && st.pri[r.id]) || r.priority }
  // the reader's rewording: the last entry of the requirement's thread sent with the reword action and not yet folded.
  // A Send that a newer build folded is marked taken (Live's head script, keyed t:<anchor>:<entry id>): from then on the
  // source carries the decision, and the page shows the source, never the reader's older words over it
  function rewordOf(r, st) {
    var a = "r:" + r.id, t = st.threads && st.threads[a], tk = st.taken || {}
    var e = t && t.entries ? t.entries.filter(function (x) { return x.intent === "reword" && tk["t:" + a + ":" + x.id] !== x.text }) : []
    return e.length ? trim(e[e.length - 1].text) : ""
  }
  // a rewording whose words are still the statement is no rewording
  function untouched(r, st) { var w = rewordOf(r, st); return !w || w === trim(r.statement) }
  function statusOf(r, st) { var s = (st.status && st.status[r.id]) || r.status; return s === "reworded" && untouched(r, st) ? (r.status === "reworded" ? "proposed" : r.status) : s }
  // a reworded row reads in the reader's words; else an agreed rewording from the board, marked revised
  function statementOf(r, st) {
    if (statusOf(r, st) === "reworded") return rewordOf(r, st)
    return r.revised || r.statement
  }

  function answers(model, st) {
    var out = []
    var rows = model.requirements.filter(function (r) {
      return (st.pri && st.pri[r.id] && st.pri[r.id] !== r.priority) || (st.status && st.status[r.id] && statusOf(r, st) !== r.status)
    }).map(function (r) {
      var bits = [], p = st.pri && st.pri[r.id], s = statusOf(r, st)
      if (p && p !== r.priority) bits.push(NAMES[p] + " (my lean was " + NAMES[r.priority] + ")")
      if (st.status && st.status[r.id] && s !== r.status) bits.push(s === "reworded" ? "reworded as: " + rewordOf(r, st) : s)
      return "- **" + r.id + "** " + r.statement + "\n  " + bits.join(" · ")
    })
    if (rows.length) out.push("## Requirements", "", rows.join("\n"), "")
    // a question settled in the source (`picked` or `answer`) is never an open answer, whatever the browser still holds for it
    var qs = model.questions.filter(function (q) { return q.picked === undefined && q.answer === undefined && st.pick && st.pick[q.id] !== undefined }).map(function (q) {
      var i = st.pick[q.id]
      return "- **" + q.id + "** " + q.q + "\n  pick: " + q.options[i] + (q.lean !== undefined && q.lean !== i ? " (my lean was " + q.options[q.lean] + ")" : "")
    })
    if (qs.length) out.push("## Open questions", "", qs.join("\n"), "")
    if (trim(st.other)) out.push("## Anything else", "", trim(st.other), "")
    if (!out.length) return ""
    return ["# Answers on " + model.title, ""].concat(out).join("\n").trim() + "\n"
  }

  function spec(model, st) {
    var live = model.requirements.filter(function (r) { return statusOf(r, st) !== "rejected" })
    var out = ["# " + model.title, ""]
    kinds().forEach(function (k) {
      var inKind = live.filter(k.has)
      if (!inKind.length) return
      out.push("## " + k.label, "")
      ORDER.forEach(function (p) {
        var rows = inKind.filter(function (r) { return priorityOf(r, st) === p })
        if (!rows.length) return
        out.push("### " + NAMES[p], "")
        rows.forEach(function (r) {
          out.push("#### " + r.id + ". " + statementOf(r, st) + (r.revised && statusOf(r, st) !== "reworded" ? " (revised)" : ""), "")
          out.push("- **Falsifier:** " + r.falsifier)
          out.push("- **Source:** " + r.source)
          out.push("- **Kind:** " + r.kind + (r.quality ? " (" + r.quality + ")" : ""))
          if (r.code.length) out.push("- **Code:** " + r.code.map(function (c) { return "`" + c + "`" }).join(", "))
          out.push("- **Checks:** " + (r.checks.length ? r.checks.join("; ") : "none yet (uncovered)"))
          out.push("- **Status:** " + statusOf(r, st))
          out.push("")
        })
      })
    })
    var gone = model.requirements.filter(function (r) { return statusOf(r, st) === "rejected" })
    if (gone.length) out.push("## Rejected", "", gone.map(function (r) { return "- **" + r.id + "** " + r.statement }).join("\n"), "")
    if (model.questions.length) {
      out.push("## Open questions", "")
      model.questions.forEach(function (q) {
        var i = st.pick ? st.pick[q.id] : undefined
        if (q.picked !== undefined || q.answer !== undefined) {
          out.push("- **" + q.id + "** " + q.q + " **Decided:** " + (q.picked !== undefined ? q.options[q.picked] + "." : "") + (q.picked !== undefined && q.answer ? " " : "") + (q.answer ? q.answer.replace(/\s*\n\s*/g, " ") : ""))
          return
        }
        out.push("- **" + q.id + "** " + q.q + (i !== undefined ? " **Picked:** " + q.options[i] + "." : " *Open.*"))
      })
      out.push("")
    }
    var claims = live.filter(function (r) { var p = priorityOf(r, st); return p === "must" || p === "should" })
    if (claims.length) {
      out.push("## Acceptance claims", "", "One claim per Must and Should, its falsifier attached.", "")
      claims.forEach(function (r) { out.push("- [ ] ISC-" + r.id + ": " + statementOf(r, st) + " | Falsifier: " + r.falsifier) })
      out.push("")
    }
    return out.join("\n").trim() + "\n"
  }

  var api = { answers: answers, spec: spec, priorityOf: priorityOf, statusOf: statusOf, rewordOf: rewordOf, statementOf: statementOf, NAMES: NAMES, ORDER: ORDER }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else root.ReqExport = api
})(typeof window !== "undefined" ? window : this)
