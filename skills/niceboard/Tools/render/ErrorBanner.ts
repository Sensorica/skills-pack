/**
 * ErrorBanner: the "board error" strip every board template shows when its own scripts fail.
 *
 * Board, meeting and PR pages each inlined their own copy until 2026-10-19, and each listened to
 * every `error` and `unhandledrejection` on the window. A browser extension's injected script runs
 * in that window too, so MetaMask's inpage.js put "board error: Failed to connect to MetaMask" on
 * every board the user opened in Brave. Errors whose file or stack points at an extension are now
 * skipped, and the banner carries a × that hides it and clears it, so the next real error shows
 * alone. Each template keeps its own `.errs` and `.errs-x` rules in its CSS, since each places
 * the banner differently.
 *
 * Since ERRS_HTML is the one block every template emits, ahead of its own scripts, the context menu every niceboard
 * carries rides in it (shared/contextmenu.ts, 2026-11-02): a template, today's or the next one, gets the menu by
 * emitting the banner, and nothing else in it changes.
 */
import { CONTEXTMENU_HTML } from "../shared/contextmenu.ts"

export const ERRS_HTML = `<div class="errs" id="errs" role="alert"><button type="button" class="errs-x" id="errsX" aria-label="dismiss board errors">×</button><span id="errsMsg"></span></div>\n${CONTEXTMENU_HTML}`

export const ERRS_SCRIPT = `(function(){var ext=/(chrome|moz|safari-web)-extension:/;function show(m){var e=document.getElementById("errs"),t=document.getElementById("errsMsg");e.style.display="block";t.textContent+=(t.textContent?"\\n":"")+"board error: "+m}document.getElementById("errsX").addEventListener("click",function(){document.getElementById("errs").style.display="none";document.getElementById("errsMsg").textContent=""});window.addEventListener("error",function(ev){if(ext.test(ev.filename||""))return;show(ev.message+(ev.filename?" ("+ev.filename.split("/").pop()+":"+ev.lineno+")":""))});window.addEventListener("unhandledrejection",function(ev){var r=ev.reason;if(ext.test(String(r&&r.stack||""))||ext.test(String(r)))return;show(String(r&&r.message||r))})})();`

