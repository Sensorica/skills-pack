// shared/fuzzy.js: the fuzzy matcher every niceboard search shares (pm#107), inlined before its users as window.NB.fuzzy:
// the shared editor's Ctrl+P (shared/editor.js) and the entity picker (shared/picker.js).
//
//   NB.fuzzy(q, text)   a score when every letter of q appears in text in order, -1 when it does not; 0 for an empty q.
//                       Letters one after another, in the last path segment, or at a word start score higher, and a
//                       shorter text wins a tie.
;(function (root) {
  "use strict"
  function fuzzy(q, path) {
    if (!q) return 0
    var lq = q.toLowerCase(), lp = path.toLowerCase(), base = lp.lastIndexOf("/") + 1, at = -1, score = 0, last = -2
    for (var i = 0; i < lq.length; i++) {
      at = lp.indexOf(lq[i], at + 1); if (at < 0) return -1
      score += 1 + (at === last + 1 ? 2 : 0) + (at >= base ? 2 : 0) + (at === base || /[\/._\s-]/.test(lp[at - 1] || "/") ? 3 : 0)
      last = at
    }
    return score - lp.length / 100
  }
  if (typeof module !== "undefined" && module.exports) module.exports = fuzzy
  else { root.NB = root.NB || {}; root.NB.fuzzy = fuzzy }
})(typeof window !== "undefined" ? window : this);
