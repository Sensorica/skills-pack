// The Meeting Niceboard's player for a meeting recorded in parts (`recording:` written as a list).
// Included only on such a page, after meeting.js, so a journal with one recording builds exactly as before.
// The audio element is `#recp`, not `#rec`, so meeting.js leaves it alone and this file owns it: a chip names
// its part (`data-p`), the player loads that part's file and seeks to the minute, and a part that ends hands
// over to the next one. `#t=p<part>:<seconds>` in the address opens on that moment.
(function () {
  "use strict"
  var L = window.MEETING_PARTS_L || {}
  var $ = function (s, r) { return (r || document).querySelector(s) }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  var audio = $("#recp"), buttons = $$(".rec-part")
  var toastEl = $("#toast"), toastT
  function toast(t) { if (!toastEl) return; toastEl.textContent = t; toastEl.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("show") }, 1800) }
  function button(p) { return buttons.find(function (b) { return b.dataset.p === String(p) }) }
  function paint() { buttons.forEach(function (b) { b.classList.toggle("on", !!audio && b.dataset.p === audio.dataset.p) }) }

  // Load part p (when it is not the one loaded) and play from `sec` seconds into its file.
  // Only the latest click waits for a file to load: a pending seek is dropped before a new one is set,
  // so two quick chips in different parts never seek the second file to the first chip's time.
  var pending = null
  function wait(go) {
    pending = function () { pending = null; go() }
    audio.addEventListener("loadedmetadata", pending, { once: true })
  }
  function play(p, sec, autoplay) {
    if (!audio) return
    var b = button(p)
    if (!b || !b.dataset.src) return toast(L.missing)
    var go = function () { audio.currentTime = sec; if (autoplay !== false) audio.play().catch(function () {}) }
    if (pending) { audio.removeEventListener("loadedmetadata", pending); pending = null }
    if (audio.dataset.p !== String(p)) {
      audio.dataset.p = String(p)
      audio.src = b.dataset.src
      wait(go)
      audio.load()
    } else if (audio.readyState < 1) wait(go)
    else go()
    paint()
  }

  buttons.forEach(function (b) { b.addEventListener("click", function () { play(b.dataset.p, 0, false) }) })
  if (audio) audio.addEventListener("ended", function () {
    var next = buttons.find(function (b) { return Number(b.dataset.p) > Number(audio.dataset.p) && b.dataset.src })
    if (next) play(next.dataset.p, 0)
  })
  paint()

  // data-span on a page in parts: `P2 34-36` for a range, `P2 5-P2 5` for one minute (see Meeting.ts spanAttr).
  function spans(el) {
    return (el.dataset.span || "").split(",").map(function (s) {
      var m = /P(\d+) (\d+)-(?:P\d+ )?(\d+)/.exec(s)
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
    }).filter(Boolean)
  }
  function showMoment(p, min) {
    var hit = $$("[data-span]").find(function (el) { return spans(el).some(function (s) { return s[0] === p && min >= s[1] && min <= s[2] + 0.99 }) })
    if (!hit) return
    hit.classList.remove("flash"); void hit.offsetWidth; hit.classList.add("flash")
    hit.scrollIntoView({ behavior: "smooth", block: "center" })
  }

  $$(".chip[data-p]").forEach(function (c) {
    c.addEventListener("click", function () {
      var p = Number(c.dataset.p), t = Number(c.dataset.t)
      play(p, t * 60)
      history.replaceState(null, "", "#t=p" + p + ":" + t * 60)
    })
  })
  var h = /#t=p(\d+):(\d+)/.exec(location.hash)
  if (h) setTimeout(function () { showMoment(Number(h[1]), Number(h[2]) / 60); play(Number(h[1]), Number(h[2]), false) }, 50)
})()
