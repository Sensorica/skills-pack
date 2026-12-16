// The Issues Niceboard's apply plan, as a pure function so a test can load it without a page.
//   build(model, state) -> { repo, board, parent, issues: [...] }
// model: { repo, board, parent, order: [ids in dependency order], issues: [{ id, repo?, title, body, epic, kind, size, milestone, depends_on }] }
// An issue or an edit with a `repo` of its own (another repository than the page's) carries it into the plan, which files it
// there; one without is in the plan's `repo`. The one project board `board` holds them all.
// state: { verdict: { id: "create" | "later" | "skip" }, reword: { id: { title?, body? } }, milestone: { id: text }, assignees: { id: "login, login" } }
// Only the issues the reader marked create or later are in the plan, in dependency order. A body the reader did
// not rewrite opens with the repository's disclosure line (model.disclosure, resolved at build time like the PR
// board's, empty outside its scope); a body the reader rewrote does not, because it is the reader's own text.
//
// The changes to what exists ride along when the source has them: model.milestoneOps, model.edits and
// model.projectOps, each kept only when the reader marked it apply (state.verdict[id] === "apply"), with their
// text fields as the reader rewrote them (state.opword[id][field]; replace_<n> for the n-th replacement's `to`).
// A comment, a closing comment and a whole new body open with the disclosure line unless the reader rewrote that
// field; an appended section and a replaced passage do not, since they sit inside a body someone else wrote.
;(function (root) {
  "use strict"
  // A text field of a change as it is filed: the reader's words when they changed it (not blank, not the draft
  // again), else the draft, opening with the disclosure line when `disclose` and the words are the draft's.
  // The page's preview (issues.js) calls this same function, so what it shows is what the plan files.
  function filed(M, st, id, k, draft, disclose) {
    var opword = (st && st.opword) || {}, line = M.disclosure || ""
    var w = opword[id] && opword[id][k]
    var own = typeof w === "string" && w.trim() !== "" && w.trim() !== String(draft).trim()
    var text = own ? w.trim() : String(draft)
    return { text: !own && disclose && line ? line + "\n\n" + text.trim() : text, own: own }
  }
  // the repository an item is filed in: its own `repo`, else the page's
  function repoOf(M, item) { return (item && item.repo) || M.repo }
  // the milestone list the page offered (shared/milestones.ts): when the build read GitHub, a title that is neither
  // one of the item's own repository's milestones nor one a board-milestones row renames to is refused, never filed
  function checker(M) {
    return function (id, title, item) {
      var repo = repoOf(M, item), abroad = repo.toLowerCase() !== M.repo.toLowerCase()
      var C = abroad ? (M.milestoneChoicesByRepo || {})[repo.toLowerCase()] : M.milestoneChoices
      if (title && C && C.known && !C.options.some(function (o) { return o.title === title })) throw new Error(id + ': milestone "' + title + '" is not a milestone of ' + repo + (abroad ? "" : " nor one this plan renames to") + "; pick one from the list")
    }
  }
  // what a GitHub login looks like: the same pattern as LOGIN in project-management/Tools/IssuesBoard.ts (apply) and in parse.ts (the build)
  var LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
  // the logins in a comma or space separated box: no leading @, no blanks, each once (case-insensitive, the first kept)
  function logins(text) {
    var out = []
    String(text || "").split(/[\s,]+/).forEach(function (x) {
      x = x.replace(/^@+/, "")
      if (x && !out.some(function (y) { return y.toLowerCase() === x.toLowerCase() })) out.push(x)
    })
    return out
  }
  function build(M, st) {
    var known = checker(M)
    var verdict = (st && st.verdict) || {}, reword = (st && st.reword) || {}, ms = (st && st.milestone) || {}, asg = (st && st.assignees) || {}, line = M.disclosure || ""
    var byId = {}
    M.issues.forEach(function (i) { byId[i.id] = i })
    var issues = M.order.filter(function (id) { return verdict[id] === "create" || verdict[id] === "later" }).map(function (id) {
      var i = byId[id], r = reword[id] || {}
      var ownBody = typeof r.body === "string" && r.body.trim() !== "" && r.body.trim() !== i.body.trim()
      var ownTitle = typeof r.title === "string" && r.title.trim() !== "" && r.title.trim() !== i.title.trim()
      var milestone = typeof ms[id] === "string" ? ms[id].trim() : i.milestone || ""
      known(id, milestone, i)
      // the reader's comma-separated logins when they typed some (an empty box clears), else the source's list
      var assignees = typeof asg[id] === "string" ? logins(asg[id]) : (i.assignees || []).slice()
      assignees.forEach(function (a) { if (!LOGIN.test(a)) throw new Error(id + ': "' + a + '" is not a GitHub login (letters, digits and hyphens, at most 39)') })
      return Object.assign({
        id: id,
        title: ownTitle ? r.title.trim() : i.title,
        body: ownBody ? r.body.trim() : (line ? line + "\n\n" : "") + i.body.trim(),
        epic: i.epic,
        kind: i.kind,
        size: i.size,
        milestone: milestone || null,
        assignees: assignees,
        depends_on: i.depends_on.slice(),
        verdict: verdict[id],
        reworded: ownBody || ownTitle,
      }, i.repo ? { repo: i.repo } : {})
    })
    var plan = { repo: M.repo, board: M.board, parent: M.parent === undefined ? null : M.parent, issues: issues }
    var kept = function (list) { return (list || []).filter(function (o) { return verdict[o.id] === "apply" }) }
    // a text field as the reader left it: their wording when they changed it, else the draft
    var field = function (o, k, draft, disclose) { return filed(M, st, o.id, k, draft, disclose) }
    if ((M.milestoneOps || []).length) plan.milestones = kept(M.milestoneOps).map(function (m) {
      var out = { id: m.id, milestone: m.milestone }, own = false
      ;["title", "description"].forEach(function (k) { if (typeof m[k] === "string") { var f = field(m, k, m[k]); out[k] = f.text; own = own || f.own } })
      out.reworded = own
      return out
    })
    if ((M.edits || []).length) plan.edits = kept(M.edits).map(function (e) {
      var out = { id: e.id, issue: e.issue }, own = false
      if (e.repo) out.repo = e.repo
      var put = function (k, disclose) {
        if (typeof e[k] !== "string") return
        var f = field(e, k, e[k], disclose)
        out[k] = f.text
        own = own || f.own
      }
      put("title"); put("body", true); put("append")
      if (e.replace && e.replace.length) out.replace = e.replace.map(function (r, n) { var f = field(e, "replace_" + n, r.to); own = own || f.own; return { from: r.from, to: f.text } })
      ;["labels_add", "labels_remove", "assignees_add", "assignees_remove"].forEach(function (k) { if (e[k] && e[k].length) out[k] = e[k].slice() })
      if (e.milestone !== undefined) {
        var em = typeof ms[e.id] === "string" ? ms[e.id] : e.milestone || ""
        known(e.id, em, e)
        out.milestone = em || null
      }
      if (e.transfer) out.transfer = e.transfer
      if (e.close) { out.close = e.close; put("close_comment", true) }
      put("comment", true)
      out.reworded = own
      return out
    })
    if ((M.projectOps || []).length) plan.project = kept(M.projectOps).map(function (p) {
      var out = { id: p.id, op: p.op }
      if (p.issue) out.issue = p.issue; else out.pull = p.pull
      if (p.set && Object.keys(p.set).length) out.set = Object.assign({}, p.set)
      return out
    })
    return plan
  }

  var api = { build: build, filed: filed, logins: logins }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else root.IssuesPlan = api
})(typeof window !== "undefined" ? window : this);
