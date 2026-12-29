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

  // dark follows the page's own background; the switch (auto, light, dark) lives in shared/page.js
  var isDark = window.NB.isDark, dark = isDark();
  window.NB.themeSwitch($("#pinMode"), function (d) { dark = d });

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
  var KINDS = ["fact", "works", "model", "habit", "idea", "gotcha", "risk"];
  function addedSticky(box, b, item) {
    var n = document.createElement("div"), t = document.createElement("div"), x = document.createElement("button");
    var kinds = document.createElement("span");
    if (KINDS.indexOf(item.kind) < 0) item.kind = "idea";
    n.className = "sticky k-" + item.kind + " mine"; n.dataset.added = item.id; n.dataset.kind = item.kind;
    // the colour is one of the kinds the compiler accepts, never a free colour; it is kept with the sticky
    kinds.className = "kinds"; kinds.setAttribute("role", "group"); kinds.setAttribute("aria-label", "colour of your sticky");
    KINDS.forEach(function (k) {
      var c = document.createElement("button");
      c.type = "button"; c.className = "kd k-" + k; c.dataset.kind = k; c.title = k; c.setAttribute("aria-label", k);
      c.setAttribute("aria-pressed", String(k === item.kind));
      c.addEventListener("click", function () {
        n.classList.remove("k-" + item.kind); item.kind = k; n.classList.add("k-" + k); n.dataset.kind = k;
        kinds.querySelectorAll(".kd").forEach(function (o) { o.setAttribute("aria-pressed", String(o.dataset.kind === k)) });
        keep();
      });
      kinds.appendChild(c);
    });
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
    n.appendChild(t); n.appendChild(kinds); n.appendChild(x);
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
    // the note can go to the session on its own, without waiting for the board's Send
    var one = document.createElement("button"); one.type = "button"; one.className = "btn note-send"; one.textContent = "send this note";
    one.title = "send just this note to Claude now"; one.hidden = true;
    one.addEventListener("click", function () { var n = flat((st.dec[id] || {}).note); if (n) P.sendOne(noteKey(d), n, [decLine(d, n)], one) });
    ta.after(one);
    grow(ta);
    paint();
  });

  // Taken: once a send is received, each pin and card note in it is remembered as the words that were taken
  // (st.taken, by pin id or by the card's question). It is marked until edited again and is not sent again.
  // What Claude did with it comes from the live layer through brainstormEffects; until then the mark says so.
  function orphKey(o) { return "o:" + o.q + "|" + (o.why || "") }
  function orphText(o) { return JSON.stringify([o.pick || "", flat(o.note)]) }
  function noteKey(d) { return "d:" + flat(d.querySelector("h3").textContent).replace(/^\d+\.\s*/, "") }
  function isTaken(key, text) { return P.isTaken(key, text) }
  function markText(key) { return P.markText(key) }
  function drawTaken() {
    $$(".dec").forEach(function (d) {
      var s = st.dec[d.dataset.d] || {}, key = noteKey(d), mk = d.querySelector(".takenmark"), one = d.querySelector(".note-send");
      if (one) one.hidden = !flat(s.note) || isTaken(key, flat(s.note));
      if (!flat(s.note) || !isTaken(key, flat(s.note))) { if (mk) mk.remove(); return }
      if (!mk) { mk = document.createElement("p"); mk.className = "takenmark"; d.appendChild(mk) }
      mk.textContent = markText(key);
      mk.classList.toggle("fx", P.hasEffect(key));
    });
  }
  // the pins and card notes a send would carry now: written, and not taken since their last edit
  window.brainstormItems = function () {
    var out = [];
    $$(".dec").forEach(function (d) { var n = flat((st.dec[d.dataset.d] || {}).note), k = noteKey(d); if (n && !isTaken(k, n)) out.push({ key: k, text: n }) });
    P.items().forEach(function (i) { out.push(i) });
    st.orphans.forEach(function (o) { if (!isTaken(orphKey(o), orphText(o))) out.push({ key: orphKey(o), text: orphText(o) }) });
    if (st.comment && st.comment.trim()) out.push({ key: "comment", text: st.comment });
    return out;
  };
  // the closing comment is a message, not a note on something: once received it is emptied, unless they typed since
  window.brainstormTake = function (items) { (items || []).forEach(function (it) { if (it.key === "comment") { if (st.comment === it.text) { st.comment = ""; var c = $("#comment"); if (c) { c.value = ""; grow(c) } } } else st.taken[it.key] = it.text }); save(); P.draw(); drawTaken() };
  // The live layer patched the page in place: stickies they have not edited take the new text, and everything derived is redrawn.
  window.brainstormPatched = function (stickies) {
    $$(".sticky[data-k]").forEach(function (n) {
      var k = n.dataset.k;
      if (stickies && stickies[k] != null && n.innerHTML !== stickies[k]) n.innerHTML = stickies[k];
    });
    $$("textarea").forEach(function (t) { fit(t) });
    P.draw(); drawTaken(); readable(); balance(); drawNew();
  };
  window.brainstormEffects = function (map) { P.setEffects(map) };

  // The reply box of a facts page: the message is theirs, kept as typed, line breaks and all.
  st.reply = st.reply || {};
  $$(".reply").forEach(function (box) {
    var k = box.dataset.r, ta = box.querySelector(".reply-box");
    // the count shows in the drawer and on the stub left in the zone
    function words() { var n = (ta.value.trim().match(/\S+/g) || []).length; $$('[data-r="' + k + '"] .reply-count').forEach(function (c) { c.textContent = n + (n === 1 ? " word" : " words") }) }
    if (st.reply[k]) ta.value = st.reply[k];
    // the Markdown takes shape as it is typed, in the box itself; the textarea keeps the source as typed (#109)
    if (window.NB && window.NB.mdLive) window.NB.mdLive.attach(ta, { className: "reply-live" });
    words();
    ta.addEventListener("input", function () { st.reply[k] = ta.value; words(); save() });
  });
  // A correction of the reply made by the session (Live.ts correct): it goes into the reply box and is saved like the
  // reader's own typing, with one undo back to the text before. A correction older than later typing is not applied over it.
  window.brainstormReplySet = function (k, text, original, at) {
    var box = document.querySelector('.reply[data-r="' + k + '"]'), ta = box && box.querySelector(".reply-box");
    if (!ta || typeof text !== "string") return false;
    // a correction this board already took, applied or undone, is never taken again: its time stays in the board's state
    st.corrected = st.corrected || {};
    if (at && st.corrected[k] === at) return false;
    if (at && st.savedAt && st.savedAt > at && st.reply[k] !== original) return false;
    if (at) st.corrected[k] = at;
    replyTab(String(k));
    function put(v) { ta.value = v; ta.dispatchEvent(new Event("input")) }
    put(text);
    var old = box.querySelector(".reply-undo"); if (old) old.parentNode.removeChild(old);
    if (typeof original === "string" && original !== text) {
      var u = document.createElement("button"); u.type = "button"; u.className = "btn reply-undo";
      u.textContent = "corrected: undo, back to your text"; u.title = "put back the text you wrote before the correction";
      u.addEventListener("click", function () { put(original); u.parentNode.removeChild(u) });
      var head = box.querySelector(".reply-head"); (head || box).appendChild(u);
    }
    return true;
  };
  // What the live layer posts after a Send: each reply box's addressee and text, as typed
  window.brainstormReplies = function () {
    var out = {};
    $$(".reply").forEach(function (box) { var t = String(st.reply[box.dataset.r] || ""); if (t.trim()) out[box.dataset.r] = { to: flat(box.querySelector(".reply-head b").textContent).replace(/^Your reply to /, ""), text: t } });
    return out;
  };
  // What was sent from each box, shown under its stub on the board: "Title:" opens a block of its own, each block with a
  // copy button, and a correction made since names its time and its touches
  function hm2(iso) { var t = new Date(iso); return isNaN(t) ? "" : ("0" + t.getHours()).slice(-2) + ":" + ("0" + t.getMinutes()).slice(-2) }
  function copyText(b, text) {
    function done() { b.textContent = "Copied"; setTimeout(function () { b.textContent = "Copy" }, 1500) }
    function fallback() { var t = document.createElement("textarea"); t.value = text; t.style.position = "fixed"; t.style.opacity = "0"; document.body.appendChild(t); t.select(); try { document.execCommand("copy") } catch (e) {} t.remove(); done() }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
  }
  window.brainstormSent = function (map) {
    Object.keys(map || {}).forEach(function (k) {
      var s = map[k], stub = document.querySelector('.reply-stub[data-r="' + k + '"]');
      if (!s || typeof s.text !== "string" || !stub) return;
      var z = document.querySelector('.reply-sent[data-r="' + k + '"]');
      if (!z) { z = document.createElement("div"); z.className = "reply-sent"; z.dataset.r = k; stub.after(z) }
      if (z.dataset.at === (s.correctedAt || s.at) && z.dataset.text === s.text) return;
      z.dataset.at = s.correctedAt || s.at; z.dataset.text = s.text;
      var m = /^Title:[ \t]*([^\n]*)\n*([\s\S]*)$/.exec(s.text), parts = m ? [["title", m[1].trim()], ["body", m[2]]] : [["whole", s.text]];
      var head = document.createElement("div"); head.className = "rs-head";
      var fix = s.correctedAt ? "corrected " + hm2(s.correctedAt) + (s.touches ? ": " + s.touches : "") : "";
      head.textContent = s.at ? "sent " + hm2(s.at) + (fix ? " · " + fix : "") : fix;
      z.innerHTML = ""; z.appendChild(head);
      parts.forEach(function (p) {
        var blk = document.createElement("div"); blk.className = "rs-block rs-" + p[0];
        var b = document.createElement("button"); b.type = "button"; b.className = "btn rs-copy"; b.textContent = "Copy";
        var pre = document.createElement("pre"); pre.className = "rs-text"; pre.textContent = p[1];
        b.addEventListener("click", function () { copyText(b, p[1]) });
        blk.appendChild(b); blk.appendChild(pre); z.appendChild(blk);
      });
    });
  };
  // Several replies on one board: one tab per box, the box in front taking the drawer's whole height, and the tab they
  // left in front kept with the board's state. A board with one reply has no tabs and shows its box as before.
  // quiet: only show the box (the board opening), never save, so opening a page never moves its saved time
  function replyTab(k, focus, quiet) {
    var tabs = $$("#replyDrawer .reply-tab"); if (!tabs.length) return;
    if (!tabs.some(function (t) { return t.dataset.rt === k })) k = tabs[0].dataset.rt;
    tabs.forEach(function (t) { var on = t.dataset.rt === k; t.classList.toggle("on", on); t.setAttribute("aria-selected", on ? "true" : "false"); t.tabIndex = on ? 0 : -1 });
    $$("#replyDrawer .reply").forEach(function (r) { r.hidden = r.dataset.r !== k });
    if (!quiet && st.replyTab !== k) { st.replyTab = k; save() }
    if (focus) { var ta = document.querySelector('#replyDrawer .reply[data-r="' + k + '"] .reply-box'); if (ta) ta.focus() }
  }
  $$("#replyDrawer .reply-tab").forEach(function (t, i, all) {
    t.addEventListener("click", function () { replyTab(t.dataset.rt, true) });
    t.addEventListener("keydown", function (e) {
      var d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (!d) return;
      e.preventDefault(); var n = all[(i + d + all.length) % all.length]; replyTab(n.dataset.rt, false); n.focus();
    });
  });
  replyTab(st.replyTab || "1", false, true);
  // The side drawer holds the reply boxes, so the facts stay in view while they write. Open on a
  // first visit; after that it keeps whatever they left it at.
  var drawer = $("#replyDrawer");
  // quiet: the board opening, which shows the drawer as kept and saves nothing
  function setDrawer(on, focus, quiet) {
    if (!drawer) return;
    document.body.classList.toggle("drawer-open", on);
    var t = $("#drawerToggle"); if (t) { t.classList.toggle("on", on); t.setAttribute("aria-expanded", String(on)) }
    if (!quiet && st.drawer !== on) { st.drawer = on; save() }
    if (on && focus) { var ta = drawer.querySelector(".reply:not([hidden]) .reply-box") || drawer.querySelector(".reply-box"); if (ta) ta.focus() }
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
    setDrawer(st.drawer !== false, false, true);
    $("#drawerToggle").addEventListener("click", function () { setDrawer(!document.body.classList.contains("drawer-open"), true) });
    $("#drawerClose").addEventListener("click", function () { setDrawer(false) });
    // a zone's stub opens the drawer on its own box
    $$(".reply-open").forEach(function (b) { b.addEventListener("click", function () { var s = b.closest(".reply-stub"); if (s) replyTab(s.dataset.r, false); setDrawer(true, true) }) });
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
  function pickable(t) { var el = t && t.closest && t.closest(PIN_SEL); return el && (el.closest(".zone") || el.closest(".hero")) ? el : null }
  // The pin system is shared/pins.js (window.NB.pins), the same for every template that takes comments. This board
  // says what is pickable, how each thing is keyed, and what else its tray holds: the cards whose question changed.
  var P = window.NB.pins.create({
    state: function () { return st }, save: save, fit: fit, flat: flat, key: KEY,
    pickable: pickable, anchorOf: anchorOf, element: pinElement, whereOf: whereOf,
    partSel: PART_SEL, htmlParts: ".prof, .vsmid",
    // the c key is the module's; it stays out of a text field, and out of the lightbox and the full-screen sketch
    keyBlocked: function (e) { return !!(e.target && e.target.closest && e.target.closest(".excalidraw")) || !!document.querySelector(".lb.on, .sketch.full") },
    onTaken: function () { drawTaken() },
    extra: {
      count: function () { return st.orphans.length },
      // a card whose question was reworded or removed, or whose picked option changed: what they picked and wrote is kept
      rows: function (tray, refresh) {
        st.orphans.forEach(function (o) {
          var row = document.createElement("div"); row.className = "tray-item";
          var where = document.createElement("p"); where.className = "tray-where";
          where.textContent = "Card “" + o.q + "”" + (o.pick ? ", you picked: " + o.pick : "") + (o.why === "option" ? " (that option no longer exists)" : " (the question changed or is gone)") + (isTaken(orphKey(o), orphText(o)) ? " (already received)" : "");
          var ta = document.createElement("textarea"); ta.setAttribute("data-md", ""); ta.value = o.note || ""; ta.placeholder = "your note on this card";
          ta.addEventListener("input", function () { o.note = ta.value; save() });
          var del = document.createElement("button"); del.type = "button"; del.className = "btn tray-del"; del.textContent = "delete";
          del.addEventListener("click", function () { st.orphans = st.orphans.filter(function (x) { return x !== o }); save(); refresh() });
          row.appendChild(where); row.appendChild(ta); row.appendChild(del); tray.appendChild(row);
        });
      },
      handOver: function () {
        var orph = st.orphans, cards = orph.map(function (o) { return { o: o, text: orphText(o) } }), lines = [];
        orph.forEach(function (o) { lines.push("- Card “" + o.q + "”" + (o.pick ? ", picked: " + o.pick : "") + (o.note ? ", note: " + o.note : "")) });
        return { lines: lines, settle: function () { st.orphans = st.orphans.filter(function (o) { return !cards.some(function (x) { return x.o === o && x.text === orphText(o) }) }) } };
      },
    },
  });
  // Anything else opens as a panel from the bar, always at hand. The panel takes the board's
  // own box, the same element moved, so what they wrote, its storage and its export do not change; Esc puts it back.
  var anyPop = $("#anypop"), anyBtn = $("#anyBtn"), anyStub = $("#zc .any-stub");
  function anyOn() { return !!anyPop && anyPop.classList.contains("on") }
  function setAny(on) {
    var c = $("#comment"); if (!anyPop || !c) return;
    // the comment's live markdown box (shared/mdlive.js) is where it is typed: it moves with its textarea, just before it
    var box = c.__mdlive && c.__mdlive.box;
    if (on) { if (box) anyPop.appendChild(box); anyPop.appendChild(c); anyPop.classList.add("on"); if (anyStub) anyStub.hidden = false; c.focus() }
    else { if (anyStub) { anyStub.after(c); if (box) anyStub.after(box) } anyPop.classList.remove("on"); if (anyStub) anyStub.hidden = true }
    if (anyBtn) anyBtn.classList.toggle("on", on);
  }
  if (anyBtn && !$("#comment")) anyBtn.remove();
  if (anyBtn) anyBtn.addEventListener("click", function () { setAny(!anyOn()) });
  if (anyStub) anyStub.querySelector("button").addEventListener("click", function () { setAny(false) });
  if (anyPop) anyPop.querySelector('[data-any="close"]').addEventListener("click", function () { setAny(false) });
  document.addEventListener("keydown", function (e) {
    var typing = e.target && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || (e.target.closest && e.target.closest(".excalidraw")));
    // the viewer reads dvKept: this Esc ended picking or closed a comment, it does not close the diagram
    if (e.key === "Escape") { if (anyOn()) { setAny(false); e.dvKept = true } else P.escape(e); return }
    if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "a" || e.key === "A") && !document.querySelector(".lb.on, .sketch.full")) { e.preventDefault(); setAny(!anyOn()); return }
    if (!typing && drawer && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "r" || e.key === "R") && !document.querySelector(".lb.on, .sketch.full")) { e.preventDefault(); setDrawer(!document.body.classList.contains("drawer-open"), true) }
  });
  P.start();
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
  // One line of the export, shared by the whole export and a send of one item, so both carry the same shape.
  function decLine(d, note) {
    var s = st.dec[d.dataset.d] || {}, q = flat(d.querySelector("h3").textContent);
    return "- **" + q + "** " + (s.pick || "(no pick)") + (note ? "\n  - Note (refines or overrides the pick): " + note : "");
  }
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
      out.push(decLine(d, note));
    });
    if (open.length) out.push("- Left open: " + open.join(", "));
    var added = [];
    $$(".stickies[data-block]").forEach(function (box) {
      var zone = box.closest(".zone"), where = zone ? flat(zone.querySelector("h2").innerText).replace(/^\d+\s*/, "") : "";
      (st.added[box.dataset.block] || []).forEach(function (item) {
        var t = item.md != null ? String(item.md).trim() : flat(new DOMParser().parseFromString(item.html || "", "text/html").body.textContent);
        if (t) added.push((KINDS.indexOf(item.kind) >= 0 && item.kind !== "idea" ? "(" + item.kind + ") " : "") + t.replace(/\n/g, "\n  ") + (where ? " (in " + where + ")" : ""));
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
    var pinned = P.exportLines(all);
    skipped += pinned.skipped;
    pinned.lines.forEach(function (l) { out.push(l) });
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
  // "New" since the last build: Board.ts stamps every element it added or changed with data-new="<content hash>",
  // and keeps the stamp for as long as that version stands. A badge is one version of one element: it stays until
  // they dismiss it, a dismissal holds for that version only, so a later change badges it again, and an element
  // that is gone takes its badge with it. The badges sit in their own layer, like the pins,
  // so their words never enter a sticky being edited, a pin label or their answers.
  var NEWKEY = KEY + ":new", newMem = null, newBox = null, newBar = null;
  // read from <body data-lang>, not <html lang>: the Excalidraw bundle overwrites the latter with its own UI language
  var FR = /^fr\b/i.test((document.body && document.body.getAttribute("data-lang")) || document.documentElement.getAttribute("lang") || "");
  var NEWW = FR
    ? { tag: "nouveau", read: "marquer comme lu", all: "tout marquer comme lu", list: "voir les nouveautés", head: "en-tête", n: function (k) { return k + (k > 1 ? " nouveautés" : " nouveauté") } }
    : { tag: "new", read: "mark as read", all: "mark all as read", list: "show what is new", head: "header", n: function (k) { return k + " new" } };
  function versionOf(el) { return el.getAttribute("data-nk") + "@" + el.getAttribute("data-new") }
  function newDismissed() {
    if (EPHEMERAL) return newMem || {};
    try { var o = JSON.parse(localStorage.getItem(NEWKEY) || "null"); return o && o.dismissed ? o.dismissed : {} } catch (e) { return {} }
  }
  function newKeep(dismissed) {
    if (EPHEMERAL) { newMem = dismissed; return }
    try { localStorage.setItem(NEWKEY, JSON.stringify({ dismissed: dismissed })) } catch (e) { newMem = dismissed }
  }
  function newStamped() { return $$("[data-new][data-nk]") }
  function newOpen() {
    var gone = newDismissed();
    return newStamped().filter(function (el) { return !gone[versionOf(el)] });
  }
  // a dismissal is kept while its version is on the page; one for a version that changed or left is dropped
  function dismissNew(versions) {
    var gone = newDismissed(), here = {}, keep = {};
    newStamped().forEach(function (el) { here[versionOf(el)] = 1 });
    Object.keys(gone).concat(versions).forEach(function (v) { if (here[v]) keep[v] = 1 });
    newKeep(keep); drawNew();
  }
  function drawNew() {
    if (!newBox) { newBox = document.createElement("div"); newBox.className = "newmarks"; newBox.setAttribute("aria-live", "polite"); document.body.appendChild(newBox) }
    newBox.innerHTML = "";
    var open = newOpen(), zones = [];
    open.forEach(function (el) {
      var m = document.createElement("span"); m.className = "newmark"; m.newFor = el;
      var t = document.createElement("span"); t.textContent = NEWW.tag; m.appendChild(t);
      var x = document.createElement("button"); x.type = "button"; x.textContent = "×"; x.title = NEWW.read; x.setAttribute("aria-label", NEWW.read + ": " + flat(el.textContent).slice(0, 60));
      x.addEventListener("click", function (e) { e.stopPropagation(); dismissNew([versionOf(el)]) });
      m.appendChild(x); newBox.appendChild(m);
      var z = el.closest(".zone, .hero"), h = z && z.querySelector("h2, h1");
      if (h && zones.indexOf(h) < 0) zones.push(h);
    });
    zones.forEach(function (h) { var d = document.createElement("span"); d.className = "newzone"; d.newFor = h; d.title = NEWW.tag; d.textContent = "●"; newBox.appendChild(d) });
    var bar = document.querySelector(".bar");
    if (bar && !newBar) {
      // the count opens the quick list; marking all read keeps its own button beside it
      newBar = document.createElement("span"); newBar.className = "newgroup";
      newCount = document.createElement("button"); newCount.type = "button"; newCount.className = "btn newall"; newCount.id = "newAll";
      newCount.setAttribute("aria-haspopup", "true"); newCount.setAttribute("aria-expanded", "false"); newCount.setAttribute("aria-controls", "newList");
      newCount.addEventListener("click", function (e) { e.stopPropagation(); if (newListOpen()) closeNewList(); else openNewList() });
      var all = document.createElement("button"); all.type = "button"; all.className = "btn newallread"; all.id = "newAllRead"; all.textContent = NEWW.all;
      all.addEventListener("click", function () { closeNewList(); dismissNew(newOpen().map(versionOf)) });
      newBar.appendChild(newCount); newBar.appendChild(all);
      var sp = bar.querySelector(".sp"); bar.insertBefore(newBar, sp ? sp.nextSibling : null);
    }
    if (newBar) { newBar.hidden = !open.length; newCount.textContent = open.length ? NEWW.n(open.length) : ""; newCount.title = NEWW.list }
    if (!open.length) closeNewList(); else if (newListOpen()) fillNewList(false);
    placeNew();
  }
  // The quick list: one row per badge still waiting, its zone and a few words; a click goes to it and makes it
  // flash, × marks it read. Buttons all the way, so Tab and the arrow keys reach every row; Esc closes it.
  var newCount = null, newList = null;
  function newListOpen() { return !!(newList && !newList.hidden) }
  function zoneWords(el) {
    var z = el.closest(".zone, .hero");
    if (!z) return "";
    if (z.classList.contains("hero")) return NEWW.head;
    var h = z.querySelector("h2"), n = h && h.querySelector(".n");
    return flat(h ? h.textContent.slice(n ? n.textContent.length : 0) : "");
  }
  function shortWords(el) {
    var t = el.querySelector(":scope > .t, :scope > h3, figcaption");
    return flat((t || el).textContent).replace(/^C?\d+\.?\s*/, "").slice(0, 60);
  }
  function fillNewList(focusFirst) {
    var ul = newList.querySelector("ul"); ul.innerHTML = "";
    newOpen().forEach(function (el) {
      var li = document.createElement("li");
      var go = document.createElement("button"); go.type = "button"; go.className = "newgo";
      var z = document.createElement("b"); z.textContent = zoneWords(el); go.appendChild(z);
      var w = document.createElement("span"); w.textContent = shortWords(el); go.appendChild(w);
      go.addEventListener("click", function () { closeNewList(); flashNew(el) });
      var x = document.createElement("button"); x.type = "button"; x.className = "newx"; x.textContent = "×"; x.title = NEWW.read;
      x.setAttribute("aria-label", NEWW.read + ": " + shortWords(el));
      x.addEventListener("click", function (e) { e.stopPropagation(); dismissNew([versionOf(el)]); var b = newList && newList.querySelector(".newgo"); if (b) b.focus(); else if (newCount) newCount.focus() });
      li.appendChild(go); li.appendChild(x); ul.appendChild(li);
    });
    if (focusFirst) { var f = ul.querySelector(".newgo"); if (f) f.focus() }
  }
  function openNewList() {
    if (!newList) {
      newList = document.createElement("div"); newList.id = "newList"; newList.className = "newlist"; newList.setAttribute("role", "dialog"); newList.setAttribute("aria-label", NEWW.list);
      newList.appendChild(document.createElement("ul"));
      newList.addEventListener("keydown", function (e) {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        var bs = Array.prototype.slice.call(newList.querySelectorAll("button")), i = bs.indexOf(document.activeElement);
        if (i < 0) return;
        e.preventDefault(); bs[(i + (e.key === "ArrowDown" ? 1 : bs.length - 1)) % bs.length].focus();
      });
      newList.addEventListener("click", function (e) { e.stopPropagation() });
      document.body.appendChild(newList);
    }
    newList.hidden = false; fillNewList(true);
    var r = newCount.getBoundingClientRect();
    newList.style.top = (r.bottom + 6) + "px"; newList.style.left = Math.max(8, Math.min(r.left, window.innerWidth - newList.offsetWidth - 8)) + "px";
    newCount.setAttribute("aria-expanded", "true");
  }
  function closeNewList() {
    if (!newListOpen()) return;
    newList.hidden = true; if (newCount) newCount.setAttribute("aria-expanded", "false");
  }
  function flashNew(el) {
    try { el.scrollIntoView({ block: "center", behavior: "smooth" }) } catch (e) { el.scrollIntoView() }
    el.classList.remove("newflash"); void el.offsetWidth; el.classList.add("newflash");
    setTimeout(function () { el.classList.remove("newflash") }, 1800);
  }
  // Esc closes the list first and goes no further, and a click elsewhere closes it
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && newListOpen()) { e.preventDefault(); e.stopImmediatePropagation(); e.dvKept = true; closeNewList(); if (newCount) newCount.focus() }
  }, true);
  document.addEventListener("click", function () { closeNewList() });
  function placeNew() {
    if (!newBox) return;
    var sx = window.scrollX || 0, sy = window.scrollY || 0;
    Array.prototype.forEach.call(newBox.children, function (m) {
      var r = m.newFor && m.newFor.isConnected ? m.newFor.getBoundingClientRect() : null;
      if (!r || (!r.width && !r.height)) { m.hidden = true; return }
      m.hidden = false;
      if (m.classList.contains("newzone")) { m.style.left = (r.right + sx + 4) + "px"; m.style.top = (r.top + sy) + "px" }
      else { m.style.left = (r.left + sx - 6) + "px"; m.style.top = (r.top + sy - 10) + "px" }
    });
  }
  window.brainstormNew = { open: function () { return newOpen().map(versionOf) }, dismiss: dismissNew };
  drawNew();
  window.addEventListener("resize", placeNew);
  window.addEventListener("load", placeNew);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(placeNew);
  if (window.ResizeObserver) { var nb = document.querySelector(".board"); if (nb) new window.ResizeObserver(placeNew).observe(nb) }
  $("#copyAll").onclick = function (e) { copyText(window.brainstormAnswers(!!(e && e.shiftKey))) };
  $$(".copysrc[data-src]").forEach(function (b) {
    b.addEventListener("click", function (e) { e.stopPropagation(); copyText(decodeURIComponent(escape(atob(b.dataset.src)))) });
  });
})();

// The brainstorm's entry in the shared context menu (shared/contextmenu.js): on a decision card, its options, each
// picked through the card's own radio, so the pick, its save and a second press clearing it are the card's.
(function () {
  var CM = window.NB && window.NB.contextmenu;
  if (!CM) return;
  function plain(el) { return el ? el.textContent.replace(/★/g, "").replace(/\s+/g, " ").trim() : "" }
  CM.register({
    id: "decision", section: "board",
    when: function (c) { return !!(c.target.closest && c.target.closest(".dec")) },
    items: function (c) {
      return Array.prototype.map.call(c.target.closest(".dec").querySelectorAll(".opt input"), function (i) {
        var o = plain(i.closest(".opt").querySelector(".pk"));
        return { label: (i.checked ? "Unpick: " : "Pick: ") + o, checked: i.checked, run: function () { i.click() } };
      });
    },
  });
})();
