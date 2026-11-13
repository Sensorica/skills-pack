// A copy button that arrives after the page loaded (a Live patch redraws a zone in place) copies like the others.
import { expect, test } from "bun:test"
import { Window } from "happy-dom"
import { COPY_SCRIPT } from "./RenderMarkdown.ts"

const block = (t: string) => `<div class="code"><button class="copy" type="button">Copy</button><pre><code>${t}</code></pre></div>`
test("a button added after load copies its block, and the fallback still serves", () => {
  const w = new Window({ url: "http://localhost/p.html" }) as any
  w.document.write(`<html><body><section id="z1">${block("first")}</section></body></html>`)
  const copied: string[] = []
  w.document.execCommand = () => { const t = w.document.querySelector("textarea"); copied.push(t ? t.value : ""); return true }
  new Function("window", "document", "navigator", "setTimeout", COPY_SCRIPT.replace(/<\/?script>/g, ""))(w, w.document, w.navigator, w.setTimeout.bind(w))
  // the patch: the zone is redrawn with a new block and a new button
  w.document.getElementById("z1").innerHTML = block("patched text")
  const b = w.document.querySelector("#z1 button.copy")
  b.dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
  expect(copied).toEqual(["patched text"])
  expect(b.textContent).toBe("Copied")
})
