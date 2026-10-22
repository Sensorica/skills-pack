// board-index runtime, inlined by Board.ts after BoardRuntime.js and only on a board that has an index.
// Each index is a list: a search field (every word must match, accents and case ignored), chips per
// facet (OR inside a facet, AND across facets, counts that follow the current filter), and a cap on
// how many matches show at once. Nothing here is stored or exported: a search is a view, not an answer.
(function () {
  var MARKS = /[̀-ͯ]/g;
  function fold(s) { return String(s || "").normalize("NFD").replace(MARKS, "").toLowerCase() }
  // the folded text with, for each folded character, its index in the original, so a match found in
  // the folded text can be shown in the original's words
  function foldMap(raw) {
    var f = "", map = [];
    for (var i = 0; i < raw.length; i++) {
      var d = raw[i].normalize("NFD").replace(MARKS, "").toLowerCase();
      for (var k = 0; k < d.length; k++) { f += d[k]; map.push(i) }
    }
    return { f: f, map: map };
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }

  function setup(root) {
    if (root.__bidx) return root.__bidx;
    var q = root.querySelector(".bidx-q"), count = root.querySelector(".bidx-count"), none = root.querySelector(".bidx-none");
    var show = root.querySelector(".bidx-show"), clear = root.querySelector(".bidx-clear");
    var cap = Number(root.getAttribute("data-cap")) || 60, limit = cap;
    var on = {}; // facet -> { value: true }
    function items() { return Array.prototype.slice.call(root.querySelectorAll(".bidx-item")) }
    function tags(li) { if (!li.__t) { try { li.__t = JSON.parse(li.getAttribute("data-tags") || "{}") } catch (e) { li.__t = {} } } return li.__t }
    function hay(li) { if (li.__h === undefined) li.__h = fold(li.getAttribute("data-s") || li.textContent); return li.__h }
    function words() { return fold(q.value).split(/\s+/).filter(Boolean) }
    function passFacets(li, skip) {
      var t = tags(li);
      for (var f in on) {
        if (f === skip) continue;
        var vals = Object.keys(on[f]);
        if (vals.length && vals.indexOf(String(t[f] || "")) < 0) return false;
      }
      return true;
    }
    function passWords(li, ws) { var h = hay(li); for (var i = 0; i < ws.length; i++) if (h.indexOf(ws[i]) < 0) return false; return true }
    function snippet(li, ws) {
      var el = li.querySelector(".bidx-snip"), x = li.querySelector(".bidx-x");
      if (!el) return;
      el.innerHTML = "";
      if (!ws.length || !x) return;
      var head = fold(li.querySelector("a") ? li.querySelector("a").textContent : "") + " " + fold((li.querySelector(".bidx-meta") || {}).textContent || "");
      var w = null;
      for (var i = 0; i < ws.length; i++) if (head.indexOf(ws[i]) < 0) { w = ws[i]; break }
      if (!w) return;
      var raw = x.textContent, fm = foldMap(raw), at = fm.f.indexOf(w);
      if (at < 0) return;
      var s = fm.map[at], e = fm.map[Math.min(fm.f.length - 1, at + w.length - 1)] + 1;
      var a = Math.max(0, s - 70), b = Math.min(raw.length, e + 90);
      el.innerHTML = (a > 0 ? "… " : "") + esc(raw.slice(a, s)) + "<mark>" + esc(raw.slice(s, e)) + "</mark>" + esc(raw.slice(e, b)) + (b < raw.length ? " …" : "");
    }
    function apply() {
      var ws = words(), all = items(), shown = 0, matched = 0;
      all.forEach(function (li) {
        var ok = passFacets(li) && passWords(li, ws);
        if (ok) matched++;
        var vis = ok && shown < limit;
        if (vis) { shown++; snippet(li, ws) }
        li.hidden = !vis;
      });
      // a chip counts the items it would show with every other filter kept
      Array.prototype.slice.call(root.querySelectorAll(".bidx-facet")).forEach(function (fac) {
        var f = fac.getAttribute("data-f");
        Array.prototype.slice.call(fac.querySelectorAll(".bidx-chip")).forEach(function (c) {
          var v = c.getAttribute("data-v"), n = 0;
          all.forEach(function (li) { if (String(tags(li)[f] || "") === v && passFacets(li, f) && passWords(li, ws)) n++ });
          var i = c.querySelector("i"); if (i) i.textContent = String(n);
          c.classList.toggle("on", !!(on[f] && on[f][v]));
          c.classList.toggle("zero", n === 0);
        });
      });
      count.textContent = matched === all.length ? all.length + " listed" : matched + " of " + all.length + (shown < matched ? ", first " + shown + " shown" : "");
      if (none) none.hidden = matched > 0;
      if (show) { show.hidden = shown >= matched; show.textContent = "show " + Math.min(cap, matched - shown) + " more" }
      if (clear) clear.hidden = !(q.value || Object.keys(on).some(function (f) { return Object.keys(on[f]).length }));
    }
    var t = 0;
    q.addEventListener("input", function () { clearTimeout(t); limit = cap; t = setTimeout(apply, 80) });
    q.addEventListener("keydown", function (e) { if (e.key === "Escape" && q.value) { q.value = ""; limit = cap; apply(); e.stopPropagation() } });
    root.addEventListener("click", function (e) {
      var c = e.target.closest && e.target.closest(".bidx-chip");
      if (c && root.contains(c)) {
        var f = c.parentNode.getAttribute("data-f"), v = c.getAttribute("data-v");
        on[f] = on[f] || {};
        if (on[f][v]) delete on[f][v]; else on[f][v] = true;
        limit = cap; apply(); return;
      }
      var m = e.target.closest && e.target.closest(".bidx-more");
      if (m) { var fac = m.parentNode; fac.classList.toggle("open"); m.textContent = fac.classList.contains("open") ? "fewer" : m.getAttribute("data-more"); return }
      if (e.target === show) { limit += cap; apply(); return }
      if (e.target === clear) { q.value = ""; on = {}; limit = cap; apply() }
    });
    root.__bidx = { apply: apply };
    apply();
    return root.__bidx;
  }
  function all() { Array.prototype.slice.call(document.querySelectorAll(".bidx")).forEach(function (r) { setup(r).apply() }) }
  all();
  // a live rebuild patches the list in place (Live.ts); the filter then runs again over the new items
  var prev = window.brainstormPatched;
  // the morph may reuse an item element for another entry, so what was read from it is read again
  window.brainstormPatched = function (s) {
    if (typeof prev === "function") prev(s);
    Array.prototype.slice.call(document.querySelectorAll(".bidx-item")).forEach(function (li) { li.__t = undefined; li.__h = undefined });
    all();
  };
})();
