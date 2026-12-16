// The Architecture Niceboard's runtime. A pick and a note on each decision card; a component name, a matrix
// column or a box on the map opens that component's spec beside the page (the Specification section of the
// same name, shown in shared/panel.js) and marks its box in every diagram; ⤢ zoom opens the viewer, so a
// box click never zooms. Each decision, component and interface has a thread (shared/threads.js) beside the
// decision's note. What the reader does stays in this browser under BRAINSTORM_KEY + ":v1", and a
// served board keeps a server copy (brainstormOnSave). Comments pinned on any part of the page are the shared pin
// system (shared/pins.js), the brainstorm's own. `?ephemeral` reads and writes nothing, for checks.
(function () {
  "use strict"
  var M = window.ARCH_MODEL, KEY = window.BRAINSTORM_KEY + ":v1", E = /[?&]ephemeral\b/.test(location.search)
  var $ = function (s, r) { return (r || document).querySelector(s) }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  var blank = function () { return { pick: {}, note: {}, other: "", view: "arch", threads: {}, taken: {}, pins: [], draft: null } }
  var st = blank()
  if (!E) try { var raw = localStorage.getItem(KEY); if (raw) { var o = JSON.parse(raw); for (var k in st) if (o[k] !== undefined) st[k] = o[k] } } catch (e) {}
  var names = {}, comp = {}; M.components.forEach(function (c) { names[c.id] = c.name; comp[c.id] = c })
  // each component's spec as the build wrote it, taken before any map is wired: the panel shows a pristine copy
  var specs = {}; $$("section.spec").forEach(function (s) { specs[s.dataset.spec] = s.innerHTML })
  var adrById = {}; M.adrs.forEach(function (a) { adrById[a.id] = a })
  var ifById = {}; (M.interfaces || []).forEach(function (i) { ifById[i.id] = i })
  window.NB.themeSwitch($("#reset"))
  var savedEl = $("#saved"), toastEl = $("#toast"), toastT
  function save() {
    if (E) return
    st.savedAt = new Date().toISOString()
    var json = JSON.stringify(st)
    try { localStorage.setItem(KEY, json); savedEl.textContent = "kept in this browser" } catch (e) { savedEl.textContent = "not kept: storage blocked" }
    if (typeof window.brainstormOnSave === "function") try { window.brainstormOnSave(json) } catch (e) {}
  }
  function toast(t) { toastEl.textContent = t; toastEl.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("show") }, 1800) }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }
  function fit(t) { if (window.NB.fit) window.NB.fit(t) }

  // ── threads: one per decision (adr:), component (c:) and interface (if:), as on the requirements board ──
  var T = window.NB.threads.create({
    state: function () { return st },
    save: save,
    answers: M.answers || {},
    actions: [{ intent: "discuss", label: "💬 Discuss with Claude", heading: "Discuss with me" }],
    label: function (anchor) {
      var i = anchor.indexOf(":"), kind = anchor.slice(0, i), id = anchor.slice(i + 1)
      if (kind === "adr") return id + " " + (adrById[id] ? adrById[id].title : "")
      if (kind === "c") return names[id] || id
      var f = ifById[id]; return id + (f ? " (" + f.kind + " of " + (names[f.component] || f.component) + ")" : "")
    },
    // Live's Send carries every entry at once; without a listening session, the answers go to the clipboard
    send: function () { var b = document.getElementById("liveSend"); if (b) b.click(); else copy() },
    // the same thread can be mounted on the page and in the panel: the other mount is opened when it now holds
    // something, and redrawn
    changed: function (anchor, from) { $$('.thr-mount[data-anchor="' + anchor + '"]').forEach(function (m) { if (m === from) return; if (hasThread(anchor)) m.hidden = false; if (!m.hidden) T.mount(m, anchor) }) },
  })
  function hasThread(anchor) { var t = st.threads[anchor]; return !!(t && (t.entries.length || (t.draft || "").trim())) }
  // a thread with something in it is open; the others wait behind their 💬 button
  function mountThreads(root) {
    $$(".thr-mount", root).forEach(function (m) { if (hasThread(m.dataset.anchor)) { m.hidden = false; T.mount(m, m.dataset.anchor) } })
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-thr-open]")
    if (!b) return
    e.preventDefault(); e.stopPropagation()
    var m = b.parentNode.querySelector(".thr-mount")
    m.hidden = false; T.mount(m, m.dataset.anchor)
    var box = $("textarea.thr-in", m); if (box) { fit(box); box.focus() }
  })

  // the maps (maps.js): a box opens its component beside the page
  // relayout re-places the comment pins (below) whenever a map moves, changes level or goes full page
  var relayout = function () {}
  var C = window.NB.c4({ names: names, comp: comp, open: function (id) { open(id) }, toast: toast, onView: function () { relayout() } }), maps = C.maps, mark = C.mark, reveal = C.reveal, mainMap = C.mainMap, wireMap = C.wireMap
  // ── the Specification by phase (frontmatter phases:): the same choice as the maps' layer control (maps.js), and
  // under all phases the page as it is; a phase picked groups the components under the phase that brings or changes
  // them, each saying where it stands at that phase, and its interfaces from later phases out of sight ──
  ;(function () {
    var sec = $("#specification"), info = C.phase && C.phase()
    if (!sec || !info || !info.phases.length) return
    var PH = info.phases, specs = $$("section.spec", sec)
    if (!specs.length) return
    var fr = (document.documentElement.lang || "").slice(0, 2) === "fr", anchor = specs[specs.length - 1].nextSibling
    // the same rule as the maps' (maps.js stateAt), so a component and its box always agree
    function st(el, d) { return window.NB.c4.stateAt(Number(el.dataset.ph || 0), el.dataset.pc || "existing", d.focus, d.on) }
    function words(el, s, d) {
      if (!el.dataset.ph) return ""
      var p = Number(el.dataset.ph), ph = PH[p], c = el.dataset.pc, past = p === 0 || !!d.on[p]
      if (s === "off") return c === "removed" ? (fr ? "Retiré par " : "Taken out by ") + ph + "." : (fr ? "Pas encore là : arrive avec " : "Not there yet: arrives with ") + ph + "."
      if (s === "focus") return ph + (fr ? (c === "removed" ? " le retire." : c === "modified" ? " le change." : " l'apporte.") : (c === "removed" ? " takes it out." : c === "modified" ? " changes it." : " brings it."))
      if (c === "removed") return (fr ? "Encore là : " : "Still there: ") + ph + (fr ? " le retire." : " takes it out.")
      if (c === "modified" && !past) return ph + (fr ? " le changera." : " changes it later.")
      return (c === "modified" ? (fr ? "Changé par " : "Changed by ") : (fr ? "Arrivé avec " : "Arrived with ")) + ph + "."
    }
    function note(spec, text, s) {
      var n = $(":scope > .phstate", spec)
      if (!text) { if (n) n.remove(); return }
      if (!n) { n = document.createElement("p"); n.className = "phstate"; spec.insertBefore(n, spec.firstChild.nextSibling) }
      n.textContent = text; n.dataset.state = s
    }
    // the groups depend on the phases alone, so their headings are made once; grouping reorders the sections with CSS
    // `order` (architecture.css, #specification.phsorted) instead of moving them, since moving 59 sections, each with
    // its map, restyled all of them (1.3 s on the R&O board)
    var heads = null
    function group() {
      if (!heads) heads = PH.map(function (ph, i) {
        if (!specs.some(function (s) { return Number(s.dataset.ph || 0) === i })) return null
        var h = document.createElement("h3"); h.className = "phhead"; h.dataset.phg = String(i); h.hidden = true; h.style.order = String(i * 10000)
        h.textContent = i === 0 ? (fr ? "Tel quel, " : "As it stands, ") + ph : (fr ? "Apporté ou changé par " : "Brought or changed by ") + ph
        sec.insertBefore(h, anchor); return h
      }).filter(Boolean)
      specs.forEach(function (s, k) { s.style.order = String(Number(s.dataset.ph || 0) * 10000 + 1 + k) })
      heads.forEach(function (h) { h.hidden = false })
      sec.classList.add("phsorted")
    }
    function ungroup() {
      if (!sec.classList.contains("phsorted")) return
      sec.classList.remove("phsorted")
      specs.forEach(function (s) { s.style.order = "" })
      if (heads) heads.forEach(function (h) { h.hidden = true })
    }
    document.addEventListener("nb:phase", function (e) {
      var d = e.detail
      if (!d.active) ungroup(); else group()
      if (heads) heads.forEach(function (h) { h.classList.toggle("phfocus", Number(h.dataset.phg) === d.focus) })
      specs.forEach(function (s) {
        var x = d.active ? st(s, d) : ""
        s.classList.toggle("ph-off", x === "off"); s.classList.toggle("ph-focus", x === "focus")
        note(s, d.active ? words(s, x, d) : "", x)
        $$(".iface[data-ph]", s).forEach(function (i) { i.classList.toggle("ph-off", d.active && st(i, d) === "off") })
      })
      relayout()
    })
  })()
  // ── decision cards: one pick (the same again clears it) and a note ──
  function paintCard(card) {
    var id = card.dataset.adr, i = st.pick[id]
    $$(".opts button", card).forEach(function (b) { b.classList.toggle("on", Number(b.dataset.opt) === i) })
    card.classList.toggle("picked", i !== undefined)
    var n = document.getElementById("decN"), b = document.getElementById("adrProg")
    var d = M.adrs.filter(function (a) { return st.pick[a.id] !== undefined || a.picked !== undefined }).length
    if (n) n.textContent = String(d)
    if (b) { b.classList.toggle("ok", d === M.adrs.length); b.classList.toggle("warn", d < M.adrs.length) }
  }
  // a decision settled in the source (`picked`) is folded and has nothing left to pick or note: the server drew it, a click never touches it
  $$(".adr:not(.adr-done)").forEach(function (card) {
    var id = card.dataset.adr
    $$(".opts button", card).forEach(function (b) {
      b.addEventListener("click", function () { var i = Number(b.dataset.opt); if (st.pick[id] === i) delete st.pick[id]; else st.pick[id] = i; paintCard(card); save() })
    })
    var note = $("textarea.note", card)
    note.value = st.note[id] || ""; fit(note)
    note.addEventListener("input", function () { if (note.value.trim()) st.note[id] = note.value; else delete st.note[id]; fit(note); save() })
    paintCard(card)
  })

  var nodeOf = C.nodeOf

  // ── two tabs, as on the requirements board: the architecture, and the traceability matrix ──
  // a link followed on the traceability tab waits here: a map under a hidden tab has no geometry to walk
  var pending = null
  var noteView = window.NB.viewHistory(function (v) { view(v); save() })
  function view(v) {
    var tr = $("#trace")
    st.view = v === "trace" && tr ? "trace" : "arch"
    $$(".views button").forEach(function (b) { b.classList.toggle("on", b.dataset.view === st.view) })
    $("#arch").hidden = st.view !== "arch"; if (tr) tr.hidden = st.view !== "trace"
    if (st.view === "arch") {
      // the maps are laid out now: place what could not be measured while hidden, then take the walk that waited
      Object.keys(maps).forEach(function (k) { maps[k].settle() })
      if (pending) { var p = pending; pending = null; follow(p.ids, p.scroll, p.what) }
    }
    relayout()
    noteView(st.view)
  }
  $$(".views button").forEach(function (b) { b.addEventListener("click", function () { view(b.dataset.view); save() }) })
  $$("[data-view-link]").forEach(function (a) { a.addEventListener("click", function (e) { e.preventDefault(); view(a.dataset.viewLink); save(); scrollTo(0, 0) }) })
  // ⊙ goes to the level that shows these components and rings them there: on a decision card, what it touches;
  // in the panel, the component it shows. Delegated, since the panel is drawn after load
  function ring(ids, what) {
    view("arch")
    var l = reveal(ids, true), m = mainMap()
    if (!l) { mark(ids); return toast("No diagram draws " + what) }   // same wording as follow()'s
    var n = ids.filter(function (x) { return m.drawn[l][x] }).length
    toast("Ringed " + n + " of " + ids.length + " on " + $('.lvl[data-lvl="' + l + '"]', m.sec).dataset.title)
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-ring]")
    if (b) ring(b.dataset.ring.split(","), b.dataset.what || "what this decision touches")
  })

  // ── the panel shows the component's own Specification section ──
  var offPanel = function () {}
  var P = window.NB.panel({ el: $("#panel"), wrap: $(".rwrap"), bar: $(".bar"), onClose: function () { offPanel(); mark(null); relayout() } })
  // the copy is the section as built, its diagram drawn again under ids of its own (the page's copy keeps its
  // styles and its lookups; the anchors Board.ts gives a figure, `nb-f<n>`, too) and wired as a map of its own, kept apart from the page's hash
  function open(id) {
    var html = specs[id]
    if (html === undefined) return
    offPanel()
    // the header names the component as the reader knows it; its id stays in the title
    P.open('<div class="phead"><span class="rid" title="' + esc(id) + '">' + esc(names[id] || id) + '</span><button type="button" class="btn ring" data-ring="' + esc(id) + '" data-what="' + esc(names[id] || id) + '" title="ring this component on the diagrams">⊙ show on the diagrams</button><button class="x" type="button" aria-label="close the panel (Esc)" title="close (Esc)" data-close>×</button></div>' + html.split("bsvg-").join("pbsvg-").split('id="map-').join('id="pmap-').split('id="nb-').join('id="pnb-'))
    var m = $("section[data-map]", $("#panel"))
    if (m) offPanel = wireMap(m, true).dispose
    mountThreads($("#panel"))
    mark(id); relayout()
  }
  // any [data-open] on the page or in the panel opens that component beside the page and walks the map to it;
  // from the panel the map also scrolls into view, since the reader asked to be taken there
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("[data-open]")
    if (!a) return
    e.preventDefault()
    var inPanel = !!a.closest("#panel")   // opening redraws the panel, so ask before
    open(a.dataset.open)
    follow([a.dataset.open], inPanel, names[a.dataset.open] || a.dataset.open)
  })
  // walks the map to these components, or says that no diagram draws them; on the traceability tab the walk waits for the Architecture tab
  function follow(ids, scroll, what) {
    if ($("#arch").hidden) { pending = { ids: ids, scroll: scroll, what: what }; return }
    if (!reveal(ids, scroll)) toast("No diagram draws " + what)
  }
  /* entry points: */
  // ▶ in each map's head rings every entry point through ⊙, and a second click clears the rings (the user,
  // 2026-11-15 20:12); opening a component or another ⊙ rings something else, so the button lets go. The build
  // keeps this block only on a page that marks an entry point (Architecture.ts), so any other page is unchanged
  var entryOn = false
  function entryState(on) { entryOn = on; $$("[data-entry]").forEach(function (b) { b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false") }) }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-entry]")
    if (!b) { if (entryOn && e.target.closest && e.target.closest("[data-ring],[data-open]")) entryState(false); return }
    if (entryOn) { mark(null); entryState(false); return }
    ring(b.dataset.entry.split(","), b.dataset.what); entryState(true)
  })
  open = (function (o) { return function (id) { if (entryOn) entryState(false); o(id) } })(open)
  /* :entry points */
  // ── find (Ctrl+K, Ctrl+P, the bar's find): a component, an interface or a relation by a fuzzy name (shared/picker.js,
  // the editor's matcher); a pick walks the map to its box, rings it there and opens its spec beside the page ──
  if (window.NB.picker && $("#find")) {
    var FR = document.documentElement.lang === "fr"
    var finds = function () {
      var out = M.components.map(function (c) { return { key: "c:" + c.id, label: c.name, sub: [c.id, c.tech].filter(Boolean).join(" · "), kind: c.level, words: c.id + " " + (c.tech || "") + " " + c.kind, go: [c.id], at: c.id } })
      ;(M.interfaces || []).forEach(function (i) { out.push({ key: "if:" + i.id, label: i.id, sub: (names[i.component] || i.component) + " · " + i.kind, kind: "interface", words: (names[i.component] || "") + " " + i.kind, go: [i.component], at: i.component, iface: i.id }) })
      ;(M.relations || []).forEach(function (r) { out.push({ key: "r:" + r.from + ">" + r.to, label: (names[r.from] || r.from) + " → " + (names[r.to] || r.to), sub: r.says || "", kind: "relation", words: r.from + " " + r.to + " " + (r.says || ""), go: [r.from, r.to], at: r.from }) })
      return out
    }
    window.NB.picker({
      items: finds, button: $("#find"),
      placeholder: FR ? "chercher un composant, une interface, une relation…" : "find a component, an interface, a relation…",
      empty: FR ? "rien ne correspond" : "nothing matches",
      more: function (n) { return FR ? n + " de plus : tapez pour affiner" : n + " more: type to narrow" },
      choose: function (it) {
        if ($("#arch").hidden) view("arch")
        open(it.at)
        follow(it.go, true, it.label)
        if (it.iface) { var f = $('#panel [data-iface="' + it.iface.replace(/["\\]/g, "") + '"]'); if (f && f.scrollIntoView) f.scrollIntoView({ block: "center" }) }
      },
    })
  }
  // ── comments pinned on any part of the page: the shared pin system (shared/pins.js), the same as the brainstorm's ──
  // The module owns picking ("comment on…" and c), the numbered pins, the box, its kept draft, the tray of
  // comments whose place changed, the taken marks and the export lines. This page says what is pickable and keys it:
  //   adr:<ADR id>   box:<component id>   spec:<component id>   spec:<component id>/<field>   if:<interface id>
  //   p:<section id>:<hash of its words>     (a paragraph, list point, table or figure of the prose)
  // A pin on a box lives on the box that is shown, on the component's spec section when no level shows it.
  // A paragraph is keyed by its section and a hash of its words, as the manifest keys a sticky by its title
  // (Format.md § What changed since the last build); a reworded paragraph loses its pin to the tray, never the words.
  var KEYS = typeof WeakMap === "function" ? new WeakMap() : null
  function words(t, n) { var w = String(t || "").replace(/\s+/g, " ").trim().split(" "); return w.slice(0, n).join(" ") + (w.length > n ? "…" : "") }
  // an element's words, a space after each cell, item and line so a table reads "a b 1 2"
  function textOf(el) {
    var c = el.cloneNode(true)
    $$("th, td, li, p, br", c).forEach(function (n) { n.appendChild(document.createTextNode(" ")) })
    // a drawing's own stylesheet is the same in every mermaid figure: hashed, it would give them all one key
    $$("style", c).forEach(function (n) { n.remove() })
    return c.textContent
  }
  function hash(t) { var h = 5381, s = String(t).toLowerCase().replace(/\s+/g, " ").trim().slice(0, 120); for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) }
  function slug(t) { return String(t).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") }

  // the paragraphs, list points, tables and figures of the introduction and of every prose section, read once
  var blocks = []
  ;(function () {
    var seen = {}
    $$("header .prose, .sect .prose").forEach(function (pr) {
      var sec = pr.closest("section.sect"), sid = sec ? sec.id : "intro", title = sec ? words(($("h2", sec) || {}).textContent, 6) : "Introduction"
      // a figure is one block; its parts are keyed under it, `<figure key>@<name hash>`
      $$("table, .figwrap, figure, p, li, pre, blockquote, h3, h4, h5, h6", pr).forEach(function (b) {
        if (b.parentNode.closest("table, .figwrap") || (b.tagName === "LI" && $("p", b)) || (b.tagName === "BLOCKQUOTE" && $("p", b))) return
        var k = sid + ":" + hash(textOf(b))
        seen[k] = (seen[k] || 0) + 1
        blocks.push({ el: b, key: "p:" + k + (seen[k] > 1 ? "~" + seen[k] : ""), zone: title })
      })
    })
  })()
  function blockOf(el) {
    for (var n = el; n && n.nodeType === 1; n = n.parentNode) for (var i = 0; i < blocks.length; i++) if (blocks[i].el === n) return blocks[i]
    return null
  }
  // a part of a prose figure, keyed as shared/pinkeys.js keys it: the figure's block, a hash of the part's source id and name (partSig) and its
  // order among the parts of its own drawing with the same name, `<figure key>@<hash>`, `.<n>` after it from the second
  // one on. A figure carries one drawing per theme, and the key is the same in each. A part drawn before it in a later
  // build (an edge's empty label) leaves the key alone, where an index would have moved the pin onto another node; a
  // renamed node takes its pin to the tray
  var PARTS = 'g.node, g.rough-node, g.edgeLabel, g[id*="entity-"], text.actor, text.messageText'
  var PART_KEY = /^(p:.*)@([0-9a-z]+)(?:\.(\d+))?$/
  // a part's name: its first label (an entity's name, not its attribute rows run together), else its words
  function partLabel(el) {
    var ls = $$(".nodeLabel, text", el).map(function (n) { return n.textContent.trim() }).filter(Boolean)
    return ls[0] || el.textContent
  }
  function partName(el) { return String(partLabel(el) || "").replace(/\s+/g, " ").trim() }
  // what tells a part from every other, as shared/pinkeys.js has it: its id in the diagram's source (the counter mermaid
  // appends is dropped) joined to its name; a part with no source id is told by its name and its order among that name
  function partSig(el) {
    var m = /(?:^|-)(?:flowchart|entity)-(.+)-\d+$/.exec(el.getAttribute && el.getAttribute("id") || "")
    if (m) return "#" + m[1] + "\u0001" + partName(el)
    var l = el.querySelector && el.querySelector(".label[data-id]")
    return l ? "@" + l.getAttribute("data-id") + "\u0001" + partName(el) : partName(el)
  }
  function partKeyOf(el) {
    var svg = el && el.ownerSVGElement
    if (!svg || !el.matches || !el.matches(PARTS)) return null
    var b = blockOf(svg)
    if (!b) return null
    var w = partSig(el), n = $$(PARTS, svg).filter(function (p) { return partSig(p) === w }).indexOf(el)
    return n < 0 ? null : b.key + "@" + hash(w) + (n ? "." + n : "")
  }
  function partHost(key) {
    var m = PART_KEY.exec(key)
    var b = m && blocks.filter(function (x) { return x.key === m[1] })[0]
    if (!b) return null
    var svgs = $$("svg", b.el), shown = svgs.filter(function (x) { return x.getClientRects().length })[0] || svgs[0]
    if (!shown) return null
    return $$(PARTS, shown).filter(function (p) { return hash(partSig(p)) === m[2] })[+(m[3] || 0)] || null
  }
  function specOf(id) { return $$("section.spec").filter(function (s) { return s.dataset.spec === id })[0] }
  function fieldHost(id, field) {
    var spec = specOf(id)
    return spec && $$("dd", spec).filter(function (d) { var p = d.previousElementSibling; return p && p.tagName === "DT" && slug(p.textContent) === field })[0]
  }
  // what a click at `t` is about, as a key; null when it is about nothing that can be commented on
  function keyOf(t) {
    if (!t || !t.closest) return null
    var box = nodeOf(t)
    if (box) return "box:" + box
    if (t.closest("section.map")) return null
    var iface = t.closest(".iface[data-iface]")
    if (iface) return "if:" + iface.dataset.iface
    var adr = t.closest(".adr[data-adr]")
    if (adr) return "adr:" + adr.dataset.adr
    var spec = t.closest("[data-spec]"), pan = t.closest("#panel"), id = spec ? spec.dataset.spec : pan ? (($(".phead .rid", pan) || {}).textContent || "").trim() : ""
    if (id && names[id]) {
      var dd = t.closest("dd")
      if (dd && (spec || pan).contains(dd) && dd.previousElementSibling && dd.previousElementSibling.tagName === "DT") return "spec:" + id + "/" + slug(dd.previousElementSibling.textContent)
      return "spec:" + id
    }
    var b = blockOf(t)
    return b ? b.key : null
  }
  // the element a key stands for on the page (never the panel's copy), remembered on it so a pin can be keyed again
  function hostOf(key) {
    var kind = key.split(":")[0], rest = key.slice(kind.length + 1), el = null
    if (kind === "adr") el = $$(".adr").filter(function (x) { return x.dataset.adr === rest })[0]
    else if (kind === "if") el = $$(".iface").filter(function (x) { return x.dataset.iface === rest && !x.closest("#panel") })[0]
    else if (kind === "p" && PART_KEY.test(key)) el = partHost(key)
    else if (kind === "p") { var b = blocks.filter(function (x) { return x.key === key })[0]; el = b && b.el }
    else if (kind === "spec") el = rest.indexOf("/") < 0 ? specOf(rest) : fieldHost(rest.split("/")[0], rest.split("/")[1])
    else if (kind === "box") {
      var shown = $$("section.map .lvl:not([hidden]) svg g[id]").filter(function (g) { return nodeOf(g) === rest && g.getClientRects().length })
      var full = document.body.classList.contains("map-full") ? shown.filter(function (g) { return g.closest(".map.full") })[0] : null
      el = full || shown[0] || specOf(rest)
      if (el && KEYS) KEYS.set(el, el === specOf(rest) ? "spec:" + rest : key)
      return el || null
    }
    if (el && KEYS) KEYS.set(el, key)
    return el || null
  }
  // out of sight, not gone: another tab, a map's other level or a box panned out of its frame, a page under a full-page map
  function away(el) {
    var a = $("#arch"); if (a && a.hidden && a.contains(el)) return true
    if (document.body.classList.contains("map-full") && !el.closest(".map.full")) return true
    var fig = el.ownerSVGElement && el.closest(".fig")
    if (fig) { var r = el.getBoundingClientRect(), f = fig.getBoundingClientRect(); if (r.right < f.left || r.left > f.right || r.bottom < f.top || r.top > f.bottom) return true }
    return false
  }
  function pinKeyOf(el) { return (KEYS && KEYS.get(el)) || partKeyOf(el) || (blockOf(el) || {}).key || null }
  function whereOf(el) {
    var key = pinKeyOf(el) || "", kind = key.split(":")[0], rest = key.slice(kind.length + 1)
    if (kind === "adr") return { zone: "Decisions", label: rest + " " + words(textOf($(".adr-head b", el) || el), 12) }
    if (kind === "box" || (kind === "spec" && rest.indexOf("/") < 0)) return { zone: kind === "box" ? "Map" : "Specification", label: names[rest] || rest }
    if (kind === "spec") { var id = rest.split("/")[0], dt = el.previousElementSibling; return { zone: "Specification, " + (names[id] || id), label: (dt ? dt.textContent.trim() + ": " : "") + words(textOf(el), 12) } }
    if (kind === "if") { var sp = el.closest("[data-spec]"); return { zone: "Specification" + (sp ? ", " + names[sp.dataset.spec] : ""), label: rest + " " + words(textOf($("pre", el) || el), 10) } }
    var b = blockOf(el)
    // a part of a figure is named by its first label (an entity's name, not its attribute rows run together)
    if (b && partKeyOf(el)) return { zone: b.zone, label: words(partLabel(el), 14) }
    return { zone: b ? b.zone : "the page", label: words(textOf(el), 14) }
  }
  // `pins: off` in the frontmatter leaves the page without them (#232)
  var PN = window.NB_PINS_OFF ? null : window.NB.pins.create({
    state: function () { return st }, save: save, fit: fit, key: KEY,
    // the zoom viewer maps a copied node back to its twin on the page through these (shared/pins.js)
    partSel: PARTS,
    pickable: function (t) {
      // a drag that pans a map is never a pick
      if (C.panned() && t && t.ownerSVGElement) return null
      var k = keyOf(t); return k ? hostOf(k) : null
    },
    anchorOf: function (el) { var k = pinKeyOf(el); return k ? { z: "page", key: k } : { z: "page", i: -1 } },
    // a pin that cannot be found is in the tray: it is never moved to some other element
    element: function (pin) { var el = pin.a && pin.a.key ? hostOf(pin.a.key) : null; if (el) delete pin.moved; else pin.moved = true; return el },
    whereOf: whereOf,
    wordsOf: function (p) { return { zone: p.where, label: p.label } },
    away: away,
  })
  relayout = function () { if (PN) PN.place() }
  // captured on the window, so it runs before the maps' (captured on the document) and the panel's (bubbling): Esc ends picking and then the box before it closes the panel or leaves full page; the c key is the module's
  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && PN && PN.escape(e)) { e.preventDefault(); e.stopImmediatePropagation(); return }
  }, true)

  // ── anything else, the exports: only what the reader picked or wrote ──
  var other = $("#comment"); other.value = st.other || ""; fit(other)
  other.addEventListener("input", function () { st.other = other.value; fit(other); save() })
  function answers(all) {
    var out = []
    // a decision settled in the source (`picked`) is never an open answer, whatever the browser still holds for it
    var cards = M.adrs.filter(function (a) { return a.picked === undefined && (st.pick[a.id] !== undefined || (st.note[a.id] || "").trim()) }).map(function (a) {
      var i = st.pick[a.id], bits = []
      if (i !== undefined) bits.push("pick: " + a.options[i] + (a.lean !== undefined && a.lean !== i ? " (my lean was " + a.options[a.lean] + ")" : ""))
      if ((st.note[a.id] || "").trim()) bits.push("note: " + st.note[a.id].trim())
      return "- **" + a.id + "** " + a.title + "\n  " + bits.join("\n  ")
    })
    if (cards.length) out.push("## Decisions", "", cards.join("\n"), "")
    // the pins leave in the brainstorm's own lines (### Comments I pinned on the board), so a Send reads the same
    var pinned = PN ? PN.exportLines(all) : { lines: [], skipped: 0 }
    pinned.lines.slice(1).forEach(function (l) { out.push(l) })
    if (pinned.lines.length) out.push("")
    // a note that taken pins were not repeated is never an answer on its own
    if (pinned.skipped && out.length) out.push("- Already received, not repeated: " + pinned.skipped + " (shift-click copy my answers for everything)", "")
    var t = String(st.other || "").trim()
    if (t) out.push("## Anything else", "", t, "")
    var thr = T.exportMd()
    if (thr) out.push(thr)
    return out.length ? ["# Answers on " + M.title, ""].concat(out).join("\n").trim() + "\n" : ""
  }
  window.brainstormAnswers = answers
  // the live layer's contract: what a send carries (thread entries and pins), what it took, and what the session did with it
  window.brainstormItems = function () { return T.items().concat(PN ? PN.items() : []) }
  window.brainstormTake = function (items) { (items || []).forEach(function (it) { if (it.key.indexOf("p:") === 0) st.taken[it.key] = it.text }); T.take(items); if (PN) PN.draw() }
  window.brainstormEffects = function (map) { if (PN) PN.setEffects(map) }
  // what this board settled, for the next stage's request: every decision with its pick
  window.NB.lifecycle({ settled: function () {
    return M.adrs.map(function (a) { var i = st.pick[a.id] !== undefined ? st.pick[a.id] : a.picked; return "- **" + a.id + "** " + a.title + ": " + (i !== undefined ? a.options[i] : "open") }).join("\n")
  } })
  function copy(all) {
    var t = answers(all)
    if (!t) return toast("Nothing changed yet")
    navigator.clipboard.writeText(t).then(function () { toast("Answers copied") }, function () { toast("The browser blocked the clipboard") })
  }
  $("#copyAll").addEventListener("click", function (e) { copy(e.shiftKey) })
  addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "Enter" || e.code === "NumpadEnter") && !document.getElementById("liveSend")) { e.preventDefault(); return copy() }
    var ae = document.activeElement, typing = !!ae && (ae.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || !!(ae.closest && ae.closest("[contenteditable]:not([contenteditable=false])")))
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === "t") { view("arch"); save() } else if (e.key === "g") { view("trace"); save() }
  })
  view(st.view)
  mountThreads(document)
  $("#reset").addEventListener("click", function () {
    st = blank()
    if (!E) { try { localStorage.removeItem(KEY) } catch (e) {} window.NB.threads.backupReset() }
    location.reload()
  })
  if (savedEl && (Object.keys(st.pick).length || Object.keys(st.note).length || Object.keys(st.threads).length || String(st.other || "").trim() || st.pins.length)) savedEl.textContent = "kept in this browser"
  if (PN) PN.start()
  var h = /^#c-(.+)$/.exec(location.hash); if (h && names[h[1]]) open(h[1])
  // a link to a folded decision (the traceability matrix, a spec's "Decided by", a typed address) unfolds it
  function unfold(id) { var el = id && document.getElementById(id), d = el && el.closest("details.adr-done, .adr-archive"); if (!d) return; if (el.matches("details")) el.open = true; for (var p = el.closest("details"); p; p = p.parentElement && p.parentElement.closest("details")) p.open = true }
  unfold(decodeURIComponent(location.hash.slice(1)))
  window.addEventListener("hashchange", function () { unfold(decodeURIComponent(location.hash.slice(1))) })
  document.addEventListener("click", function (e) { var a = e.target.closest && e.target.closest('a[href^="#"]'); if (a) unfold(decodeURIComponent(a.getAttribute("href").slice(1))) })
})()
