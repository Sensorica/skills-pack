// shared/dialog.js: the dialogs every niceboard uses in place of the browser's alert(), confirm() and prompt(), inlined by
// the compiler through render/ErrorBanner.ts's ERRS_HTML, ahead of the template's own scripts, as window.NB.dialog.
//
// A native dialog freezes the page and the browser-extension automation that drives it, and ignores the board's theme.
// These are plain elements: promise-based, so the caller keeps running and decides what to do when the reader answers.
//
//   NB.dialog.confirm({ message, title?, confirmLabel?, cancelLabel?, danger? })  Promise<boolean>   true on Confirm or Enter
//   NB.dialog.alert({ message, title?, okLabel? })                                Promise<void>      settles on OK, Enter or Escape
//
// Keyboard: Tab and Shift+Tab stay inside the dialog, Escape cancels, Enter confirms (unless the Cancel button has the focus,
// where Enter presses it), a click on the backdrop cancels, and the focus goes back to the element that had it when the dialog
// opened. ARIA: role="alertdialog" for confirm, "dialog" for alert, aria-modal, labelled by its title, described by its message.
// Calls made while a dialog is open wait their turn, so two clicks never stack two dialogs.
;(function (root) {
  "use strict"
  var NB = root.NB = root.NB || {}
  if (NB.dialog && NB.dialog.installed) return // inlined once per page; a second run changes nothing
  var doc = root.document
  var queue = [], open = false, seq = 0

  function el(tag, cls, text) { var e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }

  function show(kind, o) {
    return new Promise(function (resolve) {
      var id = "nbdlg" + (++seq), isConfirm = kind === "confirm"
      var trigger = doc.activeElement
      var back = el("div", "nbdlg-back")
      var box = el("div", "nbdlg" + (o.danger ? " danger" : ""))
      box.setAttribute("role", isConfirm ? "alertdialog" : "dialog")
      box.setAttribute("aria-modal", "true")
      box.setAttribute("aria-labelledby", id + "t")
      box.setAttribute("aria-describedby", id + "m")
      var title = el("h2", "nbdlg-title", o.title || (isConfirm ? "Please confirm" : "Notice")); title.id = id + "t"
      var msg = el("p", "nbdlg-msg", String(o.message == null ? "" : o.message)); msg.id = id + "m"
      var row = el("div", "nbdlg-row")
      var cancel = isConfirm ? el("button", "nbdlg-btn", o.cancelLabel || "Cancel") : null
      var ok = el("button", "nbdlg-btn nbdlg-ok", isConfirm ? (o.confirmLabel || "Confirm") : (o.okLabel || "OK"))
      ok.type = "button"; if (cancel) { cancel.type = "button"; row.appendChild(cancel) }
      row.appendChild(ok)
      box.appendChild(title); box.appendChild(msg); box.appendChild(row); back.appendChild(box)
      doc.body.appendChild(back)

      function close(result) {
        doc.removeEventListener("keydown", onKey, true)
        if (back.parentNode) back.parentNode.removeChild(back)
        try { if (trigger && trigger.focus && doc.contains(trigger)) trigger.focus() } catch (e) {}
        resolve(result)
      }
      // the dialog owns the keyboard while it is open: capture phase, so a board's own shortcuts never see these keys
      function onKey(e) {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(isConfirm ? false : undefined); return }
        if (e.key === "Enter" && !e.isComposing) {
          if (e.target === cancel) return // Enter on Cancel presses Cancel (its click handler)
          e.preventDefault(); e.stopPropagation(); close(isConfirm ? true : undefined); return
        }
        if (e.key === "Tab") {
          var f = [cancel, ok].filter(Boolean), i = f.indexOf(doc.activeElement)
          e.preventDefault()
          f[i < 0 ? 0 : (i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus()
        }
      }
      ok.addEventListener("click", function () { close(isConfirm ? true : undefined) })
      if (cancel) cancel.addEventListener("click", function () { close(false) })
      back.addEventListener("mousedown", function (e) { if (e.target === back) close(isConfirm ? false : undefined) })
      doc.addEventListener("keydown", onKey, true)
      ok.focus()
    })
  }

  function next() {
    if (open || !queue.length) return
    var q = queue.shift(); open = true
    show(q.kind, q.o).then(function (r) { open = false; q.resolve(r); next() })
  }
  function enqueue(kind, o) {
    return new Promise(function (resolve) { queue.push({ kind: kind, o: typeof o === "string" ? { message: o } : (o || {}), resolve: resolve }); next() })
  }

  NB.dialog = {
    installed: true,
    confirm: function (o) { return enqueue("confirm", o) },
    alert: function (o) { return enqueue("alert", o) },
  }
})(typeof window !== "undefined" ? window : this);
