// The hover card on a link to a pull request, a merge request, an issue or a GitHub milestone (shared/linkpreview.js), inlined through
// ERRS_HTML (render/ErrorBanner.ts) after shared/place.js, so every template carries it. The data is compiled into the
// page by shared/linkpreview.ts as a JSON script block, #nb-link-previews, and a live page adds the cards of the links its
// drawer messages carry through NB.linkPreview.add (demo#751); a link with no card shows nothing. Every forge string is set with textContent: a body is never markup here.
//
//   hover   opens after OPEN_MS; the card stays while the pointer is on the link or on the card, closes CLOSE_MS after
//           it leaves both
//   focus   a link reached by keyboard opens its card at once; Escape closes it and keeps the focus where it was
//   place   NB.place.apply below the link, flipped above when it does not fit, re-placed on scroll and resize
;(function (root) {
  "use strict"
  var NB = root.NB = root.NB || {}
  if (NB.linkPreview) return
  var doc = root.document
  if (!doc) return

  var OPEN_MS = 350, CLOSE_MS = 220
  // the same two patterns as shared/linkpreview.ts (previewRef): the test holds them to the same keys
  // the host is taken from the match, never spelled out: a page with no forge link must not hold the forge's name
  var GH = /^https?:\/\/(?:www\.)?(github\.com)\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/(pull|issues|milestone)\/(\d+)(?:[\/?#]|$)/
  var GL = /^https?:\/\/([^\/?#]*gitlab[^\/?#]*)\/(.+?)\/-\/(merge_requests|issues)\/(\d+)(?:[\/?#]|$)/

  function keyOf(href) {
    var m = GH.exec(href || "")
    if (m) return m[1].toLowerCase() + "/" + (m[2] + "/" + m[3]).toLowerCase() + (m[4] === "milestone" ? "/milestone/" : "#") + Number(m[5])
    m = GL.exec(href || "")
    if (m) return m[1].toLowerCase() + "/" + m[2].toLowerCase() + "/" + (m[3] === "merge_requests" ? "!" : "#") + Number(m[4])
    return null
  }

  // The cards compiled into the page, plus the ones that came later (demo#751: a link in a drawer message, read by the
  // live server after the message, through add()). The data block is read again whenever its text changed; a later card
  // wins over a compiled one, since it was read more recently.
  var data = null, read = null, late = {}
  function cards() {
    var el = doc.getElementById("nb-link-previews"), text = el ? el.textContent || "" : ""
    if (data && text === read) return data
    read = text
    try { data = text ? JSON.parse(text) : {} } catch (e) { data = {} }
    if (!data || typeof data !== "object") data = {}
    for (var k in late) data[k] = late[k]
    return data
  }
  // only a card-shaped value is taken (a kind, a number and a title); returns how many were
  function add(map) {
    var n = 0, d = cards()
    if (!map || typeof map !== "object") return 0
    for (var k in map) {
      var p = map[k]
      if (!Object.prototype.hasOwnProperty.call(map, k) || k === "__proto__" || !p || typeof p !== "object" || typeof p.k !== "string" || typeof p.n !== "number" || typeof p.t !== "string") continue
      late[k] = p; d[k] = p; n++
    }
    return n
  }

  var STATE = { open: "Open", draft: "Draft", merged: "Merged", closed: "Closed" }
  var KIND = { pull: "Pull request", issue: "Issue", mr: "Merge request", milestone: "Milestone" }

  var card = null, anchor = null, openT = 0, closeT = 0, stopTrack = null

  function el(tag, cls, text) {
    var e = doc.createElement(tag)
    if (cls) e.className = cls
    if (text != null) e.textContent = text
    return e
  }

  // a milestone's due date and its progress: open and closed counts as a bar and in words (the numbers are the data,
  // the bar only draws them, so it carries its own label for a screen reader)
  function milestone(p) {
    if (p.due) card.appendChild(el("div", "nblp-due", "Due " + p.due))
    var o = Number(p.o) || 0, c = Number(p.c) || 0, total = o + c
    if (!total) { card.appendChild(el("div", "nblp-counts", "No issues")); return }
    var pct = Math.round(c * 100 / total)
    var bar = el("div", "nblp-bar")
    bar.setAttribute("role", "progressbar")
    bar.setAttribute("aria-valuemin", "0")
    bar.setAttribute("aria-valuemax", "100")
    bar.setAttribute("aria-valuenow", String(pct))
    bar.setAttribute("aria-label", c + " of " + total + " issues closed")
    var fill = el("div", "nblp-fill")
    fill.style.width = pct + "%"
    bar.appendChild(fill)
    card.appendChild(bar)
    card.appendChild(el("div", "nblp-counts", o + " open \u00b7 " + c + " closed \u00b7 " + pct + "%"))
  }

  function build(p) {
    if (!card) {
      card = el("div", "nblp")
      card.id = "nblp"
      card.setAttribute("role", "tooltip")
      card.hidden = true
      card.addEventListener("pointerenter", function () { clearTimeout(closeT) })
      card.addEventListener("pointerleave", function () { later() })
      doc.body.appendChild(card)
    }
    card.textContent = ""
    var head = el("div", "nblp-head")
    var st = el("span", "nblp-state s-" + p.s, (STATE[p.s] || p.s) + (p.why ? " (" + p.why + ")" : ""))
    head.appendChild(st)
    head.appendChild(el("span", "nblp-where", (KIND[p.k] || "") + " " + (p.k === "mr" ? "!" : "#") + p.n + " · " + p.r))
    card.appendChild(head)
    card.appendChild(el("div", "nblp-title", p.t))
    if (p.a) card.appendChild(el("div", "nblp-by", "by @" + p.a))
    if (p.k === "milestone") milestone(p)
    // the description scrolls inside the box (CSS), and the box takes the keyboard: Tab from the link enters it
    var body = el("div", "nblp-body")
    body.setAttribute("tabindex", "0")
    body.setAttribute("role", "region")
    body.setAttribute("aria-label", "Description")
    card.appendChild(body)
    // read from root.NB at the moment of use: the renderer's script comes after this one, and a board's runtime may
    // have replaced the NB object since this script ran
    var md = root.NB && root.NB.mdPreview
    if (p.b && typeof md === "function") {
      // the whole description, through the board's own markdown renderer: it escapes every `<` and keeps only its
      // allowlist (a few tags, an http(s) href), so a forge body cannot put markup of its own on the page
      body.innerHTML = md(p.b)
      var links = body.getElementsByTagName("a")
      for (var j = 0; j < links.length; j++) { links[j].setAttribute("target", "_blank"); links[j].setAttribute("rel", "noopener noreferrer") }
      return
    }
    // no renderer on this page: the plain excerpt compiled beside the card
    var list = null
    for (var i = 0; i < (p.x || []).length; i++) {
      var b = p.x[i], kind = b[0], text = b[1]
      if (kind === "li") {
        if (!list) { list = el("ul"); body.appendChild(list) }
        list.appendChild(el("li", null, text))
        continue
      }
      list = null
      body.appendChild(el(kind === "code" ? "pre" : kind === "q" ? "blockquote" : "p", kind === "h" ? "nblp-h" : null, text))
    }
    if (!p.x || !p.x.length) body.appendChild(el("p", "nblp-empty", "No description."))
  }

  function rectOf(a) {
    // a link that wraps over two lines: the card stands by the line the link starts on
    var rs = a.getClientRects && a.getClientRects()
    return rs && rs.length ? rs[0] : a.getBoundingClientRect()
  }

  function show(a) {
    var p = cards()[keyOf(a.href)]
    if (!p) return
    clearTimeout(closeT)
    if (anchor && anchor !== a) hide()
    build(p)
    anchor = a
    a.setAttribute("aria-describedby", "nblp")
    card.hidden = false
    card.classList.remove("on")
    var place = function () { return rectOf(a) }
    if (NB.place) {
      NB.place.apply(card, place(), { gap: 6 })
      if (stopTrack) stopTrack()
      stopTrack = NB.place.track(card, place, { gap: 6 })
    } else {
      var r = place()
      card.style.left = Math.max(8, Math.min(r.left, root.innerWidth - card.offsetWidth - 8)) + "px"
      card.style.top = r.bottom + 6 + "px"
    }
    // the next frame, so the fade-in runs from the placed position
    root.requestAnimationFrame ? root.requestAnimationFrame(function () { card && card.classList.add("on") }) : card.classList.add("on")
  }

  function hide() {
    clearTimeout(openT); clearTimeout(closeT)
    if (stopTrack) { stopTrack(); stopTrack = null }
    if (anchor) { anchor.removeAttribute("aria-describedby"); anchor = null }
    if (card) { card.hidden = true; card.classList.remove("on") }
  }

  function later() { clearTimeout(closeT); closeT = setTimeout(hide, CLOSE_MS) }

  function linkOf(t) {
    // a link inside the description is a plain link: it opens no card over the one being read
    if (card && t && card.contains(t)) return null
    var a = t && t.closest ? t.closest("a[href]") : null
    return a && keyOf(a.href) && cards()[keyOf(a.href)] ? a : null
  }

  doc.addEventListener("pointerover", function (e) {
    if (e.pointerType === "touch") return
    var a = linkOf(e.target)
    if (!a) {
      clearTimeout(openT)
      // the pointer is somewhere else: close, even when no pointerout reached the link (a synthetic hover sends none)
      if (anchor && !(card && card.contains(e.target)) && !anchor.contains(e.target)) later()
      return
    }
    clearTimeout(closeT)
    if (a === anchor) return
    clearTimeout(openT)
    openT = setTimeout(function () { show(a) }, OPEN_MS)
  })
  doc.addEventListener("pointerout", function (e) {
    var a = linkOf(e.target)
    if (!a) return
    if (e.relatedTarget && (a.contains(e.relatedTarget) || (card && card.contains(e.relatedTarget)))) return
    clearTimeout(openT)
    if (a === anchor) later()
  })
  var quiet = false // focus handed back to the link on purpose: it must not open the card again
  doc.addEventListener("focusin", function (e) {
    if (quiet) return
    var a = linkOf(e.target)
    // the link of the card already open: focus came back to it, the card (and how far it is read) stays
    if (a && a === anchor && card && !card.hidden) { clearTimeout(closeT); clearTimeout(openT); return }
    if (a) { clearTimeout(openT); show(a) } else if (anchor && !(card && card.contains(e.target))) hide()
  })
  doc.addEventListener("focusout", function (e) {
    var t = e.relatedTarget
    if (anchor && e.target === anchor && !(t && card && card.contains(t))) later()
    // focus left the description for somewhere that is not its link either
    else if (anchor && card && card.contains(e.target) && !(t && (card.contains(t) || anchor.contains(t)))) later()
  })
  doc.addEventListener("keydown", function (e) {
    if (!anchor || !card || card.hidden) return
    var body = card.querySelector(".nblp-body")
    if (e.key === "Tab" && body) {
      // from the link into the description, and back with Shift+Tab, so the keyboard can scroll it
      if (!e.shiftKey && e.target === anchor) { e.preventDefault(); clearTimeout(closeT); body.focus() }
      else if (e.shiftKey && e.target === body) { e.preventDefault(); quiet = true; anchor.focus(); quiet = false }
      return
    }
    if (e.key === "Escape") {
      var a = anchor, inside = card.contains(e.target)
      hide(); e.stopPropagation()
      // Escape pressed inside the description hands the focus back to the link
      if (inside) { quiet = true; a.focus(); quiet = false }
    }
  }, true)
  // a click follows the link; the card would only sit over the page left behind
  doc.addEventListener("pointerdown", function (e) { if (anchor && !(card && card.contains(e.target))) hide() }, true)

  NB.linkPreview = { installed: true, keyOf: keyOf, show: show, hide: hide, cards: cards, add: add }
})(typeof window !== "undefined" ? window : this);
