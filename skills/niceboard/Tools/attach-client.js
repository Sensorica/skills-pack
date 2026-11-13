// Files in the board's chat drawer (attach.ts): paste or drop a file into the chat and it is uploaded beside the
// board, shown as a chip until the message goes, then carried by the message as a marker line; in the conversation
// an image becomes a thumbnail that opens in the zoom viewer, any other file a chip that opens in a new tab.
// Injected by Live.ts after the drawer, as (function (F) { ... })(<board file>).
var form = document.getElementById("liveChat"), box = document.getElementById("liveSay"), msgs = document.getElementById("liveMsgs")
if (!form || !msgs) return
var ta = form.querySelector("textarea"), pending = []
var FR = /^fr/i.test((document.body && document.body.getAttribute("data-lang")) || document.documentElement.lang || "")
var chips = document.createElement("div"); chips.id = "liveFiles"; chips.hidden = true
// above the form, never inside it: the drawer takes the form's first child as its text box
form.parentNode.insertBefore(chips, form)
function esc(t) { return String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;") }
function say(msg) {
  var t = document.getElementById("liveToasts"); if (!t) return
  var d = document.createElement("div"); d.className = "t"; d.textContent = msg; t.appendChild(d)
  setTimeout(function () { d.remove() }, 8000)
}
function drawChips() {
  chips.hidden = !pending.length
  chips.innerHTML = pending.map(function (p, i) { return '<span class="att-chip">' + esc(p.name) + '<button type="button" data-i="' + i + '" title="' + (FR ? "retirer" : "remove") + '">×</button></span>' }).join("")
  if (typeof sendBtn === "function") sendBtn()
}
chips.addEventListener("click", function (e) { var b = e.target.closest("button[data-i]"); if (b) { pending.splice(+b.dataset.i, 1); drawChips() } })

// one file to the server; the chip appears once it is written
function upload(file, name) {
  name = name || file.name || "pasted"
  return fetch("/live/attach?f=" + encodeURIComponent(F) + "&name=" + encodeURIComponent(name), { method: "POST", headers: { "content-type": file.type || "application/octet-stream" }, body: file })
    .then(function (r) { return r.json().then(function (j) { if (!r.ok || !j.ok) throw new Error(j && j.error || r.status); return j }) })
    // the same file twice is one chip: the server answers with the file it already holds
    .then(function (j) { if (!pending.some(function (p) { return p.marker === j.marker })) pending.push({ name: name, marker: j.marker }); drawChips(); return j })
    .catch(function (e) { say((FR ? "fichier non joint : " : "file not attached: ") + name + " (" + e.message + ")"); throw e })
}
window.liveAttachBlob = function (blob, name) {
  if (box && !box.classList.contains("open")) { var tab = document.getElementById("liveTab"); if (tab) tab.click() }
  return upload(blob, name)
}
// on the form, in the capture phase: the text box may be drawn by mdlive, whose own paste handler takes text only
form.addEventListener("paste", function (e) {
  var fs = e.clipboardData && e.clipboardData.files
  if (!fs || !fs.length) return
  e.preventDefault(); e.stopPropagation()
  Array.prototype.forEach.call(fs, function (f) { upload(f).catch(function () {}) })
}, true)
if (box) {
  box.addEventListener("dragover", function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], "Files") >= 0) { e.preventDefault(); box.classList.add("att-drop") } })
  box.addEventListener("dragleave", function (e) { if (!box.contains(e.relatedTarget)) box.classList.remove("att-drop") })
  box.addEventListener("drop", function (e) {
    box.classList.remove("att-drop")
    var fs = e.dataTransfer && e.dataTransfer.files; if (!fs || !fs.length) return
    e.preventDefault()
    Array.prototype.forEach.call(fs, function (f) { upload(f).catch(function () {}) })
  })
}
// before the drawer's own send reads the box: the files ride on the message, one marker line each
document.addEventListener("submit", function (e) {
  if (e.target !== form || !pending.length) return
  ta.value = (ta.value.replace(/\s+$/, "") + "\n\n" + pending.map(function (p) { return p.marker }).join("\n")).replace(/^\s+/, "")
  pending = []; drawChips()
}, true)

// the conversation: a marker line becomes a thumbnail or a chip; the drawer redraws its messages, so this follows it
var MARK = /\[(image|file): ([^\]\n<]{1,200})\]\((attachments\/[A-Za-z0-9._-]{1,200})\)/g
var ZMARK = /\[zone: ([0-9.]+),([0-9.]+),([0-9.]+),([0-9.]+)(?: · ([^\]\n<"]{1,40}))?\]\((attachments\/[A-Za-z0-9._-]{1,200})\)( [^\n<]*)?/g
function decorate() {
  Array.prototype.forEach.call(msgs.querySelectorAll(".m"), function (m) {
    if (m.dataset.att === "1") return
    m.dataset.att = "1"
    if (!/\[(image|file|zone): /.test(m.textContent)) return
    // a zone: its image with the rectangle on it, and the comment beside; the fractions are checked by the pattern
    m.innerHTML = m.innerHTML.replace(ZMARK, function (_, x, y, w, h, label, path, text) {
      var f = [x, y, w, h].map(Number)
      if (f.some(function (n) { return !(n >= 0 && n <= 1) })) return _
      var t = (text || "").trim(), pct = function (n) { return (n * 100).toFixed(2) + "%" }
      var lb = (label || "").trim()
      return '<span class="att-zone" role="button" tabindex="0" data-path="' + path + '" data-f="' + f.join(",") + '" data-label="' + lb + '" data-text="' + t.replace(/"/g, "&quot;") + '">' + (lb ? '<span class="zlabel">' + lb + "</span>" : "") + '<span class="zimg" data-zoom-html><img src="' + path + '" alt="" loading="lazy"><i style="left:' + pct(f[0]) + ";top:" + pct(f[1]) + ";width:" + pct(f[2]) + ";height:" + pct(f[3]) + '"></i></span>' + (t ? '<span class="ztext">' + t + "</span>" : "") + "</span>"
    })
    m.innerHTML = m.innerHTML.replace(MARK, function (_, kind, name, path) {
      // the shown name was escaped by the drawer already, but read back through innerHTML a quote comes out bare: it is
      // escaped again before it goes in an attribute, so a file named with a quote cannot add one; the path is checked
      // by the pattern itself
      var q = name.replace(/"/g, "&quot;")
      return kind === "image"
        ? '<span class="att-img" data-zoom-html role="button" tabindex="0" title="' + q + '"><img src="' + path + '" alt="' + q + '" loading="lazy"></span>'
        : '<a class="att-file" href="' + path + '" target="_blank" rel="noopener">' + name + "</a>"
    })
  })
}
// a page run outside a browser (a test's bare script runner) may have no MutationObserver: it then draws markers as text
if (typeof MutationObserver === "function") new MutationObserver(function () { decorate(); if (typeof drawZones === "function") drawZones() }).observe(msgs, { childList: true, subtree: false })
decorate()
// an attachment opens above the drawer (the board's own diagrams keep the viewer under it): the class lifts the viewer
// over the drawer until it closes, and the drawer leaves Esc to it meanwhile
function full(s) {
  var dv = document.getElementById("dv")
  if (dv && dv.dvOpen) { dv.classList.add("dv-att"); dv.dvOpen(s) } else window.open(s.querySelector("img").src, "_blank", "noopener")
}
var dvAtt = document.getElementById("dv")
if (dvAtt) dvAtt.addEventListener("dv:close", function () { dvAtt.classList.remove("dv-att") })
msgs.addEventListener("click", function (e) { var s = e.target.closest && (e.target.closest(".att-img") || (e.target.closest(".att-zone") && e.target.closest(".att-zone").querySelector(".zimg"))); if (s) { e.preventDefault(); full(s) } })
msgs.addEventListener("keydown", function (e) { var s = e.target.closest && (e.target.closest(".att-img") || (e.target.closest(".att-zone") && e.target.closest(".att-zone").querySelector(".zimg"))); if (s && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); full(s) } })

// ── zones on an image:
// in the zoom viewer, "annotate a zone" (or a) draws a rectangle on the image, a box takes the comment,
// and the zone waits as a chip until the message goes. It is kept in fractions of the image, so it covers the same
// pixels at any zoom; the drawer shows each sent zone on its image, and the viewer draws them all, numbered.
var dv = document.getElementById("dv"), current = null, zbtn = null, layer = null, cap = null, zbox = null, drawing = null
function srcOf(el) { var i = el && el.querySelector && el.querySelector("img"), s = i && i.getAttribute("src"); return s && /^attachments\/[A-Za-z0-9._-]{1,200}$/.test(s) ? s : null }
function camImg() { return dv && dv.querySelector(".dv-cam img") }
function zonesFor(path) {
  var out = []
  Array.prototype.forEach.call(msgs.querySelectorAll(".att-zone"), function (z) { if (z.dataset.path === path) out.push({ f: z.dataset.f.split(",").map(Number), text: z.dataset.text || "", label: z.dataset.label || "", sent: true }) })
  pending.forEach(function (p, i) { if (p.zone && p.zone.path === path) out.push({ f: p.zone.f, text: p.zone.text, label: p.zone.label || "", i: i }) })
  return out
}
function drawZones() {
  if (!layer) return
  layer.innerHTML = ""
  if (!current || !dv.classList.contains("on")) return
  var img = camImg(); if (!img) return
  var r = img.getBoundingClientRect()
  zonesFor(current).forEach(function (z, n) {
    var b = NB_ZONE.fromFractions(z.f, r), d = document.createElement("div")
    d.className = "dv-zone" + (z.sent ? " sent" : "")
    d.style.left = b.left + "px"; d.style.top = b.top + "px"; d.style.width = b.width + "px"; d.style.height = b.height + "px"
    d.innerHTML = "<b>" + (n + 1) + "</b>" + (z.label ? '<em>' + esc(z.label) + "</em>" : ""); d.title = (z.label ? z.label + " · " : "") + z.text
    sendBtn()
    if (z.i != null) { d.dataset.i = z.i; d.tabIndex = 0; d.setAttribute("role", "button") }
    layer.appendChild(d)
  })
}
function closeBox() { if (zbox) { zbox.remove(); zbox = null } }
// the viewer sends the batch: the drawer's own Send, so the
// message carries the chat box's words and every chip, as it does from the drawer
var zsend = null
function zoneCount() { return pending.filter(function (p) { return p.zone }).length }
function sendBtn() {
  if (!zsend) return
  var n = zoneCount()
  zsend.hidden = !current || !n
  zsend.textContent = FR ? "envoyer " + n + " zone" + (n > 1 ? "s" : "") : "send " + n + " zone" + (n > 1 ? "s" : "")
}
function sendNow() {
  if (!pending.length) return
  var b = form.querySelector('button[type="submit"]'); if (b) b.click()
  setTimeout(sendBtn, 50)
}
function annotate(on) {
  if (!dv) return
  if (on && !current) return
  if (!on) { if (cap) { cap.remove(); cap = null } if (zbtn) zbtn.classList.remove("on"); return }
  if (cap) return
  cap = document.createElement("div"); cap.className = "dv-zcap"; dv.appendChild(cap)
  if (zbtn) zbtn.classList.add("on")
  cap.addEventListener("pointerdown", function (e) {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    drawing = { x: e.clientX, y: e.clientY, el: document.createElement("div") }
    drawing.el.className = "dv-zone drawing"; layer.appendChild(drawing.el)
    try { cap.setPointerCapture(e.pointerId) } catch (er) {}
  })
  cap.addEventListener("pointermove", function (e) {
    if (!drawing) return
    var l = Math.min(drawing.x, e.clientX), t = Math.min(drawing.y, e.clientY)
    drawing.el.style.left = l + "px"; drawing.el.style.top = t + "px"; drawing.el.style.width = Math.abs(e.clientX - drawing.x) + "px"; drawing.el.style.height = Math.abs(e.clientY - drawing.y) + "px"
  })
  cap.addEventListener("pointerup", function (e) {
    if (!drawing) return
    var d = drawing; drawing = null
    var rect = { left: Math.min(d.x, e.clientX), top: Math.min(d.y, e.clientY), width: Math.abs(e.clientX - d.x), height: Math.abs(e.clientY - d.y) }
    var img = camImg()
    annotate(false)
    if (!img || rect.width < 6 || rect.height < 6) { drawZones(); return }
    var f = NB_ZONE.toFractions(rect, img.getBoundingClientRect())
    if (!f[2] || !f[3]) { drawZones(); return }
    openBox(f, null, rect)
  })
}
// the comment of a zone: Enter is a new line, Ctrl+Enter saves, Esc cancels (the user's keyboard pattern)
function openBox(f, i, at) {
  closeBox()
  var p = i != null ? pending[i] : null
  zbox = document.createElement("div"); zbox.className = "dv-zbox"
  var LABELS = FR ? ["bug", "idée", "question", "à revoir"] : ["bug", "idea", "question", "to review"]
  zbox.innerHTML = '<input class="zlab" list="dvZoneLabels" maxlength="40" placeholder="' + (FR ? "étiquette : bug, idée, question…" : "label: bug, idea, question…") + '"><datalist id="dvZoneLabels">' + LABELS.map(function (l) { return '<option value="' + l + '">' }).join("") + '</datalist><textarea rows="3" placeholder="' + (FR ? "ce qui ne va pas ici · Ctrl+Entrée garde la zone, Ctrl+Maj+Entrée garde et envoie" : "what is wrong here · Ctrl+Enter keeps the zone, Ctrl+Shift+Enter keeps and sends") + '"></textarea><div class="zb"><button type="button" class="zsave">' + (FR ? "garder la zone" : "keep the zone") + '</button><button type="button" class="zsend">' + (FR ? "garder et envoyer" : "keep and send") + "</button>" + (p ? '<button type="button" class="zdel">' + (FR ? "supprimer" : "delete") + "</button>" : "") + '<button type="button" class="zcancel">' + (FR ? "annuler" : "cancel") + "</button></div>"
  var r = at || { left: 40, top: 80, height: 0 }
  zbox.style.left = Math.max(8, Math.min(window.innerWidth - 320, r.left)) + "px"
  zbox.style.top = Math.max(8, Math.min(window.innerHeight - 160, r.top + r.height + 8)) + "px"
  dv.appendChild(zbox)
  var ta2 = zbox.querySelector("textarea"), lab = zbox.querySelector(".zlab"); ta2.value = p ? p.zone.text : ""; lab.value = p ? p.zone.label || "" : ""
  if (!p) { var ghost = document.createElement("div"); ghost.className = "dv-zone drawing"; var img = camImg(); if (img) { var b = NB_ZONE.fromFractions(f, img.getBoundingClientRect()); ghost.style.left = b.left + "px"; ghost.style.top = b.top + "px"; ghost.style.width = b.width + "px"; ghost.style.height = b.height + "px"; layer.appendChild(ghost) } }
  // keep: the zone waits as a chip; a new zone leaves the viewer ready for the next one
  function save(then) {
    var text = ta2.value.trim(), label = NB_ZONE.label(lab.value), z = { path: current, f: f, text: text, label: label }
    var item = { name: (FR ? "zone" : "zone") + (label ? " · " + label : "") + (FR ? " sur " : " on ") + current.replace(/^attachments\//, ""), marker: NB_ZONE.marker(f, current, text, label), zone: z }
    if (p) pending[i] = item; else pending.push(item)
    closeBox(); drawChips(); drawZones()
    if (then === "send") sendNow(); else if (!p) annotate(true)
  }
  zbox.querySelector(".zsave").addEventListener("click", function () { save() })
  zbox.querySelector(".zsend").addEventListener("click", function () { save("send") })
  zbox.querySelector(".zcancel").addEventListener("click", function () { closeBox(); drawZones() })
  if (p) zbox.querySelector(".zdel").addEventListener("click", function () { pending.splice(i, 1); closeBox(); drawChips(); drawZones() })
  ta2.addEventListener("keydown", function (e) { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(e.shiftKey ? "send" : null) } })
  lab.addEventListener("keydown", function (e) { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(e.shiftKey ? "send" : null) } })
  ta2.focus()
}
if (dv) {
  layer = document.createElement("div"); layer.className = "dv-zlayer"; dv.appendChild(layer)
  layer.addEventListener("click", function (e) { var z = e.target.closest(".dv-zone[data-i]"); if (z) { var i = +z.dataset.i; openBox(pending[i].zone.f, i, z.getBoundingClientRect()) } })
  dv.addEventListener("dv:open", function (e) {
    var fig = e.detail && e.detail.figure
    current = fig && fig.closest && fig.closest("#liveMsgs") ? srcOf(fig) : null
    if (!zbtn) {
      var ctl = dv.querySelector(".dv-ctl")
      zbtn = document.createElement("button"); zbtn.type = "button"; zbtn.className = "dv-btn dv-zbtn"
      zbtn.innerHTML = (FR ? "annoter une zone" : "annotate a zone") + " <kbd>a</kbd>"; zbtn.title = FR ? "tracer un rectangle sur l'image et le commenter (a, Échap annule)" : "draw a rectangle on the image and comment on it (a, Esc cancels)"
      zbtn.addEventListener("click", function (ev) { ev.stopPropagation(); annotate(!cap) })
      if (ctl) ctl.insertBefore(zbtn, ctl.firstChild)
    }
    zbtn.hidden = !current
    if (!zsend) {
      zsend = document.createElement("button"); zsend.type = "button"; zsend.className = "dv-btn dv-zsend"
      zsend.addEventListener("click", function (ev) { ev.stopPropagation(); sendNow() })
      zbtn.parentNode.insertBefore(zsend, zbtn.nextSibling)
    }
    drawZones(); sendBtn()
  })
  dv.addEventListener("dv:move", drawZones)
  dv.addEventListener("dv:close", function () { annotate(false); closeBox(); current = null; drawZones() })
  // a and Esc in the viewer, before the viewer's own keys: Esc ends the zone being drawn or written, never the viewer
  window.addEventListener("keydown", function (e) {
    if (!dv.classList.contains("on") || !current) return
    var typing = e.target && /^(TEXTAREA|INPUT)$/.test(e.target.tagName)
    if (e.key === "Escape" && (cap || zbox)) { e.preventDefault(); e.stopImmediatePropagation(); annotate(false); closeBox(); drawZones(); return }
    if (!typing && (e.key === "a" || e.key === "A") && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); annotate(!cap) }
  }, true)
}
// a chip of a zone opens its image in the viewer, with its box
chips.addEventListener("click", function (e) {
  if (e.target.closest("button")) return
  var c = e.target.closest(".att-chip"), i = c ? Array.prototype.indexOf.call(chips.children, c) : -1, p = pending[i]
  if (!p || !p.zone || !dv || !dv.dvOpen) return
  var img = Array.prototype.filter.call(msgs.querySelectorAll(".att-img img, .att-zone img"), function (x) { return x.getAttribute("src") === p.zone.path })[0]
  if (!img) return
  // through full(), so the viewer sits above the drawer as for a thumbnail
  full(img.closest(".att-img, .zimg"))
  setTimeout(function () { var r = camImg() && NB_ZONE.fromFractions(p.zone.f, camImg().getBoundingClientRect()); openBox(p.zone.f, i, r) }, 50)
})
