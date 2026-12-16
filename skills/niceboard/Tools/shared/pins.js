// Comments pinned on any part of a board (shared/pins.js), inlined after shared/page.js as window.NB.pins.
// It is the brainstorm board's comment system, lifted out of BoardRuntime.js so that every template that wants
// comments gets the same one (2026-10-26: the brainstorm's comment system, as a reusable module). The module owns picking ("comment on…" in the bar and the c key), the numbered pins, the box
// (draggable, remembering where it was put, a kept draft, save, delete), picking and pinning parts of a
// figure in the zoom viewer, the tray of comments whose place was lost, the taken marks and the export lines.
// A template owns only what is pickable and how each thing is keyed, and it calls P.escape(e) from its own Esc
// handler, since what else Esc closes (a panel, a full-page map) is the page's order. The module ignores a pan of the
// zoom viewer as a pick; a template whose own figures pan says so in `pickable`.
//
//   var P = NB.pins.create({
//     state     () => the template's state object; the module keeps st.pins, st.taken and st.draft in it
//     save      () => persists the state
//     fit       (textarea) => grows a textarea (default NB.fit)
//     flat      (string) => the string on one line, no U+200B (default: whitespace collapsed)
//     key       the storage key; the box's remembered place is kept in sessionStorage under key + ":pop"
//     pickable  (target) => the element a click at `target` comments on, or null
//     divert    optional (el, text) => true when the template answers a pick of `el` with a comment system of its own (a row
//               whose thread is its code line's): picking ends and no box opens, on a click and on "Comment here";
//               `text` is the quote "Comment on the selection" carries (empty on a click), which the template writes in its own box
//     anchorOf  (el) => the anchor stored with a pin: { z, key | i, zk? }. `key` is what identifies the element across
//               rebuilds (its prefix is the template's own), `z` and `i` are a place-in-zone fallback
//     element   (pin) => the element the pin is on now, or null when it is nowhere. Sets pin.moved when it could only
//               find the pin's place by its words, and returns the zone's heading then
//     whereOf   (el) => { zone, label }: the words stored with a pin, shown in the box and in the export
//     wordsOf   optional (pin, el) => { zone, label } for the export line, when the page's words must not replace the stored ones
//     keyBlocked  optional (event) => true to keep the c key out of a mode of the template's own
//     partSel, htmlParts   optional selectors of a figure's parts and of an HTML figure's parts, for the zoom viewer
//     away      optional (el) => true when the element is only out of sight (another tab, a level not shown): the pin
//               is hidden, not lost
//     extra     optional { count(), rows(tray, refresh), handOver() => { lines, settle() } }: what else the tray holds
//     onTaken   optional () => the template redraws its own taken marks
//     button    the bar's button, default "#pinMode"; layer "#pins"; pop "#pinpop"; heading of the export section
//   })
//   P.start()  P.draw()  P.place()  P.items()  P.exportLines(all)  P.line(pin, i)  P.isTaken(k, t)  P.markText(k)
//   P.hasEffect(k)  P.setEffects(map)  P.sendOne(key, text, lines, btn)  P.say(msg)  P.escape(e)  P.setPicking(on)  P.picking()
//   P.isOpen()  P.close()  P.pickableAt(target)  P.commentOn(target, text)   NB.pins.active: the last instance created
//
// The storage shape is the brainstorm's and does not change: st.pins [{ id, a, where, label, text, moved? }],
// st.taken { "p:<id>": text }, st.draft { a, pin, where, label, text }.
;(function (root) {
  "use strict"
  // the board chrome's words, in the board's language (shared/i18n.js, shared/chrome.json)
  function L(key, vars) { return root.NB && root.NB.t ? root.NB.t(key, vars) : key }
  function create(cfg) {
    var doc = root.document
    function $(s) { return doc.querySelector(s) }
    function $$(s) { return Array.prototype.slice.call(doc.querySelectorAll(s)) }
    function st() { var s = cfg.state(); s.pins = s.pins || []; s.taken = s.taken || {}; return s }
    function save() { cfg.save() }
    function fit(t) { (cfg.fit || (root.NB && root.NB.fit) || function () {})(t) }
    function flat(s) { return cfg.flat ? cfg.flat(s) : String(s || "").replace(/​/g, "").replace(/\s+/g, " ").trim() }
    function taken() { if (cfg.onTaken) cfg.onTaken() }
    var HEADING = cfg.heading || "### Comments I pinned on the board"
    var PART_SEL = cfg.partSel || "", HTML_PARTS = cfg.htmlParts || ""
    var pinsBox = $(cfg.layer || "#pins"), pop = $(cfg.pop || "#pinpop"), btn = $(cfg.button || "#pinMode")
    var picking = false, hovered = null, current = null, fx = {}, trayKey = ""

    // ── taken: once a send is received, each pin in it is remembered as the words that were taken (st.taken, by pin id) ──
    function pinKey(p) { return "p:" + p.id }
    function isTaken(key, text) { var t = st().taken; return t[key] != null && t[key] === text }
    function markText(key) { var e = fx[key]; return e && e.text ? L("pin.taken", { text: e.text }) : L("pin.takenNoAnswer") }
    function setEffects(map) { fx = map || {}; drawPins(); taken() }

    // ── the zoom viewer: its copy of a figure is picked and pinned through its twin in the board's own figure ──
    var DV = doc.getElementById("dv"), dvLayer = null, dvBtn = null
    function inViewer(t) { return !!(DV && DV.classList.contains("on") && t && t.closest && t.closest("#dv .dv-cam")) }
    function viewerCopy() { return DV && DV.querySelector(".dv-cam > *") }
    function viewerPart(t) { return inViewer(t) ? (PART_SEL && t.closest(PART_SEL)) || (HTML_PARTS && t.closest(HTML_PARTS)) || null : null }
    function viewerTwin(cp) {
      var src = DV && DV.dvSource
      if (!cp || !src) return null
      var csvg = cp.ownerSVGElement, rt = csvg || viewerCopy(), sel = csvg ? PART_SEL : HTML_PARTS
      if (!rt || !sel) return null
      var i = Array.prototype.indexOf.call(rt.querySelectorAll(sel), cp)
      return i < 0 ? null : src.querySelectorAll(sel)[i] || null
    }
    function drawViewerPins() {
      if (dvLayer) dvLayer.innerHTML = ""
      if (!DV || !DV.classList.contains("on") || !DV.dvSource) return
      var csvg = DV.querySelector(".dv-cam > svg"), rt = csvg || viewerCopy(), sel = csvg ? PART_SEL : HTML_PARTS
      if (!rt || !sel) return
      if (!dvLayer) { dvLayer = doc.createElement("div"); dvLayer.className = "dv-pins"; DV.insertBefore(dvLayer, DV.querySelector(".dv-ctl")) }
      var src = DV.dvSource.querySelectorAll(sel), copy = rt.querySelectorAll(sel), count = {}
      st().pins.forEach(function (pin, i) {
        var el = cfg.element(pin), k = el ? Array.prototype.indexOf.call(src, el) : -1, cp = k < 0 ? null : copy[k]
        if (!cp) return
        var r = cp.getBoundingClientRect(), n = count[k] = (count[k] || 0) + 1
        var b = doc.createElement("button")
        b.type = "button"; b.className = "pin"; b.textContent = String(i + 1); b.title = pin.text
        b.setAttribute("aria-label", L("pin.comment", { n: i + 1, text: pin.text }))
        if (isTaken(pinKey(pin), pin.text)) { b.classList.add("taken"); b.title = pin.text + "\n" + markText(pinKey(pin)) }
        b.style.left = (r.right - 12 - (n - 1) * 30) + "px"; b.style.top = (r.top - 10) + "px"
        b.addEventListener("pointerdown", function (e) { e.stopPropagation() })
        b.addEventListener("click", function (e) { e.stopPropagation(); openPop(el, pin, b.getBoundingClientRect()) })
        dvLayer.appendChild(b)
      })
    }
    if (DV) {
      DV.addEventListener("dv:open", function () {
        // the viewer's own "comment on…", beside its zoom buttons, when the board takes comments
        if (!dvBtn && btn) {
          var ctl = DV.querySelector(".dv-ctl")
          dvBtn = doc.createElement("button"); dvBtn.type = "button"; dvBtn.className = "dv-btn dv-comment"
          dvBtn.title = L("pin.viewerTitle"); dvBtn.innerHTML = '<span class="l">' + L("pin.btn") + '</span><kbd>c</kbd>'
          dvBtn.addEventListener("click", function (e) { e.stopPropagation(); setPicking(!picking) })
          if (ctl) ctl.insertBefore(dvBtn, ctl.firstChild)
        }
        drawViewerPins()
      })
      DV.addEventListener("dv:move", drawViewerPins)
      DV.addEventListener("dv:close", function () { setPicking(false); if (dvLayer) dvLayer.innerHTML = "" })
    }

    // ── the pins: a numbered button on the element, in a layer of the page ──
    function placePins() {
      if (!pinsBox) return
      var count = {}, lost = []
      // the board's own pins only: the zoom viewer draws its pins in its own layer, without data-id, and places them itself
      Array.prototype.forEach.call(pinsBox.querySelectorAll(".pin[data-id]"), function (p) {
        var pin = st().pins.filter(function (x) { return x.id === p.dataset.id })[0], el = pin && cfg.element(pin)
        if (el && cfg.away && cfg.away(el)) { p.style.display = "none"; return }
        if (!el || !el.getClientRects().length) { p.style.display = "none"; if (pin) lost.push(pin); return }
        var r = el.getBoundingClientRect(), n = count[pin.a.key || pin.a.z + ":" + pin.a.i] = (count[pin.a.key || pin.a.z + ":" + pin.a.i] || 0) + 1
        p.style.display = ""
        p.style.top = (r.top + root.scrollY - 10) + "px"
        p.style.left = (r.right + root.scrollX - 12 - (n - 1) * 30) + "px"
      })
      drawTray(lost)
    }
    // No comment is ever hidden: one whose place cannot be found is listed here, with its words and its zone,
    // editable and deletable, and it still goes out with the answers.
    function extraCount() { return cfg.extra ? cfg.extra.count() : 0 }
    function drawTray(lost) {
      var key = lost.map(function (x) { return x.id }).join(",") + "|" + extraCount(), tray = $("#pinTray")
      if (key === trayKey && (tray || !(lost.length + extraCount()))) return
      // never tear the tray down under the caret: it is rebuilt at the next redraw once the reader has left it
      if (tray && tray.contains(doc.activeElement)) return
      trayKey = key
      if (tray) tray.remove()
      if (!(lost.length + extraCount())) return
      var bar = $(".bar"); if (!bar || !bar.parentNode) return
      tray = doc.createElement("section"); tray.id = "pinTray"; tray.className = "pintray"
      var h = doc.createElement("h2"); h.textContent = L("pin.lostHead", { n: lost.length + extraCount() }); tray.appendChild(h)
      // Take into account: hands every item here to the listening session, which folds what is still
      // relevant into the board; once the send is received, the items sent unchanged leave the tray.
      // the live layer loads after this runtime, so the button is always drawn and asks for it on click
      {
        var hb = doc.createElement("button"); hb.type = "button"; hb.className = "btn tray-take"
        hb.textContent = L("pin.take"); hb.title = L("pin.takeTitle")
        hb.addEventListener("click", function () { handOverTray(lost, hb) })
        h.appendChild(hb)
      }
      var lede = doc.createElement("p"); lede.className = "lede"; lede.textContent = cfg.trayLede || L("pin.lostLede"); tray.appendChild(lede)
      lost.forEach(function (pin) {
        var row = doc.createElement("div"); row.className = "tray-item"
        var where = doc.createElement("p"); where.className = "tray-where"
        where.textContent = (st().pins.indexOf(pin) + 1) + ". " + L("pin.on", { where: pin.where || L("pin.onBoard") }) + (pin.label ? ": “" + pin.label + "”" : "")
        var ta = doc.createElement("textarea"); ta.setAttribute("data-md", ""); ta.value = pin.text
        ta.addEventListener("input", function () { pin.text = ta.value; save(); taken() })
        var del = doc.createElement("button"); del.type = "button"; del.className = "btn tray-del"; del.textContent = L("pin.del")
        del.addEventListener("click", function () { st().pins = st().pins.filter(function (x) { return x !== pin }); save(); drawPins() })
        row.appendChild(where); row.appendChild(ta); row.appendChild(del); tray.appendChild(row)
      })
      if (cfg.extra) cfg.extra.rows(tray, function () { trayKey = ""; placePins() })
      bar.parentNode.insertBefore(tray, bar.nextSibling)
    }
    function handOverTray(lost, b) {
      var pins = lost.map(function (p) { return { id: p.id, text: p.text } }), ex = cfg.extra ? cfg.extra.handOver() : { lines: [], settle: function () {} }
      var lines = ["## Comments whose place changed: take into account, then clean up", ""]
      lost.forEach(function (p) { lines.push("- " + (st().pins.indexOf(p) + 1) + ". [" + p.id + "] On " + (p.where || "the board") + (p.label ? ", “" + p.label + "”" : "") + ": " + p.text) })
      ex.lines.forEach(function (l) { lines.push(l) })
      // a board opened without the live server: the items go to the clipboard, to paste to Claude, and stay in the tray
      if (typeof root.liveHandOver !== "function") {
        if (root.navigator.clipboard) root.navigator.clipboard.writeText(lines.join("\n")).then(function () { b.textContent = L("pin.copied") }, function () { b.textContent = L("pin.copyFailed") })
        return
      }
      b.disabled = true; b.textContent = L("pin.sending")
      root.liveHandOver(lines.join("\n"), function (err, stage) {
        if (err) { b.disabled = false; b.textContent = L("pin.notSent"); return }
        if (stage === "sent") { b.textContent = L("pin.sentWaiting"); return }
        // received: what went out unchanged leaves the tray; anything edited since stays for the next round
        st().pins = st().pins.filter(function (p) { return !pins.some(function (x) { return x.id === p.id && x.text === p.text }) })
        ex.settle()
        // the tray is never rebuilt under focus, and the button that was pressed still holds it
        b.blur(); save(); trayKey = ""; drawPins()
      })
    }
    function drawPins() {
      if (!pinsBox) return
      pinsBox.innerHTML = ""
      st().pins.forEach(function (pin, i) {
        var b = doc.createElement("button")
        b.type = "button"; b.className = "pin"; b.dataset.id = pin.id; b.textContent = String(i + 1)
        b.title = pin.text; b.setAttribute("aria-label", L("pin.comment", { n: i + 1, text: pin.text }))
        if (isTaken(pinKey(pin), pin.text)) { var mt = markText(pinKey(pin)); b.classList.add("taken"); b.title = pin.text + "\n" + mt; b.setAttribute("aria-label", L("pin.commentTaken", { n: i + 1, mark: mt, text: pin.text })) }
        b.addEventListener("click", function (e) { e.stopPropagation(); var el = cfg.element(pin); openPop(pin.moved ? null : el, pin, b.getBoundingClientRect()) })
        pinsBox.appendChild(b)
      })
      placePins()
    }

    // ── the box ──
    function closePop() { pop.classList.remove("on"); $$(".pin-target").forEach(function (n) { n.classList.remove("pin-target") }); current = null; dropDraft() }
    // The comment being typed is kept as a draft on every keystroke, with where it was going, so a reload (a rebuild
    // the live layer could not patch) gives it back in its box: on 2026-10-22 one was lost exactly that way.
    function keepDraftState(text) {
      if (!current) return
      var w = current.el ? cfg.whereOf(current.el) : { zone: current.pin && current.pin.where || "", label: current.pin && current.pin.label || "" }
      st().draft = { a: current.el ? cfg.anchorOf(current.el) : null, pin: current.pin ? current.pin.id : null, where: w.zone, label: w.label, text: text }
      save()
    }
    function dropDraft() { if (st().draft) { delete st().draft; save() } }
    // ── who a pinned comment goes to (multi-agent Live: the reader chooses which agent a comment is sent to): on a served
    // page the live layer exposes NB.liveTo, and the box gets a « To » choice. Its default is
    // the agent that holds the part (the closest data-owner, an implementation step's owner), else the page's own pick; it stays changeable.
    var toBox = null
    function toSelect() {
      var L = root.NB && root.NB.liveTo
      if (!L || !pop) return null
      if (!toBox) {
        toBox = doc.createElement("p"); toBox.className = "pp-to"
        var lab = doc.createElement("label"); lab.className = "liveTo"
        var w = doc.createElement("span"); w.textContent = L.word()
        var sel = doc.createElement("select"); sel.setAttribute("aria-label", L.word())
        lab.appendChild(w); lab.appendChild(sel); toBox.appendChild(lab)
        pop.insertBefore(toBox, pop.querySelector(".pp-btns"))
      }
      return toBox.querySelector("select")
    }
    function drawTo(el, pin) {
      var sel = toSelect()
      if (!sel) return
      var L = root.NB.liveTo, o = el && el.closest ? el.closest("[data-owner]") : null
      root.NB.liveTo.fill(sel, (pin && pin.to) || (o && L.forOwner(o.getAttribute("data-owner"))) || L.current())
    }
    function chosenTo() { var sel = toBox && toBox.querySelector("select"); return sel && sel.value ? sel.value : null }
    function openPop(el, pin, near) {
      closePop()
      current = { el: el, pin: pin }
      drawTo(el, pin)
      if (el) el.classList.add("pin-target")
      var w = el ? cfg.whereOf(el) : { zone: pin.where || "", label: pin.label || "" }
      pop.querySelector(".pp-where").textContent = L("pin.on", { where: w.zone }) + (w.label ? ": “" + w.label + (w.label.length >= 80 ? "…" : "") + "”" : "")
      var ta = pop.querySelector("textarea")
      ta.value = pin ? pin.text : ""
      pop.querySelector('[data-act="del"]').style.display = pin ? "" : "none"
      pop.classList.add("on")
      popNear = near
      fit(ta)
      placePop()
      ta.focus()
    }
    // The box can be dragged by its header, and it opens where the reader last put it for the rest of the session
    // so it stops covering the part being commented on. A double-click on the
    // header goes back to the default spot, beside the part. Pointer events, so mouse, pen and touch all drag.
    var popNear = null, POPKEY = (cfg.key || "board") + ":pop", popPos = null
    try { popPos = JSON.parse(root.sessionStorage.getItem(POPKEY) || "null") } catch (e) { popPos = null }
    // placement is shared/place.js (NB.place): beside the part, flipped above or to the left when there is no room,
    // clamped inside the viewport, and scrolling inside itself when taller than it. Re-placed when the window is resized
    // or scrolled and when the typed text makes the box grow.
    function clampPop(x, y) { return root.NB.place.clamp(pop, x, y) }
    function placePop() {
      if (!pop || !pop.classList.contains("on")) return
      if (popPos) clampPop(popPos.x, popPos.y)
      else root.NB.place.apply(pop, popNear || { left: 8, top: 8, right: 8, bottom: 8 })
    }
    function keepPopPos(p) {
      popPos = p
      try { if (p) root.sessionStorage.setItem(POPKEY, JSON.stringify(p)); else root.sessionStorage.removeItem(POPKEY) } catch (e) {}
    }
    function newPin(text) {
      var w = cfg.whereOf(current.el)
      var p = { id: "p" + Date.now().toString(36), a: cfg.anchorOf(current.el), where: w.zone, label: w.label, text: text }, to = chosenTo()
      if (to) p.to = to
      return p
    }
    // a click elsewhere closes the box without losing what was typed: a new comment is saved as a pin
    function keepDraft() {
      var ta = pop.querySelector("textarea"), text = ta.value.trim()
      if (text && current.pin) { current.pin.text = text; if (chosenTo()) current.pin.to = chosenTo() }
      else if (text && current.el) st().pins.push(newPin(text))
      if (text) { save(); drawPins(); drawViewerPins() }
      closePop()
    }
    if (pop) {
      var grip = pop.querySelector(".pp-where"), drag = null
      grip.title = L("pin.grip")
      grip.addEventListener("pointerdown", function (e) {
        if (e.button !== 0 || (e.target.closest && e.target.closest("textarea, button"))) return
        e.preventDefault(); e.stopPropagation()
        var r = pop.getBoundingClientRect()
        drag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top }
        try { grip.setPointerCapture(e.pointerId) } catch (err) {}
        pop.classList.add("dragging")
      })
      grip.addEventListener("pointermove", function (e) {
        if (!drag || e.pointerId !== drag.id) return
        clampPop(e.clientX - drag.dx, e.clientY - drag.dy)
      })
      var endDrag = function (e) {
        if (!drag || e.pointerId !== drag.id) return
        drag = null; pop.classList.remove("dragging")
        try { grip.releasePointerCapture(e.pointerId) } catch (err) {}
        keepPopPos({ x: parseFloat(pop.style.left) || 8, y: parseFloat(pop.style.top) || 8 })
      }
      grip.addEventListener("pointerup", endDrag)
      grip.addEventListener("pointercancel", endDrag)
      grip.addEventListener("dblclick", function (e) { e.preventDefault(); e.stopPropagation(); keepPopPos(null); placePop() })
      root.addEventListener("resize", placePop)
      root.addEventListener("scroll", function (e) { if (!(e.target && e.target.nodeType === 1 && pop.contains(e.target))) placePop() }, true)
      var pta = pop.querySelector("textarea")
      pta.addEventListener("input", function () { fit(pta); keepDraftState(pta.value); placePop() })
      // Ctrl+Enter or Ctrl+click (Cmd on a Mac) anywhere in the box saves it
      pta.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && current) { e.preventDefault(); keepDraft() }
      })
      pop.addEventListener("click", function (e) {
        var act = e.target.dataset && e.target.dataset.act
        if (!act && (e.ctrlKey || e.metaKey) && current) { e.preventDefault(); keepDraft(); return }
        if (!act || !current) return
        var text = pta.value.trim()
        if (act === "save" && current.pin) { if (text) { current.pin.text = text; if (chosenTo()) current.pin.to = chosenTo() } else st().pins = st().pins.filter(function (x) { return x !== current.pin }) }
        else if (act === "save" && text && current.el) st().pins.push(newPin(text))
        else if (act === "del" && current.pin) st().pins = st().pins.filter(function (x) { return x !== current.pin })
        if (act === "save" || act === "del") { save(); drawPins(); drawViewerPins() }
        closePop()
      })
    }

    // ── picking ──
    function setPicking(on) {
      picking = on; doc.body.classList.toggle("picking", on);
      [btn, dvBtn].forEach(function (b) { if (!b) return; b.classList.toggle("on", on); var l = b.querySelector(".l"), k = b.querySelector("kbd"); if (l) l.textContent = on ? L("pin.pick") : L("pin.btn"); else b.textContent = on ? L("pin.pickEsc") : L("pin.btn"); if (k) k.textContent = on ? "Esc" : "c" })
      if (!on && hovered) { hovered.classList.remove("pin-hover"); hovered = null }
    }
    doc.addEventListener("mouseover", function (e) {
      if (!picking) return
      var el = inViewer(e.target) ? viewerPart(e.target) : cfg.pickable(e.target)
      if (hovered && hovered !== el) hovered.classList.remove("pin-hover")
      hovered = el; if (el) el.classList.add("pin-hover")
    })
    var dvPressed = null
    doc.addEventListener("pointerdown", function (e) { dvPressed = e.target }, true)
    doc.addEventListener("click", function (e) {
      // a click on something marked data-keep-open (the live layer's "apply the update") is not a click away from the box
      if (!picking) { if (current && pop && !pop.contains(e.target) && !(e.target.closest && e.target.closest("[data-keep-open]"))) keepDraft(); return }
      // In a browser the viewer's stage holds pointer capture to pan, and the click after a press is dispatched to the
      // capturing stage (Pointer Events, click dispatch), never to the node pressed: the press's own target says what was
      // picked. A press on the stage with no part under it pins the whole figure.
      var onStage = DV && DV.classList.contains("on") && e.target.closest && e.target.closest("#dv .dv-stage")
      if (onStage) {
        // a drag that panned the diagram is not a pick
        if (DV.dvMoved) return
        var from = inViewer(e.target) ? e.target : dvPressed && DV.contains(dvPressed) ? dvPressed : e.target
        var cp = viewerPart(from), twin = viewerTwin(cp)
        e.preventDefault(); e.stopPropagation()
        if (!twin) {
          // the board's figure frame, else whatever the template keys the figure as (a prose block)
          var whole = DV.dvFigure && (DV.dvFigure.closest(".figwrap") || cfg.pickable(DV.dvFigure))
          // never a silent click: picking ends and says why
          if (!whole) { setPicking(false); say(L("pin.noPart")); return }
          setPicking(false)
          openPop(whole, null, e.target.getBoundingClientRect())
          return
        }
        setPicking(false)
        openPop(twin, null, cp.getBoundingClientRect())
        cp.classList.add("pin-target")
        return
      }
      var el = cfg.pickable(e.target)
      if (!el) return
      e.preventDefault(); e.stopPropagation()
      setPicking(false)
      if (cfg.divert && cfg.divert(el)) return
      openPop(el, null, el.getBoundingClientRect())
    }, true)
    if (btn) btn.addEventListener("click", function (e) { e.stopPropagation(); setPicking(!picking) })
    // the c key, outside a text field and without a modifier; a template can keep it out of its own modes (keyBlocked)
    doc.addEventListener("keydown", function (e) {
      var typing = e.target && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))
      if (typing || e.ctrlKey || e.metaKey || e.altKey || (e.key !== "c" && e.key !== "C") || (cfg.keyBlocked && cfg.keyBlocked(e))) return
      setPicking(!picking)
    }, true)

    // ── what leaves with the answers ──
    // One line of the export, shared by the whole export and a send of one item, so both carry the same shape.
    function line(p, i) {
      // the words stored with the pin are what the reader commented on; the page only confirms them. A template whose
      // element can stand in for another (a pin on a box shown on another level) keeps the stored words (wordsOf)
      var el = cfg.element(p), w = cfg.wordsOf ? cfg.wordsOf(p, el) : el && !p.moved ? cfg.whereOf(el) : { zone: p.where, label: p.label }
      // a comment for one agent says so inside its id's brackets, so each agent reading the send knows which lines are its own
      return "- " + (i + 1) + ". [" + p.id + (p.to && p.to !== "all" ? " · to " + String(p.to).replace(/[\[\]\n]/g, " ") : "") + "] On **" + w.zone + "**" + (w.label ? ", “" + w.label + "”" : "") + (p.moved ? " (no longer on the board)" : "") + ":" + tail(p.text)
    }
    // The words after the label, a newline indented under the list item. A comment that BEGINS with a fenced block goes on lines of
    // its own: a fence only opens at the start of a line, and after "On **zone**: " the session would read three backticks of inline code.
    function tail(t) { return (/^\s*(```|~~~)/.test(t) ? "\n  " : " ") + t.replace(/\n/g, "\n  ") }
    // the pins a send would carry now: written, and not taken since their last edit
    function items() {
      var out = []
      st().pins.forEach(function (p) { if (p.text && !isTaken(pinKey(p), p.text)) out.push({ key: pinKey(p), text: p.text }) })
      return out
    }
    // the export section, and how many pins were held back because Claude already has them
    function exportLines(all) {
      var pins = st().pins, fresh = all ? pins : pins.filter(function (p) { return !isTaken(pinKey(p), p.text) }), out = []
      if (fresh.length) {
        out.push("", HEADING)
        pins.forEach(function (p, i) { if (!all && isTaken(pinKey(p), p.text)) return; out.push(line(p, i)) })
      }
      return { lines: out, skipped: pins.length - fresh.length }
    }
    // one pin or one note goes to the session now, in the export's shape, through the live layer. Once sent it is taken.
    function say(msg) {
      // the live layer's toast when it is on the page (the one a failed Send uses), else the page's own #toast
      if (typeof root.liveToast === "function") { root.liveToast(msg, 30000); return }
      var t = $("#toast"); if (!t) return
      var was = t.textContent; t.textContent = msg; t.style.display = "block"
      setTimeout(function () { t.style.display = "none"; t.textContent = was }, 6000)
    }
    function sendOne(key, text, lines, b) {
      if (!root.liveHandOver) { if (b) b.textContent = L("pin.onlyServed"); say(L("pin.notServed")); return }
      var txt = ["## My answers: " + doc.title, ""].concat(lines).join("\n")
      if (b) { b.disabled = true; b.textContent = L("pin.sending") }
      root.liveHandOver(txt, function (err, stage) {
        if (err) { if (b) { b.disabled = false; b.textContent = L("pin.notSent") } say(L("pin.serverSilent")); return }
        if (stage === "sent") { st().taken[key] = text; save(); drawPins(); taken(); if (b) { b.disabled = false; b.textContent = L("pin.sendNote") } }
      })
    }

    // Esc ends picking, then closes the box; the viewer reads dvKept: it does not close the diagram on that Esc
    function escape(e) {
      if (picking) { setPicking(false); e.dvKept = true; return true }
      if (current) { closePop(); e.dvKept = true; return true }
      return false
    }
    // a comment that was being typed when the page went away comes back open, on the part it was for
    function reopenDraft() {
      var d = st().draft
      if (!d || !d.text || !pop) return
      var pin = d.pin ? st().pins.filter(function (p) { return p.id === d.pin })[0] : null
      var el = pin ? cfg.element(pin) : d.a ? cfg.element({ a: d.a, where: d.where, label: d.label }) : null
      if (!el && !pin) return
      openPop(el, pin, el ? el.getBoundingClientRect() : { left: 8, top: 8, bottom: 8 })
      var ta = pop.querySelector("textarea")
      ta.value = d.text; fit(ta); keepDraftState(d.text)
    }
    // The pin's number is written in white or in the page's background, whichever reads better on the pin's colour:
    // white on a dark theme's light accent fell to 2.5:1, under the 4.5:1 WCAG AA asks of text this size.
    // Re-chosen when the theme changes (the OS scheme, or a data-theme or class on the root).
    function rgbOf(v) {
      if (!doc.body || !root.getComputedStyle) return null
      var p = doc.createElement("span"); p.style.color = v; p.style.display = "none"; doc.body.appendChild(p)
      var c = String(root.getComputedStyle(p).color || ""); p.parentNode.removeChild(p)
      return parseColor(c)
    }
    function setInks() {
      var s = doc.documentElement.style, bg = rgbOf("var(--bg)")
      ;[["--pin-ink", "var(--accent)"], ["--pin-ok-ink", "var(--ok, #2e7d32)"]].forEach(function (x) {
        var f = rgbOf(x[1]); if (!f) return
        var dark = inkFor(f, bg) === "bg"
        s.setProperty(x[0], dark ? "var(--bg)" : "#fff")
        if (x[0] === "--pin-ink") s.setProperty("--pin-shadow", dark ? "none" : "0 1px 1px rgba(0,0,0,.45)")
      })
    }
    function start() {
      setInks()
      if (root.matchMedia) { var mq = root.matchMedia("(prefers-color-scheme: dark)"); if (mq && mq.addEventListener) mq.addEventListener("change", setInks) }
      if (root.MutationObserver) new root.MutationObserver(setInks).observe(doc.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] })
      drawPins(); taken(); reopenDraft()
      root.addEventListener("resize", placePins)
      root.addEventListener("load", placePins)
      if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(placePins)
      if (root.ResizeObserver) new root.ResizeObserver(placePins).observe(doc.body)
    }
    // the context menu's "Comment here" (shared/contextmenu.js): the box on what a click at `t` would pick, its text
    // started with `text` (the selection, quoted) when there is one
    function commentOn(t, text) {
      var el = cfg.pickable(t)
      if (!el || !pop) return false
      setPicking(false)
      // a diverted pick opens the template's own comment, so the quote goes there with it, never dropped
      if (cfg.divert && cfg.divert(el, text || "")) return true
      openPop(el, null, el.getBoundingClientRect())
      if (text) { var ta = pop.querySelector("textarea"); ta.value = text; fit(ta); ta.dispatchEvent(new root.Event("input", { bubbles: true })); ta.focus() }
      return true
    }
    var inst = {
      start: start, draw: drawPins, place: placePins, items: items, exportLines: exportLines, line: line, key: pinKey,
      isTaken: isTaken, markText: markText, hasEffect: function (k) { return !!(fx[k] && fx[k].text) }, setEffects: setEffects, sendOne: sendOne, say: say, escape: escape,
      setPicking: setPicking, picking: function () { return picking }, isOpen: function () { return !!current }, close: closePop, openPop: openPop,
      pickableAt: function (t) { return (t && cfg.pickable(t)) || null }, commentOn: commentOn,
    }
    api.active = inst // the page's comment system, for the context menu
    return inst
  }

  // "#rgb", "#rrggbb" or "rgb(a)(r, g, b…)" as [r, g, b], null otherwise
  function parseColor(c) {
    c = String(c || "").trim()
    var h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c)
    if (h) { var x = h[1].length === 3 ? h[1].replace(/./g, "$&$&") : h[1]; return [0, 2, 4].map(function (i) { return parseInt(x.slice(i, i + 2), 16) }) }
    var m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(c)
    return m ? [+m[1], +m[2], +m[3]] : null
  }
  function luminance(c) {
    return c.reduce(function (s, v, i) { v /= 255; return s + [0.2126, 0.7152, 0.0722][i] * (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)) }, 0)
  }
  function contrast(a, b) { var x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
  // which ink reads better on a fill: "white", or "bg" (the page's background) when it is known and beats white
  function inkFor(fill, bg) { return bg && contrast(fill, bg) > contrast(fill, [255, 255, 255]) ? "bg" : "white" }

  var api = { create: create, inkFor: inkFor, contrast: contrast, parseColor: parseColor }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else { root.NB = root.NB || {}; root.NB.pins = api }
})(typeof window !== "undefined" ? window : this);
