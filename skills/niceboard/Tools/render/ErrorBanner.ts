/**
 * ErrorBanner: the "board error" strip every board template shows when its own scripts fail.
 *
 * Board, meeting and PR pages each inlined their own copy until 2026-10-19, and each listened to
 * every `error` and `unhandledrejection` on the window. A browser extension's injected script runs
 * in that window too, so MetaMask's inpage.js put "board error: Failed to connect to MetaMask" on
 * every board the user opened in Brave. Errors whose file or stack points at an extension are now
 * skipped, and the banner carries a × that hides it and clears it, so the next real error shows
 * alone. The look is the shared `:where()` default below (ERRS_CSS): a template that places the banner
 * differently (board, interfaces, requirements, pr, meeting) writes its own `.errs` rule, which overrides
 * the default property by property, and none of them is what hides it: the div carries an inline
 * `style="display:none"`, which beats any template rule, so the banner is hidden until a real error
 * shows whatever a template's CSS says. Until 2026-11-15 hiding was each template's job, and seven
 * of them (issues, architecture, codeexplain, prototype, proofs, batch, dogfood) never wrote the
 * rule, so the empty banner's × sat at the bottom left of every such page. ERRS_SCRIPT sets
 * `display:block` on an error and `display:none` on dismiss, both inline, so the inline start is
 * consistent with it. A template's CSS may still set position, colour and size, and should not
 * set `display` on `.errs`: only the script does.
 *
 * Since ERRS_HTML is the one block every template emits, ahead of its own scripts, the context menu every niceboard
 * carries rides in it (shared/contextmenu.ts, 2026-11-02): a template, today's or the next one, gets the menu by
 * emitting the banner, and nothing else in it changes. The hover card on PR and issue links rides the same way
 * (shared/linkpreview.ts, 2026-11-17); its data is embedded by the CLI after the page is built. So do the dialogs that replace the
 * browser's alert(), confirm() and prompt() (shared/dialog.ts, 2026-11-20): window.NB.dialog.confirm and .alert.
 */
import { type Lang, chromeFor } from "../shared/chrome.ts"
import { CONTEXTMENU_HTML } from "../shared/contextmenu.ts"
import { PLACE_HTML } from "../shared/place.ts"
import { LINKPREVIEW_HTML } from "../shared/linkpreview.ts"
import { DIALOG_HTML } from "../shared/dialog.ts"

/**
 * The default look of the banner, carried by ERRS_HTML so a template with no `.errs` rule of its own (issues, which
 * also builds implementation, architecture, batch, codeexplain, dogfood, proofs, prototype) still shows a styled strip, not a bare
 * default button and run-on text.
 * The background is its own token, `--errs-bg`, not `--bad`: white text on the dark theme's `--bad` (#e07070) is 3.1:1,
 * and `--bad` keeps its meaning elsewhere. #a33 gives 6.5:1 in light, #8c2b2b 8.4:1 in dark, both above AA (4.5:1);
 * the template rules above set no background, so every template gets them. `:where()` gives it zero specificity, so any rule a template
 * writes for `.errs` or `.errs-x` wins whatever the source order. It never sets `display`: only the script does.
 */
export const ERRS_CSS = `<style>:root{--errs-bg:#a33}@media(prefers-color-scheme:dark){:root{--errs-bg:#8c2b2b}}:where(.errs){position:fixed;left:1rem;bottom:1rem;z-index:400;box-sizing:border-box;max-width:min(60rem,calc(100vw - 2rem));padding:.5rem .8rem;background:var(--errs-bg,#a33);color:#fff;font:.8rem/1.4 var(--mono,ui-monospace,SFMono-Regular,Menlo,monospace);white-space:pre-wrap;overflow-wrap:anywhere;border-radius:8px;box-shadow:0 4px 18px rgba(0,0,0,.35)}:where(.errs-x){float:right;margin:0 0 0 1rem;padding:0 .3rem;background:none;border:0;color:inherit;font:inherit;font-size:1.1rem;line-height:1;cursor:pointer}:where(.errs-x):focus-visible{outline:2px solid #fff;outline-offset:2px}</style>`

export const errsHtml = (lang: Lang = "en") => `${ERRS_CSS}<div class="errs" id="errs" role="alert" style="display:none"><button type="button" class="errs-x" id="errsX" aria-label="${chromeFor(lang)("errs.dismiss")}">×</button><span id="errsMsg"></span></div>\n${PLACE_HTML}\n${CONTEXTMENU_HTML}\n${LINKPREVIEW_HTML}\n${DIALOG_HTML}`
export const ERRS_HTML = errsHtml()

export const ERRS_SCRIPT = `(function(){var ext=/(chrome|moz|safari-web)-extension:/,benign=/^ResizeObserver loop (completed with undelivered notifications|limit exceeded)/,seen=[],count=Object.create(null);function show(m){var e=document.getElementById("errs"),t=document.getElementById("errsMsg");if(count[m])count[m]++;else{count[m]=1;seen.push(m)}t.textContent=seen.map(function(k){return "board error: "+k+(count[k]>1?" \u00d7"+count[k]:"")}).join("\\n");e.style.display="block"}document.getElementById("errsX").addEventListener("click",function(){document.getElementById("errs").style.display="none";document.getElementById("errsMsg").textContent="";seen=[];count=Object.create(null)});window.addEventListener("error",function(ev){if(ext.test(ev.filename||"")||benign.test(ev.message||""))return;show(ev.message+(ev.filename?" ("+ev.filename.split("/").pop()+":"+ev.lineno+")":""))});window.addEventListener("unhandledrejection",function(ev){var r=ev.reason;if(ext.test(String(r&&r.stack||""))||ext.test(String(r)))return;show(String(r&&r.message||r))})})();`

