// Drafts: what a reader is typing in a box Niceboard draws, kept in localStorage on every change, so a reload, a crash or a
// rebuild never loses it. The board's own boxes (cards, stickies, pins, threads, the closing comment) already live in
// the board state, saved on every keystroke; this is for the boxes that sit outside it, the live drawer's chat and its ask cards.
//
//   NB.drafts(board, { ephemeral })   a store for one board: every key is "<board>:<field>", so two boards or two fields never
//                                     share a draft. With ephemeral set it reads nothing and writes nothing.
//     read(field)                     the stored text, or null
//     write(field, text)              keeps the text; an emptied (blank) text drops the key instead
//     readJson(field)                 the stored value parsed, or null when absent or unreadable
//     writeJson(field, value, empty)  keeps the value as JSON, or drops the key when empty is true
//     drop(field)                     forgets the draft: called on a successful send, and only then
//     bind(el, field, onRestore)      gives a box its stored draft when it is empty (then calls onRestore(text)), and keeps every
//                                     input from then on
//
// Every storage access is guarded: a private window, blocked storage or a full quota leaves the box working, unsaved.
;(function (root) {
  "use strict"
  function drafts(board, opts) {
    var off = !!(opts && opts.ephemeral), prefix = String(board || "board") + ":"
    function store() { try { return root.localStorage || null } catch (e) { return null } }
    function key(field) { return prefix + field }
    function read(field) {
      if (off) return null
      try { var v = store().getItem(key(field)); return v == null ? null : String(v) } catch (e) { return null }
    }
    function drop(field) {
      if (off) return
      try { store().removeItem(key(field)) } catch (e) {}
    }
    function write(field, text) {
      if (off) return false
      var t = text == null ? "" : String(text)
      if (!t.trim()) { drop(field); return true }
      try { store().setItem(key(field), t); return true } catch (e) { return false }
    }
    function readJson(field) {
      var v = read(field)
      if (v == null) return null
      try { return JSON.parse(v) } catch (e) { return null }
    }
    function writeJson(field, value, empty) {
      if (off) return false
      if (empty) { drop(field); return true }
      try { store().setItem(key(field), JSON.stringify(value)); return true } catch (e) { return false }
    }
    function bind(el, field, onRestore) {
      var v = read(field)
      if (v != null && !el.value) { el.value = v; if (onRestore) onRestore(v) }
      el.addEventListener("input", function () { write(field, el.value) })
    }
    return { key: key, read: read, write: write, readJson: readJson, writeJson: writeJson, drop: drop, bind: bind }
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { drafts: drafts }
  if (root) { root.NB = root.NB || {}; if (!root.NB.drafts) root.NB.drafts = drafts }
})(typeof window !== "undefined" ? window : this);
