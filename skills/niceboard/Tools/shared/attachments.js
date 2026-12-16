/* nb-attachments */
// Attachments: paste or drop an image or file into any text box, see it as a thumbnail under the box, copy the image
// back out with one click, remove it, and keep it across a reload. One implementation: the board's reply box and the live
// drawer's chat both mount on it, and `Tools/attach.ts` is its server half.
//
//   NB.attachments.mount(textarea, opts)   gives a text box its attachments; returns the handle below
//     opts.live      the board file name when the page is served live, or a function returning it (read at each
//                    upload, because the live layer arrives after the page); falsy means a page opened from disk
//     opts.persist   { read(): items | null, write(items) }: where the attachments are kept across a reload
//     opts.row       the element the thumbnails are drawn in (default: made after the box)
//     opts.scope     the element that hears paste and drop (default: the box's parent)
//     opts.say(msg)  where a refusal is told (default: a line in the row)
//     opts.max       the most a file may weigh when kept in the page itself (default 1 MB)
//     opts.pick      { label, accept }: also a button that opens the file picker, drawn before the thumbnails
//     opts.prepare   file -> Promise<file>: run on each file before it is attached (NB.attachments.shrink, say)
//     handle: items(), add(files), remove(i), clear(), markers() (one marker line per live item, the form attach.ts reads),
//             lines() (markers, plus a note for a disk-only item), destroy()
//   NB.attachments.show(container, items, opts)   the same thumbnails with their copy buttons, read-only (the sent stub)
//   NB.attachments.upload(boardFile, file, name)  one file to POST /live/attach; resolves {file, marker, size, again}
//   NB.attachments.bind({paste, drop, dropClass, onFiles})   the one paste-and-drop wiring; returns an unbind function
//   NB.attachments.copyImage(src, type)  writes image/png to the clipboard; rejects where that is unavailable
//   NB.attachments.canCopy()             whether this browser can write an image to the clipboard
//   NB.attachments.shrink(file, opts)    an image redrawn on a canvas: metadata (EXIF, location) dropped, longest side
//                                        within opts.edge (default 1920), as WebP or JPEG (opts.quality, default .85);
//                                        a GIF, a non-image or a browser without canvas gets the file back unchanged
//   NB.attachments.busy()                how many files are still going up; a Send waits while it is above 0
//   NB.attachments.track(promise)        counts a promise in busy() until it settles (the drawer's upload uses it)
//   Pasted text:
//   NB.attachments.isLongText(t)         whether a paste is long: LONG_LINES (12) lines or LONG_CHARS (1500) characters
//   NB.attachments.textLabel(t)          "Pasted text · N lines" (translated on a French page)
//   NB.attachments.textExcerpt(t)        the first lines, for the card and its hover
//   NB.attachments.pasteText(file, t)    the text to POST /live/attach as a text attachment; resolves like upload()
//   NB.attachments.readText(src)         the whole text of a text attachment (a path or a data URL)
//   NB.attachments.insertInline(ta, t)   the text into a box at its caret, the way a plain paste would
//   bind({onText(text, event)})          a long text paste with no file; answer true to take it. Ctrl+Shift+V (Cmd+Shift+V)
//                                        pastes inline once, and a paste during an IME composition is never taken
//
// An item is { name, type, src, size, marker?, paste?, excerpt? }: `src` is `attachments/<file>` (live, with its `marker`) or a data URL (disk).
// Every storage and clipboard access is guarded: a private window, blocked storage or a refused clipboard leaves the box working.
;(function (root) {
  "use strict"
  var PATH = /^attachments\/[A-Za-z0-9._-]{1,200}$/
  var DATA = /^data:[a-z0-9.+-]{1,40}\/[a-z0-9.+-]{1,60};base64,[A-Za-z0-9+/=]*$/
  // the same shape as attach.ts's MARKER: a name never carries `<` (markerFor strips it), because the drawer draws markers through innerHTML
  var MARK = /^\[(image|file|text): [^\]\n<]{1,200}\]\(attachments\/[A-Za-z0-9._-]{1,200}\)$/
  var CSS = ".nb-att-row{display:flex;flex-wrap:wrap;gap:.5rem;margin:.5rem 0 0}.nb-att-row[hidden]{display:none}" +
    ".nb-att{display:flex;flex-direction:column;gap:.25rem;width:7.5rem;padding:.3rem;border:1px solid var(--line,#444);border-radius:8px;background:var(--panel,var(--bg,transparent));font:.78rem/1.3 system-ui,sans-serif}" +
    ".nb-att .nb-att-img{display:block;width:100%;height:5rem;object-fit:contain;border-radius:5px;background:#fff}" +
    ".nb-att .nb-att-file{display:grid;place-items:center;height:5rem;border-radius:5px;border:1px dashed var(--line,#444);color:var(--dim,#999);font-weight:700;text-transform:uppercase}" +
    ".nb-att .nb-att-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dim,#999)}" +
    ".nb-att .nb-att-bar{display:flex;gap:.25rem}.nb-att .nb-att-bar button,.nb-att .nb-att-bar a{flex:1;padding:.15rem .3rem;border:1px solid var(--line,#444);border-radius:999px;background:transparent;color:var(--ink,inherit);font:600 .72rem system-ui,sans-serif;text-align:center;text-decoration:none;cursor:pointer}" +
    ".nb-att .nb-att-bar .nb-att-x{flex:none;width:1.4rem;padding:.15rem 0;color:var(--dim,#999)}.nb-att .nb-att-bar button:hover,.nb-att .nb-att-bar a:hover{border-color:var(--accent,#c9a227);color:var(--accent,#c9a227)}" +
    ".nb-att-textcard .nb-att-excerpt{display:block;width:100%;height:5rem;padding:.3rem;overflow:hidden;border:1px dashed var(--line,#444);border-radius:5px;background:transparent;color:var(--dim,#999);font:.66rem/1.3 ui-monospace,monospace;text-align:left;white-space:pre;cursor:pointer}" +
    ".nb-att-textcard.nb-att-open{width:100%;flex-basis:100%}.nb-att-textcard .nb-att-full{max-height:16rem;margin:0;padding:.4rem;overflow:auto;border-radius:5px;background:var(--bg,transparent);border:1px solid var(--line,#444);color:var(--ink,inherit);font:.74rem/1.4 ui-monospace,monospace;white-space:pre-wrap;word-break:break-word}.nb-att-textcard .nb-att-full[hidden]{display:none}" +
    ".nb-att-pick{align-self:flex-start;justify-self:start;margin:.35rem 0 0;padding:.2rem .7rem;border:1px solid var(--line,#444);border-radius:999px;background:transparent;color:var(--ink,inherit);font:600 .78rem system-ui,sans-serif;cursor:pointer;min-height:28px}.nb-att-pick:hover{border-color:var(--accent,#c9a227);color:var(--accent,#c9a227)}.nb-att-pick-in{display:none}" +
    ".nb-att-note{flex-basis:100%;margin:0;font-size:.8rem;color:var(--dim,#999)}.nb-att-drop{outline:3px dashed var(--accent,#c9a227);outline-offset:-4px}"
  function css() {
    var d = root.document
    if (!d || d.getElementById("nb-att-css")) return
    var s = d.createElement("style"); s.id = "nb-att-css"; s.textContent = CSS
    ;(d.head || d.documentElement).appendChild(s)
  }
  function text(t) { return String(t == null ? "" : t) }
  function kindOf(it) { return it.paste || /^\[text: /.test(it.marker || "") ? "text" : /^image\//.test(it.type || "") ? "image" : "file" }

  // ── pasted text: a long paste is a file of its own, a card in the box and a chip in the conversation, not words in the
  // chat. Long means 12 lines or 1500 characters: twelve lines is about what the drawer's box shows before it scrolls, and
  // fifteen hundred characters a page of prose, so a quoted sentence, a command or a short snippet stays where it was pasted,
  // and anything that would push the conversation off the screen goes aside. A French keyboard types the same characters.
  var LONG_LINES = 12, LONG_CHARS = 1500
  function norm(t) { return text(t).replace(/\r\n?/g, "\n") }
  function lineCount(t) { t = norm(t).replace(/\s+$/, ""); return t ? t.split("\n").length : 0 }
  function isLongText(t) { t = norm(t); return lineCount(t) >= LONG_LINES || t.length >= LONG_CHARS }
  function french() { var d = root.document; return !!d && /^fr/i.test((d.body && d.body.getAttribute("data-lang")) || (d.documentElement && d.documentElement.lang) || "") }
  function textLabel(t) { var n = lineCount(t); return french() ? "Texte collé · " + n + (n === 1 ? " ligne" : " lignes") : "Pasted text · " + n + (n === 1 ? " line" : " lines") }
  function textExcerpt(t) {
    var all = norm(t).replace(/\s+$/, "").split("\n"), e = all.slice(0, 6).join("\n")
    if (e.length > 400) e = e.slice(0, 400)
    return e.length < norm(t).replace(/\s+$/, "").length ? e + "…" : e
  }
  function utf8(t) { try { return unescape(encodeURIComponent(t)) } catch (e) { return null } }
  function dataUrl(t) { var u = utf8(t); return u == null || !root.btoa ? null : "data:text/plain;base64," + root.btoa(u) }
  function fromData(src) {
    var m = /^data:text\/plain;base64,([A-Za-z0-9+/=]*)$/.exec(src || "")
    if (!m) return null
    try { return decodeURIComponent(escape(root.atob(m[1]))) } catch (e) { return null }
  }
  function readText(src) {
    var d = fromData(src)
    if (d != null) return Promise.resolve(d)
    return fetch(src).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.text() })
  }
  function pasteText(boardFile, t) {
    var blob = new root.Blob([t], { type: "text/plain;charset=utf-8" })
    return upload(boardFile, blob, "pasted-text.txt", { kind: "text", label: textLabel(t) })
  }
  function insertInline(ta, t) {
    var v = ta.value, s = ta.selectionStart, e = ta.selectionEnd
    if (typeof s !== "number" || typeof e !== "number") { s = e = v.length }
    ta.value = v.slice(0, s) + t + v.slice(e)
    try { ta.setSelectionRange(s + t.length, s + t.length) } catch (x) {}
    ta.dispatchEvent(new root.Event("input", { bubbles: true }))
  }
  function isEntry(el) {
    if (!el || !el.tagName) return false
    var n = el.tagName
    return n === "TEXTAREA" || (n === "INPUT" && /^(text|search|)$/.test(el.type || "")) || !!el.isContentEditable || !!(el.closest && el.closest("[contenteditable]"))
  }

  // ── the server half: one file to POST /live/attach (attach.ts). The literal below is the one Live.ts's base rewrite finds.
  function upload(boardFile, file, name, extra) {
    name = name || file.name || "pasted"
    // `extra` ({kind: "text", label}) makes the stored file a pasted text, named by its label in the message's marker
    var more = extra && extra.kind ? "&kind=" + encodeURIComponent(extra.kind) + (extra.label ? "&label=" + encodeURIComponent(extra.label) : "") : ""
    return fetch("/live/attach?f=" + encodeURIComponent(boardFile) + "&name=" + encodeURIComponent(name) + more, { method: "POST", headers: { "content-type": file.type || "application/octet-stream" }, body: file })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok || !j.ok) throw new Error(j && j.error || r.status); return j }) })
  }

  // ── work in flight: a Send that leaves while a file is still going up would leave without it, so every attach is
  // tracked, and whatever sends asks busy() first. track(p) counts p until it settles, after the caller's own handlers.
  var inflight = 0
  function track(p) { inflight++; var done = function () { inflight-- }; p.then(done, done); return p }
  function busy() { return inflight }

  // ── paste and drop: files only. A paste with no file is left alone, so text still pastes as text. On the capture phase,
  // because a live box (mdlive) takes the paste itself, and its own handler takes text only.
  function bind(o) {
    var paste = o.paste, drop = o.drop || o.paste, cls = o.dropClass || "nb-att-drop", off = []
    var inline = false, composing = false
    function on(el, ev, fn, cap) { el.addEventListener(ev, fn, cap); off.push(function () { el.removeEventListener(ev, fn, cap) }) }
    function hasFiles(e) { return !!(e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], "Files") >= 0) }
    if (paste) {
      // Ctrl+Shift+V (Cmd+Shift+V) is "paste as plain text" in the browser and here "paste inline": the next paste is not taken.
      // The key is read by its letter either case and by its code, so a French layout is the same.
      if (o.onText) {
        on(paste, "keydown", function (e) {
          if ((e.ctrlKey || e.metaKey) && e.shiftKey && (String(e.key || "").toLowerCase() === "v" || e.code === "KeyV")) { inline = true; root.setTimeout(function () { inline = false }, 800) }
        }, true)
        on(paste, "compositionstart", function () { composing = true }, true)
        on(paste, "compositionend", function () { composing = false }, true)
        on(paste, "focusout", function () { composing = false }, true)
      }
      on(paste, "paste", function (e) {
        var cd = e.clipboardData, fs = cd && cd.files
        if (fs && fs.length) {
          e.preventDefault(); e.stopPropagation()
          o.onFiles(Array.prototype.slice.call(fs))
          return
        }
        // text with no file: a long one goes aside when the caller takes it; a short one, and every paste with the inline
        // key or in the middle of an IME composition, lands in the box as before
        if (!o.onText || !cd || typeof cd.getData !== "function") return
        var was = inline; inline = false
        if (was || composing || !isEntry(e.target)) return
        var t = cd.getData("text/plain")
        if (!isLongText(t)) return
        if (o.onText(norm(t), e)) { e.preventDefault(); e.stopPropagation() }
      }, true)
    }
    if (drop) {
      on(drop, "dragover", function (e) { if (hasFiles(e)) { e.preventDefault(); drop.classList.add(cls) } })
      on(drop, "dragleave", function (e) { if (!drop.contains(e.relatedTarget)) drop.classList.remove(cls) })
      on(drop, "drop", function (e) {
        drop.classList.remove(cls)
        var fs = e.dataTransfer && e.dataTransfer.files; if (!fs || !fs.length) return
        e.preventDefault()
        o.onFiles(Array.prototype.slice.call(fs))
      })
    }
    return function () { off.forEach(function (f) { f() }) }
  }

  // ── the clipboard: an image goes out as image/png, whatever it was pasted as
  function canCopy() {
    var n = root.navigator
    return !!(n && n.clipboard && typeof n.clipboard.write === "function" && typeof root.ClipboardItem === "function")
  }
  // `src` is a URL, or a Blob, or a promise of one (the figure export hands the PNG it is still drawing)
  function toPng(src) {
    var got = typeof src === "string" ? fetch(src).then(function (r) { return r.blob() }) : Promise.resolve(src)
    return got.then(function (b) {
      if (b.type === "image/png") return b
      return new Promise(function (ok, no) {
        var url = root.URL.createObjectURL(b), img = new root.Image()
        img.onload = function () {
          try {
            var c = root.document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight
            c.getContext("2d").drawImage(img, 0, 0)
            c.toBlob(function (p) { root.URL.revokeObjectURL(url); p ? ok(p) : no(new Error("not convertible to png")) }, "image/png")
          } catch (e) { no(e) }
        }
        img.onerror = function () { root.URL.revokeObjectURL(url); no(new Error("not an image the browser can read")) }
        img.src = url
      })
    })
  }
  function copyImage(src) {
    if (!canCopy()) return Promise.reject(new Error("this browser cannot write an image to the clipboard"))
    // the promise goes inside the ClipboardItem, so the write starts inside the click, which Safari requires
    return root.navigator.clipboard.write([new root.ClipboardItem({ "image/png": toPng(src) })])
  }

  // ── a screenshot made small and clean before it is kept: redrawn on a canvas, which drops EXIF, location and every
  // other metadata chunk, and shrunk so a page opened from disk can keep it in its stored state
  function shrink(file, so) {
    so = so || {}
    var edge = so.edge || 1920, q = so.quality || 0.85, d = root.document
    if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type || "") || typeof root.createImageBitmap !== "function" || !d) return Promise.resolve(file)
    return root.createImageBitmap(file).then(function (bm) {
      var k = Math.min(1, edge / Math.max(bm.width, bm.height)), c = d.createElement("canvas")
      c.width = Math.max(1, Math.round(bm.width * k)); c.height = Math.max(1, Math.round(bm.height * k))
      c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height)
      if (bm.close) bm.close()
      function enc(type) { return new Promise(function (ok) { c.toBlob(function (b) { ok(b) }, type, q) }) }
      return enc("image/webp").then(function (b) { return b && b.type === "image/webp" ? b : enc("image/jpeg") }).then(function (b) {
        if (!b) return file
        var ext = b.type === "image/webp" ? "webp" : "jpg", base = String(file.name || "pasted").replace(/\.[A-Za-z0-9]{1,5}$/, "")
        try { return new root.File([b], base + "." + ext, { type: b.type }) } catch (e) { b.name = base + "." + ext; return b }
      })
    }, function () { return file })
  }

  // ── the thumbnails: an image with its copy button (a download link where the clipboard cannot take it) and, when the
  // box can change, a remove ×; any other file as a tile that downloads
  // a pasted text: a card with its first lines (the whole excerpt on hover), a view button that opens the whole text under
  // it, and the remove ×; the text is read only when it is opened, from its file or its data URL, and drawn as text
  function textTile(it, i, o) {
    var d = root.document, el = d.createElement("div"); el.className = "nb-att nb-att-textcard"; el.dataset.i = String(i)
    var fr = french(), full = d.createElement("pre"), loaded = typeof it.text === "string" ? it.text : null
    var ex = d.createElement("button"); ex.type = "button"; ex.className = "nb-att-excerpt"; ex.textContent = it.excerpt || "TXT"; ex.title = it.excerpt || it.name; el.appendChild(ex)
    var nm = d.createElement("div"); nm.className = "nb-att-name"; nm.textContent = it.name; nm.title = it.name; el.appendChild(nm)
    var bar = d.createElement("div"); bar.className = "nb-att-bar"
    var view = d.createElement("button"); view.type = "button"; view.className = "nb-att-view"; view.setAttribute("aria-expanded", "false"); view.textContent = fr ? "voir" : "view"
    full.className = "nb-att-full"; full.hidden = true; full.tabIndex = 0
    function toggle() {
      if (!full.hidden) { full.hidden = true; el.classList.remove("nb-att-open"); view.setAttribute("aria-expanded", "false"); view.textContent = fr ? "voir" : "view"; return }
      full.hidden = false; el.classList.add("nb-att-open"); view.setAttribute("aria-expanded", "true"); view.textContent = fr ? "masquer" : "hide"
      if (loaded != null) { full.textContent = loaded; return }
      full.textContent = "…"
      readText(it.src).then(function (t) { loaded = t; full.textContent = t }, function (e) { full.textContent = (fr ? "(texte illisible : " : "(could not read the text: ") + text(e && e.message) + ")" })
    }
    view.addEventListener("click", toggle); ex.addEventListener("click", toggle)
    bar.appendChild(view)
    if (o.onRemove) {
      var x = d.createElement("button"); x.type = "button"; x.className = "nb-att-x"; x.title = fr ? "retirer" : "remove"; x.setAttribute("aria-label", (fr ? "retirer " : "remove ") + it.name); x.textContent = "×"
      x.addEventListener("click", function () { o.onRemove(i) })
      bar.appendChild(x)
    }
    el.appendChild(bar); el.appendChild(full)
    return el
  }
  function tile(it, i, o) {
    if (kindOf(it) === "text") return textTile(it, i, o)
    var d = root.document, el = d.createElement("div"); el.className = "nb-att"; el.dataset.i = String(i)
    if (kindOf(it) === "image") {
      var img = d.createElement("img"); img.className = "nb-att-img"; img.alt = text(it.name); img.src = it.src; el.appendChild(img)
    } else {
      var f = d.createElement("div"); f.className = "nb-att-file"; f.textContent = (text(it.name).split(".").pop() || "file").slice(0, 5); el.appendChild(f)
    }
    var nm = d.createElement("div"); nm.className = "nb-att-name"; nm.textContent = it.name; nm.title = it.name; el.appendChild(nm)
    var bar = d.createElement("div"); bar.className = "nb-att-bar"
    function download(why) {
      var a = d.createElement("a"); a.className = "nb-att-dl"; a.href = it.src; a.download = it.name; a.textContent = "download"
      if (why) a.title = why
      return a
    }
    if (kindOf(it) === "image" && canCopy()) {
      var b = d.createElement("button"); b.type = "button"; b.className = "nb-att-copy"; b.textContent = "copy image"
      b.addEventListener("click", function () {
        copyImage(it.src).then(function () { b.textContent = "copied"; root.setTimeout(function () { b.textContent = "copy image" }, 1500) }, function (e) {
          // a refused write becomes the download link, so the image is never stuck
          var a = download(text(e && e.message)); bar.replaceChild(a, b)
          if (o.say) o.say("copy image refused (" + text(e && e.message) + "): use download")
        })
      })
      bar.appendChild(b)
    } else bar.appendChild(download(kindOf(it) === "image" ? "this browser cannot write an image to the clipboard" : ""))
    if (o.onRemove) {
      var x = d.createElement("button"); x.type = "button"; x.className = "nb-att-x"; x.title = "remove"; x.setAttribute("aria-label", "remove " + it.name); x.textContent = "×"
      x.addEventListener("click", function () { o.onRemove(i) })
      bar.appendChild(x)
    }
    el.appendChild(bar)
    return el
  }
  function good(it) {
    return !!it && typeof it.name === "string" && it.name.length > 0 && it.name.length <= 300 && typeof it.src === "string" && (PATH.test(it.src) || DATA.test(it.src)) &&
      (it.marker == null || (typeof it.marker === "string" && MARK.test(it.marker))) &&
      (it.excerpt == null || (typeof it.excerpt === "string" && it.excerpt.length <= 600))
  }
  function show(container, items, o) {
    css(); o = o || {}
    container.innerHTML = ""; container.classList.add("nb-att-row")
    // a tile carries its place in the list it was drawn from, so a remove always names the item the tile shows
    var ok = (items || []).map(function (it, i) { return { it: it, i: i } }).filter(function (x) { return good(x.it) })
    container.hidden = !ok.length && !o.note
    ok.forEach(function (x) { container.appendChild(tile(x.it, x.i, o)) })
    if (o.note) { var p = root.document.createElement("p"); p.className = "nb-att-note"; p.setAttribute("role", "status"); p.textContent = o.note; container.appendChild(p) }
  }

  // ── a text box with attachments
  function mount(ta, o) {
    css(); o = o || {}
    var d = root.document, items = [], note = "", max = o.max || 1048576, total = 2 * max
    var row = o.row
    if (!row) { row = d.createElement("div"); (ta.parentNode || d.body).insertBefore(row, ta.nextSibling) }
    var scope = o.scope || ta.parentNode
    function live() { return typeof o.live === "function" ? o.live() : o.live }
    // false when the place that keeps the items refused them (a full storage); true otherwise
    function persist() {
      if (!o.persist) return true
      try { return o.persist.write(items.map(function (it) { var r = { name: it.name, type: it.type, src: it.src, size: it.size }; if (it.marker) r.marker = it.marker; if (it.paste) { r.paste = true; if (it.excerpt) r.excerpt = it.excerpt } return r })) !== false } catch (e) { return false }
    }
    function draw() { show(row, items, { onRemove: remove, note: note, say: say }) }
    function say(m) { if (o.say) o.say(m); else { note = m; draw() } }
    function change() { persist(); draw() }
    function remove(i) { items.splice(i, 1); note = ""; change() }
    // an item that cannot be kept is not attached: the thumbnail would promise what a reload does not give back
    function push(it) {
      if (!good(it)) { say("not attached: " + text(it && it.name) + " (not a file this box can keep)"); return }
      if (it.marker && items.some(function (q) { return q.marker === it.marker })) return
      var prev = items
      items = items.concat([it]); note = ""
      if (!persist()) { items = prev; persist(); say("not attached: " + it.name + " is too big to keep in this browser (its storage is full)"); return }
      draw()
    }
    function one(file) { return track(o.prepare ? Promise.resolve(o.prepare(file)).then(function (f) { return attach(f || file) }, function () { return attach(file) }) : attach(file)) }
    function attach(file) {
      var name = file.name || "pasted", type = file.type || "application/octet-stream", at = live()
      if (at) {
        return upload(at, file, name).then(function (j) { push({ name: name, type: type, src: "attachments/" + j.file, size: j.size, marker: j.marker }) },
          function (e) { say("not attached: " + name + " (" + e.message + ")") })
      }
      // a page opened from disk has no server: the file is kept in the board's own stored state, as a data URL
      var held = items.reduce(function (n, q) { return n + (q.size || 0) }, 0)
      if (file.size > max || held + file.size > total) {
        say("not attached: " + name + " is " + (file.size < 1048576 ? Math.round(file.size / 1024) + " KB" : (file.size / 1048576).toFixed(1) + " MB") + ", too big to keep in a page opened from disk (limit " + Math.round(max / 1024) + " KB each, " + Math.round(total / 1024) + " KB in all): serve the board live to attach it, or shrink the image")
        return Promise.resolve()
      }
      return new Promise(function (ok) {
        var r = new root.FileReader()
        r.onload = function () { if (DATA.test(String(r.result))) push({ name: name, type: type, src: String(r.result), size: file.size }); else say("not attached: " + name + " (unreadable)"); ok() }
        r.onerror = function () { say("not attached: " + name + " (unreadable)"); ok() }
        r.readAsDataURL(file)
      })
    }
    function add(files) { return Promise.all(Array.prototype.slice.call(files || []).map(one)) }
    // a long text pasted into this box: a file of its own, a card under the box, the box left as it was. A page served live
    // keeps it beside the board; one opened from disk keeps it in the page, and when that is too big the text is pasted
    // inline instead of refused. A failed upload puts the text into the box, so a paste is never lost.
    function inBox(el) { return el === ta || !!(ta.__mdlive && ta.__mdlive.box && ta.__mdlive.box.contains(el)) }
    function pasteLong(t, e) {
      if (!inBox(e.target)) return false
      var at = live(), label = textLabel(t), excerpt = textExcerpt(t)
      if (at) {
        track(pasteText(at, t).then(function (j) { push({ name: label, type: "text/plain", src: "attachments/" + j.file, size: j.size, marker: j.marker, paste: true, excerpt: excerpt, text: t }) },
          function (err) { insertInline(ta, t); say("pasted as text: the attachment failed (" + text(err && err.message) + ")") }))
        return true
      }
      var u = utf8(t), held = items.reduce(function (n, q) { return n + (q.size || 0) }, 0), src = dataUrl(t)
      if (u == null || !src || u.length > max || held + u.length > total) return false
      push({ name: label, type: "text/plain", src: src, size: u.length, paste: true, excerpt: excerpt })
      return true
    }
    // what was kept comes back after a reload, each item checked on the way in
    if (o.persist) { try { var was = o.persist.read(); if (Array.isArray(was)) items = was.filter(good).slice(0, 50) } catch (e) {} }
    var pickBtn = null, pickIn = null
    if (o.pick) {
      pickBtn = d.createElement("button"); pickBtn.type = "button"; pickBtn.className = "nb-att-pick"; pickBtn.textContent = o.pick.label || "Attach a file"
      pickBtn.title = "or paste or drop it into the box"
      pickIn = d.createElement("input"); pickIn.type = "file"; pickIn.multiple = true; pickIn.className = "nb-att-pick-in"; pickIn.tabIndex = -1; pickIn.setAttribute("aria-hidden", "true")
      if (o.pick.accept) pickIn.accept = o.pick.accept
      pickBtn.addEventListener("click", function () { pickIn.click() })
      pickIn.addEventListener("change", function () { var fs = Array.prototype.slice.call(pickIn.files || []); pickIn.value = ""; if (fs.length) add(fs) })
      row.parentNode.insertBefore(pickBtn, row); row.parentNode.insertBefore(pickIn, row)
    }
    draw()
    var unbind = bind({ paste: scope, drop: scope, onFiles: add, onText: pasteLong })
    return {
      items: function () { return items.slice() },
      add: add, remove: remove,
      clear: function () { items = []; note = ""; change() },
      markers: function () { return items.filter(function (it) { return it.marker }).map(function (it) { return it.marker }) },
      lines: function () {
        return items.map(function (it) {
          if (it.marker) return it.marker
          // a pasted text kept in the page only has nowhere else to go: the export carries it whole, in a fence longer than any run of backticks it holds
          var whole = kindOf(it) === "text" ? fromData(it.src) : null
          if (whole != null) { var run = (whole.match(/`+/g) || []).reduce(function (m, r) { return Math.max(m, r.length) }, 2), f = new Array(run + 2).join("`"); return f + "text\n" + whole + "\n" + f }
          return "(attached on the page only, not in this export: " + it.name.replace(/[\n\]]/g, " ") + ")"
        })
      },
      destroy: function () { unbind(); row.innerHTML = ""; row.hidden = true; if (pickBtn) { pickBtn.remove(); pickIn.remove() } }
    }
  }

  var api = { LONG_LINES: LONG_LINES, LONG_CHARS: LONG_CHARS, isLongText: isLongText, textLabel: textLabel, textExcerpt: textExcerpt, pasteText: pasteText, readText: readText, insertInline: insertInline, mount: mount, show: show, upload: upload, bind: bind, shrink: shrink, copyImage: copyImage, canCopy: canCopy, good: good, track: track, busy: busy }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  if (root) { root.NB = root.NB || {}; if (!root.NB.attachments) root.NB.attachments = api }
})(typeof window !== "undefined" ? window : this);
