// NB.figexport: a diagram figure leaves the board as an image file. Inlined with the page helpers, so every template that draws a figure has it, offline,
// from file:// and served alike. The buttons are drawn by Board.ts diagram(), in the toolbar beside "copy mermaid":
//
//   ⬇ SVG        the figure's SVG as a standalone file: namespace, explicit size, the page's background, its fonts inlined
//   ⬇ PNG        the same SVG drawn at 2x on a canvas
//   ⧉ copy image  the PNG on the clipboard (image/png), through NB.attachments.copyImage
//
// The theme in front is the theme exported: the dark variant and the dark page colour when the board is dark.
//   NB.figexport.svg(figure)     -> Promise<{svg, width, height, bg}>
//   NB.figexport.render(figure)  -> Promise<Blob>   the PNG
//   NB.figexport.nameFor(figure) the file name without its extension
//   NB.figexport.deliver(name, blob)  the download; replaceable
;(function (root) {
  "use strict"
  var NS = "http://www.w3.org/2000/svg"
  var SCALE = 2, MAX_SIDE = 16000, MAX_AREA = 120e6
  var MARKS = /[̀-ͯ]/g

  function slug(s) {
    return String(s || "").normalize("NFD").replace(MARKS, "").toLowerCase().replace(/&/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, "")
  }
  function boardName() {
    var p = ""
    try { p = decodeURIComponent(root.location.pathname || "") } catch (e) {}
    var last = p.split("/").filter(Boolean).pop() || ""
    return slug(last.replace(/\.[a-z0-9]+$/i, "")) || "board"
  }
  // the figure's caption when the source names it (`%% caption:`), else <board>-diagram-<n>
  function nameFor(fig) {
    var bar = fig.querySelector(".figtools"), cap = bar && bar.getAttribute("data-caption")
    var s = cap ? slug(cap) : ""
    if (s) return s
    var f = fig.querySelector("[data-fig]"), n = f ? f.getAttribute("data-fig") : ""
    return boardName() + "-diagram-" + (n || "1")
  }

  function dark() {
    var NB = root.NB
    if (NB && typeof NB.isDark === "function") return NB.isDark()
    return root.document.documentElement.classList.contains("dark")
  }
  // the colour the page paints behind the figure, as the browser resolved it
  function background() {
    var d = root.document, c = ""
    try { c = root.getComputedStyle(d.body).backgroundColor } catch (e) {}
    if (!c || c === "transparent" || /rgba\([^)]*,\s*0\)$/.test(c)) {
      try { c = root.getComputedStyle(d.documentElement).backgroundColor } catch (e) {}
    }
    if (!c || c === "transparent" || /rgba\([^)]*,\s*0\)$/.test(c)) c = dark() ? "#111111" : "#ffffff"
    return c
  }
  function shownSvg(fig) {
    var holder = (dark() && fig.querySelector(".m-dark")) || fig.querySelector(".m-light") || fig.querySelector(".m-dark")
    return holder && holder.querySelector("svg")
  }
  function sheets() {
    var out = []
    try { for (var i = 0; i < root.document.styleSheets.length; i++) { try { out.push(root.document.styleSheets[i].cssRules) } catch (e) {} } } catch (e) {}
    return out
  }
  // The board draws clusters and edge labels over Mermaid's own colours, in rules written for `.fig svg` (Board.css).
  // They are carried into the file with their variables resolved, since a standalone SVG has neither the page nor its variables.
  function boardRules(fig) {
    var cs = null, out = []
    try { cs = root.getComputedStyle(fig) } catch (e) {}
    sheets().forEach(function (rules) {
      Array.prototype.forEach.call(rules || [], function (r) {
        var sel = r.selectorText || ""
        if (!/:is\(\.fig,\s*\.dv-cam\)\s+svg\s/.test(sel)) return
        var text = r.cssText.replace(/:is\(\.fig,\s*\.dv-cam\)\s+svg\s+/g, "").replace(/var\((--[\w-]+)\)/g, function (m, v) {
          var val = cs && cs.getPropertyValue(v).trim()
          return val || m
        })
        out.push(text)
      })
    })
    return out.join("\n")
  }
  function toDataUrl(url) {
    return root.fetch(url).then(function (r) { return r.blob() }).then(function (b) {
      return new Promise(function (ok, no) { var f = new root.FileReader(); f.onload = function () { ok(f.result) }; f.onerror = no; f.readAsDataURL(b) })
    })
  }
  // the page's own @font-face rules for the families the drawing names, each with its file inlined: the SVG opens correctly anywhere
  function fontRules(markup) {
    var low = markup.toLowerCase(), jobs = []
    sheets().forEach(function (rules) {
      Array.prototype.forEach.call(rules || [], function (r) {
        if (!r.style || !/^@font-face/.test(r.cssText || "")) return
        var fam = (r.style.getPropertyValue("font-family") || "").replace(/["']/g, "").trim().toLowerCase()
        if (!fam || low.indexOf(fam) < 0) return
        var text = r.cssText, urls = text.match(/url\((?!["']?data:)[^)]+\)/g) || []
        jobs.push(Promise.all(urls.map(function (u) {
          var raw = u.slice(4, -1).replace(/^["']|["']$/g, "")
          return toDataUrl(raw).then(function (d) { text = text.split(u).join("url(" + d + ")") }, function () {})
        })).then(function () { return text }))
      })
    })
    return Promise.all(jobs).then(function (all) { return all.join("\n") })
  }

  function svg(fig) {
    var src = shownSvg(fig)
    if (!src) return Promise.reject(new Error("this figure has no drawn diagram to export"))
    var bg = background(), clone = src.cloneNode(true)
    var vb = (clone.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number), x = 0, y = 0, w, h
    if (vb.length === 4 && vb.every(isFinite) && vb[2] > 0 && vb[3] > 0) { x = vb[0]; y = vb[1]; w = vb[2]; h = vb[3] }
    else {
      var r = src.getBoundingClientRect()
      w = r.width || parseFloat(clone.getAttribute("width")) || 800; h = r.height || parseFloat(clone.getAttribute("height")) || 600
      clone.setAttribute("viewBox", "0 0 " + w + " " + h)
    }
    clone.setAttribute("xmlns", NS)
    clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink")
    clone.setAttribute("width", String(w)); clone.setAttribute("height", String(h))
    clone.setAttribute("style", "background:" + bg)
    var rect = root.document.createElementNS(NS, "rect")
    rect.setAttribute("x", String(x)); rect.setAttribute("y", String(y)); rect.setAttribute("width", String(w)); rect.setAttribute("height", String(h)); rect.setAttribute("fill", bg)
    clone.insertBefore(rect, clone.firstChild)
    var plain = new root.XMLSerializer().serializeToString(clone)
    return fontRules(plain).then(function (fonts) {
      var extra = fonts + "\n" + boardRules(fig)
      var out = plain
      if (extra.trim()) {
        var st = root.document.createElementNS(NS, "style"); st.textContent = extra
        clone.appendChild(st)
        out = new root.XMLSerializer().serializeToString(clone)
      }
      return { svg: out, width: w, height: h, bg: bg }
    })
  }

  // PNG at 2x, through a canvas; the longest side is held under what a canvas can take
  function render(fig) {
    return svg(fig).then(function (o) {
      return new Promise(function (ok, no) {
        var k = Math.min(SCALE, MAX_SIDE / Math.max(o.width, o.height), Math.sqrt(MAX_AREA / (o.width * o.height)))
        var img = new root.Image()
        img.onload = function () {
          try {
            var c = root.document.createElement("canvas"); c.width = Math.round(o.width * k); c.height = Math.round(o.height * k)
            var g = c.getContext("2d"); g.fillStyle = o.bg; g.fillRect(0, 0, c.width, c.height)
            g.drawImage(img, 0, 0, c.width, c.height)
            c.toBlob(function (b) { b ? ok(b) : no(new Error("the browser could not encode the PNG")) }, "image/png")
          } catch (e) { no(e) }
        }
        img.onerror = function () { no(new Error("the browser could not draw this diagram")) }
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(o.svg)
      })
    })
  }

  function deliver(name, blob) {
    var d = root.document, url = root.URL.createObjectURL(blob), a = d.createElement("a")
    a.href = url; a.download = name; a.style.display = "none"
    d.body.appendChild(a); a.click(); a.remove()
    root.setTimeout(function () { root.URL.revokeObjectURL(url) }, 4000)
    return Promise.resolve()
  }

  var api = { slug: slug, nameFor: nameFor, svg: svg, render: render, deliver: deliver }

  function run(kind, fig) {
    var name = nameFor(fig)
    if (kind === "svg") return api.svg(fig).then(function (o) { return api.deliver(name + ".svg", new root.Blob(['<?xml version="1.0" encoding="UTF-8"?>\n' + o.svg], { type: "image/svg+xml" })) })
    if (kind === "png") return api.render(fig).then(function (b) { return api.deliver(name + ".png", b) })
    var A = root.NB && root.NB.attachments
    if (!A || !A.canCopy()) return Promise.reject(new Error("this browser cannot write an image to the clipboard"))
    // the promise goes in unresolved, so the write starts inside the click (Safari)
    return A.copyImage(api.render(fig))
  }
  var LABEL = { svg: "saved", png: "saved", copy: "copied" }
  function wire(d) {
    d.addEventListener("click", function (e) {
      var b = e.target && e.target.closest && e.target.closest(".figexport[data-export]")
      if (!b) return
      e.stopPropagation()
      var kind = b.getAttribute("data-export"), fig = b.closest("figure"), was = b.textContent, hint = b.title
      if (!fig || b.disabled) return
      b.disabled = true; b.textContent = "…"
      var back = function (t, why) {
        b.textContent = t; b.title = why || b.title
        root.setTimeout(function () { b.textContent = was; b.title = hint; b.disabled = false }, 1500)
      }
      run(kind, fig).then(function () { back(LABEL[kind]) }, function (err) { back("refused", String(err && err.message || err)) })
    })
  }

  if (root.document) wire(root.document)
  var NB = root.NB = root.NB || {}
  NB.figexport = api
  if (typeof module !== "undefined" && module.exports) module.exports = api
})(typeof window !== "undefined" ? window : this);
