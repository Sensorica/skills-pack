// Threads every niceboard template can give its items, inlined after shared/page.js as window.NB.threads.
// It knows nothing of the template: the template gives an anchor per thread, the stored state, the
// answers keyed by anchor (shared/threads.ts reads them from a board-threads block), the actions it
// offers, and how a pressed action is sent.
//
//   var T = NB.threads.create({ state, save, answers, actions, send, label })
//     state()  the template's state object; threads live in state().threads[anchor] =
//              { entries: [{ id, text, intent, action, at }], cleared: [answerId], draft }
//              and what a send carried in state().taken[key] (the brainstormItems contract)
//     actions  [{ intent, label, heading }]: one button each; an intent may appear twice with its own
//              label and heading, which is how one intent reads differently at two sites
//     send     called with { key, anchor, intent, action, text } when an action is pressed
//     label    the anchor's words in the export
//     actionsFor  optional: (anchor) => the indexes of the actions this anchor offers, first one on Ctrl+Enter
//     changed  optional: called with (anchor, root) after an entry is sent or cleared, so a template
//              that mounts one anchor twice (a row and its side panel) can redraw the other
//     close    optional: called with (anchor, draft, root) when the reader closes the box (its ×, Cancel, or Esc);
//              draft is what the box held ("" when empty, and then a thread with no entries is forgotten).
//              The template decides what closing means (pm#101): hide the box, park the draft, refocus the line.
//     head     optional: (anchor, meta) => HTML drawn above the thread's entries (the PR board's "Your comment, lines
//              3–5" with its severity), from the thread's own metadata
//     entryHead  optional: (anchor, entry, meta) => HTML added to an entry's header row, after its action and chip
//              head and entryHead return HTML: escape every value taken from meta or an entry with T.esc (it covers
//              & < > and ", so a value is safe as text and inside a double-quoted attribute, never a single-quoted one)
//     hide     optional: (anchor, entry) => true to leave a sent entry off the drawing (a template that shows it as
//              something else, the PR board's review card); it still counts in items() and exportMd(). Its answers
//              are not drawn either: a template that hides an entry draws them itself, from T.answersOf(anchor, entry)
//     editable optional: true to give every sent entry an ✎ edit: its words go back in the box, and the next action
//              pressed rewrites that entry in place (same id, so a send carries the new words once). The words of an
//              edit stay with the mount until pressed, never in the thread's draft: they never leave as a draft, and
//              a reload or closing the box cancels the edit. T.edit opens a hidden entry too; the template that hides it draws where it is edited
//     draftsKey, draftsAs  optional: where an edit's unsent words are kept in localStorage (NB.drafts): the board key
//              (default window.BRAINSTORM_KEY, else the page path) and a name for this thread set (default "thread"),
//              for a page that runs two sets whose anchors could meet
//     draftsLeave  optional: a heading. A thread's draft then counts as written, as a box does on the PR board: it is
//              in items() as t:<anchor>:draft and in exportMd() under that heading, with no action pressed; a send
//              marks it carried like an entry, and editing it after makes it leave again. An action pressed on words
//              that already left as the draft counts as carried too (it is the same comment, now with its intent);
//              an emptied box or a closed thread forgets what the draft carried, so the same words typed again later
//              leave again. The heading must differ from every action's, or the export repeats a section title
//     box      optional: (anchor, ctx) => HTML drawn in place of the box under the entries, so a template keeps its
//              own look (the PR board's comment box). ctx is { draft, offered: [{ i, intent, label }], meta, entry,
//              carried, open, editing }: entry is the thread's last entry, carried whether a send took its words,
//              open whether the box was opened on it (T.open), editing the entry this mount edits. The markup keeps
//              the hooks threads.js reads: a textarea.thr-in, [data-act][data-i] buttons, [data-close]
//     wrap     optional: the wrapper's class in place of "thr", so threads.css leaves a template's own look alone
//     leavesOnceEntered  optional: a draft counts as written once its anchor has an entry (the PR board's reply note: it
//              leaves only when pressed the first time, and a change made after that leaves with Send, under the
//              template's own heading); before the first entry a draft never leaves, as without the option
//     oneEntry optional, with draftsLeave or leavesOnceEntered: one comment per anchor, as on the PR board. A pressed action rewrites that
//              entry in place; a send that takes the draft folds it into the entry (keeping its action, or none);
//              the draft never leaves while it holds the entry's words; closing a box that holds other words parks
//              them, and a parked draft leaves with nothing until T.open opens the box again
//   T.open(anchor)  oneEntry: open the box again (a parked draft comes back, else the entry's words)
//   T.remove(anchor)  forget the thread and what its sends carried (the PR board's delete)
//   T.html(anchor)  T.mount(root, anchor)  T.items()  T.take(items)  T.exportMd()  T.setDraft(anchor, text)
//   T.meta(anchor, patch)  the thread's metadata (sev, intent, a line range, a quote, anything the template keeps),
//              merged with `patch` when one is given (null removes a key); stored with the thread, so it survives a
//              reload; the object returned is the stored one, live
//   T.edit(root, anchor, entryId)  open that sent entry for editing in that mount, as its ✎ does: an edit belongs to
//              the mount that opened it and is never stored, so a reload or another mount of the anchor never sees it
//   T.esc(s)   the escaping head and entryHead use
//
// An entry is what was sent; the box under the entries holds the next one (its draft). An answer
// shows only under the entry whose words its `to` opens. ✓ clear removes an answered entry, keeps
// its answers out of view by id, and forgets that it was sent. Enter is a new line, Ctrl+Enter
// sends with the first action.
;(function (root) {
  "use strict"
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }
  function norm(t) { return String(t || "").toLowerCase().replace(/\s+/g, " ").trim() }

  function create(cfg) {
    var actions = cfg.actions || []
    function st() { var s = cfg.state(); s.threads = s.threads || {}; s.taken = s.taken || {}; return s }
    function thread(anchor) { var s = st(); return (s.threads[anchor] = s.threads[anchor] || { entries: [], cleared: [], draft: "" }) }
    // the template's own words about a thread, kept with it; a patch merges in, null removes a key
    function meta(anchor, patch) {
      var t = thread(anchor)
      if (patch) {
        t.meta = t.meta || {}
        Object.keys(patch).forEach(function (k) { if (patch[k] == null) delete t.meta[k]; else t.meta[k] = patch[k] })
        // an emptied metadata is gone, so the thread can be forgotten like any empty one
        if (!Object.keys(t.meta).length) delete t.meta
        cfg.save()
      }
      return t.meta || {}
    }
    function keyOf(anchor, e) { return "t:" + anchor + ":" + e.id }
    function draftKey(anchor) { return "t:" + anchor + ":draft" }
    function answersOf(anchor, e) {
      var t = thread(anchor), n = norm(e.text)
      return ((cfg.answers || {})[anchor] || []).filter(function (a) {
        var to = norm(a.to)
        return !!to && n.indexOf(to) === 0 && t.cleared.indexOf(a.id) < 0
      })
    }
    function L(key) { return typeof window !== "undefined" && window.NB && window.NB.t ? window.NB.t(key) : key }
    function chip(state) { return '<span class="chip ' + state + '">' + L("thr." + state) + "</span>" }
    // The words of an edit of a sent entry are kept in localStorage, through
    // NB.drafts, never in the board state: so they still never become the thread's draft, never leave with Send, and never
    // touch the sent entry until an action is pressed. Each is stored with the entry's text it started from (base), and
    // comes back only while the entry still holds that text: a stale edit never brings old words over a newer send.
    // Key: <cfg.draftsKey or the page path>:edit:<cfg.draftsAs or "thread">:<anchor>:<entry id>. Saved on each input,
    // dropped when the edit is pressed (saved) or closed (cancelled), and an emptied box drops it too.
    function edits() {
      var w = root, D = w && w.NB && w.NB.drafts
      if (!D) return null
      var path = "", eph = false
      try { path = w.location.pathname; eph = /[?&]ephemeral\b/.test(w.location.search) } catch (x) {}
      return D(cfg.draftsKey || w.BRAINSTORM_KEY || path || "board", { ephemeral: eph })
    }
    function editField(anchor, id) { return "edit:" + (cfg.draftsAs || "thread") + ":" + anchor + ":" + id }
    function keepEdit(anchor, e, text) { var D = edits(); if (D) D.writeJson(editField(anchor, e.id), { base: e.text, text: text }, !String(text || "").trim()) }
    function dropEdit(anchor, id) { var D = edits(); if (D) D.drop(editField(anchor, id)) }
    function storedEdit(anchor, e) {
      var D = edits(), j = D && D.readJson(editField(anchor, e.id))
      if (!j || typeof j.text !== "string") return null
      if (j.base !== e.text) { D.drop(editField(anchor, e.id)); return null }
      return j.text
    }

    function html(anchor, editing, editText) {
      var t = thread(anchor)
      var entries = t.entries.filter(function (e) { return !(cfg.hide && cfg.hide(anchor, e)) && e.id !== editing }).map(function (e) {
        var ans = answersOf(anchor, e), a = actions[e.action] || {}
        return '<div class="thr-e" data-e="' + esc(e.id) + '"><div class="thr-head"><span class="thr-act">' + esc(a.label || e.intent) + "</span>" + chip(ans.length ? "answered" : "sent") +
          (cfg.entryHead ? cfg.entryHead(anchor, e, t.meta || {}) : "") +
          (cfg.editable ? '<button type="button" class="thr-edit" data-edit="' + esc(e.id) + '" title="' + esc(L("thr.editTitle")) + '">' + L("thr.edit") + '</button>' : "") +
          (ans.length ? '<button type="button" class="thr-clear" data-clear="' + esc(e.id) + '" title="' + esc(L("thr.clearTitle")) + '">' + L("thr.clear") + '</button>' : "") +
          '</div><div class="thr-you">' + esc(e.text) + "</div>" +
          // nk and nv are the build's "new" stamp on this answer (shared/newmarks.ts), when the template gives one
          ans.map(function (x) { return '<div class="thr-ans" data-a="' + esc(x.id) + '"' + (x.nk ? ' data-nk="' + esc(x.nk) + '"' : "") + (x.nv ? ' data-new="' + esc(x.nv) + '"' : "") + ">" + x.html + "</div>" }).join("") + "</div>"
      }).join("")
      // while an entry is edited the box holds the edit's words, kept by the mount; the thread's own draft is untouched
      var draft = editing ? editText || "" : t.draft || "", offered = cfg.actionsFor ? cfg.actionsFor(anchor) : actions.map(function (_, i) { return i })
      if (cfg.box) {
        var last = t.entries[t.entries.length - 1] || null
        return '<div class="' + esc(cfg.wrap || "thr") + '" data-thr="' + esc(anchor) + '">' + (cfg.head ? cfg.head(anchor, t.meta || {}) : "") + entries +
          cfg.box(anchor, { draft: draft, offered: offered.map(function (i) { return { i: i, intent: actions[i].intent, label: actions[i].label } }), meta: t.meta || {}, entry: last,
            carried: !!last && st().taken[keyOf(anchor, last)] === last.text, open: !!t.open, editing: editing ? t.entries.filter(function (x) { return x.id === editing })[0] || null : null }) + "</div>"
      }
      return '<div class="' + esc(cfg.wrap || "thr") + '" data-thr="' + esc(anchor) + '">' + (cfg.head ? cfg.head(anchor, t.meta || {}) : "") + entries +
        '<div class="thr-draft">' + (cfg.close ? '<div class="thr-dh">' + (draft.trim() ? chip("draft") : "") + '<button type="button" class="thr-x" data-close aria-label="' + esc(L("thr.closeAria")) + '" title="' + esc(L("thr.closeTitle")) + '">×</button></div>' : (draft.trim() ? chip("draft") : "")) +
        '<textarea class="thr-in" data-md rows="1" placeholder="' + esc(L("thr.ph")) + '">' + esc(draft) + "</textarea>" +
        '<div class="thr-acts">' + offered.map(function (i) { var a = actions[i]; return '<button type="button" class="thr-btn" data-act="' + esc(a.intent) + '" data-i="' + i + '">' + esc(a.label) + "</button>" }).join("") + (cfg.close ? '<button type="button" class="thr-btn thr-cancel" data-close>' + L("thr.cancel") + '</button>' : "") + "</div></div></div>"
    }

    function editingIn(root, t) { var id = root.__thr && root.__thr.editing; return id && t.entries.filter(function (x) { return x.id === id })[0] }
    function press(root, anchor, i) {
      var t = thread(anchor), box = root.querySelector("textarea.thr-in"), text = (box ? box.value : t.draft || "").trim(), a = actions[i]
      if (!text || !a) return
      var e = editingIn(root, t) || (cfg.oneEntry && t.entries[0]) || null
      if (cfg.oneEntry) { t.open = false; delete t.parked }
      // an entry being edited in this mount is rewritten in place, its id kept: the send carries the new words once;
      // the answers it had answered the old words, so they are cleared with them
      if (e) {
        dropEdit(anchor, e.id)
        if (!cfg.oneEntry || e.text !== text) answersOf(anchor, e).forEach(function (x) { if (t.cleared.indexOf(x.id) < 0) t.cleared.push(x.id) })
        if (cfg.oneEntry) delete st().taken[draftKey(anchor)]
        e.text = text; e.intent = a.intent; e.action = i; e.edited = new Date().toISOString()
      } else {
        e = { id: "e" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text: text, intent: a.intent, action: i, at: new Date().toISOString() }; t.entries.push(e)
        // the same words already left as this thread's draft: the entry is that comment, not a second one
        var s0 = st()
        if (cfg.draftsLeave && s0.taken[draftKey(anchor)] != null && s0.taken[draftKey(anchor)].trim() === text) s0.taken[keyOf(anchor, e)] = text
        // the draft is spent either way: what it carried is forgotten, so the same words typed later leave again
        delete s0.taken[draftKey(anchor)]
      }
      // an edit leaves the thread's own draft as it was; a new entry is what the draft was
      if (root.__thr && root.__thr.editing) { delete root.__thr.editing; delete root.__thr.editText } else t.draft = ""
      if (cfg.oneEntry) t.draft = ""
      cfg.save()
      draw(root, anchor)
      if (cfg.changed) cfg.changed(anchor, root)
      cfg.send({ key: keyOf(anchor, e), anchor: anchor, intent: a.intent, action: i, text: text })
    }

    // oneEntry's Ctrl+Enter sends the comment as it is filed: under the entry's own action when it has one, as a
    // plain draft (draftsLeave) when it has none, and not at all while the box holds the words already sent
    function sendAsFiled(root, anchor, text) {
      var t = thread(anchor), e = t.entries[0], w = (text || "").trim()
      if (!w || (e && w === e.text.trim())) return
      var offered = cfg.actionsFor ? cfg.actionsFor(anchor) : actions.map(function (_, i) { return i })
      if (e && offered.indexOf(e.action) >= 0) { press(root, anchor, e.action); return }
      // a draft that cannot leave as a draft (no draftsLeave) is sent by pressing the first action, as Ctrl+Enter does
      if (!cfg.draftsLeave) { if (offered.length) press(root, anchor, offered[0]); return }
      cfg.send({ key: draftKey(anchor), anchor: anchor, intent: e ? e.intent : "", action: -1, text: w })
    }
    function close(root, anchor) {
      var t = thread(anchor), box = root.querySelector("textarea.thr-in"), text = box ? box.value : t.draft || ""
      // closing an edit leaves the sent entry as it was sent; the edited words are parked as the draft
      var ed = editingIn(root, t)
      if (ed) dropEdit(anchor, ed.id)
      if (root.__thr) { delete root.__thr.editing; delete root.__thr.editText }
      // closing an edit cancels it: the entry stays as sent and the thread's own draft is untouched (its words are
      // never parked as the draft, which under draftsLeave would send them as a new comment)
      if (ed) text = t.draft || ""
      if (cfg.oneEntry) {
        var one = t.entries[0]
        t.open = false
        // the entry's own words, or nothing: nothing to keep; other words are parked, and leave with nothing
        if (!text.trim() || (one && text.trim() === one.text.trim())) { t.draft = ""; delete t.parked; delete st().taken[draftKey(anchor)] }
        else { t.draft = text; t.parked = true }
        if (!one && !text.trim()) delete st().threads[anchor]
        cfg.save()
        cfg.close(anchor, text.trim() ? text : "", root)
        return
      }
      if (!text.trim()) delete st().taken[draftKey(anchor)]
      if (!text.trim() && !t.entries.length && !Object.keys(t.meta || {}).length) delete st().threads[anchor]
      else t.draft = text
      cfg.save()
      cfg.close(anchor, text.trim() ? text : "", root)
    }

    function draw(root, anchor) {
      var had = root.querySelector && root.querySelector("textarea.thr-in") === (root.ownerDocument || document).activeElement
      // a microphone still recording into the box this redraw is about to replace would stay open into a detached box: it is stopped first
      var dw = root.ownerDocument && root.ownerDocument.defaultView, dict = dw && dw.NB && dw.NB.dictate
      if (dict && dict.cancel) dict.cancel(root)
      root.innerHTML = html(anchor, root.__thr && root.__thr.editing, root.__thr && root.__thr.editText)
      var box = root.querySelector("textarea.thr-in")
      if (box && root.ownerDocument && root.ownerDocument.defaultView && root.ownerDocument.defaultView.NB) root.ownerDocument.defaultView.NB.fit(box)
      // the microphone (shared/dictate.js, a served board only): the same module as the drawer's chat, on every reply box drawn
      if (box && root.ownerDocument && root.ownerDocument.defaultView && root.ownerDocument.defaultView.NB && root.ownerDocument.defaultView.NB.dictate) root.ownerDocument.defaultView.NB.dictate.mount(box)
      if (had && box) box.focus()
    }

    function mount(root, anchor) {
      draw(root, anchor)
      if (root.__thr) { root.__thr.anchor = anchor; return }
      // keep: words that arrive for a box that is gone (a dictation finishing after a redraw) join the thread's draft, as typed words would
      root.__thr = { anchor: anchor, keep: function (text) { var t = thread(root.__thr.anchor); t.draft = ((t.draft || "").replace(/\s+$/, "") + " " + text).trim(); cfg.save() } }
      root.addEventListener("click", function (ev) {
        var a = root.__thr.anchor, b = ev.target.closest && ev.target.closest("[data-act]"), c = ev.target.closest && ev.target.closest("[data-clear]")
        if (b) { ev.stopPropagation(); press(root, a, Number(b.dataset.i)); return }
        var x = ev.target.closest && ev.target.closest("[data-close]")
        if (x && cfg.close) { ev.stopPropagation(); close(root, a); return }
        var ed = ev.target.closest && ev.target.closest("[data-edit]")
        if (ed && cfg.editable) { ev.stopPropagation(); edit(root, a, ed.dataset.edit); return }
        if (c) {
          ev.stopPropagation()
          var t = thread(a), e = t.entries.filter(function (x) { return x.id === c.dataset.clear })[0]
          if (!e) return
          answersOf(a, e).forEach(function (x) { if (t.cleared.indexOf(x.id) < 0) t.cleared.push(x.id) })
          t.entries = t.entries.filter(function (x) { return x !== e })
          delete st().taken[keyOf(a, e)]
          cfg.save(); draw(root, a)
          if (cfg.changed) cfg.changed(a, root)
        }
      })
      root.addEventListener("input", function (ev) {
        if (!ev.target.classList || !ev.target.classList.contains("thr-in")) return
        // the words of an edit stay with the mount until pressed: they are never the thread's draft, so they never
        // leave with Send as one (draftsLeave); they are kept apart in localStorage, so reopening the edit after a reload gives them back
        if (root.__thr.editing) { root.__thr.editText = ev.target.value; var ee = editingIn(root, thread(root.__thr.anchor)); if (ee) keepEdit(root.__thr.anchor, ee, ev.target.value); var w0 = root.ownerDocument && root.ownerDocument.defaultView; if (w0 && w0.NB) w0.NB.fit(ev.target); return }
        var t = thread(root.__thr.anchor), was = !!(t.draft || "").trim()
        t.draft = ev.target.value
        if (cfg.oneEntry) delete t.parked
        // an emptied box forgets what its draft carried: the same words typed again later are a new comment
        if (!t.draft.trim()) delete st().taken[draftKey(root.__thr.anchor)]
        cfg.save()
        var win = root.ownerDocument && root.ownerDocument.defaultView
        if (win && win.NB) win.NB.fit(ev.target)
        // the draft chip comes and goes with the text, without redrawing under the caret
        if (was !== !!t.draft.trim()) {
          // on a closable box the chip sits in the header row beside its ×, as a redraw puts it
          var d = root.querySelector(".thr-draft"), old = d && d.querySelector(".chip"), host = d && (d.querySelector(".thr-dh") || d)
          if (old) old.remove(); else if (host) host.insertAdjacentHTML("afterbegin", chip("draft"))
        }
      })
      root.addEventListener("keydown", function (ev) {
        if (ev.key === "Escape" && cfg.close && ev.target.classList && ev.target.classList.contains("thr-in")) { ev.preventDefault(); ev.stopPropagation(); close(root, root.__thr.anchor); return }
        // Ctrl+Shift+Enter is the page's: Send, or copy my answers when no session listens (#282)
        if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey) && !ev.shiftKey && ev.target.classList && ev.target.classList.contains("thr-in")) {
          ev.preventDefault(); ev.stopPropagation()
          if (cfg.oneEntry) { sendAsFiled(root, root.__thr.anchor, ev.target.value); return }
          var offered = cfg.actionsFor ? cfg.actionsFor(root.__thr.anchor) : actions.map(function (_, i) { return i })
          // an edit keeps the entry's own action when it is still offered: Ctrl+Enter never moves it under another heading
          var ed = editingIn(root, thread(root.__thr.anchor))
          press(root, root.__thr.anchor, ed && offered.indexOf(ed.action) >= 0 ? ed.action : offered[0])
        }
        // captured, not bubbled: the live markdown box (mdlive.js) hands the page's keys to the textarea behind it as a copy
        // that does not bubble, so a listener on the mount hears it only on the way down
      }, true)
    }

    // a draft counts as written under draftsLeave; with oneEntry, not while parked or holding the entry's own words
    function leaves(t) {
      var d = t.draft || ""
      if (!d.trim() || !(cfg.draftsLeave || (cfg.leavesOnceEntered && t.entries.length))) return false
      if (cfg.oneEntry && (t.parked || (t.entries[0] && d.trim() === t.entries[0].text.trim()))) return false
      return true
    }
    // the brainstormItems contract: what a send would carry now, and marking what it carried
    function items() {
      var s = st(), out = []
      Object.keys(s.threads).forEach(function (anchor) {
        s.threads[anchor].entries.forEach(function (e) { var k = keyOf(anchor, e); if (s.taken[k] !== e.text) out.push({ key: k, text: e.text }) })
        var d = s.threads[anchor].draft || ""
        if (leaves(s.threads[anchor]) && s.taken[draftKey(anchor)] !== d) out.push({ key: draftKey(anchor), text: d })
      })
      return out
    }
    // an entry that already reached the session another way (a note from before threads) is marked carried
    function markSent(anchor, entryId) { var s = st(), t = s.threads[anchor], e = t && t.entries.filter(function (x) { return x.id === entryId })[0]; if (e) s.taken[keyOf(anchor, e)] = e.text }
    function take(list) {
      var s = st()
      ;(list || []).forEach(function (i) {
        if (i.key.indexOf("t:") !== 0) return
        s.taken[i.key] = i.text
        // oneEntry: a draft a send took is the anchor's comment now, unless it changed after the send
        var m = cfg.oneEntry && /^t:(.*):draft$/.exec(i.key), t = m && s.threads[m[1]]
        if (!t || t.draft !== i.text) return
        var e = t.entries[0]
        if (e) { if (e.text !== i.text) answersOf(m[1], e).forEach(function (x) { if (t.cleared.indexOf(x.id) < 0) t.cleared.push(x.id) }); e.text = i.text; e.edited = new Date().toISOString() }
        else { e = { id: "e" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text: i.text, intent: "", action: -1, at: new Date().toISOString() }; t.entries.push(e) }
        s.taken[keyOf(m[1], e)] = i.text
        delete s.taken[i.key]
        t.draft = ""; t.open = false; delete t.parked
      })
      cfg.save()
    }

    // what the reader wrote that was not carried yet, under each action's heading
    function exportMd() {
      var s = st(), groups = actions.map(function () { return [] })
      Object.keys(s.threads).forEach(function (anchor) {
        s.threads[anchor].entries.forEach(function (e) {
          if (s.taken[keyOf(anchor, e)] === e.text || !groups[e.action]) return
          groups[e.action].push("- **" + cfg.label(anchor) + "**: " + e.text)
        })
      })
      var out = []
      groups.forEach(function (g, i) { if (g.length) out.push("## " + actions[i].heading, "", g.join("\n"), "") })
      if (cfg.draftsLeave) {
        var drafts = Object.keys(s.threads).filter(function (a) { return leaves(s.threads[a]) && s.taken[draftKey(a)] !== s.threads[a].draft }).map(function (a) { return "- **" + cfg.label(a) + "**: " + s.threads[a].draft.trim() })
        if (drafts.length) out.push("## " + cfg.draftsLeave, "", drafts.join("\n"), "")
      }
      return out.length ? out.join("\n").trim() + "\n" : ""
    }

    // put words in an anchor's box (a template prefilling a rewording), then redraw its mounts
    function setDraft(anchor, text) { thread(anchor).draft = text; cfg.save() }
    // a sent entry back in this mount's box: its words become the draft, and the next action pressed here rewrites it
    function edit(root, anchor, entryId) {
      var t = thread(anchor), e = t.entries.filter(function (x) { return x.id === entryId })[0]
      if (!e || !root) return false
      if (!root.__thr) mount(root, anchor)
      var kept = storedEdit(anchor, e)
      root.__thr.editing = e.id; root.__thr.editText = kept != null ? kept : e.text
      draw(root, anchor)
      var bx = root.querySelector("textarea.thr-in"); if (bx) bx.focus()
      if (cfg.changed) cfg.changed(anchor, root)
      return true
    }
    // oneEntry: the box opens again, on a parked draft when there is one, else on the entry's words
    function open(anchor) {
      var t = thread(anchor), e = t.entries[0]
      if (!t.parked || !(t.draft || "").trim()) t.draft = e ? e.text : t.draft || ""
      delete t.parked
      if (e) t.open = true
      cfg.save()
    }
    function remove(anchor) {
      var s = st(), t = s.threads[anchor]
      if (!t) return
      t.entries.forEach(function (e) { delete s.taken[keyOf(anchor, e)] })
      delete s.taken[draftKey(anchor)]
      delete s.threads[anchor]
      cfg.save()
    }
    return { open: open, remove: remove, setDraft: setDraft, html: html, mount: mount, items: items, take: take, markSent: markSent, exportMd: exportMd, thread: thread, answersOf: answersOf, meta: meta, edit: edit, esc: esc }
  }

  // the live backup (pm#40 c): a served board keeps a second copy of the reader's state on its server
  // (Live.ts sets these hooks); a template hands every save here, and reset empties the server's copy too,
  // or the next load would put the cleared answers back from it
  function backup(json) { if (typeof root.brainstormOnSave === "function") try { root.brainstormOnSave(json) } catch (e) {} }
  function backupReset() { if (typeof root.brainstormOnReset === "function") try { root.brainstormOnReset() } catch (e) {} }

  var api = { create: create, backup: backup, backupReset: backupReset }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else { root.NB = root.NB || {}; root.NB.threads = api }
})(typeof window !== "undefined" ? window : this);
