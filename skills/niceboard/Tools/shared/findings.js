// NB.findings: the agent's findings on code, drawn and held the same way on every board that carries them (the PR
// board's diff, the CodeExplain board's CodeMap; shared/findings.ts reads the block). One finding is a card under its
// line, a badge on its file, a row in a list and a line in the export; what the reader did on it (keep, dismiss, a
// reply, a severity of their own) is st.findings[id], held against the finding's identity so a later round that renumbers
// the findings does not hand a keep to another one.
;(function (root) {
  "use strict"
  var SEV = { critical: 0, high: 1, medium: 2, low: 3, nit: 4 }, SEVS = Object.keys(SEV)
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }

  /** Worst first, then by file and line. */
  function sort(list) { return list.slice().sort(function (a, b) { return SEV[a.severity] - SEV[b.severity] || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line) }) }

  // A finding id is a position in one round's list, so a board rewritten for a new round reuses f1 for a different
  // finding. Measured on pr355 (24 Oct): a round-1 keep and note landed on the new f1. What the reader wrote on a finding is
  // therefore held against its identity (file, side, title) and follows the finding that carries it now. The line is
  // not part of it, since a rebase or a corrected anchor moves it; it only tells apart two findings with one title in
  // one file, the nearest wins. State whose finding is gone is set aside, never deleted, and comes back if a later
  // round restores that finding. `text` turns a title's HTML into its words.
  function identity(f, text) { return { k: f.file + ":" + (f.side === "old" ? "L" : "R") + ":" + text(f.title).replace(/\s+/g, " ").trim(), line: f.line } }
  // at write time the board on screen is the one the state was written against, so that is when its identity is taken
  function stamp(st, list, text) {
    if (!list) return
    var ids = {}
    list.forEach(function (f) { ids[f.id] = identity(f, text) })
    Object.keys(st.findingIds).forEach(function (id) { if (!st.findings[id]) delete st.findingIds[id] })
    Object.keys(st.findings).forEach(function (id) { if (ids[id]) st.findingIds[id] = ids[id] })
  }
  /** Moves st.findings (and its st.taken marks) onto the findings that carry their identity now; true when it moved any. */
  function reconcile(st, list, text) {
    var now = {}, byKey = {}, moved = {}, changed = false
    list.forEach(function (f) { var i = now[f.id] = identity(f, text); (byKey[i.k] = byKey[i.k] || []).push(f.id) })
    Object.keys(st.findings).forEach(function (id) {
      var was = st.findingIds[id]
      if (!was || typeof was !== "object") return // a review comment's state, or state from before identities were kept
      var cands = byKey[was.k] || [], to = cands.slice().sort(function (a, b) { return Math.abs(now[a].line - was.line) - Math.abs(now[b].line - was.line) || (a === id ? -1 : b === id ? 1 : 0) })[0]
      if (to === id && was.k === now[id].k) return
      var item = { s: st.findings[id], taken: st.taken["f:" + id] }
      if (to && !moved[to]) moved[to] = item
      else st.orphans[was.k] = item
      delete st.findings[id]; delete st.taken["f:" + id]; delete st.findingIds[id]; changed = true
    })
    Object.keys(moved).forEach(function (id) {
      // the finding already holds state that stays: the arrival waits aside rather than overwrite it
      if (st.findings[id]) { st.orphans[now[id].k + "#" + Date.now()] = moved[id]; return }
      st.findings[id] = moved[id].s; st.findingIds[id] = now[id]
      if (moved[id].taken !== undefined) st.taken["f:" + id] = moved[id].taken
    })
    Object.keys(now).forEach(function (id) {
      var back = st.orphans[now[id].k]
      if (back && !st.findings[id]) { st.findings[id] = back.s; if (back.taken !== undefined) st.taken["f:" + id] = back.taken; delete st.orphans[now[id].k]; changed = true }
      if (st.findings[id] && JSON.stringify(st.findingIds[id]) !== JSON.stringify(now[id])) { st.findingIds[id] = now[id]; changed = true }
    })
    return changed
  }

  /**
   * One finding's card. `x` is the finding as the build wrote it (title, body and revised already HTML), `s` the reader's state
   * on it. A board fills the slots it has more of: `sev` the severity shown (the reader's pick, else the finding's), `pick` the
   * markup in place of the severity badge (the PR board's picker), `body` in place of the rendered body, `edit` between
   * keep and dismiss, `state` after reply, and `tail` under the actions (the reply box and the thread).
   */
  function card(x, s, o) {
    s = s || {}; o = o || {}
    var sv = o.sev || x.severity
    return '<div class="ann ' + sv + (s.react === "dismiss" ? " dismissed" : "") + '" id="ann-' + esc(x.id) + '" data-f="' + esc(x.id) + '"><div class="ann-h">' + (o.pick !== undefined ? o.pick : '<span class="badge ' + sv + '">' + sv + "</span>") + "<b>" + x.title + '</b><span class="who">the agent · ' + x.status + "</span>" + (x.revised ? '<span class="badge rev" title="I rewrote this finding after your reply">revised</span><span class="dim cnote">' + x.revised + "</span>" : "") + "</div>" + (o.body !== undefined ? o.body : x.body ? '<div class="body">' + x.body + "</div>" : "") + '<div class="acts-row"><button type="button" class="chip' + (s.react === "agree" ? " on" : "") + '" data-react="agree">✓ keep</button>' + (o.edit || "") + '<button type="button" class="chip' + (s.react === "dismiss" ? " on" : "") + '" data-react="dismiss">✕ dismiss</button><button type="button" class="chip" data-reply>💬 reply</button>' + (o.state || "") + "</div>" + (o.tail !== undefined ? o.tail : replyBox(x, s)) + "</div>"
  }
  /** The plain reply box: the reader's words on the finding, kept as the reader types and sent with the rest. */
  function replyBox(x, s) {
    if (!(s.note || s.open)) return ""
    return '<textarea data-fnote="' + esc(x.id) + '" placeholder="Your reply to this finding…">' + esc(s.note || "") + '</textarea><div class="acts-row"><button type="button" class="chip" data-fclose>Close</button><span class="dim cnote">leaves with your answers</span></div>'
  }
  /** Its row in a list: severity, title, where, and what the reader did on it. */
  function item(f, s, sev) {
    s = s || {}; var sv = sev || f.severity
    return '<li><button type="button" class="fitem' + (s.react === "dismiss" ? " dismissed" : "") + '" data-goto-f="' + esc(f.id) + '"><span class="badge ' + sv + '">' + sv + '</span><span class="t">' + f.title + '</span><span class="loc">' + esc(f.file) + ":" + f.line + " · " + f.status + "</span>" + (s.react || s.note ? '<span class="state">' + (s.react === "agree" ? "✓ kept" : s.react === "dismiss" ? "✕ dismissed" : "") + (s.note ? (s.react ? " · " : "") + "replied" : "") + "</span>" : "") + "</button></li>"
  }
  /** A file's badge: the worst severity among its findings, with their count; empty when it has none. */
  function badge(fs, sevOf) {
    if (!fs.length) return ""
    var worst = fs.map(function (x) { return sevOf ? sevOf(x) : x.severity }).sort(function (a, b) { return SEV[a] - SEV[b] })[0]
    return '<span class="badge ' + worst + '" title="' + fs.length + ' finding(s)">' + fs.length + "</span>"
  }
  /** Its line in the export: what the reader did on it, and their words when they have not left yet (`note`, empty once sent). */
  function line(f, sev, s, note, text) {
    return "- " + f.id + " (" + (sev || f.severity) + ", `" + f.file + ":" + f.line + "`) " + text(f.title) + ": " + (s.react === "agree" ? "keep" : s.react === "dismiss" ? "dismiss" : "reply") + (note ? ". " + note : "")
  }

  var api = { SEV: SEV, SEVS: SEVS, sort: sort, identity: identity, stamp: stamp, reconcile: reconcile, card: card, replyBox: replyBox, item: item, badge: badge, line: line }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else { root.NB = root.NB || {}; root.NB.findings = api }
})(typeof window !== "undefined" ? window : this);
