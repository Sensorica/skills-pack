// The Prototype board's runtime: the screen last opened in the frame and a general comment, kept in this browser under
// BRAINSTORM_KEY + ":v1"; copy my answers or Live's Send carries only what the reader chose or wrote. `?ephemeral` keeps nothing.
;(function () {
  "use strict"
  var M = window.PROTOTYPE_MODEL, KEY = window.BRAINSTORM_KEY + ":v1", E = /[?&]ephemeral\b/.test(location.search)
  var $ = function (s, r) { return (r || document).querySelector(s) }
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  var st = { screen: -1, other: "" }
  if (!E) try { var raw = localStorage.getItem(KEY); if (raw) { var o = JSON.parse(raw); for (var k in st) if (o[k] !== undefined) st[k] = o[k] } } catch (e) {}
  var savedEl = $("#saved"), toastEl = $("#toast"), toastT
  function save() {
    if (E) return
    try { localStorage.setItem(KEY, JSON.stringify(st)); savedEl.textContent = "kept in this browser" } catch (e) { savedEl.textContent = "not kept: storage blocked" }
  }
  function toast(t) { toastEl.textContent = t; toastEl.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("show") }, 1800) }
  function fit(t) { if (window.NB && window.NB.fit) window.NB.fit(t) }
  if (window.NB && window.NB.themeSwitch) window.NB.themeSwitch($("#reset"))
  // The frame has no src and the narrowest sandbox. A sandbox change only applies to the next navigation, so the sandbox is final
  // before src is set: an app on another origin gets allow-same-origin for its own origin, one on the board's origin never does.
  var frame = $("#appFrame"), sandbox = "allow-scripts allow-forms"
  try { if (new URL(M.app).origin !== location.origin) sandbox = "allow-scripts allow-same-origin allow-forms" } catch (e) {}
  frame.setAttribute("sandbox", sandbox)
  frame.setAttribute("src", frame.getAttribute("data-src") || M.app)
  function mark() { $$(".screens li").forEach(function (li, i) { li.classList.toggle("on", i === st.screen) }) }
  mark()
  $$(".screens a").forEach(function (a) {
    a.addEventListener("click", function () { st.screen = Number(a.dataset.screen); mark(); save() })
  })
  var other = $("#comment"); other.value = st.other || ""; fit(other)
  other.addEventListener("input", function () { st.other = other.value; fit(other); save() })
  function answers() {
    var out = [], s = M.screens[st.screen]
    if (s) out.push("## Screen last opened", "", "- **" + s.title + "** `" + s.route + "`" + (s.implements.length ? " (implements " + s.implements.join(", ") + ")" : ""), "")
    var o = String(st.other || "").trim()
    if (o) out.push("## Anything else", "", o, "")
    return out.length ? ["# Answers on " + M.title, ""].concat(out).join("\n").trim() + "\n" : ""
  }
  window.brainstormAnswers = answers
  if (window.NB && window.NB.lifecycle) window.NB.lifecycle({ settled: function () { return M.screens.map(function (s) { return "- " + s.route + " " + s.title + (s.implements.length ? " (" + s.implements.join(", ") + ")" : "") }).join("\n") || "- " + M.app } })
  $("#copyAll").addEventListener("click", function () {
    var t = answers()
    if (!t) return toast("Nothing written yet")
    navigator.clipboard.writeText(t).then(function () { toast("Answers copied") }, function () { toast("The browser blocked the clipboard") })
  })
})()
