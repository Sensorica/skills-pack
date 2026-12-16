// View history: the browser's Back and Forward (and Alt+Left, Alt+Right) step through the view tabs a reader opened on a
// board before leaving the page.
//
//   var note = NB.viewHistory(apply)   apply(v) shows view v; it is called only when the history takes the reader to a view
//   note(v)                            call it from the template's view switch, after the view is shown:
//                                      the first call stamps the entry the page loaded on, a later call that changes
//                                      the view pushes one entry, a call that repeats the current view does nothing
//
// Each entry also keeps where the reader was scrolled when they left it (nbScroll), so Back returns to that place, not
// only to that tab.
// The entry carries { nbView: v } in its history state, never in the URL: the hash stays free for the pages that use it
// (maps, file anchors, cards). A popstate whose state has no nbView belongs to someone else and is ignored. Coming back
// from the history sets the current view before apply runs, so apply's own call to note finds nothing to push.
;(function (root) {
  "use strict"
  function viewHistory(apply) {
    var cur = null
    function stamp(v) {
      var s = root.history.state, o = Object.assign({}, s && typeof s === "object" ? s : null, { nbView: v })
      delete o.nbScroll; delete o.nbAnchor
      return o
    }
    var lastY = here(), timer = 0
    function here() { return root.scrollY || root.pageYOffset || 0 }
    // the place is kept as the reader goes, not read at the switch: a view switch hides or draws a pane first, which
    // moves the page before the switch could read it
    function keep() {
      if (cur === null) return
      var s = root.history.state, a = s && s.nbAnchor
      try { root.history.replaceState(Object.assign(stamp(cur), { nbScroll: lastY }, a ? { nbAnchor: a } : null), "") } catch (e) {}
    }
    root.addEventListener("scroll", function () {
      lastY = here()
      clearTimeout(timer)
      timer = setTimeout(keep, 150)
    }, { passive: true })
    function note(v) {
      if (v === cur) return
      var first = cur === null
      clearTimeout(timer)
      try {
        if (!first) keep()
        root.history[first ? "replaceState" : "pushState"](stamp(v), "")
      } catch (e) {}
      cur = v
    }
    function restore(y, anchor) {
      if (typeof y !== "number") { if (anchor) setTimeout(function () { flash(find(anchor)) }, 60); return }
      var go = function () { root.scrollTo(0, y); lastY = y; flash(find(anchor)) }
      if (root.requestAnimationFrame) root.requestAnimationFrame(function () { root.requestAnimationFrame(go) }); else go()
    }
    root.addEventListener("popstate", function (e) {
      var v = e.state && e.state.nbView
      if (typeof v !== "string") return
      clearTimeout(timer)
      if (v !== cur) { cur = v; apply(v) }
      restore(e.state.nbScroll, e.state.nbAnchor)
    })
    var NAV = 'a[href^="#"],[data-page],[data-cite],[data-open],[data-ring],[data-view-link],.views button'
    root.document.addEventListener("click", function (e) {
      var el = e.target && e.target.closest ? e.target.closest(NAV) : null
      if (!el || cur === null) return
      var s = root.history.state
      try { root.history.replaceState(Object.assign({}, s && typeof s === "object" ? s : null, { nbView: cur, nbScroll: lastY, nbAnchor: pathOf(el) }), "") } catch (err) {}
      var h = el.getAttribute("href")
      if (h && h.length > 1 && h[0] === "#") setTimeout(function () { flash(target(h.slice(1))) }, 450)
    }, true)
    return note
  }

  // the element Back returns to (the link the reader followed), as a selector that survives on the page
  function pathOf(el) {
    var parts = []
    while (el && el.nodeType === 1 && el !== root.document.body) {
      if (el.id) { parts.unshift("#" + cssEsc(el.id)); break }
      var i = 1, sib = el
      while ((sib = sib.previousElementSibling)) i++
      parts.unshift(el.tagName.toLowerCase() + ":nth-child(" + i + ")")
      el = el.parentElement
    }
    return parts.join(">")
  }
  function cssEsc(s) { return root.CSS && root.CSS.escape ? root.CSS.escape(s) : s.replace(/[^\w-]/g, "\\$&") }
  function find(sel) { try { return sel ? root.document.querySelector(sel) : null } catch (e) { return null } }
  // a #page-<id> link lands on the page whose data-page-id is <id>
  function target(id) {
    var d = root.document
    return d.getElementById(id) || (id.indexOf("page-") === 0 ? d.querySelector('[data-page-id="' + cssEsc(id.slice(5)) + '"]') : null)
  }
  // the anchored element glows for a few seconds, so the eye finds where it landed
  var styled = false
  function flash(el) {
    if (!el || !el.classList) return
    if (!styled) {
      styled = true
      var st = root.document.createElement("style")
      st.textContent = ".nb-anchored{outline:3px solid var(--accent,#3b82f6);outline-offset:3px;border-radius:4px;animation:nb-anchored 2.6s ease-out forwards}" +
        "@keyframes nb-anchored{0%,60%{outline-color:var(--accent,#3b82f6)}100%{outline-color:transparent}}" +
        "@media (prefers-reduced-motion:reduce){.nb-anchored{animation:none}}"
      root.document.head.appendChild(st)
    }
    el.classList.remove("nb-anchored"); void el.offsetWidth; el.classList.add("nb-anchored")
    setTimeout(function () { el.classList.remove("nb-anchored") }, 2700)
  }
  // ── a link to a target under a tab that is not showing ──
  // An internal link (`#iss-R1`, `#q-QP2`: a board's text, a card, a drawer reply) whose target sits in a hidden tab panel
  // did nothing the reader could see. Every template with tabs follows one markup: a panel carrying the `hidden` attribute and
  // an id, and the button that shows it, `.views [data-view=<id>]` or `[role=tab][aria-controls=<id>]`. So the switch is a
  // click on that button: the template's own view() runs, saves and notes the history exactly as a hand-made switch would.
  function hiddenPanel(el) {
    for (var n = el; n && n.nodeType === 1 && n !== root.document.body; n = n.parentElement) if (n.hidden && n.id) return n
    return null
  }
  function tabFor(id) {
    var v = id.replace(/["\\]/g, "")
    return find('.views [data-view="' + v + '"]') || find('[role="tab"][aria-controls="' + v + '"]')
  }
  // shows the tab (or tabs, when panels nest) holding el; true when one was switched
  function revealTab(el) {
    var switched = false
    for (var i = 0; i < 6; i++) {
      var p = hiddenPanel(el); if (!p) break
      var b = tabFor(p.id); if (!b) break
      b.click(); switched = true
      if (p.hidden) break
    }
    return switched
  }
  // once the tab is up: the target comes to the middle of the screen and glows
  function land(el) {
    root.setTimeout(function () {
      try { el.scrollIntoView({ block: "center", behavior: "smooth" }) } catch (e) { el.scrollIntoView() }
      flash(el)
    }, 0)
  }
  function hashTarget(h) {
    if (!h || h.length < 2 || h.charAt(0) !== "#") return null
    var id; try { id = decodeURIComponent(h.slice(1)) } catch (e) { return null }
    return target(id)
  }
  function wireHash() {
    var d = root.document; if (!d || !d.addEventListener) return
    // capture, before the browser's own jump: by then the tab is showing, so the jump has somewhere to land
    d.addEventListener("click", function (e) {
      if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
      var a = e.target && e.target.closest ? e.target.closest('a[href^="#"]') : null; if (!a) return
      var el = hashTarget(a.getAttribute("href"))
      if (el && revealTab(el)) land(el)
    }, true)
    function fromHash() { var el = hashTarget(root.location.hash); if (el && revealTab(el)) land(el) }
    root.addEventListener("hashchange", fromHash)
    // the page opened on the hash: every inline script has run by now, so each template has drawn its saved tab.
    // Only a page opened on it (a link, a typed address): a reload, or a return through Back and Forward, brings back
    // the hash of a link followed long before, and the tab the template restored is the one the reader was on
    // (a reload used to lose the questions tab). Switching there also saved
    // the other tab, and Live pushed it to the server at once.
    function opened() { if (!returning()) fromHash() }
    if (d.readyState === "loading") d.addEventListener("DOMContentLoaded", opened); else root.setTimeout(opened, 0)
  }
  // true when the page was reloaded or reached through the history, by the browser's own navigation record
  function returning() {
    try {
      var p = root.performance, n = p && p.getEntriesByType && p.getEntriesByType("navigation")[0]
      if (n) return n.type === "reload" || n.type === "back_forward"
      var o = p && p.navigation
      return !!o && (o.type === 1 || o.type === 2)
    } catch (e) { return false }
  }
  if (root && !root.NB_HASHTAB) { root.NB_HASHTAB = true; wireHash() }
  if (typeof module !== "undefined" && module.exports) module.exports = { viewHistory: viewHistory, revealTab: revealTab }
  if (root) { root.NB = root.NB || {}; if (!root.NB.viewHistory) root.NB.viewHistory = viewHistory; if (!root.NB.revealTab) root.NB.revealTab = revealTab }
})(typeof window !== "undefined" ? window : this);
