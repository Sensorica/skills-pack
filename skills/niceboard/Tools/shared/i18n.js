// shared/i18n.js: NB.t, the page's translator. The dictionary is window.NB_CHROME (shared/chrome.json, put on the page by
// shared/chrome.ts); the language is the board's own, body[data-lang] first because the Excalidraw bundle overwrites <html lang>.
// A key missing in French falls back to English, then to the key; {name} slots are filled from `vars`.
;(function (root) {
  "use strict"
  function lang() {
    var d = root.document
    return /^fr\b/i.test((d && d.body && d.body.getAttribute("data-lang")) || (d && d.documentElement && d.documentElement.getAttribute("lang")) || "") ? "fr" : "en"
  }
  function t(key, vars) {
    var all = root.NB_CHROME || {}, text = (all[lang()] || {})[key]
    if (text === undefined) text = (all.en || {})[key]
    if (text === undefined) text = key
    return String(text).replace(/\{(\w+)\}/g, function (m, k) { return vars && k in vars ? String(vars[k]) : m })
  }
  var api = { t: t, lang: lang }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  // the helpers already on window.NB are copied in before api replaces it: an embedded page's window.NB setter
  // (shared/embed.js) wraps the object it is given at once, so a key copied afterwards would be skipped as already there
  else { var prior = root.NB || {}; for (var k in prior) if (!(k in api)) api[k] = prior[k]; root.NB = api }
})(typeof window !== "undefined" ? window : this);
