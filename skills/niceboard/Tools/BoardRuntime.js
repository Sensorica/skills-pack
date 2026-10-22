// Page runtime for a brainstorm board, inlined by Board.ts. Plain ES5-ish script, no imports.
// State lives in localStorage under window.BRAINSTORM_KEY: picks, notes, edited and added
// stickies, the closing comment and Excalidraw scenes. Every access is guarded, so a private
// window renders the board read-only. The zoom viewer is not here: it is the renderer's
// DiagramViewer, shared with every rendered page.
(function () {
  var KEY = (window.BRAINSTORM_KEY || "brainstorm") + ":v1";
  // ?ephemeral opens the board with nothing loaded or saved: for checking a build without
  // touching the picks and sketches a reader has stored.
  var EPHEMERAL = /[?&]ephemeral\b/.test(location.search);
  function load() { if (EPHEMERAL) return {}; try { return JSON.parse(localStorage.getItem(KEY)) || {} } catch (e) { return {} } }
  var st = load();
  st.dec = st.dec || {}; st.notes = st.notes || {}; st.scenes = st.scenes || {}; st.added = st.added || {}; st.base = st.base || {}; st.pins = st.pins || []; st.taken = st.taken || {}; st.orphans = st.orphans || [];
  // one library per board, shared by the wall and every "edit as sketch"; a reader's own items persist
  function library() { return { saved: st.library || null, kit: window.BRAINSTORM_LIBRARY || [] } }
  function onLibrary(items) { st.library = items; save() }
  // Everything the reader does is saved at once, so a reload or a crash loses nothing; the stamp in
  // the bar says so, or says that this view saves nothing.
  function stamp(txt) { var el = document.getElementById("saved"); if (el) el.textContent = txt }
  function hhmm() { var d = new Date(); return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2) + ":" + ("0" + d.getSeconds()).slice(-2) }
  // Two tabs on one board share one stored state. A tab that has fallen behind (another tab saved after it loaded, or a
  // newer build in another tab moved the picks to new cards) must never write its old copy back over the newer one: on
  // 2026-10-15 a stale tab put old picks under renumbered cards, and the tray showed them under the wrong questions.
  // So a tab knows the stamp it last read or wrote, refuses to save over a newer one, and says so with a reload offer.
  var mine = st.savedAt || "", stale = false;
  function staleNow() {
    if (stale) return;
    stale = true; stamp("changed in another tab: reload to keep working");
    var bar = document.querySelector(".bar"); if (!bar || document.getElementById("staleBar")) return;
    var d = document.createElement("div"); d.id = "staleBar"; d.className = "stalebar"; d.setAttribute("role", "alert");
    d.textContent = "This board was changed in another tab. Nothing here is saved until you reload. ";
    var b = document.createElement("button"); b.type = "button"; b.className = "btn"; b.textContent = "reload"; b.onclick = function () { location.reload() };
    d.appendChild(b); bar.parentNode.insertBefore(d, bar.nextSibling);
  }
  function newerElsewhere() { try { var o = JSON.parse(localStorage.getItem(KEY) || "null"); return !!(o && o.savedAt && o.savedAt > mine) } catch (e) { return false } }
  if (!EPHEMERAL) window.addEventListener("storage", function (e) { if (e.key === KEY && e.newValue && newerElsewhere()) staleNow() });
  function save() {
    // an ephemeral view keeps nothing: the bar says so in bold from load (below), and the live layer keeps it in every note
    if (EPHEMERAL) return;
    if (stale || newerElsewhere()) { staleNow(); return }
    st.savedAt = new Date().toISOString(); mine = st.savedAt;
    var json = JSON.stringify(st);
    try { localStorage.setItem(KEY, json); stamp("saved in this browser " + hhmm()) } catch (e) { stamp("not saved: this browser refuses storage") }
    // a served board keeps a second copy on its server (Live.ts): the live layer sets this hook
    if (typeof window.brainstormOnSave === "function") { try { window.brainstormOnSave(json) } catch (e) {} }
  }
  function storageWorks() { try { localStorage.setItem(KEY + ":probe", "1"); localStorage.removeItem(KEY + ":probe"); return true } catch (e) { return false } }
  var WARN = "ephemeral view: nothing you write here is kept, a reload loses it";
  if (EPHEMERAL) {
    stamp(WARN); var sv = document.getElementById("saved"); if (sv) { sv.style.fontWeight = "700"; sv.title = WARN }
    // seen at a glance, not only read in the bar: a frame around the whole page, a badge
    // that stays in view, and the tab title, so an ephemeral tab is told apart from their own in the tab strip
    document.documentElement.classList.add("ephemeral");
    var eb = document.createElement("div"); eb.className = "eph-badge"; eb.setAttribute("role", "status"); eb.textContent = "EPHEMERAL · nothing kept"; eb.title = WARN;
    document.body.appendChild(eb);
    if (!/^\[ephemeral\]/.test(document.title)) document.title = "[ephemeral] " + document.title;
  }
  else stamp(storageWorks() ? "kept in this browser" : "not saved: this browser refuses storage");
  function $(s) { return document.querySelector(s) }
  function $$(s) { return Array.prototype.slice.call(document.querySelectorAll(s)) }
  // U+200B is the caret stop left after an inline mark; it is no text, and \s does not match it
  function flat(s) { return String(s || "").replace(/\u200B/g, "").replace(/\s+/g, " ").trim() }

  // The board is dark when its own background is, whatever the OS says: a project theme can be
  // dark in both schemes. Diagrams and Excalidraw follow that, not prefers-color-scheme.
  function isDark() {
    var c = getComputedStyle(document.body).backgroundColor.match(/\d+(\.\d+)?/g) || [255, 255, 255];
    return (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) < 128;
  }
  var dark = isDark();
  document.documentElement.classList.toggle("dark", dark);

  // Theme switch: auto (the OS or the host decides), light, dark. Shown only when the theme
  // answers to data-theme, which is probed by setting each value and reading the background.
  (function () {
    var root = document.documentElement, host = root.getAttribute("data-theme"), PREF = "brainstorm:theme";
    root.setAttribute("data-theme", "light"); var l = isDark();
    root.setAttribute("data-theme", "dark"); var d = isDark();
    if (host) root.setAttribute("data-theme", host); else root.removeAttribute("data-theme");
    if (l === d) return;
    var modes = ["auto", "light", "dark"], labels = { auto: "theme: auto", light: "theme: light", dark: "theme: dark" }, mode = "auto";
    try { mode = localStorage.getItem(PREF) || "auto" } catch (e) {}
    if (modes.indexOf(mode) < 0) mode = "auto";
    var b = document.createElement("button");
    b.className = "btn"; b.id = "themeSwitch"; b.type = "button";
    function apply() {
      if (mode === "auto") { if (host) root.setAttribute("data-theme", host); else root.removeAttribute("data-theme") }
      else root.setAttribute("data-theme", mode);
      dark = isDark(); root.classList.toggle("dark", dark);
      b.textContent = labels[mode]; b.title = "theme: " + mode + " (click to switch)";
    }
    b.addEventListener("click", function () {
      mode = modes[(modes.indexOf(mode) + 1) % modes.length];
      try { localStorage.setItem(PREF, mode) } catch (e) {}
      apply();
    });
    var anchor = $("#pinMode"); if (anchor) anchor.parentNode.insertBefore(b, anchor); else document.body.appendChild(b);
    apply();
  })();

  // Stickies from the board source are read-only: the reader comments on them (pins) instead of editing them.
  // An edit of one stored by an older page (st.notes) is ignored, never shown, exported or listed.
  // Markdown a reader types in a sticky: paragraphs, - and 1. lists, **bold**, *em*, `code`, [links](url).
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;") }
  function mdInline(s) {
    var codes = [];
    s = s.replace(/`([^`]+)`/g, function (_m, c) { codes.push("<code>" + esc(c) + "</code>"); return "\u0000" + (codes.length - 1) + "\u0000" });
    s = esc(s)
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_m, t, u) { return /^(https?:|mailto:|#|\.{0,2}\/|[\w-]+(\/|\.html?))/i.test(u) && !/^javascript:/i.test(u) ? '<a href="' + u + '">' + t + "</a>" : t })
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    return s.replace(/\u0000(\d+)\u0000/g, function (_m, i) { return codes[+i] });
  }
  function mdLite(src) {
    var out = [], list = null;
    function close() { if (list) { out.push("</" + list + ">"); list = null } }
    String(src || "").split(/\n/).forEach(function (l) {
      var ul = /^\s*[-*]\s+(.*)$/.exec(l), ol = /^\s*\d+\.\s+(.*)$/.exec(l), want = ul ? "ul" : ol ? "ol" : null;
      if (want) { if (list !== want) { close(); out.push("<" + want + ">"); list = want } out.push("<li>" + mdInline((ul || ol)[1]) + "</li>"); return }
      close();
      if (l.trim()) out.push("<p>" + mdInline(l) + "</p>");
    });
    close();
    return out.join("");
  }
  window.brainstormMarkdown = mdLite;
  // Markdown written inline, the way Typora does it: a run turns bold, italic or code the moment its
  // closing mark is typed, and "- " or "1. " at the start of a line turns the line into a list item.
  // There is no second pane: the sticky is the rendering. The text stays plain markdown for export.
  function inlineRule(before) {
    var m;
    if ((m = /(^|[^*])\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/.exec(before))) return { tag: "strong", len: m[2].length + 4, inner: m[2] };
    if ((m = /(^|[^*])\*([^*\s](?:[^*]*[^*\s])?)\*$/.exec(before))) return { tag: "em", len: m[2].length + 2, inner: m[2] };
    if ((m = /(^|[^`])`([^`]+)`$/.exec(before))) return { tag: "code", len: m[2].length + 2, inner: m[2] };
    return null;
  }
  // Chrome stores a space typed at the end of a line as a no-break space (U+00A0), so both count
  function blockRule(line) { return /^[-*][ \u00A0]$/.test(line) ? "UL" : /^1\.[ \u00A0]$/.test(line) ? "OL" : null }
  window.brainstormInlineRule = inlineRule;
  window.brainstormBlockRule = blockRule;
  window.brainstormLive = function (el, changed) { liveMarkdown(el, changed) };
  var BLOCK = /^(BR|DIV|P|UL|OL|LI)$/;
  // the text of the caret's line, from the line's start to the caret
  function lineBefore(root, node, off) {
    var r = document.createRange(), start = node;
    while (start !== root && start.previousSibling && !BLOCK.test(start.previousSibling.nodeName)) start = start.previousSibling;
    if (start === node && node.parentNode !== root && !/^(DIV|P|LI)$/.test(node.parentNode.nodeName)) return null;
    r.setStart(start, 0); r.setEnd(node, off);
    return r.toString();
  }
  // The caret's line becomes an item of a list, joining the list just above when there is one.
  // Plain DOM, not execCommand: Chrome ignores an editing command issued from inside another one's
  // input event, and a list must form however the text arrived. Enter inside an item is Chrome's own.
  function toList(root, node, line, tag) {
    var li = document.createElement("li"), block = node.parentNode, sel = window.getSelection(), c = document.createRange();
    // already an item: "- " on Chrome's fresh item after Enter only loses its marker; "1. " in a
    // bullet list (or "- " in a numbered one) turns the whole list into the other kind
    if (block.nodeName === "LI") {
      node.deleteData(0, line.length);
      var own = block.parentNode;
      if (own.nodeName !== tag) {
        var other = document.createElement(tag);
        while (own.firstChild) other.appendChild(own.firstChild);
        own.parentNode.replaceChild(other, own);
      }
      if (!block.textContent && !block.querySelector("br")) block.appendChild(document.createElement("br"));
      if (node.isConnected && node.data) c.setStart(node, 0); else c.setStart(block, 0);
      c.collapse(true); sel.removeAllRanges(); sel.addRange(c);
      return;
    }
    if (block === root) {
      var first = node, mark = document.createTextNode("");
      while (first.previousSibling && !BLOCK.test(first.previousSibling.nodeName)) first = first.previousSibling;
      root.insertBefore(mark, first);
      // the line ends at a line break or at the next block: the lines below stay where they are
      for (var cur = first; cur && !BLOCK.test(cur.nodeName);) { var nx = cur.nextSibling; li.appendChild(cur); cur = nx }
      if (cur && cur.nodeName === "BR") cur.remove();
      block = mark;
    } else {
      while (block.firstChild) li.appendChild(block.firstChild);
    }
    node.deleteData(0, line.length);
    if (!node.data) node.remove();
    if (!li.firstChild) li.appendChild(document.createElement("br"));
    var list = block.previousSibling && block.previousSibling.nodeName === tag ? block.previousSibling : null;
    if (!list) { list = document.createElement(tag); block.parentNode.insertBefore(list, block) }
    list.appendChild(li); block.parentNode.removeChild(block);
    if (node.isConnected) c.setStart(node, 0); else c.setStart(li, 0);
    c.collapse(true); sel.removeAllRanges(); sel.addRange(c);
  }
  function liveMarkdown(el, changed) {
    el.addEventListener("input", function (e) {
      if (e.inputType !== "insertText" || e.isComposing) return;
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount || !sel.isCollapsed || sel.anchorNode.nodeType !== 3) return;
      var node = sel.anchorNode, off = sel.anchorOffset, r = inlineRule(node.data.slice(0, off));
      if (r) {
        var range = document.createRange(), mark = document.createElement(r.tag), after = document.createTextNode("\u200B");
        range.setStart(node, off - r.len); range.setEnd(node, off); range.deleteContents();
        mark.textContent = r.inner; range.insertNode(mark);
        mark.parentNode.insertBefore(after, mark.nextSibling);
        // the caret goes after the mark, outside it, so the next word is not formatted too
        sel.removeAllRanges(); var c = document.createRange(); c.setStart(after, 1); c.collapse(true); sel.addRange(c);
        changed(); return;
      }
      var line = lineBefore(el, node, off), cmd = line && blockRule(line);
      if (cmd) {
        toList(el, node, line, cmd);
        changed();
      }
    });
  }
  // The formatted sticky back to markdown: what the export and the source carry.
  function htmlToMarkdown(root) {
    function kids(n) { return Array.prototype.map.call(n.childNodes, walk).join("") }
    function inBold(n) { for (var p = n.parentNode; p && p !== root; p = p.parentNode) if (p.nodeName === "STRONG" || p.nodeName === "B") return true; return false }
    function walk(n) {
      if (n.nodeType === 3) return n.data.replace(/\u200B/g, "").replace(/\u00A0/g, " ");
      if (n.nodeType !== 1) return "";
      switch (n.nodeName) {
        // a sticky's title and its "so" line are blocks on the page, so they are lines here; bold
        // typed inside a title, which is bold already, adds no second pair of marks
        case "STRONG": case "B":
          if (inBold(n)) return kids(n);
          return n.classList.contains("t") ? "**" + kids(n).trim() + "**\n" : "**" + kids(n) + "**";
        case "SPAN": return n.classList.contains("so") ? "\n" + kids(n) : kids(n);
        case "EM": case "I": return "*" + kids(n) + "*";
        case "CODE": return "`" + n.textContent.replace(/\u200B/g, "") + "`";
        case "A": return "[" + kids(n) + "](" + n.getAttribute("href") + ")";
        case "BR": return "\n";
        case "UL": return "\n" + Array.prototype.map.call(n.children, function (li) { return "- " + kids(li).trim() }).join("\n") + "\n";
        case "OL": return "\n" + Array.prototype.map.call(n.children, function (li, i) { return (i + 1) + ". " + kids(li).trim() }).join("\n") + "\n";
        case "DIV": case "P": case "LI": return "\n" + kids(n) + "\n";
        default: return kids(n);
      }
    }
    return walk(root).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  window.brainstormHtmlToMarkdown = htmlToMarkdown;
  // A reader's own stickies, per block, kept in the order they were added. An emptied one goes,
  // and × removes one outright. The text lives in an inner editable so the button is never content.
  function addedSticky(box, b, item) {
    var n = document.createElement("div"), t = document.createElement("div"), x = document.createElement("button");
    n.className = "sticky k-idea mine"; n.dataset.added = item.id;
    t.className = "txt"; t.contentEditable = "true"; t.innerHTML = item.html || (item.md != null ? mdLite(item.md) : "");
    t.setAttribute("aria-label", "your sticky (markdown works: **bold**, *italic*, `code`, - list)");
    x.type = "button"; x.className = "rm"; x.textContent = "×"; x.title = "remove this sticky"; x.setAttribute("aria-label", "remove this sticky");
    function drop() { st.added[b] = (st.added[b] || []).filter(function (y) { return y !== item }); save(); n.remove() }
    function keep() {
      item.html = t.innerHTML;
      item.md = htmlToMarkdown(t);
      if ((st.added[b] || []).indexOf(item) < 0) st.added[b] = (st.added[b] || []).concat([item]);
      save();
    }
    liveMarkdown(t, keep);
    t.addEventListener("input", keep);
    t.addEventListener("blur", function () { if (!flat(t.innerText) && n.isConnected) drop() });
    x.addEventListener("click", drop);
    n.appendChild(t); n.appendChild(x);
    box.insertBefore(n, box.querySelector(".sticky.add"));
    return t;
  }
  $$(".stickies[data-block]").forEach(function (box) {
    var b = box.dataset.block, add = box.querySelector(".sticky.add");
    (st.added[b] || []).forEach(function (item) { addedSticky(box, b, item) });
    if (!add) return;
    add.addEventListener("click", function () {
      // kept in st.added from its first keystroke, so an empty click leaves nothing behind
      addedSticky(box, b, { id: b + "-" + Date.now().toString(36), html: "" }).focus();
    });
  });

  // Every text box grows with what is typed in it, so nothing scrolls inside a note.
  // The reply box is the exception: it fills its drawer and scrolls inside it.
  function fit(ta) { if (ta.classList.contains("reply-box")) return; ta.style.height = "auto"; ta.style.height = (ta.scrollHeight + 2) + "px" }
  function grow(ta) { ta.addEventListener("input", function () { fit(ta) }); fit(ta) }
  window.addEventListener("resize", function () { $$("textarea").forEach(fit) });

  // decisions
  $$(".dec").forEach(function (d) {
    var id = d.dataset.d, s = st.dec[id] || {}, ta = d.querySelector("textarea");
    function paint() {
      $$('.dec[data-d="' + id + '"] .opt').forEach(function (o) { o.classList.toggle("sel", o.querySelector("input").checked) });
      d.classList.toggle("done", !!(st.dec[id] && st.dec[id].pick));
    }
    d.querySelectorAll("input").forEach(function (i) {
      if (s.pick === i.value) i.checked = true;
      i.addEventListener("change", function () { st.dec[id] = st.dec[id] || {}; st.dec[id].pick = i.value; save(); paint() });
      // a radio cannot be unchecked by clicking it again; a second click on the picked option clears the pick
      i.addEventListener("click", function () {
        if (!st.dec[id] || st.dec[id].pick !== i.value) return;
        i.checked = false; delete st.dec[id].pick; save(); paint();
      });
    });
    if (s.note) ta.value = s.note;
    ta.addEventListener("input", function () { st.dec[id] = st.dec[id] || {}; st.dec[id].note = ta.value; save(); drawTaken() });
    grow(ta);
    paint();
  });

  // Taken: once a send is received, each pin and card note in it is remembered as the words that were taken
  // (st.taken, by pin id or by the card's question). It is marked until edited again and is not sent again.
  // What Claude did with it comes from the live layer through brainstormEffects; until then the mark says so.
  var fx = {};
  function pinKey(p) { return "p:" + p.id }
  function orphKey(o) { return "o:" + o.q + "|" + (o.why || "") }
  function orphText(o) { return JSON.stringify([o.pick || "", flat(o.note)]) }
  function noteKey(d) { return "d:" + flat(d.querySelector("h3").textContent).replace(/^\d+\.\s*/, "") }
  function isTaken(key, text) { return st.taken[key] != null && st.taken[key] === text }
  function markText(key) { var e = fx[key]; return e && e.text ? "taken: " + e.text : "taken, not yet answered" }
  function drawTaken() {
    $$(".dec").forEach(function (d) {
      var s = st.dec[d.dataset.d] || {}, key = noteKey(d), mk = d.querySelector(".takenmark");
      if (!flat(s.note) || !isTaken(key, flat(s.note))) { if (mk) mk.remove(); return }
      if (!mk) { mk = document.createElement("p"); mk.className = "takenmark"; d.appendChild(mk) }
      mk.textContent = markText(key);
      mk.classList.toggle("fx", !!(fx[key] && fx[key].text));
    });
  }
  // the pins and card notes a send would carry now: written, and not taken since their last edit
  window.brainstormItems = function () {
    var out = [];
    $$(".dec").forEach(function (d) { var n = flat((st.dec[d.dataset.d] || {}).note), k = noteKey(d); if (n && !isTaken(k, n)) out.push({ key: k, text: n }) });
    st.pins.forEach(function (p) { if (p.text && !isTaken(pinKey(p), p.text)) out.push({ key: pinKey(p), text: p.text }) });
    st.orphans.forEach(function (o) { if (!isTaken(orphKey(o), orphText(o))) out.push({ key: orphKey(o), text: orphText(o) }) });
    if (st.comment && st.comment.trim()) out.push({ key: "comment", text: st.comment });
    return out;
  };
  // the closing comment is a message, not a note on something: once received it is emptied, unless they typed since
  window.brainstormTake = function (items) { (items || []).forEach(function (it) { if (it.key === "comment") { if (st.comment === it.text) { st.comment = ""; var c = $("#comment"); if (c) { c.value = ""; grow(c) } } } else st.taken[it.key] = it.text }); save(); drawPins(); drawTaken() };
  // The live layer patched the page in place: stickies they have not edited take the new text, and everything derived is redrawn.
  window.brainstormPatched = function (stickies) {
    $$(".sticky[data-k]").forEach(function (n) {
      var k = n.dataset.k;
      if (stickies && stickies[k] != null && n.innerHTML !== stickies[k]) n.innerHTML = stickies[k];
    });
    $$("textarea").forEach(function (t) { fit(t) });
    drawPins(); drawTaken(); readable(); balance();
  };
  window.brainstormEffects = function (map) { fx = map || {}; drawPins(); drawTaken() };

  // The reply box of a facts page: the message is theirs, kept as typed, line breaks and all.
  st.reply = st.reply || {};
  $$(".reply").forEach(function (box) {
    var k = box.dataset.r, ta = box.querySelector(".reply-box");
    // the count shows in the drawer and on the stub left in the zone
    function words() { var n = (ta.value.trim().match(/\S+/g) || []).length; $$('[data-r="' + k + '"] .reply-count').forEach(function (c) { c.textContent = n + (n === 1 ? " word" : " words") }) }
    if (st.reply[k]) ta.value = st.reply[k];
    words();
    ta.addEventListener("input", function () { st.reply[k] = ta.value; words(); save() });
  });
  // The side drawer holds the reply boxes, so the facts stay in view while they write. Open on a
  // first visit; after that it keeps whatever they left it at.
  var drawer = $("#replyDrawer");
  function setDrawer(on, focus) {
    if (!drawer) return;
    document.body.classList.toggle("drawer-open", on);
    var t = $("#drawerToggle"); if (t) { t.classList.toggle("on", on); t.setAttribute("aria-expanded", String(on)) }
    if (st.drawer !== on) { st.drawer = on; save() }
    if (on && focus) { var ta = drawer.querySelector(".reply-box"); if (ta) ta.focus() }
  }
  // The drawer is as wide as they drag it, between a usable writing column and a usable board.
  function clampW(w) { return Math.round(Math.max(320, Math.min(w, window.innerWidth - 360))) }
  function setWidth(w, keep) {
    if (w == null) { document.documentElement.style.removeProperty("--drawer-w"); if (keep) { delete st.drawerW; save() } return }
    w = clampW(w); document.documentElement.style.setProperty("--drawer-w", w + "px");
    var g = $("#drawerGrip"); if (g) g.setAttribute("aria-valuenow", String(w));
    if (keep) { st.drawerW = w; save() }
  }
  if (drawer) {
    if (st.drawerW) setWidth(st.drawerW, false);
    var grip = $("#drawerGrip");
    grip.addEventListener("pointerdown", function (e) {
      e.preventDefault(); grip.classList.add("on"); document.body.classList.add("drawer-resizing");
      if (grip.setPointerCapture) try { grip.setPointerCapture(e.pointerId) } catch (x) {}
      // measured from where the drag began, so the grip follows the pointer whatever offset the page has
      var x0 = e.clientX, w0 = drawer.getBoundingClientRect().width;
      function move(ev) { setWidth(w0 + (x0 - ev.clientX), false) }
      function up() {
        grip.classList.remove("on"); document.body.classList.remove("drawer-resizing");
        grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); grip.removeEventListener("pointercancel", up);
        setWidth(drawer.getBoundingClientRect().width, true);
      }
      grip.addEventListener("pointermove", move); grip.addEventListener("pointerup", up); grip.addEventListener("pointercancel", up);
    });
    grip.addEventListener("keydown", function (e) {
      var d = e.key === "ArrowLeft" ? 32 : e.key === "ArrowRight" ? -32 : 0;
      if (d) { e.preventDefault(); setWidth((parseInt(document.documentElement.style.getPropertyValue("--drawer-w"), 10) || drawer.getBoundingClientRect().width) + d, true) }
    });
    grip.addEventListener("click", function (e) { if (e.detail === 2) setWidth(null, true) });
    window.addEventListener("resize", function () { if (st.drawerW) setWidth(st.drawerW, false) });
    setDrawer(st.drawer !== false, false);
    $("#drawerToggle").addEventListener("click", function () { setDrawer(!document.body.classList.contains("drawer-open"), true) });
    $("#drawerClose").addEventListener("click", function () { setDrawer(false) });
    $$(".reply-open").forEach(function (b) { b.addEventListener("click", function () { setDrawer(true, true) }) });
  }
  // the closing comment
  var comment = $("#comment");
  if (comment) {
    if (st.comment) comment.value = st.comment;
    comment.addEventListener("input", function () { st.comment = comment.value; save() });
    grow(comment);
  }

  // Comments pinned on any part of the board. "comment on…" (or the c key) turns picking on; the
  // next click chooses the element. A pin is anchored by what identifies the element across
  // rebuilds when it can (a sticky's key, a card's number, a figure's number), else by its place
  // in its zone, and it keeps a few words of the element so the export says what it was about.
  // A diagram's parts are pickable too: a node, an entity, an edge label, an actor or a
  // message. Each is anchored by its figure and its own words, so the pin survives a rebuild and a theme switch.
  var PART_SEL = 'g.node, g.rough-node, g.edgeLabel, g[id*="entity-"], text.actor, text.messageText';
  var PIN_REST = ".figwrap, .prof, .tally > div, .vsmid, .idea, .sketch, .zone > h2, .lede, .md p, .md li, .md tr, .md pre, .hero h1, .comments textarea";
  var PIN_SEL = ".sticky:not(.add), .dec, " + PART_SEL.split(", ").map(function (s) { return ".fig svg " + s }).join(", ") + ", " + PIN_REST;
  // a place-in-zone anchor counts what was pickable before diagram parts were, so a pin stored then keeps its place
  var PIN_IDX = ".sticky:not(.add), .dec, " + PIN_REST;
  function partOf(el) { return el.ownerSVGElement && el.closest(".fig") }
  function partWords(el) { return flat(el.textContent).slice(0, 60) }
  // Parts with the same words (a sequence diagram draws each actor twice, empty nodes have none) are told apart by their order.
  function partsWith(svg, words) { return Array.prototype.filter.call(svg.querySelectorAll(PART_SEL), function (n) { return partWords(n) === words }) }
  function sameWords(el) { var svg = el.ownerSVGElement, list = svg ? partsWith(svg, partWords(el)) : []; return Math.max(0, list.indexOf(el)) }
  function shownSvg(fig) { return Array.prototype.filter.call(fig.querySelectorAll(":scope > svg, :scope > * > svg"), function (s) { return s.getBoundingClientRect().width > 0 })[0] || fig.querySelector("svg") }
  var pinsBox = $("#pins"), pop = $("#pinpop"), picking = false, hovered = null, current = null;
  // The full-page diagram viewer shows a copy of the figure's SVG. Its parts are picked and pinned through
  // their twin in the board's own figure (same place among the parts), so a pin left there is the same pin
  // as one left on the board, and the board's pins show on the copy.
  var DV = document.getElementById("dv"), dvLayer = null, dvBtn = null;
  function inViewer(t) { return !!(DV && DV.classList.contains("on") && t && t.closest && t.closest("#dv .dv-cam")) }
  function viewerPart(t) { return inViewer(t) ? t.closest(PART_SEL) : null }
  function viewerTwin(cp) {
    var csvg = cp && cp.ownerSVGElement, src = DV && DV.dvSource;
    if (!csvg || !src) return null;
    var i = Array.prototype.indexOf.call(csvg.querySelectorAll(PART_SEL), cp);
    return i < 0 ? null : src.querySelectorAll(PART_SEL)[i] || null;
  }
  function drawViewerPins() {
    if (dvLayer) dvLayer.innerHTML = "";
    if (!DV || !DV.classList.contains("on") || !DV.dvSource) return;
    var csvg = DV.querySelector(".dv-cam svg");
    if (!csvg) return;
    if (!dvLayer) { dvLayer = document.createElement("div"); dvLayer.className = "dv-pins"; DV.insertBefore(dvLayer, DV.querySelector(".dv-ctl")) }
    var src = DV.dvSource.querySelectorAll(PART_SEL), copy = csvg.querySelectorAll(PART_SEL), count = {};
    st.pins.forEach(function (pin, i) {
      var el = pinElement(pin), k = el ? Array.prototype.indexOf.call(src, el) : -1, cp = k < 0 ? null : copy[k];
      if (!cp) return;
      var r = cp.getBoundingClientRect(), n = count[k] = (count[k] || 0) + 1;
      var b = document.createElement("button");
      b.type = "button"; b.className = "pin"; b.textContent = String(i + 1); b.title = pin.text;
      b.setAttribute("aria-label", "comment " + (i + 1) + ": " + pin.text);
      if (isTaken(pinKey(pin), pin.text)) { b.classList.add("taken"); b.title = pin.text + "\n" + markText(pinKey(pin)) }
      b.style.left = (r.right - 12 - (n - 1) * 30) + "px"; b.style.top = (r.top - 10) + "px";
      b.addEventListener("pointerdown", function (e) { e.stopPropagation() });
      b.addEventListener("click", function (e) { e.stopPropagation(); openPop(el, pin, b.getBoundingClientRect()) });
      dvLayer.appendChild(b);
    });
  }
  if (DV) {
    DV.addEventListener("dv:open", function () {
      // the viewer's own "comment on…", beside its zoom buttons, when the board takes comments
      if (!dvBtn && $("#pinMode")) {
        var ctl = DV.querySelector(".dv-ctl");
        dvBtn = document.createElement("button"); dvBtn.type = "button"; dvBtn.className = "dv-btn dv-comment";
        dvBtn.title = "pick a part of the diagram and leave a comment on it (key: c, Esc to cancel)"; dvBtn.innerHTML = '<span class="l">comment on…</span><kbd>c</kbd>';
        dvBtn.addEventListener("click", function (e) { e.stopPropagation(); setPicking(!picking) });
        if (ctl) ctl.insertBefore(dvBtn, ctl.firstChild);
      }
      drawViewerPins();
    });
    DV.addEventListener("dv:move", drawViewerPins);
    DV.addEventListener("dv:close", function () { setPicking(false); if (dvLayer) dvLayer.innerHTML = "" });
  }
  function scope(el) { return el.closest(".zone") || el.closest(".hero") || document.body }
  function scopeId(sc) { return sc.id || (sc.classList && sc.classList.contains("hero") ? "hero" : "page") }
  // A zone by its stable key; a pin stored before zones had one is found by its position, as it always was.
  // A pin whose zone key is gone finds no zone: it goes to the tray, never to whatever zone now holds its index.
  function scopeEl(a) {
    if (a.z === "hero") return $(".hero");
    if (a.z === "page") return document.body;
    if (a.zk) return $('[data-zk="' + a.zk + '"]');
    return document.getElementById(a.z);
  }
  function anchorOf(el) {
    var sc = scope(el), a = { z: scopeId(sc) };
    // the zone's own words, which survive zones added, removed or reordered; the index alone does not
    if (sc.dataset && sc.dataset.zk) a.zk = sc.dataset.zk;
    if (el.dataset.k) a.key = "k:" + el.dataset.k;
    else if (el.dataset.added) a.key = "a:" + el.dataset.added;
    else if (el.dataset.d) a.key = "d:" + el.dataset.d;
    else if (el.classList.contains("figwrap") && el.querySelector("[data-fig]")) a.key = "f:" + el.querySelector("[data-fig]").dataset.fig;
    else if (partOf(el)) a.key = "n:" + partOf(el).dataset.fig + ":" + partWords(el) + "#" + sameWords(el);
    else a.i = indexed(sc).indexOf(el);
    return a;
  }
  // the reader's own stickies come and go, so they never count in a place-in-zone anchor
  function indexed(sc) { return Array.prototype.filter.call(sc.querySelectorAll(PIN_IDX), function (n) { return !n.classList.contains("mine") }) }
  function resolveAnchor(a) {
    if (a.key) {
      var k = a.key.slice(2), t = a.key[0];
      if (t === "k") return $('.sticky[data-k="' + k + '"]');
      if (t === "a") return $('.sticky[data-added="' + k + '"]');
      if (t === "d") return $('.dec[data-d="' + k + '"]');
      if (t === "f") { var f = $('.fig[data-fig="' + k + '"]'); return f && f.closest(".figwrap") }
      if (t === "n") {
        var cut = k.indexOf(":"), fig = $('.fig[data-fig="' + k.slice(0, cut) + '"]'), words = k.slice(cut + 1), occ = 0, svg = fig && shownSvg(fig);
        var oc = /#(\d+)$/.exec(words); if (oc) { occ = Number(oc[1]); words = words.slice(0, oc.index) }
        return svg ? partsWith(svg, words)[occ] || null : null;
      }
    }
    var sc = scopeEl(a);
    if (!sc) return null;
    return indexed(sc)[a.i] || null;
  }
  // A pin goes where its words still are: the anchor first, then any element of its zone carrying
  // the words it was left on (the board was rebuilt and moved things), else its zone's heading.
  function pinElement(pin) {
    var el = resolveAnchor(pin.a);
    if (el && (pin.a.key || !pin.label || whereOf(el).label === pin.label)) { delete pin.moved; return el }
    var sc = scopeEl(pin.a);
    var same = sc && indexed(sc).filter(function (n) { return whereOf(n).label === pin.label })[0];
    // the zone was renamed or removed: its words may still be somewhere on the board
    if (!same && pin.label) same = $$(".hero, .zone").reduce(function (f, z) { return f || indexed(z).filter(function (n) { return whereOf(n).label === pin.label })[0] }, null);
    if (same) { delete pin.moved; return same }
    pin.moved = true;
    return sc ? sc.querySelector("h2") : null;
  }
  function whereOf(el) {
    var sc = scope(el), h = sc.querySelector && sc.querySelector("h2");
    var zone = sc.classList && sc.classList.contains("hero") ? "header" : h ? flat(h.innerText).replace(/^[\d✎]+\s*/, "") : "the page";
    var words = el.tagName === "TEXTAREA" ? "the comments box" : partOf(el) ? "figure " + partOf(el).dataset.fig + ", " + partWords(el) : flat(el.innerText).slice(0, 80);
    return { zone: zone, label: words };
  }
  function placePins() {
    if (!pinsBox) return;
    var count = {}, lost = [];
    $$(".pin").forEach(function (p) {
      var pin = st.pins.filter(function (x) { return x.id === p.dataset.id })[0], el = pin && pinElement(pin);
      if (!el || !el.getClientRects().length) { p.style.display = "none"; if (pin) lost.push(pin); return }
      var r = el.getBoundingClientRect(), n = count[pin.a.key || pin.a.z + ":" + pin.a.i] = (count[pin.a.key || pin.a.z + ":" + pin.a.i] || 0) + 1;
      p.style.display = "";
      p.style.top = (r.top + window.scrollY - 10) + "px";
      p.style.left = (r.right + window.scrollX - 12 - (n - 1) * 30) + "px";
    });
    drawTray(lost);
  }
  // No comment is ever hidden: one whose place cannot be found is listed here, with its words and its zone,
  // editable and deletable, and it still goes out with the answers.
  var trayKey = "";
  function drawTray(lost) {
    var orph = st.orphans, key = lost.map(function (x) { return x.id }).join(",") + "|" + orph.length, tray = $("#pinTray");
    if (key === trayKey && (tray || !(lost.length + orph.length))) return;
    // never tear the tray down under the caret: it is rebuilt at the next redraw once they have left it
    if (tray && tray.contains(document.activeElement)) return;
    trayKey = key;
    if (tray) tray.remove();
    if (!(lost.length + orph.length)) return;
    var bar = $(".bar"); if (!bar || !bar.parentNode) return;
    tray = document.createElement("section"); tray.id = "pinTray"; tray.className = "pintray";
    var h = document.createElement("h2"); h.textContent = "Comments whose place changed (" + (lost.length + orph.length) + ")"; tray.appendChild(h);
    // Take into account: hands every item here to the listening session, which folds what is still
    // relevant into the board; once the send is received, the items sent unchanged leave the tray. The send stays in the answers log.
    // the live layer loads after this runtime, so the button is always drawn and asks for it on click
    {
      var hb = document.createElement("button"); hb.type = "button"; hb.className = "btn tray-take";
      hb.textContent = "take into account"; hb.title = "send these to Claude to fold what is still relevant into the board; they leave this tray once received";
      hb.addEventListener("click", function () { handOverTray(lost, orph, hb) });
      h.appendChild(hb);
    }
    var lede = document.createElement("p"); lede.className = "lede"; lede.textContent = "These were left on parts of the board that are no longer there: a zone, a card, a sticky or an answer that was removed or reworded. They are kept, and they go out with your answers."; tray.appendChild(lede);
    lost.forEach(function (pin) {
      var row = document.createElement("div"); row.className = "tray-item";
      var where = document.createElement("p"); where.className = "tray-where";
      where.textContent = (st.pins.indexOf(pin) + 1) + ". On " + (pin.where || "the board") + (pin.label ? ": “" + pin.label + "”" : "");
      var ta = document.createElement("textarea"); ta.value = pin.text;
      ta.addEventListener("input", function () { pin.text = ta.value; save(); drawTaken() });
      var del = document.createElement("button"); del.type = "button"; del.className = "btn tray-del"; del.textContent = "delete";
      del.addEventListener("click", function () { st.pins = st.pins.filter(function (x) { return x !== pin }); save(); drawPins() });
      row.appendChild(where); row.appendChild(ta); row.appendChild(del); tray.appendChild(row);
    });
    // a card whose question was reworded or removed, or whose picked option changed: what they picked and wrote is kept
    orph.forEach(function (o) {
      var row = document.createElement("div"); row.className = "tray-item";
      var where = document.createElement("p"); where.className = "tray-where";
      where.textContent = "Card “" + o.q + "”" + (o.pick ? ", you picked: " + o.pick : "") + (o.why === "option" ? " (that option no longer exists)" : " (the question changed or is gone)") + (isTaken(orphKey(o), orphText(o)) ? " (already received)" : "");
      var ta = document.createElement("textarea"); ta.value = o.note || ""; ta.placeholder = "your note on this card";
      ta.addEventListener("input", function () { o.note = ta.value; save() });
      var del = document.createElement("button"); del.type = "button"; del.className = "btn tray-del"; del.textContent = "delete";
      del.addEventListener("click", function () { st.orphans = st.orphans.filter(function (x) { return x !== o }); save(); trayKey = ""; placePins() });
      row.appendChild(where); row.appendChild(ta); row.appendChild(del); tray.appendChild(row);
    });
    bar.parentNode.insertBefore(tray, bar.nextSibling);
  }
  function handOverTray(lost, orph, btn) {
    var pins = lost.map(function (p) { return { id: p.id, text: p.text } }), cards = orph.map(function (o) { return { o: o, text: orphText(o) } });
    var lines = ["## Comments whose place changed: take into account, then clean up", ""];
    lost.forEach(function (p) { lines.push("- " + (st.pins.indexOf(p) + 1) + ". [" + p.id + "] On " + (p.where || "the board") + (p.label ? ", “" + p.label + "”" : "") + ": " + p.text) });
    orph.forEach(function (o) { lines.push("- Card “" + o.q + "”" + (o.pick ? ", picked: " + o.pick : "") + (o.note ? ", note: " + o.note : "")) });
    // a board opened without the live server: the items go to the clipboard, to paste to Claude, and stay in the tray
    if (typeof window.liveHandOver !== "function") {
      if (navigator.clipboard) navigator.clipboard.writeText(lines.join("\n")).then(function () { btn.textContent = "copied: paste it to Claude" }, function () { btn.textContent = "copy failed" });
      return;
    }
    btn.disabled = true; btn.textContent = "sending…";
    window.liveHandOver(lines.join("\n"), function (err, stage) {
      if (err) { btn.disabled = false; btn.textContent = "not sent, try again"; return }
      if (stage === "sent") { btn.textContent = "sent, waiting for Claude"; return }
      // received: what went out unchanged leaves the tray; anything edited since stays for the next round
      st.pins = st.pins.filter(function (p) { return !pins.some(function (x) { return x.id === p.id && x.text === p.text }) });
      st.orphans = st.orphans.filter(function (o) { return !cards.some(function (x) { return x.o === o && x.text === orphText(o) }) });
      // the tray is never rebuilt under focus, and the button that was pressed still holds it
      btn.blur(); save(); trayKey = ""; drawPins();
    });
  }
  function drawPins() {
    if (!pinsBox) return;
    pinsBox.innerHTML = "";
    st.pins.forEach(function (pin, i) {
      var b = document.createElement("button");
      b.type = "button"; b.className = "pin"; b.dataset.id = pin.id; b.textContent = String(i + 1);
      b.title = pin.text; b.setAttribute("aria-label", "comment " + (i + 1) + ": " + pin.text);
      if (isTaken(pinKey(pin), pin.text)) { var mt = markText(pinKey(pin)); b.classList.add("taken"); b.title = pin.text + "\n" + mt; b.setAttribute("aria-label", "comment " + (i + 1) + " (" + mt + "): " + pin.text) }
      b.addEventListener("click", function (e) { e.stopPropagation(); var el = pinElement(pin); openPop(pin.moved ? null : el, pin, b.getBoundingClientRect()) });
      pinsBox.appendChild(b);
    });
    placePins();
  }
  function closePop() { pop.classList.remove("on"); $$(".pin-target").forEach(function (n) { n.classList.remove("pin-target") }); current = null }
  function openPop(el, pin, near) {
    closePop();
    current = { el: el, pin: pin };
    if (el) el.classList.add("pin-target");
    var w = el ? whereOf(el) : { zone: pin.where || "", label: pin.label || "" };
    pop.querySelector(".pp-where").textContent = "On " + w.zone + (w.label ? ": “" + w.label + (w.label.length >= 80 ? "…" : "") + "”" : "");
    var ta = pop.querySelector("textarea");
    ta.value = pin ? pin.text : "";
    pop.querySelector('[data-act="del"]').style.display = pin ? "" : "none";
    pop.classList.add("on");
    var x = Math.min(Math.max(8, near.left), window.innerWidth - pop.offsetWidth - 8), y = near.bottom + 8;
    if (y + pop.offsetHeight > window.innerHeight - 8) y = Math.max(8, near.top - pop.offsetHeight - 8);
    pop.style.left = x + "px"; pop.style.top = y + "px";
    fit(ta); ta.focus();
  }
  if (pop) {
    var pta = pop.querySelector("textarea");
    pta.addEventListener("input", function () { fit(pta) });
    // Ctrl+Enter or Ctrl+click (Cmd on a Mac) anywhere in the box saves it
    pta.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && current) { e.preventDefault(); keepDraft() }
    });
    pop.addEventListener("click", function (e) {
      var act = e.target.dataset && e.target.dataset.act;
      if (!act && (e.ctrlKey || e.metaKey) && current) { e.preventDefault(); keepDraft(); return }
      if (!act || !current) return;
      var text = pta.value.trim();
      if (act === "save" && current.pin) { if (text) current.pin.text = text; else st.pins = st.pins.filter(function (x) { return x !== current.pin }) }
      else if (act === "save" && text && current.el) {
        var w = whereOf(current.el);
        st.pins.push({ id: "p" + Date.now().toString(36), a: anchorOf(current.el), where: w.zone, label: w.label, text: text });
      }
      else if (act === "del" && current.pin) st.pins = st.pins.filter(function (x) { return x !== current.pin });
      if (act === "save" || act === "del") { save(); drawPins(); drawViewerPins() }
      closePop();
    });
  }
  // a click elsewhere closes the box without losing what was typed: a new comment is saved as a pin
  function keepDraft() {
    var ta = pop.querySelector("textarea"), text = ta.value.trim();
    if (text && current.pin) current.pin.text = text;
    else if (text && current.el) { var w = whereOf(current.el); st.pins.push({ id: "p" + Date.now().toString(36), a: anchorOf(current.el), where: w.zone, label: w.label, text: text }) }
    if (text) { save(); drawPins(); drawViewerPins() }
    closePop();
  }
  function setPicking(on) {
    picking = on; document.body.classList.toggle("picking", on);
    [$("#pinMode"), dvBtn].forEach(function (b) { if (!b) return; b.classList.toggle("on", on); var l = b.querySelector(".l"), k = b.querySelector("kbd"); if (l) l.textContent = on ? "pick a part…" : "comment on…"; else b.textContent = on ? "pick a part… (Esc)" : "comment on…"; if (k) k.textContent = on ? "Esc" : "c" });
    if (!on && hovered) { hovered.classList.remove("pin-hover"); hovered = null }
  }
  function pickable(t) { var el = t && t.closest && t.closest(PIN_SEL); return el && (el.closest(".zone") || el.closest(".hero")) ? el : null }
  document.addEventListener("mouseover", function (e) {
    if (!picking) return;
    var el = inViewer(e.target) ? viewerPart(e.target) : pickable(e.target);
    if (hovered && hovered !== el) hovered.classList.remove("pin-hover");
    hovered = el; if (el) el.classList.add("pin-hover");
  });
  document.addEventListener("click", function (e) {
    if (!picking) { if (current && pop && !pop.contains(e.target)) keepDraft(); return }
    if (inViewer(e.target)) {
      // a drag that panned the diagram is not a pick
      if (DV.dvMoved) return;
      var cp = viewerPart(e.target), twin = viewerTwin(cp);
      if (!twin) return;
      e.preventDefault(); e.stopPropagation();
      setPicking(false);
      openPop(twin, null, cp.getBoundingClientRect());
      cp.classList.add("pin-target");
      return;
    }
    var el = pickable(e.target);
    if (!el) return;
    e.preventDefault(); e.stopPropagation();
    setPicking(false);
    openPop(el, null, el.getBoundingClientRect());
  }, true);
  document.addEventListener("keydown", function (e) {
    var typing = e.target && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || (e.target.closest && e.target.closest(".excalidraw")));
    // the viewer reads dvKept: this Esc ended picking or closed a comment, it does not close the diagram
    if (e.key === "Escape") { if (picking) { setPicking(false); e.dvKept = true } else if (current) { closePop(); e.dvKept = true } return }
    if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "c" || e.key === "C") && !document.querySelector(".lb.on, .sketch.full")) setPicking(!picking);
    if (!typing && drawer && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "r" || e.key === "R") && !document.querySelector(".lb.on, .sketch.full")) { e.preventDefault(); setDrawer(!document.body.classList.contains("drawer-open"), true) }
  });
  var pinBtn = $("#pinMode");
  if (pinBtn) pinBtn.addEventListener("click", function (e) { e.stopPropagation(); setPicking(!picking) });
  drawPins();
  drawTaken();
  window.addEventListener("resize", placePins);
  window.addEventListener("load", placePins);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(placePins);
  if (window.ResizeObserver) new window.ResizeObserver(placePins).observe(document.body);

  // Excalidraw: the sketch wall and "edit as sketch". Present only when Board.ts inlined the bundle.
  // A seeded or converted scene records its baseline (element id to text) the moment it loads, so
  // the export can tell what the reader drew from what the board put there.
  // originalText is what was typed; text is Excalidraw's wrapped copy, which changes on resize
  function words(e) { return e.type === "text" ? flat(e.originalText || e.text) : "" }
  function baseline(scene) {
    var b = {};
    (scene && scene.elements || []).forEach(function (e) { b[e.id] = words(e) });
    return b;
  }
  // Excalidraw reports its empty first scene before a seed lands; that is not a drawing.
  function drawn(k) { var s = st.scenes[k]; return !!(s && s.elements && s.elements.length) }
  var SK = window.BrainstormSketch, skb = $("#skb"), skMount = $("#skMount"), skHandle = null, skKey = null, defaults = {};
  $$(".sketch").forEach(function (box, i) {
    if (!SK) { box.textContent = "Sketch wall unavailable: the board was built with --no-sketch."; return }
    var k = "wall-" + i, seed = box.dataset.seed ? JSON.parse(decodeURIComponent(escape(atob(box.dataset.seed)))) : null;
    defaults[k] = (seed || []).map(function (x) { return flat(x.text) });
    var h = SK.mount(box.querySelector(".sketch-mount"), { initial: st.scenes[k], dark: dark, library: library(), onLibraryChange: onLibrary, onChange: function (scene) { st.scenes[k] = scene; save() } });
    if (!drawn(k) && seed) h.load(function () { return SK.fromSeed(seed) }).then(function (sc) { st.base[k] = baseline(sc); save() });
    else if (!drawn(k) && !st.base[k]) st.base[k] = {};
  });
  // full page: the wall's own box goes fixed over the page; Excalidraw follows its container's size
  $$(".sk-full").forEach(function (b) {
    if (!SK) { b.parentNode.remove(); return }  // --no-sketch: there is no wall to enlarge
    var box = b.parentNode.nextElementSibling;
    function set(on) {
      box.classList.toggle("full", on); b.classList.toggle("on", on);
      b.textContent = on ? "✕ leave full page" : "⤢ full page";
      document.body.style.overflow = on ? "hidden" : "";
      window.dispatchEvent(new Event("resize"));
    }
    b.addEventListener("click", function () { set(!box.classList.contains("full")) });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && box.classList.contains("full")) set(false) });
  });
  function openSketch(btn, fresh) {
    if (!SK) return;
    skKey = btn.dataset.key;
    var src = decodeURIComponent(escape(atob(btn.dataset.mermaid)));
    skb.classList.add("on"); document.body.style.overflow = "hidden";
    if (skHandle) skHandle.unmount();
    var saved = !fresh && drawn(skKey) && st.scenes[skKey], key = skKey;
    skHandle = SK.mount(skMount, { initial: saved || null, dark: dark, library: library(), onLibraryChange: onLibrary, onChange: function (s) { st.scenes[key] = s; save() } });
    if (!saved) skHandle.load(function () { return SK.fromMermaid(src) })
      .then(function (sc) { st.base[key] = baseline(sc); save() })
      .catch(function (e) { closeSketch(); alert("Could not convert this diagram: " + e.message) });
    $("#skReset").onclick = function () { openSketch(btn, true) };
  }
  function closeSketch() { if (skHandle) { skHandle.unmount(); skHandle = null } skb.classList.remove("on"); document.body.style.overflow = "" }
  $$(".edit[data-mermaid]").forEach(function (b) {
    if (!SK) { b.remove(); return }
    defaults[b.dataset.key] = { labels: mermaidLabels(decodeURIComponent(escape(atob(b.dataset.mermaid)))) };
    b.addEventListener("click", function (e) { e.stopPropagation(); openSketch(b, false) });
  });
  $("#skx").onclick = closeSketch;

  // Every node and edge label of a Mermaid source, whole, with <br/> read as a space.
  function mermaidLabels(src) {
    var out = [], re = /(?:\[\[|\(\(|[\[({]|\|)\s*"?([^\]\)}|"]+?)"?\s*(?:\]\]|\)\)|[\])}]|\|)/g, m;
    while ((m = re.exec(src))) out.push(flat(m[1].replace(/<br\s*\/?>/gi, " ")));
    return out;
  }
  // What the reader did on one sketch: new or retyped text, new shapes, removed board elements.
  // Scenes saved before baselines existed fall back to the board's own words (the seed's texts, or
  // the Mermaid source of a converted flowchart): a text the board wrote is not the reader's.
  function sketchDelta(k) {
    var els = (st.scenes[k] && st.scenes[k].elements) || [], base = st.base[k], def = defaults[k];
    function isDefaultText(t) {
      if (base) return false;
      if (!def) return false;
      if (def.labels) return def.labels.indexOf(t) >= 0;
      return def.indexOf(t) >= 0;
    }
    var texts = [], shapes = 0, kept = {};
    els.forEach(function (e) {
      kept[e.id] = 1;
      var t = words(e);
      if (base && e.id in base) { if (t && t !== base[e.id]) texts.push(t); return }
      if (t) { if (!isDefaultText(t)) texts.push(t); return }
      if (base && e.type !== "text") shapes++;
    });
    var removed = base ? Object.keys(base).filter(function (id) { return !kept[id] }).length : 0;
    return { texts: texts, shapes: shapes, removed: removed };
  }

  // reset and export
  $("#reset").onclick = function () {
    if (!confirm("Clear all picks, notes, stickies, comments and sketches on this board?")) return;
    // an ephemeral view stores nothing, so Reset there touches nothing stored: not this browser's copy, not the server's
    if (!EPHEMERAL) {
      try { localStorage.removeItem(KEY) } catch (e) {}
      // the server's copy is emptied too, or the restore bar would offer the cleared answers back
      if (typeof window.brainstormOnReset === "function") { try { window.brainstormOnReset() } catch (e) {} }
    }
    location.reload();
  };
  // Only what the reader changed or wrote goes out: the board's own defaults are already in its source.
  // Only what is new goes out: pins, card notes and moved cards already received by Claude are not repeated, and the
  // answers say how many were held back. brainstormAnswers(true) is everything.
  window.brainstormAnswers = function (all) {
    var out = ["## My answers: " + document.title, ""], open = [], skipped = 0;
    // their reply leads, verbatim: it is the message the typo pass corrects and they post
    $$(".reply").forEach(function (box) {
      var t = String(st.reply[box.dataset.r] || "").replace(/\s+$/, "");
      if (!t.trim()) return;
      out.push("### My reply to " + flat(box.querySelector(".reply-head b").textContent).replace(/^Your reply to /, ""), "", t, "");
    });
    $$(".dec").forEach(function (d) {
      var s = st.dec[d.dataset.d] || {}, note = flat(s.note), q = flat(d.querySelector("h3").textContent);
      if (note && !all && isTaken(noteKey(d), note)) { note = ""; skipped++ }
      if (!s.pick && !note) { open.push(q.split(".")[0]); return }
      out.push("- **" + q + "** " + (s.pick || "(no pick)") + (note ? "\n  - Note (refines or overrides the pick): " + note : ""));
    });
    if (open.length) out.push("- Left open: " + open.join(", "));
    var added = [];
    $$(".stickies[data-block]").forEach(function (box) {
      var zone = box.closest(".zone"), where = zone ? flat(zone.querySelector("h2").innerText).replace(/^\d+\s*/, "") : "";
      (st.added[box.dataset.block] || []).forEach(function (item) {
        var t = item.md != null ? String(item.md).trim() : flat(new DOMParser().parseFromString(item.html || "", "text/html").body.textContent);
        if (t) added.push(t.replace(/\n/g, "\n  ") + (where ? " (in " + where + ")" : ""));
      });
    });
    if (added.length) { out.push("", "### Stickies I added"); added.forEach(function (t) { out.push("- " + t) }) }
    Object.keys(st.scenes).forEach(function (k) {
      var d = sketchDelta(k);
      if (!d.texts.length && !d.shapes && !d.removed) return;
      out.push("", "### What I sketched on " + k);
      d.texts.forEach(function (t) { out.push("- " + t) });
      if (d.shapes) out.push("- (" + d.shapes + " new shape" + (d.shapes > 1 ? "s" : "") + " or arrow" + (d.shapes > 1 ? "s" : "") + " without text)");
      if (d.removed) out.push("- (removed " + d.removed + " of the board's elements)");
    });
    var fresh = all ? st.pins : st.pins.filter(function (p) { return !isTaken(pinKey(p), p.text) });
    skipped += st.pins.length - fresh.length;
    if (fresh.length) {
      out.push("", "### Comments I pinned on the board");
      st.pins.forEach(function (p, i) {
        if (!all && isTaken(pinKey(p), p.text)) return;
        // the words stored with the pin are what they commented on; the page only confirms them
        var el = pinElement(p), w = el && !p.moved ? whereOf(el) : { zone: p.where, label: p.label };
        out.push("- " + (i + 1) + ". [" + p.id + "] On **" + w.zone + "**" + (w.label ? ", “" + w.label + "”" : "") + (p.moved ? " (no longer on the board)" : "") + ": " + p.text.replace(/\n/g, "\n  "));
      });
    }
    var orph = all ? st.orphans : st.orphans.filter(function (o) { return !isTaken(orphKey(o), orphText(o)) });
    skipped += st.orphans.length - orph.length;
    if (orph.length) {
      out.push("", "### Cards whose question or answer changed");
      orph.forEach(function (o) { out.push("- **" + o.q + "**" + (o.pick ? " I had picked: " + o.pick : "") + (o.why === "option" ? " (that option no longer exists)" : " (the question changed or is gone)") + (flat(o.note) ? "\n  - Note: " + flat(o.note) : "")) });
    }
    var c = flat(st.comment);
    if (c) out.push("", "### General comments", "", st.comment.trim());
    if (skipped) out.push("", "- Already received, not repeated: " + skipped + " (shift-click copy my answers for everything)");
    return out.join("\n");
  };
  function copyText(txt) {
    var toast = $("#toast");
    function done() { toast.style.display = "block"; setTimeout(function () { toast.style.display = "none" }, 1400) }
    function fallback() { var a = document.createElement("textarea"); a.value = txt; document.body.appendChild(a); a.select(); document.execCommand("copy"); a.remove(); done() }
    if (navigator.clipboard) navigator.clipboard.writeText(txt).then(done, fallback); else fallback();
  }
  // Readable diagrams: a wide or tall Mermaid SVG fitted to its zone shrinks its text with it, down
  // to unreadable. Each figure is drawn at the zone's width but never below MIN_SCALE of its natural
  // size; past that it scrolls sideways (.fig has overflow-x:auto) and the zoom viewer shows it whole.
  var MIN_SCALE = 0.75;
  function readable() {
    $$(".fig svg").forEach(function (svg) {
      var vb = svg.viewBox && svg.viewBox.baseVal, box = svg.closest(".fig");
      if (!vb || !vb.width || !box || !box.clientWidth) return;
      var s = Math.max(MIN_SCALE, Math.min(1, box.clientWidth / vb.width));
      svg.style.width = Math.round(vb.width * s) + "px";
      svg.style.height = "auto"; svg.style.maxWidth = "none"; svg.style.maxHeight = "none";
    });
  }
  readable();
  window.addEventListener("load", readable);
  window.addEventListener("resize", function () { clearTimeout(readable.t); readable.t = setTimeout(readable, 120) });
  // Column balance: zones share a row and stretch to its tallest, so one long zone beside short ones
  // leaves tall empty boxes. Measured at natural height, a zone more than 1.6 times as tall as the
  // next tallest in its row (and 300px taller) takes a row of its own; repeated until stable,
  // re-measured on resize. Zones already wide are left alone.
  function balance() {
    var zs = $$(".board>.zone:not(.wide)");
    zs.forEach(function (z) { z.classList.remove("solo"); z.style.alignSelf = "flex-start" });
    for (var pass = 0; pass < 6; pass++) {
      var rows = {}, changed = false;
      $$(".board>.zone:not(.wide):not(.solo)").forEach(function (z) { (rows[z.offsetTop] = rows[z.offsetTop] || []).push(z) });
      Object.keys(rows).forEach(function (k) {
        var r = rows[k]; if (r.length < 2) return;
        r.sort(function (a, b) { return b.offsetHeight - a.offsetHeight });
        var h0 = r[0].offsetHeight, h1 = r[1].offsetHeight;
        if (h0 > 1.6 * h1 && h0 - h1 > 300) { r[0].classList.add("solo"); changed = true }
      });
      if (!changed) break;
    }
    zs.forEach(function (z) { z.style.alignSelf = "" });
  }
  var balanceTimer;
  function balanceSoon() { clearTimeout(balanceTimer); balanceTimer = setTimeout(balance, 120) }
  balance();
  window.addEventListener("load", balance);
  window.addEventListener("resize", balanceSoon);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(balance);
  $("#copyAll").onclick = function (e) { copyText(window.brainstormAnswers(!!(e && e.shiftKey))) };
  $$(".copysrc[data-src]").forEach(function (b) {
    b.addEventListener("click", function (e) { e.stopPropagation(); copyText(decodeURIComponent(escape(atob(b.dataset.src)))) });
  });
})();
