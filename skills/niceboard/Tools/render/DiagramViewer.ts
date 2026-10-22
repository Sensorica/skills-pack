/**
 * DiagramViewer: the one zoom viewer every page we render uses for its diagrams.
 *
 * A page marks each zoomable figure with `data-zoom`; the figure may hold several SVGs (a light
 * and a dark variant swapped by CSS) and the viewer opens whichever one is visible. Click, Enter
 * or Space opens it full screen: the wheel zooms at the pointer, a drag or the arrow keys pan, the buttons zoom,
 * fit and reset, Esc closes. Double-click does nothing, by the user's call of 2026-10-03: it zoomed
 * by accident while they were panning. A drag never selects text, in the diagram or the page under it.
 *
 * One implementation, inlined: RenderMarkdown pages and boards
 * all take `viewerHtml()`, `VIEWER_CSS` and `VIEWER_SCRIPT` from here, so a diagram anywhere
 * behaves the same. Colours come from the page's own tokens (`--bg --panel --ink --dim --line
 * --accent`); a page can restyle `.dv-btn` to match its own buttons.
 */

export const VIEWER_CSS = `
[data-zoom]{cursor:zoom-in}
[data-zoom]:focus-visible{outline:2px dashed var(--accent);outline-offset:3px}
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
body.dv-open{overflow:hidden}`

/** The overlay, once per page. `btn` is extra classes for the buttons, so a board keeps its own look. */
export function viewerHtml(btn = ""): string {
  const b = (id: string, label: string, title: string) =>
    `<button type="button" class="dv-btn${btn ? " " + btn : ""}" data-dv="${id}" title="${title}">${label}</button>`
  return `<div class="dv" id="dv" role="dialog" aria-modal="true" aria-label="diagram viewer">` +
    `<div class="dv-stage" role="application" tabindex="0" aria-label="diagram canvas: drag or arrow keys to pan, wheel or + and − to zoom"><div class="dv-cam"></div></div>` +
    `<div class="dv-ctl">${b("in", "+", "zoom in (+)")}${b("out", "−", "zoom out (−)")}${b("fit", "fit", "fit to screen (0)")}${b("one", "1:1", "actual size")}${b("close", "✕ close", "close (Esc)")}</div>` +
    `<div class="dv-help">wheel to zoom · drag or arrows to pan · Esc to close</div><div class="dv-pct"></div></div>`
}

/** Plain script, no imports, safe to inline in a classic or a module script. */
export const VIEWER_SCRIPT = `(function () {
  var lb = document.getElementById("dv");
  if (!lb || lb.dataset.bound) return;
  lb.dataset.bound = "1";
  var stage = lb.querySelector(".dv-stage"), cam = lb.querySelector(".dv-cam"), pct = lb.querySelector(".dv-pct");
  var z = { s: 1, x: 0, y: 0, w: 1, h: 1 }, pan = null, back = null;
  function btn(id) { return lb.querySelector('[data-dv="' + id + '"]') }
  function apply() { cam.style.transform = "translate(" + z.x + "px," + z.y + "px) scale(" + z.s + ")"; pct.textContent = Math.round(z.s * 100) + "%"; lb.dispatchEvent(new CustomEvent("dv:move")) }
  function fit() { var W = stage.clientWidth, H = stage.clientHeight, p = 40; z.s = Math.min((W - 2 * p) / z.w, (H - 2 * p) / z.h); z.x = (W - z.w * z.s) / 2; z.y = (H - z.h * z.s) / 2; apply() }
  function zoomAt(f, cx, cy) { var ns = Math.min(12, Math.max(.1, z.s * f)); z.x = cx - (cx - z.x) * ns / z.s; z.y = cy - (cy - z.y) * ns / z.s; z.s = ns; apply() }
  function mid() { return [stage.clientWidth / 2, stage.clientHeight / 2] }
  function visibleSvg(fig) { return Array.prototype.slice.call(fig.querySelectorAll("svg")).filter(function (s) { return s.getBoundingClientRect().width > 0 })[0] }
  function open(fig) {
    var svg = visibleSvg(fig); if (!svg) return;
    var vb = svg.viewBox && svg.viewBox.baseVal, c = svg.cloneNode(true), r = svg.getBoundingClientRect();
    z.w = vb && vb.width ? vb.width : r.width; z.h = vb && vb.height ? vb.height : r.height;
    c.removeAttribute("style"); c.setAttribute("width", z.w); c.setAttribute("height", z.h);
    cam.innerHTML = ""; cam.appendChild(c); lb.classList.add("on"); document.body.classList.add("dv-open");
    // the page's own scripts (a board's comment pins) find the figure behind the copy here, and hear it open and close
    back = fig; lb.dvFigure = fig; lb.dvSource = svg; fit(); btn("close").focus();
    lb.dispatchEvent(new CustomEvent("dv:open", { detail: { figure: fig } }));
  }
  function close() { lb.classList.remove("on"); cam.innerHTML = ""; document.body.classList.remove("dv-open"); lb.dvFigure = lb.dvSource = null; lb.dispatchEvent(new CustomEvent("dv:close")); if (back) back.focus(); back = null }
  Array.prototype.slice.call(document.querySelectorAll("[data-zoom]")).forEach(function (f, i) {
    f.setAttribute("role", "button"); f.setAttribute("tabindex", "0");
    if (!f.getAttribute("aria-label")) f.setAttribute("aria-label", "zoom diagram " + (i + 1));
    f.addEventListener("click", function () { open(f) });
    f.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(f) } });
  });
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
