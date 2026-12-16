/**
 * DiagramViewer: the one zoom viewer every page we render uses for its diagrams.
 *
 * A page marks each zoomable figure with `data-zoom`; the figure may hold several SVGs (a light
 * and a dark variant swapped by CSS) and the viewer opens whichever one is visible. Click, Enter
 * or Space opens it full screen: the wheel zooms at the pointer, a drag or the arrow keys pan, the buttons zoom,
 * fit and reset, Esc closes. A click on a part of the copy (not a drag) is handed to the same part of the original, so
 * a board's own handlers run on full page as on the page; a side panel it opens shows above the viewer, and Esc
 * closes that panel first, then the viewer. Double-click does nothing, by the user's call of 2026-10-03: it zoomed
 * by accident while they were panning. A drag never selects text, in the diagram or the page under it.
 *
 * One implementation, inlined: RenderMarkdown pages and boards
 * all take `viewerHtml()`, `VIEWER_CSS` and `VIEWER_SCRIPT` from here, so a diagram anywhere
 * behaves the same. Colours come from the page's own tokens (`--bg --panel --ink --dim --line
 * --accent`); a page can restyle `.dv-btn` to match its own buttons.
 */
import { type Lang, chromeFor } from "../shared/chrome.ts"

export const VIEWER_CSS = `
[data-zoom]{cursor:zoom-in}
[data-zoom]:focus-visible{outline:2px dashed var(--accent);outline-offset:3px}
.md-img{display:inline-block;max-width:100%;vertical-align:top;cursor:zoom-in}
.md-img:focus-visible{outline:2px dashed var(--accent);outline-offset:3px}
.md-img img{display:block;max-width:100%;height:auto;border:1px solid var(--line);border-radius:6px;background:var(--panel)}
td .md-img,th .md-img{max-width:22rem}
.md-img-refused{border-bottom:1px dashed currentColor;cursor:help}
.dv{position:fixed;inset:0;z-index:300;background:var(--bg);display:none;color:var(--ink)}
.dv.on{display:block}
.dv-stage{position:absolute;inset:0;overflow:hidden;cursor:grab;touch-action:none;outline:none;
  user-select:none;-webkit-user-select:none}
.dv-stage.drag{cursor:grabbing}
.dv-stage *{user-select:none;-webkit-user-select:none}
.dv-cam{position:absolute;left:0;top:0;transform-origin:0 0}
.dv-cam svg{max-width:none!important;max-height:none!important;display:block}
.dv-ctl{position:absolute;top:1rem;right:1rem;display:flex;gap:.4rem;z-index:5}
.dv-btn{font:600 .8rem/1 var(--mono,ui-monospace,monospace);padding:.45rem .7rem;cursor:pointer;
  border:1px solid var(--line);border-radius:6px;background:var(--panel);color:var(--ink)}
.dv-btn:hover,.dv-btn:focus-visible{border-color:var(--accent);color:var(--accent)}
.dv-pct,.dv-help{position:absolute;bottom:1rem;color:var(--dim);font-size:.85rem}
.dv-pct{right:1.2rem}
.dv-help{left:1.2rem}
body.dv-open{overflow:hidden}
body.dv-open .panel[data-nb-panel]:not([hidden]){position:fixed;z-index:310;top:1rem;right:1rem;bottom:auto;left:auto;width:min(32rem,calc(100vw - 2rem));height:calc(100vh - 2rem);max-height:calc(100vh - 2rem);overflow:auto;box-shadow:0 8px 32px rgba(0,0,0,.35)}
.dv-cap{position:absolute;top:1rem;left:1.2rem;max-width:calc(100% - 24rem);z-index:5;padding:.45rem .7rem;background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:6px;font-size:.9rem;line-height:1.35}
.dv-cap[hidden]{display:none}
.dv-cap .fn{font:600 .8rem/1 var(--mono,ui-monospace,monospace);color:var(--accent);margin-right:.5rem}
@media (max-width:40rem){.dv-cap{top:3.4rem;max-width:calc(100% - 2.4rem)}}`

/** The overlay, once per page. `btn` is extra classes for the buttons, so a board keeps its own look. */
export function viewerHtml(btn = "", lang: Lang = "en"): string {
  const t = chromeFor(lang)
  const b = (id: string, label: string, title: string) =>
    `<button type="button" class="dv-btn${btn ? " " + btn : ""}" data-dv="${id}" title="${title}">${label}</button>`
  return `<div class="dv" id="dv" role="dialog" aria-modal="true" aria-label="${t("dv.viewer")}">` +
    `<div class="dv-stage" role="application" tabindex="0" aria-label="${t("dv.canvas")}"><div class="dv-cam"></div></div>` +
    `<div class="dv-ctl">${b("in", "+", t("dv.in"))}${b("out", "−", t("dv.out"))}${b("fit", t("dv.fitLabel"), t("dv.fit"))}${b("one", "1:1", t("dv.one"))}${b("close", t("dv.closeLabel"), t("dv.close"))}</div>` +
    `<div class="dv-cap" hidden></div><div class="dv-help">${t("dv.help")}</div><div class="dv-pct"></div></div>`
}

/** Plain script, no imports, safe to inline in a classic or a module script. */
export const VIEWER_SCRIPT = `(function () {
  var lb = document.getElementById("dv");
  if (!lb || lb.dataset.bound) return;
  lb.dataset.bound = "1";
  var stage = lb.querySelector(".dv-stage"), cam = lb.querySelector(".dv-cam"), pct = lb.querySelector(".dv-pct"), cap = lb.querySelector(".dv-cap");
  var z = { s: 1, x: 0, y: 0, w: 1, h: 1 }, pan = null, back = null;
  function btn(id) { return lb.querySelector('[data-dv="' + id + '"]') }
  function apply() { cam.style.transform = "translate(" + z.x + "px," + z.y + "px) scale(" + z.s + ")"; pct.textContent = Math.round(z.s * 100) + "%"; lb.dispatchEvent(new CustomEvent("dv:move")) }
  // the caption sits over the top of the stage, so fit centres the figure in the room below it
  function capRoom() { return cap && !cap.hidden && cap.offsetHeight ? (cap.offsetTop || 16) + cap.offsetHeight + 8 : 0 }
  function fit() { var W = stage.clientWidth, H = stage.clientHeight, p = 40, t = capRoom(); z.s = Math.min((W - 2 * p) / z.w, (H - t - 2 * p) / z.h); z.x = (W - z.w * z.s) / 2; z.y = t + (H - t - z.h * z.s) / 2; apply() }
  // the open figure's number and caption, copied from the figcaption the board shows beside it
  function caption(fig) {
    var f = fig.closest("figure"), fc = null;
    if (f) for (var i = 0; i < f.children.length; i++) if (f.children[i].tagName === "FIGCAPTION") fc = f.children[i];
    if (!cap) return; var dc = fig.getAttribute("data-caption");
    if (fc) { cap.innerHTML = fc.innerHTML; cap.hidden = false } else if (dc) { cap.textContent = dc; cap.hidden = false } else { cap.innerHTML = ""; cap.hidden = true }
  }
  function zoomAt(f, cx, cy) { var ns = Math.min(12, Math.max(.1, z.s * f)); z.x = cx - (cx - z.x) * ns / z.s; z.y = cy - (cy - z.y) * ns / z.s; z.s = ns; apply() }
  function mid() { return [stage.clientWidth / 2, stage.clientHeight / 2] }
  function visibleSvg(fig) { return Array.prototype.slice.call(fig.querySelectorAll("svg")).filter(function (s) { return s.getBoundingClientRect().width > 0 })[0] }
  // A figure made of HTML rather than an SVG (a board's compare, marked data-zoom-html) opens as a copy of its
  // content at the width it has on the page, so it lays out the same and the camera zooms it like a drawing.
  function htmlOf(fig) { return fig.hasAttribute("data-zoom-html") ? fig.firstElementChild : null }
  function open(fig) {
    var svg = visibleSvg(fig), html = svg ? null : htmlOf(fig); if (!svg && !html) return;
    var c, r;
    if (svg) {
      var vb = svg.viewBox && svg.viewBox.baseVal; c = svg.cloneNode(true); r = svg.getBoundingClientRect();
      z.w = vb && vb.width ? vb.width : r.width; z.h = vb && vb.height ? vb.height : r.height;
      c.removeAttribute("style"); c.setAttribute("width", z.w); c.setAttribute("height", z.h);
    } else if (html.tagName === "IMG" && html.naturalWidth) {
      // a picture opens at its own size: the camera fits it to the screen and 1:1 shows every pixel
      c = html.cloneNode(true); r = html.getBoundingClientRect(); c.removeAttribute("loading");
      z.w = html.naturalWidth; z.h = html.naturalHeight || r.height || 1; c.style.width = z.w + "px"; c.style.height = z.h + "px"; c.style.maxWidth = "none";
    } else {
      // HTML reflows, so the copy gets room the board's column could not give it, then is measured as laid out
      r = html.getBoundingClientRect(); c = html.cloneNode(true);
      z.w = Math.max(1, r.width, Math.min(1100, (stage.clientWidth || window.innerWidth) - 80));
      c.style.width = z.w + "px";
    }
    cam.innerHTML = ""; cam.appendChild(c); caption(fig);
    // the viewer is shown before the copy is measured: hidden, it has no height, and the board's taller column would be used instead
    lb.classList.add("on"); document.body.classList.add("dv-open");
    if (!svg && !(html.tagName === "IMG" && html.naturalWidth)) { cam.style.transform = "none"; z.h = Math.max(1, c.getBoundingClientRect().height || r.height) }
    // the page's own scripts (a board's comment pins) find the figure behind the copy here, and hear it open and close
    back = fig; lb.dvFigure = fig; lb.dvSource = svg || html; fit(); btn("close").focus();
    lb.dispatchEvent(new CustomEvent("dv:open", { detail: { figure: fig } }));
  }
  function close() { lb.classList.remove("on"); cam.innerHTML = ""; if (cap) { cap.innerHTML = ""; cap.hidden = true } document.body.classList.remove("dv-open"); lb.dvFigure = lb.dvSource = null; lb.dispatchEvent(new CustomEvent("dv:close")); if (back) back.focus(); back = null }
  // a figure drawn after load (an image in the board's chat drawer) opens through the viewer itself
  lb.dvOpen = open;
  var armed = 0;
  function arm(f) {
    // once each; a picture inside a link is the link's: it follows on a click and on Enter, and takes no second role or stop of its own;
    // the copy the viewer shows is the viewer's, never a figure of the page
    if (f.dvArmed || f.closest("a") || lb.contains(f)) return;
    f.dvArmed = true; armed++;
    f.setAttribute("role", "button"); f.setAttribute("tabindex", "0");
    if (!f.getAttribute("aria-label")) f.setAttribute("aria-label", "zoom diagram " + armed);
    // a link inside a zoomable compare still follows its link
    f.addEventListener("click", function (e) { if (lb.dvForwarding || (e.target && e.target.closest && e.target.closest("a"))) return; open(f) });
    f.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(f) } });
  }
  Array.prototype.slice.call(document.querySelectorAll("[data-zoom]")).forEach(arm);
  // a figure drawn after load (a step body in a side panel, a thread, a reply in the drawer) is armed as it lands, so a picture
  // zooms the same on every template however its page draws it
  if (window.MutationObserver) new window.MutationObserver(function (ms) {
    ms.forEach(function (m) { Array.prototype.forEach.call(m.addedNodes, function (n) {
      if (n.nodeType !== 1) return;
      if (n.hasAttribute("data-zoom")) arm(n);
      Array.prototype.slice.call(n.querySelectorAll("[data-zoom]")).forEach(arm);
    }) });
  }).observe(document.body, { childList: true, subtree: true });
  stage.addEventListener("wheel", function (e) { e.preventDefault(); var r = stage.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * .0015), e.clientX - r.left, e.clientY - r.top) }, { passive: false });
  // preventDefault on pointerdown is what stops the browser starting a text selection under the drag
  stage.addEventListener("pointerdown", function (e) {
    if (e.button !== 0) return;
    e.preventDefault();
    var sel = window.getSelection && window.getSelection(); if (sel) sel.removeAllRanges();
    pan = { x: e.clientX - z.x, y: e.clientY - z.y, x0: e.clientX, y0: e.clientY }; lb.dvMoved = false; stage.classList.add("drag"); stage.setPointerCapture(e.pointerId);
  });
  // a drag that moved is a pan, not a click on a part: a page picking parts reads dvMoved before taking the click
  stage.addEventListener("pointermove", function (e) { if (!pan) return; if (Math.abs(e.clientX - pan.x0) + Math.abs(e.clientY - pan.y0) > 4) lb.dvMoved = true; z.x = e.clientX - pan.x; z.y = e.clientY - pan.y; apply() });
  function end() { pan = null; stage.classList.remove("drag") }
  stage.addEventListener("pointerup", end);
  // a click on the copy is a click on the original part: found by the id the copy shares with it, or by its place
  // among the original's elements, then clicked there, so the page's own handlers (a board's panel) run
  function original(el) {
    var src = lb.dvSource; if (!src) return null;
    for (var x = el; x && x !== cam; x = x.parentNode) {
      var id = x.getAttribute && x.getAttribute("id");
      if (id) { var o = src.querySelector('[id="' + id.replace(/"/g, '\\"') + '"]') || (src.getAttribute("id") === id ? src : null); if (o) { return pathTo(el, x, o) } }
    }
    return null;
  }
  // from the copy's element el under the id'd ancestor a, the same element under the original o
  function pathTo(el, a, o) {
    var steps = []; for (var x = el; x && x !== a; x = x.parentNode) steps.unshift(Array.prototype.indexOf.call(x.parentNode.children, x));
    for (var i = 0; i < steps.length && o; i++) o = o.children[steps[i]];
    return o || null;
  }
  // on the stage, not the camera: the stage takes pointer capture on press, so Chrome delivers the click to the stage,
  // and a listener on the camera, its child, never hears it; elementFromPoint then finds the part
  stage.addEventListener("click", function (e) {
    if (lb.dvMoved) return;
    var t = e.target && cam.contains(e.target) && e.target !== cam ? e.target : (document.elementFromPoint ? document.elementFromPoint(e.clientX, e.clientY) : null);
    // a figure that opts in (data-zoom-outside: a corkboard note, a panel of text) closes on a click beside what it shows
    if (lb.dvFigure && lb.dvFigure.hasAttribute("data-zoom-outside") && (!t || !cam.contains(t) || t === cam || t === cam.firstElementChild)) { close(); return }
    if (!t || !cam.contains(t)) return;
    var o = original(t); if (!o) return;
    e.stopPropagation();
    lb.dvForwarding = true;
    var W = (o.ownerDocument && o.ownerDocument.defaultView) || window;
    try { o.dispatchEvent(new W.MouseEvent("click", { bubbles: true, cancelable: true })) } finally { lb.dvForwarding = false }
  });
  // Esc closes a side panel open above the viewer first (the panel's own Esc does it), the viewer after
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && lb.classList.contains("on") && document.querySelector(".panel[data-nb-panel]:not([hidden])")) e.dvKept = true }, true);
  stage.addEventListener("pointercancel", end);
  stage.addEventListener("selectstart", function (e) { e.preventDefault() });
  btn("in").onclick = function () { var m = mid(); zoomAt(1.4, m[0], m[1]) };
  btn("out").onclick = function () { var m = mid(); zoomAt(1 / 1.4, m[0], m[1]) };
  btn("fit").onclick = fit;
  btn("one").onclick = function () { var m = mid(); zoomAt(1 / z.s, m[0], m[1]) };
  btn("close").onclick = close;
  document.addEventListener("keydown", function (e) {
    if (!lb.classList.contains("on")) return;
    // typing in a box over the viewer (a comment) is not a viewer key
    var t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    // Esc first ends the page's own picking or closes its open comment box; only then the viewer
    if (e.key === "Escape" && (e.dvKept || document.body.classList.contains("picking") || document.querySelector(".pinpop.on"))) return;
    if (e.key === "Escape") close();
    else if (e.key === "+" || e.key === "=") btn("in").click();
    else if (e.key === "-") btn("out").click();
    else if (e.key === "0") fit();
    else if (/^Arrow/.test(e.key) && !/BUTTON/.test((document.activeElement || {}).tagName)) {
      e.preventDefault();
      var d = 60; z.x += e.key === "ArrowLeft" ? d : e.key === "ArrowRight" ? -d : 0; z.y += e.key === "ArrowUp" ? d : e.key === "ArrowDown" ? -d : 0; apply();
    }
  });
  window.addEventListener("resize", function () { if (lb.classList.contains("on")) fit() });
})();`
