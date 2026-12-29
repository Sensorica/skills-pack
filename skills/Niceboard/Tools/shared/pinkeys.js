// Pins keyed by a template's own ids (shared/pinkeys.js, #232), inlined after shared/pins.js as window.NB.pinKeys.
// shared/pins.js owns the comment system and asks a template what is pickable and how it is keyed; most templates
// answer the same way, from elements that already carry an id. This is that answer, written once: a template lists
// its targets, each a selector with the key, the zone and the label of what it matches, and every other part of
// its prose is keyed by its section and a hash of its words, as the architecture board keys its paragraphs.
//
//   var PN = NB.pinKeys({ state, save, key, fit, targets, prose, away, keyBlocked })
//     targets  [{ sel, key(el), zone(el), label(el) }]: the first target whose selector the click is inside, the
//              innermost first, is what the pin is on; `key` is the template's id with a prefix of its own (r:P1)
//     prose    optional selector of the containers whose paragraphs, list points, tables and code are pickable
//              (keyed p:<section id>:<hash of the words>); the section is the closest section[id] or "intro"
//     away     optional (el) => true when the element is only out of sight (another tab): the pin is hidden, not lost
//     redraws  optional true when the template redraws its views (the PR board): the prose is read again once an
//              element it read is gone; otherwise it is read once, at start, and its keys never move
//     offstage optional (key) => true when that key's place is simply not drawn now (another view of a page that
//              redraws its views): the pin is hidden, never sent to the tray
//     partSel, htmlParts  optional selectors of a figure's parts, handed to shared/pins.js so a part copied into the
//              zoom viewer is pinned through its twin on the page (the issues runtime names its Graph nodes)
//     never    optional selector of what is never picked, besides the panel, the box, the bar and the pins layer: a
//              template with the shared editor names its code view, whose lines take their own line comments
//   returns the NB.pins instance, created
//
// Nothing inside #panel, #pinpop, the bar or the pins layer is ever picked: the panel shows a copy of what is on the
// page. A template names the rest in `never` (the shared editor's code view, whose lines take line comments).
;(function (root) {
  "use strict"
  function create(cfg) {
    var doc = root.document
    function $$(s, r) { return Array.prototype.slice.call((r || doc).querySelectorAll(s)) }
    var targets = cfg.targets || [], KEYS = typeof WeakMap === "function" ? new WeakMap() : null
    var NEVER = "#panel, #pinpop, .bar, #pins, .dv" + (cfg.never ? ", " + cfg.never : "")
    function words(t, n) { var w = String(t || "").replace(/\s+/g, " ").trim().split(" "); return w.slice(0, n).join(" ") + (w.length > n ? "…" : "") }
    function textOf(el) {
      var c = el.cloneNode(true)
      $$("th, td, li, p, br", c).forEach(function (n) { n.appendChild(doc.createTextNode(" ")) })
      // what the reader changes in place (a severity badge, a chip, a count) is not the element's words: a key hashed
      // from it would move every time it changes (pm#57)
      $$("button, textarea, .thr-mount, .thrbox, .badge, .chip, [data-volatile]", c).forEach(function (n) { n.remove() })
      return c.textContent
    }
    function hash(t) { var h = 5381, s = String(t).toLowerCase().replace(/\s+/g, " ").trim().slice(0, 120); for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) }

    // the paragraphs, list points, tables and code of the prose, read at start and again whenever the page has drawn
    // them anew (a template that redraws a view, as the PR board does, replaces its elements)
    var blocks = []
    function stale() { return !blocks.length || blocks.some(function (b) { return !b.el.isConnected }) }
    function readBlocks() {
      blocks = []
      if (!cfg.prose) return
      var seen = {}
      $$(cfg.prose).forEach(function (pr) {
        if (pr.closest(NEVER)) return
        var sec = pr.closest("section[id]"), sid = sec ? sec.id : "intro", h = sec && sec.querySelector("h2, h3")
        var zone = h ? words(h.textContent, 6) : "Introduction"
        // a page with no sections names a block by the heading before it, inside its container
        var heading = function (b) {
          if (sec) return zone
          var hs = $$("h2", pr).filter(function (x) { return x.compareDocumentPosition(b) & 4 })
          return hs.length ? words(hs[hs.length - 1].textContent, 6) : zone
        }
        $$("table, .figwrap, p, li, pre, blockquote, h3, h4, h5, h6", pr).forEach(function (b) {
          if (b.parentNode.closest("table, .figwrap") || (b.tagName === "LI" && b.querySelector("p")) || (b.tagName === "BLOCKQUOTE" && b.querySelector("p"))) return
          if (targets.some(function (t) { return b.closest(t.sel) })) return
          var k = sid + ":" + hash(textOf(b))
          seen[k] = (seen[k] || 0) + 1
          blocks.push({ el: b, key: "p:" + k + (seen[k] > 1 ? "~" + seen[k] : ""), zone: heading(b) })
        })
      })
    }
    readBlocks()
    function fresh() { if (cfg.prose && cfg.redraws && stale()) readBlocks() }
    function blockOf(el) {
      for (var n = el; n && n.nodeType === 1; n = n.parentNode) for (var i = 0; i < blocks.length; i++) if (blocks[i].el === n) return blocks[i]
      return null
    }
    // the innermost target the element is inside, with the target that matched
    function targetOf(el) {
      for (var n = el; n && n.nodeType === 1; n = n.parentNode) for (var i = 0; i < targets.length; i++) if (n.matches(targets[i].sel)) return { el: n, t: targets[i] }
      return null
    }
    function keyOfEl(el) { if (KEYS && KEYS.get(el)) return KEYS.get(el); var hit = targetOf(el); if (hit && hit.el === el) return hit.t.key(el); var b = blockOf(el); return b && b.el === el ? b.key : null }
    // what a click at `t` comments on: a target, else a block of prose, else nothing
    function pickable(t) {
      if (!t || !t.closest || t.closest(NEVER)) return null
      fresh()
      var hit = targetOf(t)
      if (hit) return hit.el
      var b = blockOf(t)
      return b ? b.el : null
    }
    // the element a key stands for on the page, never the panel's copy
    function hostOf(key) {
      if (key.indexOf("p:") === 0) { fresh(); var b = blocks.filter(function (x) { return x.key === key })[0]; return b ? b.el : null }
      for (var i = 0; i < targets.length; i++) {
        var el = $$(targets[i].sel).filter(function (x) { return !x.closest(NEVER) && targets[i].key(x) === key })[0]
        if (el) { if (KEYS) KEYS.set(el, key); return el }
      }
      return null
    }
    function whereOf(el) {
      var hit = targetOf(el)
      if (hit && hit.el === el) return { zone: hit.t.zone(el), label: words(hit.t.label(el), 14) }
      var b = blockOf(el)
      return { zone: b ? b.zone : "the page", label: words(textOf(el), 14) }
    }
    // what element() hands back for a pin whose place is not drawn now: away() hides it, the tray never sees it
    var OFF = doc.createElement("span")
    var PN = root.NB.pins.create({
      state: cfg.state, save: cfg.save, fit: cfg.fit, key: cfg.key, keyBlocked: cfg.keyBlocked,
      // the zoom viewer maps a copied part back to the page only through these (pins.js), so a pin on a copied
      // node lands on that node and is labelled by its target, never by the whole figure's text
      partSel: cfg.partSel, htmlParts: cfg.htmlParts,
      pickable: pickable,
      anchorOf: function (el) { var k = keyOfEl(el); return k ? { z: "page", key: k } : { z: "page", i: -1 } },
      // a pin that cannot be found is in the tray: it is never moved to some other element
      element: function (pin) {
        var el = pin.a && pin.a.key ? hostOf(pin.a.key) : null
        if (!el && pin.a && pin.a.key && cfg.offstage && cfg.offstage(pin.a.key)) return OFF
        if (el) delete pin.moved; else pin.moved = true
        return el
      },
      whereOf: whereOf,
      wordsOf: function (p) { return { zone: p.where, label: p.label } },
      away: function (el) {
        if (el === OFF) return true
        if (cfg.away) return cfg.away(el)
        for (var n = el; n && n.nodeType === 1; n = n.parentNode) if (n.hidden) return true
        return false
      },
    })
    // a click on what is never picked (a code line) while picking ends picking and goes through to its own handler,
    // so the page never has a line comment opening while the bar still says "pick a part…"
    if (cfg.never) doc.addEventListener("click", function (e) {
      if (PN.picking() && e.target && e.target.closest && e.target.closest(cfg.never)) PN.setPicking(false)
    }, true)
    return PN
  }
  root.NB = root.NB || {}
  root.NB.pinKeys = create
})(typeof window !== "undefined" ? window : this);
