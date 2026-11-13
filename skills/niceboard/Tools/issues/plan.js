// The Issues Niceboard's apply plan, as a pure function so a test can load it without a page.
//   build(model, state) -> { repo, board, parent, issues: [...] }
// model: { repo, board, parent, order: [ids in dependency order], issues: [{ id, title, body, epic, kind, size, milestone, depends_on }] }
// state: { verdict: { id: "create" | "later" | "skip" }, reword: { id: { title?, body? } }, milestone: { id: text } }
// Only the issues the reader marked create or later are in the plan, in dependency order. A body the reader did
// not rewrite opens with the repository's disclosure line (model.disclosure, resolved at build time like the PR
// board's, empty outside its scope); a body the reader rewrote does not, because it is the reader's own text.
;(function (root) {
  "use strict"
  function build(M, st) {
    var verdict = (st && st.verdict) || {}, reword = (st && st.reword) || {}, ms = (st && st.milestone) || {}, line = M.disclosure || ""
    var byId = {}
    M.issues.forEach(function (i) { byId[i.id] = i })
    var issues = M.order.filter(function (id) { return verdict[id] === "create" || verdict[id] === "later" }).map(function (id) {
      var i = byId[id], r = reword[id] || {}
      var ownBody = typeof r.body === "string" && r.body.trim() !== "" && r.body.trim() !== i.body.trim()
      var ownTitle = typeof r.title === "string" && r.title.trim() !== "" && r.title.trim() !== i.title.trim()
      var milestone = typeof ms[id] === "string" ? ms[id].trim() : i.milestone || ""
      return {
        id: id,
        title: ownTitle ? r.title.trim() : i.title,
        body: ownBody ? r.body.trim() : (line ? line + "\n\n" : "") + i.body.trim(),
        epic: i.epic,
        kind: i.kind,
        size: i.size,
        milestone: milestone || null,
        depends_on: i.depends_on.slice(),
        verdict: verdict[id],
        reworded: ownBody || ownTitle,
      }
    })
    return { repo: M.repo, board: M.board, parent: M.parent === undefined ? null : M.parent, issues: issues }
  }

  var api = { build: build }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else root.IssuesPlan = api
})(typeof window !== "undefined" ? window : this);
