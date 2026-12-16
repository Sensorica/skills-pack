// The Meeting Niceboard's runtime: everything the reader does stays in this browser (per page, under
// BRAINSTORM_KEY + ":v1", the key Live.ts recognises), and "copy my answers" or Live's Send carries
// only what changed. A comment pinned on any part of the page is the shared pin system (shared/pins.js, keyed by
// shared/pinkeys.js), on unless the source says `pins: off`. `?ephemeral` reads and writes nothing, for checks.
(function () {
  "use strict"
  var L = window.MEETING_L, KEY = window.BRAINSTORM_KEY + ":v1", E = /[?&]ephemeral\b/.test(location.search)
  var $ = function (s, r) { return (r || document).querySelector(s) }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  var blank = function () { return { reader: "", react: {}, notes: {}, done: {}, settled: {}, other: "", taken: {}, pins: [], draft: null } }
  var st = blank()
  if (!E) try { var raw = localStorage.getItem(KEY); if (raw) { var o = JSON.parse(raw); for (var k in st) if (o[k] !== undefined) st[k] = o[k] } } catch (e) {}
  var savedEl = $("#saved")
  function save() {
    if (!E) try { localStorage.setItem(KEY, JSON.stringify(st)); if (savedEl) savedEl.textContent = L.saved } catch (e) { if (savedEl) savedEl.textContent = L.notSaved }
    counts()
  }
  var toastEl = $("#toast"), toastT
  function toast(t) { toastEl.textContent = t; toastEl.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("show") }, 1800) }
  function grow(t) { t.style.height = "auto"; t.style.height = t.scrollHeight + "px" }

  // ── restore and wire every note field ──
  $$("textarea.note,.act-note").forEach(function (t) {
    var id = t.dataset.id
    if (st.notes[id]) { t.value = st.notes[id]; t.hidden = false; t.parentElement.closest("[data-id]").classList.add("has-note") }
    t.addEventListener("input", function () { if (t.value.trim()) st.notes[id] = t.value; else delete st.notes[id]; if (t.tagName === "TEXTAREA") grow(t); save() })
  })
  $$("textarea.note:not([hidden])").forEach(grow)

  // 💬: open the note under this paragraph or card
  $$("[data-cm]").forEach(function (b) {
    b.addEventListener("click", function () {
      var box = b.closest("[data-id]"), t = $("textarea.note", box)
      if (!t) return
      t.hidden = false; box.classList.add("has-note"); t.focus()
    })
  })

  // decisions: agree or question
  function paintReact(card) {
    var id = card.dataset.id, v = st.react[id]
    $$("[data-react]", card).forEach(function (b) { b.classList.toggle("on", b.dataset.react === v) })
    if (v === "question") $("textarea.note", card).hidden = false
  }
  $$(".card[data-kind=decision]").forEach(function (card) {
    paintReact(card)
    $$("[data-react]", card).forEach(function (b) {
      b.addEventListener("click", function () {
        var id = card.dataset.id
        if (st.react[id] === b.dataset.react) delete st.react[id]; else st.react[id] = b.dataset.react
        paintReact(card); if (st.react[id] === "question") $("textarea.note", card).focus(); save()
      })
    })
  })

  // open questions: settle
  function paintSettle(card) {
    var b = $("[data-settle]", card), on = card.dataset.recorded === "1" || !!st.settled[card.dataset.id]
    card.classList.toggle("settled", on); b.classList.toggle("on", on); b.textContent = on ? "✓ " + L.settled : L.settle
  }
  $$(".card[data-kind=open]").forEach(function (card) {
    paintSettle(card)
    $("[data-settle]", card).addEventListener("click", function () {
      if (card.dataset.recorded === "1") return
      var id = card.dataset.id
      if (st.settled[id]) delete st.settled[id]; else st.settled[id] = true
      paintSettle(card); save()
    })
  })

  // actions: tick, filter by owner
  $$(".act").forEach(function (a) {
    var c = $("input[type=checkbox]", a), id = a.dataset.id
    if (a.dataset.recorded !== "1") c.checked = !!st.done[id]
    a.classList.toggle("done", c.checked)
    c.addEventListener("change", function () { if (c.checked) st.done[id] = true; else delete st.done[id]; a.classList.toggle("done", c.checked); save() })
  })
  $$(".filter button").forEach(function (b) {
    b.addEventListener("click", function () {
      var bar = b.parentNode, grid = bar.nextElementSibling
      $$("button", bar).forEach(function (x) { x.classList.toggle("on", x === b) })
      $$(".owner", grid).forEach(function (o) { o.hidden = !!b.dataset.owner && o.dataset.owner !== b.dataset.owner })
    })
  })

  // reader, anything else
  var reader = $("#reader")
  if (reader) { reader.value = st.reader; reader.addEventListener("change", function () { st.reader = reader.value; save() }) }
  var other = $("#comment")
  other.value = st.other
  other.addEventListener("input", function () { st.other = other.value; grow(other); save() })

  function counts() {
    var acts = $$(".act"), done = acts.filter(function (a) { return $("input", a).checked })
    var opens = $$(".card[data-kind=open]"), settled = opens.filter(function (c) { return c.classList.contains("settled") })
    var set = function (sel, n, of) { var e = $(sel); if (!e) return; $("b", e).textContent = n; $("i", e.nextElementSibling).style.width = of ? (n / of * 100) + "%" : "0" }
    set("#nDone", done.length, acts.length); set("#nSettled", settled.length, opens.length)
    $$(".owner").forEach(function (o) { var as = $$(".act", o); $(".n", o).textContent = as.filter(function (a) { return $("input", a).checked }).length + "/" + as.length })
  }
  counts()

  // ── the recording: a minute chip plays from that minute ──
  var audio = $("#rec")
  function showMoment(min) {
    var hit = $$("[data-span]").find(function (el) { return el.dataset.span.split(",").some(function (p) { var ab = p.split("-").map(Number); return min >= ab[0] && min <= ab[1] + 0.99 }) })
    if (!hit) return
    hit.classList.remove("flash"); void hit.offsetWidth; hit.classList.add("flash")
    hit.scrollIntoView({ behavior: "smooth", block: "center" })
  }
  $$(".chip").forEach(function (c) {
    c.addEventListener("click", function () {
      var t = Number(c.dataset.t)
      if (audio) { audio.currentTime = t * 60; audio.play().catch(function () {}) }
      history.replaceState(null, "", "#t=" + t * 60)
    })
  })
  var h = /#t=(\d+)/.exec(location.hash)
  if (h) setTimeout(function () { showMoment(Number(h[1]) / 60); if (audio) audio.currentTime = Number(h[1]) }, 50)

  // ── rail: the section in view is lit ──
  var links = $$(".rail nav a"), ids = links.map(function (a) { return a.getAttribute("href").slice(1) })
  function spy() {
    var cur = ids[0]
    ids.forEach(function (id) { var el = document.getElementById(id); if (el && el.getBoundingClientRect().top < 140) cur = id })
    links.forEach(function (a) { a.classList.toggle("on", a.getAttribute("href") === "#" + cur) })
  }
  spy(); addEventListener("scroll", spy, { passive: true })

  // ── comments pinned on any part of the page (shared/pins.js): a turn, a decision, an open question, an action, a figure, a section or the TL;DR ──
  //   t:<block id>   a:<action id>   s:<section id>   p:<section id>:<hash of its words>
  function zoneOf(el) {
    var n = el; while (n && n.parentNode && n.parentNode.tagName !== "MAIN") n = n.parentNode
    for (var h = n; h; h = h.previousElementSibling) if (h.tagName === "H2") return h.textContent.replace(/\s+/g, " ").trim()
    return "Introduction"
  }
  var PN = window.NB_PINS_OFF ? null : window.NB.pinKeys({
    state: function () { return st }, save: save, fit: grow, key: KEY,
    targets: [
      { sel: ".entry[data-id], .card[data-id], .mfig[data-id], .mcode[data-id]", key: function (el) { return "t:" + el.dataset.id }, zone: zoneOf, label: function (el) { return el.dataset.label || el.dataset.id } },
      { sel: ".act[data-id]", key: function (el) { return "a:" + el.dataset.id }, zone: zoneOf, label: function (el) { return (el.dataset.owner ? el.dataset.owner + ": " : "") + el.dataset.label } },
      { sel: "main h2[id], h3.sub[id], .tldr", key: function (el) { return el.classList.contains("tldr") ? "s:tldr-body" : "s:" + el.id }, zone: function (el) { return el.tagName === "H3" ? zoneOf(el) : "Sections" }, label: function (el) { return el.classList.contains("tldr") ? "TL;DR" : el.textContent.replace(/\s+/g, " ").trim() } },
    ],
    prose: "header, .lede",
    // an owner filtered out is out of sight, not gone
    away: function (el) { for (var n = el; n && n.nodeType === 1; n = n.parentNode) if (n.hidden || (n.style && n.style.display === "none")) return true; return false },
  })
  // Esc ends picking and then the box
  if (PN) window.addEventListener("keydown", function (e) { if (e.key === "Escape" && PN.escape(e)) { e.preventDefault(); e.stopImmediatePropagation() } }, true)

  // ── export: only what this reader did ──
  function label(id) { var el = document.getElementById(id); return el ? el.dataset.label : id }
  function mins(id) { var el = document.getElementById(id); return el && el.dataset.span ? " [" + el.dataset.span.split(",").map(function (p) { var ab = p.split("-"); return ab[0] === ab[1] ? ab[0] : ab[0] + "-" + ab[1] }).join(", ") + "]" : "" }
  function note(id) { var n = (st.notes[id] || "").trim(); return n }
  function answers(all) {
    var out = [], push = function (head, lines) { if (lines.length) out.push("## " + head, "", lines.join("\n"), "") }
    push(L.decisions, $$(".card[data-kind=decision]").filter(function (c) { return st.react[c.dataset.id] || note(c.dataset.id) }).map(function (c) {
      var id = c.dataset.id, v = st.react[id]
      return "- **" + label(id) + "**" + mins(id) + ": " + (v ? L[v] : L.comment) + (note(id) ? ". " + note(id) : "")
    }))
    push(L.open, $$(".card[data-kind=open]").filter(function (c) { return st.settled[c.dataset.id] || note(c.dataset.id) }).map(function (c) {
      var id = c.dataset.id
      return "- **" + label(id) + "**" + mins(id) + ": " + (st.settled[id] ? L.settled + (note(id) ? ". " : "") : "") + note(id)
    }))
    push(L.comments, $$("[data-kind=entry],[data-kind=note]").filter(function (e) { return note(e.dataset.id) }).map(function (e) {
      return "- **" + label(e.dataset.id) + "**" + mins(e.dataset.id) + ": " + note(e.dataset.id)
    }))
    push(L.actions, $$(".act").filter(function (a) { return a.dataset.recorded !== "1" && (st.done[a.dataset.id] || note(a.dataset.id)) }).map(function (a) {
      var id = a.dataset.id
      return "- [" + (st.done[id] ? "x" : " ") + "] " + a.dataset.owner + ": " + a.dataset.label + (note(id) ? " (" + L.noteWord + ": " + note(id) + ")" : "")
    }))
    if (st.other.trim()) out.push("## " + L.anything, "", st.other.trim(), "")
    // a note that taken pins were not repeated is never an answer on its own
    var pinned = PN ? PN.exportLines(all) : { lines: [], skipped: 0 }, had = out.length
    if (pinned.lines.length) out.push(pinned.lines.join("\n").replace(/^\n/, ""), "")
    if (pinned.skipped && (had || pinned.lines.length)) out.push("- Already received, not repeated: " + pinned.skipped + " (shift-click copy my answers for everything)", "")
    if (!out.length) return ""
    return ["# " + L.answersOn + " " + window.MEETING_TITLE + (st.reader ? ", " + L.from + " " + st.reader : ""), ""].concat(out).join("\n").trim() + "\n"
  }
  window.brainstormAnswers = answers
  // the page has no Send of its own: these three are only what the pins need (Live reads them)
  window.brainstormItems = function () { return PN ? PN.items() : [] }
  window.brainstormTake = function (items) { (items || []).forEach(function (it) { if (it.key.indexOf("p:") === 0) st.taken[it.key] = it.text }); save(); if (PN) PN.draw() }
  window.brainstormEffects = function (map) { if (PN) PN.setEffects(map) }
  function copy(all) {
    var t = answers(all)
    if (!t) return toast(L.nothing)
    navigator.clipboard.writeText(t).then(function () { toast(L.copied) }, function () { toast(L.blocked) })
  }
  $("#copyAll").addEventListener("click", function (e) { copy(e.shiftKey) })
  addEventListener("keydown", function (e) {
    // Live mode binds the same keys to Send; the page leaves them to it when it is there.
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "Enter" || e.code === "NumpadEnter") && !document.getElementById("liveSend")) { e.preventDefault(); copy() }
  })
  $("#reset").addEventListener("click", function () {
    st = blank(); save()
    if (!E) try { localStorage.removeItem(KEY) } catch (e) {}
    location.reload()
  })
  if (savedEl && Object.keys(st.notes).length + Object.keys(st.react).length + Object.keys(st.done).length + Object.keys(st.settled).length) savedEl.textContent = L.saved
  if (PN) PN.start()
})()
