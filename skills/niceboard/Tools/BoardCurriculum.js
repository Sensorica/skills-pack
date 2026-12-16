// board-curriculum runtime, inlined by Board.ts after BoardRuntime.js and only on a board that has the block.
// The map: filters (level and status hide, a series highlights its members with their session), a selection that dims
// the unrelated and marks prerequisites as before and what a module opens as after, and a drawer with the module's content
// and the reader's verdict and note. The verdict and note live in the board's own saved state (st.cur, handed over by
// the runtime as window.NB.board), go out under "### Modules" in copy my answers and Send, and a card carries a dot
// once the reader has either on it. Pins on a card are the runtime's own (the card is pickable, anchored "m:<id>").
(function () {
  var root = document.querySelector(".cur[data-cur]");
  if (!root) return;
  var D = JSON.parse(root.getAttribute("data-cur")), L = D.labels;
  var B = window.NB && window.NB.board;
  if (!B) { console.error("board-curriculum: the runtime did not hand over the board's state, so nothing here is kept"); B = { st: {}, save: function () {}, flat: function (s) { return String(s || "").replace(/\s+/g, " ").trim() } } }
  var S = B.st;
  // a stored cur of any other shape (a string, a number, a list, null) would silently swallow every verdict
  if (!S.cur || typeof S.cur !== "object" || Array.isArray(S.cur)) S.cur = {};

  var cards = Array.prototype.slice.call(root.querySelectorAll(".cur-card"));
  var byId = {}; cards.forEach(function (c) { byId[c.dataset.cm] = c });
  var mod = {}; D.modules.forEach(function (m, i) { m.i = i; mod[m.id] = m });
  var series = {}; D.series.forEach(function (s) { series[s.id] = s });
  var view = { level: "all", series: "none", status: "all" }, sel = null;

  // the drawer is fixed to the window: it goes to the end of the body, out of any zone that might move or clip it
  var drawer = root.querySelector(".cur-drawer");
  document.body.appendChild(drawer);
  var title = drawer.querySelector(".cur-title"), chips = drawer.querySelector(".cur-chips"), body = drawer.querySelector(".cur-body");
  var note = drawer.querySelector(".cur-note"), verdicts = drawer.querySelectorAll(".cur-v");
  var docs = {}; Array.prototype.forEach.call(root.querySelectorAll(".cur-doc"), function (d) { docs[d.dataset.for] = d });

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }

  // ── what the reader said about each module ──
  function rec(id) { var r = S.cur[id]; return r && typeof r === "object" ? r : {} }
  function put(id, patch) {
    var r = rec(id), next = {};
    ["v", "n"].forEach(function (k) { var v = k in patch ? patch[k] : r[k]; if (v && (k !== "n" || String(v).trim())) next[k] = v });
    if (next.v || next.n) S.cur[id] = next; else delete S.cur[id];
    B.save(); dots();
  }
  function dots() {
    cards.forEach(function (c) {
      var r = rec(c.dataset.cm), d = c.querySelector(".cur-dot"), on = !!(r.v || (r.n && String(r.n).trim()));
      d.hidden = !on;
      d.title = on ? L.mine : "";
    });
  }

  // ── the map ──
  function paint() {
    var rel = {};
    if (sel) { mod[sel].requires.forEach(function (x) { rel[x] = L.before }); mod[sel].opens.forEach(function (x) { rel[x] = L.after }) }
    var ser = view.series !== "none" ? series[view.series] : null;
    cards.forEach(function (c) {
      var id = c.dataset.cm, m = mod[id];
      c.hidden = (view.level !== "all" && String(m.level) !== view.level) || (view.status !== "all" && m.status !== view.status);
      var inSeries = ser && ser.modules.indexOf(id) >= 0;
      var related = !sel || id === sel || !!rel[id];
      c.classList.toggle("dim", !related || (!!ser && !inSeries));
      c.setAttribute("aria-pressed", String(id === sel));
      var words = [];
      if (inSeries) words.push(ser.name + " · " + L.session + " " + (ser.modules.indexOf(id) + 1));
      if (rel[id]) words.push("· " + rel[id]);
      c.querySelector(".cur-rel").textContent = words.join(" ");
    });
  }
  Array.prototype.forEach.call(root.querySelectorAll(".cur-facet"), function (f) {
    var k = f.dataset.f;
    f.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest(".cur-chip"); if (!b) return;
      view[k] = b.dataset.v;
      Array.prototype.forEach.call(f.querySelectorAll(".cur-chip"), function (o) { o.classList.toggle("on", o === b); o.setAttribute("aria-pressed", String(o === b)) });
      paint();
    });
  });
  cards.forEach(function (c) { c.addEventListener("click", function () { pick(c.dataset.cm) }) });
  Array.prototype.forEach.call(root.querySelectorAll(".cur-series .cur-goto"), function (b) { b.addEventListener("click", function () { show(b.dataset.goto) }) });

  // ── the drawer ──
  function isOpen() { return document.body.classList.contains("cur-open") }
  function pick(id) { if (sel === id && isOpen()) close(); else show(id) }
  function colourOf(id) { var col = byId[id].closest(".cur-col"), m = /--tc:\s*([^;]+)/.exec((col && col.getAttribute("style")) || ""); return m ? m[1].trim() : "" }
  function show(id) {
    sel = id;
    var m = mod[id], c = byId[id];
    drawer.style.setProperty("--tc", colourOf(id));
    title.textContent = "";
    title.appendChild(el("span", "cur-id", id)); title.appendChild(document.createTextNode(m.name));
    chips.textContent = "";
    chips.appendChild(el("span", "cur-lv", "N" + m.level));
    var lv = D.levels.filter(function (l) { return l.n === m.level })[0]; if (lv) chips.lastChild.title = L.level + " " + m.level + " : " + lv.name;
    if (m.status !== "sketch") chips.appendChild(el("span", "cur-badge", L.status[m.status]));
    drawer.setAttribute("data-status", m.status);
    var d = docs[id]; body.innerHTML = d ? d.innerHTML : "";
    var r = rec(id);
    Array.prototype.forEach.call(verdicts, function (v) { v.setAttribute("aria-pressed", String(r.v === v.dataset.verdict)) });
    note.value = r.n || "";
    drawer.dataset.for = id;
    drawer.setAttribute("aria-label", id + " " + m.name);
    drawer.setAttribute("aria-hidden", "false");
    drawer.scrollTop = 0;
    document.body.classList.add("cur-open");
    paint(); measure();
    // focus goes into the drawer it opened, so a keyboard reader lands on what they asked for
    if (!drawer.contains(document.activeElement)) { try { drawer.focus({ preventScroll: true }) } catch (e) {} }
    // the card it belongs to stays in view when the page has just narrowed around the drawer
    if (c && c.scrollIntoView && !c.hidden) { try { c.scrollIntoView({ block: "nearest", inline: "nearest" }) } catch (e) {} }
  }
  function close() {
    var back = sel && byId[sel], hadFocus = drawer.contains(document.activeElement);
    document.body.classList.remove("cur-open");
    drawer.setAttribute("aria-hidden", "true");
    document.body.style.removeProperty("--cur-pad");
    sel = null; paint();
    if (hadFocus && back) back.focus();
  }
  // as a bottom sheet the drawer is as tall as its content up to 55vh, and the page keeps exactly that much room below its last column
  function measure() { if (isOpen() && window.matchMedia && !window.matchMedia("(min-width: 900px)").matches) document.body.style.setProperty("--cur-pad", drawer.offsetHeight + "px") }
  if (window.ResizeObserver) new window.ResizeObserver(measure).observe(drawer);
  window.addEventListener("resize", measure);
  drawer.querySelector(".cur-close").addEventListener("click", close);
  drawer.addEventListener("click", function (e) { var g = e.target.closest && e.target.closest("[data-goto]"); if (g) show(g.dataset.goto) });
  Array.prototype.forEach.call(verdicts, function (v) {
    v.addEventListener("click", function () {
      var id = drawer.dataset.for, now = rec(id).v === v.dataset.verdict ? "" : v.dataset.verdict;
      Array.prototype.forEach.call(verdicts, function (o) { o.setAttribute("aria-pressed", String(o.dataset.verdict === now)) });
      put(id, { v: now });
    });
  });
  // Enter is a new line here, as in every text box of a board; nothing submits
  note.addEventListener("input", function () { put(drawer.dataset.for, { n: note.value }) });
  document.addEventListener("keydown", function (e) {
    // the runtime's own Esc (a pin being picked, a comment box, the new list) has already spoken and says so by dvKept
    if (e.key === "Escape" && isOpen() && !e.dvKept && !document.querySelector(".lb.on, .sketch.full")) close();
  });

  // ── what goes out: one line per module the reader touched, in source order ──
  function lines() {
    var out = [];
    D.modules.forEach(function (m) {
      var r = rec(m.id), n = r.n ? String(r.n).replace(/\s+$/, "") : "";
      if (!r.v && !n.trim()) return;
      out.push("- " + m.id + " (" + m.name + "): " + (r.v ? L[r.v] + (n.trim() ? ": " + n : "") : L.noVerdict + ": " + n).replace(/\n/g, "\n  "));
    });
    // a verdict on a module the board no longer has (renamed or removed) still goes out, so nothing the reader said is lost
    // a key-less object, so a stored id named like a built-in (constructor, toString) is an orphan here as on the server;
    // an orphan id that is not an id (a heading, a line break) is never written into the export
    var known = Object.create(null); D.modules.forEach(function (m) { known[m.id] = true });
    Object.keys(S.cur).forEach(function (id) {
      if (known[id] || !/^[A-Za-z0-9_.-]+$/.test(id)) return;
      var r = rec(id), n = r.n ? String(r.n).replace(/\s+$/, "") : "";
      if (!r.v && !n.trim()) return;
      out.push("- " + id + " (" + L.removed + "): " + (r.v ? L[r.v] + (n.trim() ? ": " + n : "") : L.noVerdict + ": " + n).replace(/\n/g, "\n  "));
    });
    return out;
  }
  var answers = window.brainstormAnswers;
  window.brainstormAnswers = function (all) {
    var text = answers ? answers(all) : "", ls = lines();
    if (!ls.length) return text;
    var block = "\n\n### Modules\n" + ls.join("\n");
    // before the closing comment and the received-count, which always end the export
    var at = text.indexOf("\n\n### General comments");
    if (at < 0) at = text.indexOf("\n\n- Already received");
    return at < 0 ? text + block : text.slice(0, at) + block + text.slice(at);
  };

  dots(); paint();
})();
