// shared/lifecycle.js: the Next button of a development-lifecycle board (shared/lifecycle.ts draws it),
// inlined after shared/page.js as window.NB.lifecycle. A template calls it once its brainstormAnswers is set:
//   NB.lifecycle({ settled: function () { return "what this board settled, as markdown" } })
// When the next board exists, Next opens it. When it does not, Next records the request in this browser,
// adds "## Next stage: <stage>" with what this board settled to the answers, and sends them (Live's Send, or
// the clipboard), so the watching session starts the next board; the button says requested until it exists.
// On a page served over http, a sibling that carries data-live (its address on the server of its own folder)
// opens there: the relative link out of this folder only resolves from disk or from a server of a common folder.
;(function (root) {
  "use strict"
  function lifecycle(cfg) {
    var doc = root.document, b = doc.getElementById("nextStage")
    if (/^https?:$/.test(root.location.protocol) && root.fetch) {
      // the address is taken only once its server answers: a server stopped since the build leaves the relative link
      var live = function (u, use) { root.fetch(u, { method: "HEAD", mode: "no-cors" }).then(function () { use(u) }, function () {}) }
      var crumbs = doc.querySelectorAll(".lifecycle a[data-live]")
      for (var i = 0; i < crumbs.length; i++) (function (a) { live(a.dataset.live, function (u) { a.setAttribute("href", u) }) })(crumbs[i])
      if (b && b.dataset.live) live(b.dataset.live, function (u) { b.dataset.href = u })
    }
    if (!b) return
    var K = root.BRAINSTORM_KEY + ":lifecycle", stage = b.dataset.next, label = b.dataset.label || stage, word = b.dataset.word || "Next", fr = word !== "Next", req = null
    try { req = root.localStorage.getItem(K) } catch (e) {}
    function asked() { return req === stage && !b.dataset.href }
    function paint() { if (asked()) { b.textContent = word + (fr ? " : " : ": ") + label + (fr ? " (demandé)" : " (requested)"); b.classList.add("requested") } }
    var base = root.brainstormAnswers
    root.brainstormAnswers = function (all) {
      var a = base ? base(all) : ""
      if (!asked()) return a
      // the request names the stage by its words and by its id, so the session reading it never guesses which board
      var head = "## Next stage: " + label + " (`" + stage + "`)\n\nStart the " + label + " board from what this one settled.\n\n" + (cfg && cfg.settled ? cfg.settled() : "")
      return (a ? a.replace(/\s+$/, "") + "\n\n" : "") + head.replace(/\s+$/, "") + "\n"
    }
    b.addEventListener("click", function () {
      if (b.dataset.href) { root.location.href = b.dataset.href; return }
      req = stage
      try { root.localStorage.setItem(K, stage) } catch (e) {}
      paint()
      var send = doc.getElementById("liveSend")
      if (send) send.click()
      else if (root.navigator && root.navigator.clipboard) root.navigator.clipboard.writeText(root.brainstormAnswers()).catch(function () {})
    })
    paint()
  }
  root.NB = root.NB || {}
  root.NB.lifecycle = lifecycle
})(typeof window !== "undefined" ? window : this);
