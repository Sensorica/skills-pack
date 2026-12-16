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
//              zoom viewer is pinned through its twin on the page (the issues runtime names its Graph nodes); partSel
//              defaults to the mermaid parts the brainstorm board picks (PARTS below), so every template's viewer
//              takes comments on a node
//     own      optional [{ sel, open(el) }]: parts that already take their own comment (a human-table row whose
//              thread is its code line's, a file header whose comment is the file's): picking lights them like any
//              part, and a pick hands them to `open` instead of a pin, so one element keeps one comment system
//     zone     optional (section, container) => the zone a prose block is named by, when its section's heading is not
//              the right name (the interfaces board names a file's human view by its path)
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
    // a figure's parts: the brainstorm's selector (BoardRuntime.js PART_SEL), unless the template names its own
    var PARTS = cfg.partSel || 'g.node, g.rough-node, g.edgeLabel, g[id*="entity-"], text.actor, text.messageText'
    // a part's key: the figure's block key, then `@`, its name's hash and, for a second part of the same name, `.<n>`
    var PART_KEY = /^(p:.*)@([0-9a-z]+)(?:\.(\d+))?$/
    var targets = cfg.targets || [], own = cfg.own || [], KEYS = typeof WeakMap === "function" ? new WeakMap() : null
    var NEVER = "#panel, #pinpop, .bar, #pins, .dv" + (cfg.never ? ", " + cfg.never : "")
    function words(t, n) { var w = String(t || "").replace(/\s+/g, " ").trim().split(" "); return w.slice(0, n).join(" ") + (w.length > n ? "…" : "") }
    function textOf(el) {
      var c = el.cloneNode(true)
      $$("th, td, li, p, br", c).forEach(function (n) { n.appendChild(doc.createTextNode(" ")) })
      // what the reader changes in place (a severity badge, a chip, a count) is not the element's words: a key hashed
      // from it would move every time it changes (pm#57)
      $$("button, textarea, .thr-mount, .thrbox, .badge, .chip, [data-volatile]", c).forEach(function (n) { n.remove() })
      // a drawing's own stylesheet is the same in every mermaid figure: hashed, it would give them all one key
      $$("style", c).forEach(function (n) { n.remove() })
      return c.textContent
    }
    function hash(t) { var h = 5381, s = String(t).toLowerCase().replace(/\s+/g, " ").trim().slice(0, 120); for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) }

    // the paragraphs, list points, tables and code of the prose, read at start and again whenever the page has drawn
    // them anew (a template that redraws a view, as the PR board does, replaces its elements)
    // (a container drawn since the last reading, a file's view opened for the first time, makes the reading stale too)
    var blocks = [], read = []
    function stale() { return !blocks.length || blocks.some(function (b) { return !b.el.isConnected }) || (cfg.prose ? $$(cfg.prose).some(function (pr) { return read.indexOf(pr) < 0 }) : false) }
    function readBlocks() {
      blocks = []; read = []
      var seen = {}
      if (cfg.prose) $$(cfg.prose).forEach(function (pr) {
        read.push(pr)
        if (pr.closest(NEVER)) return
        var sec = pr.closest("section[id]"), sid = sec ? sec.id : "intro", h = sec && sec.querySelector("h2, h3")
        var zone = (cfg.zone && cfg.zone(sec, pr)) || (h ? words(h.textContent, 6) : "Introduction")
        // a page with no sections names a block by the heading before it, inside its container
        var heading = function (b) {
          if (sec) return zone
          var hs = $$("h2", pr).filter(function (x) { return x.compareDocumentPosition(b) & 4 })
          return hs.length ? words(hs[hs.length - 1].textContent, 6) : zone
        }
        // a figure (a rendered mermaid diagram) is one block: its parts are keyed under it, `<figure key>@<name hash>` (partKeyOf)
        $$("table, .figwrap, figure, p, li, pre, blockquote, h3, h4, h5, h6", pr).forEach(function (b) {
          if (b.parentNode.closest("table, .figwrap") || (b.tagName === "LI" && b.querySelector("p")) || (b.tagName === "BLOCKQUOTE" && b.querySelector("p"))) return
          if (targets.some(function (t) { return b.closest(t.sel) }) || own.some(function (o) { return b.closest(o.sel) })) return
          var k = sid + ":" + hash(textOf(b))
          seen[k] = (seen[k] || 0) + 1
          blocks.push({ el: b, key: "p:" + k + (seen[k] > 1 ? "~" + seen[k] : ""), zone: heading(b) })
        })
      })
      // every zoomable figure is a block wherever it sits, prose or not, so a node picked in the viewer has a key on
      // any template; a click on the board still goes to the template's own target first (pickable)
      $$("figure[data-zoom]").forEach(function (f) {
        if (f.closest(NEVER) || blocks.some(function (b) { return b.el === f })) return
        var sec = f.closest("section[id]"), h = sec && sec.querySelector("h2, h3")
        var k = (sec ? sec.id : "intro") + ":" + hash(textOf(f))
        seen[k] = (seen[k] || 0) + 1
        blocks.push({ el: f, key: "p:" + k + (seen[k] > 1 ? "~" + seen[k] : ""), zone: h ? words(h.textContent, 6) : "Introduction" })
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
    // a part of a figure, keyed by the figure's block, a hash of its source id and name (partSig) and its order among the parts of its own
    // drawing with the same name: `<figure key>@<hash>`, `.<n>` after it from the second one on. A figure carries one
    // drawing per theme (light and dark copies), and the key is the same in each. A node drawn before it in a later
    // build leaves the key alone, where an index would have shifted the pin onto that node; a renamed node takes its
    // pin to the tray
    function partKeyOf(el) {
      var svg = el && el.ownerSVGElement
      if (!svg || !el.matches || !el.matches(PARTS)) return null
      var b = blockOf(svg)
      if (!b) return null
      var w = partSig(el), n = $$(PARTS, svg).filter(function (p) { return partSig(p) === w }).indexOf(el)
      return n < 0 ? null : b.key + "@" + hash(w) + (n ? "." + n : "")
    }
    // a part's name: its first label (an entity's name, not its attribute rows run together), else its words
    function partLabel(el) {
      var ls = $$(".nodeLabel, text", el).map(function (n) { return n.textContent.trim() }).filter(Boolean)
      return ls[0] || el.textContent
    }
    function partName(el) { return String(partLabel(el) || "").replace(/\s+/g, " ").trim() }
    // what tells a part from every other: the id it has in the diagram's source (mermaid draws `<svg id>-flowchart-<Id>-<n>`,
    // `<svg id>-entity-<Name>-<n>`; the counter moves with the build and is dropped) joined to its name, so two nodes with one
    // label stay two and a changed label still sends the pin to the tray. A part with no source id (a sequence actor, an
    // edge label) is told by its name alone, and the order among parts of that name stands in for the id
    function partSig(el) {
      var m = /(?:^|-)(?:flowchart|entity)-(.+)-\d+$/.exec(el.getAttribute && el.getAttribute("id") || "")
      if (m) return "#" + m[1] + "\u0001" + partName(el)
      // an arrow's label has no id: its source id (L_A_X_0) is the data-id of the `.label` inside it
      var l = el.querySelector && el.querySelector(".label[data-id]")
      return l ? "@" + l.getAttribute("data-id") + "\u0001" + partName(el) : partName(el)
    }
    function partHost(key) {
      var m = PART_KEY.exec(key)
      var b = m && blocks.filter(function (x) { return x.key === m[1] })[0]
      if (!b) return null
      var svgs = $$("svg", b.el), shown = svgs.filter(function (s) { return s.getClientRects().length })[0] || svgs[0]
      if (!shown) return null
      return $$(PARTS, shown).filter(function (p) { return hash(partSig(p)) === m[2] })[+(m[3] || 0)] || null
    }
    function keyOfEl(el) { if (KEYS && KEYS.get(el)) return KEYS.get(el); var pk = partKeyOf(el); if (pk) return pk; var hit = targetOf(el); if (hit && hit.el === el) return hit.t.key(el); var b = blockOf(el); return b && b.el === el ? b.key : null }
    // what a click at `t` comments on: a target, else a block of prose, else nothing
    function pickable(t) {
      if (!t || !t.closest || t.closest(NEVER)) return null
      fresh()
      for (var i = 0; i < own.length; i++) { var o = t.closest(own[i].sel); if (o) return o }
      var hit = targetOf(t)
      if (hit) return hit.el
      var b = blockOf(t)
      return b ? b.el : null
    }
    // the element a key stands for on the page, never the panel's copy
    function hostOf(key) {
      if (PART_KEY.test(key)) { fresh(); return partHost(key) }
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
      if (b && partKeyOf(el)) return { zone: b.zone, label: words(partLabel(el), 14) }
      return { zone: b ? b.zone : "the page", label: words(textOf(el), 14) }
    }
    // what element() hands back for a pin whose place is not drawn now: away() hides it, the tray never sees it
    var OFF = doc.createElement("span")
    var PN = root.NB.pins.create({
      state: cfg.state, save: cfg.save, fit: cfg.fit, key: cfg.key, keyBlocked: cfg.keyBlocked,
      // the zoom viewer maps a copied part back to the page only through these (pins.js), so a pin on a copied
      // node lands on that node and is labelled by its target, never by the whole figure's text
      partSel: PARTS, htmlParts: cfg.htmlParts,
      pickable: pickable,
      divert: own.length ? function (el, text) { for (var i = 0; i < own.length; i++) if (el.matches(own[i].sel)) { own[i].open(el, text || ""); return true } return false } : null,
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
