// The geometry of a zone on an image, shared by the drawer script and its tests: a rectangle drawn in screen
// pixels over the image as it is shown (zoomed, panned) becomes fractions of the image, 0 to 1, and back. Fractions
// name the same pixels at any zoom; the marker writes them with four decimals.
var NB_ZONE = {
  // r: the drawn rectangle; img: the image's box on screen; both {left, top, width, height}
  toFractions: function (r, img) {
    var c = function (v) { return Math.max(0, Math.min(1, v)) }
    var x0 = c((r.left - img.left) / img.width), y0 = c((r.top - img.top) / img.height)
    var x1 = c((r.left + r.width - img.left) / img.width), y1 = c((r.top + r.height - img.top) / img.height)
    var q = function (v) { return Math.round(v * 10000) / 10000 }
    return [q(x0), q(y0), q(x1 - x0), q(y1 - y0)]
  },
  fromFractions: function (f, img) { return { left: img.left + f[0] * img.width, top: img.top + f[1] * img.height, width: f[2] * img.width, height: f[3] * img.height } },
  // a label is a few words (bug, idea, question): no bracket, parenthesis, middle dot or line break, 40 characters at most
  label: function (l) { return String(l || "").replace(/[\[\]()·"\n\r]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40) },
  marker: function (f, path, text, label) { var l = NB_ZONE.label(label); return "[zone: " + f.join(",") + (l ? " · " + l : "") + "](" + path + ")" + (text ? " " + String(text).replace(/\s*\n\s*/g, " ").trim() : "") },
  parse: function (line) {
    var m = /^\[zone: ([0-9.]+),([0-9.]+),([0-9.]+),([0-9.]+)(?: · ([^\]\n]{1,40}))?\]\((attachments\/[A-Za-z0-9._-]{1,200})\)(?: (.*))?$/.exec(String(line).trim())
    return m ? { f: [+m[1], +m[2], +m[3], +m[4]], label: m[5] || "", path: m[6], text: m[7] || "" } : null
  },
}
