// The dead-key fence in a real Chrome. happy-dom has no IME, so mdlive.deadkey.test.ts holds the invariants and this file shows the
// browser's own behaviour: a headless Chrome on the machine, driven over its DevTools protocol with the events a dead key produces
// (Input.imeSetComposition for the accent waiting for its letter, Input.insertText for the commit). It is a regression test of
// Chrome's composition code against the box, not a check of any page, and it runs only when asked: NB_CHROME_IME=1.
//
// Measured on today's box before the fix, from "# Hello \n\n## World\n\n": three dead backticks gave "````" (the first
// composition dropped, its character kept, the commit typed again); under IBus the same drop let the space through, "` ``".
import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const CHROME = ["/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => { try { return !!readFileSync(p).length } catch { return false } })
const on = process.env.NB_CHROME_IME === "1" && !!CHROME

describe.skipIf(!on)("a dead key in a real Chrome (NB_CHROME_IME=1)", () => {
  test("three dead backticks on a new line are a fence, in the reply and the closing line alike", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mdlive-ime-"))
    const page = join(dir, "page.html")
    writeFileSync(page, `<!doctype html><meta charset=utf-8><style>${readFileSync(join(import.meta.dir, "mdlive.css"), "utf8")}</style><textarea id=t></textarea><script>${readFileSync(join(import.meta.dir, "mdlive.js"), "utf8")}</script><script>NB.mdLive.attach(document.getElementById("t"))</script>`)
    const port = 9400 + Math.floor(Math.random() * 400)
    const proc = Bun.spawn([CHROME!, "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${join(dir, "profile")}`, "--no-first-run", "about:blank"], { stdout: "ignore", stderr: "ignore" })
    try {
      let ws: WebSocket | null = null
      for (let i = 0; i < 60 && !ws; i++) {
        try { const l = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(1000) })).json(); const p = l.find((x: { type: string }) => x.type === "page"); if (p) ws = new WebSocket(p.webSocketDebuggerUrl) } catch { /* not up yet */ }
        await Bun.sleep(200)
      }
      if (ws!.readyState !== 1) await new Promise((r) => (ws!.onopen = r))
      let id = 0
      const pend = new Map<number, (v: unknown) => void>()
      ws!.onmessage = (m) => { const d = JSON.parse(String(m.data)); pend.get(d.id)?.(d); pend.delete(d.id) }
      const send = (method: string, params: object = {}) => new Promise<any>((r) => { const i = ++id; pend.set(i, r); ws!.send(JSON.stringify({ id: i, method, params })) })
      const ev = async (e: string) => (await send("Runtime.evaluate", { expression: e, returnByValue: true })).result?.result?.value
      const key = async (k: string, extra: object = {}) => { await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, text: k, ...extra }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: k }); await Bun.sleep(30) }
      const enter = async () => { await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }); await send("Input.dispatchKeyEvent", { type: "char", key: "Enter", text: "\r" }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }); await Bun.sleep(40) }
      // the French dead backtick (AltGr+7), then the space that commits it alone
      const deadBacktick = async () => {
        await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Dead", code: "Digit7", windowsVirtualKeyCode: 229 }); await Bun.sleep(30)
        await send("Input.imeSetComposition", { text: "`", selectionStart: 1, selectionEnd: 1 }); await Bun.sleep(40)
        await send("Input.insertText", { text: "`" }); await Bun.sleep(40)
      }
      await send("Page.enable"); await send("Page.navigate", { url: "file://" + page }); await Bun.sleep(800)
      await ev(`document.querySelector(".mdlive").focus()`)
      // the box has had a key before, as it has when a reader types into it
      await key("a"); await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 })
      await ev(`(()=>{const t=document.getElementById("t");t.value="# Hello \\n\\n## World\\n\\n";t.setSelectionRange(t.value.length,t.value.length)})()`)
      for (let i = 0; i < 3; i++) await deadBacktick()
      for (const c of "ts") await key(c)
      await enter()
      for (const c of "const ok = 1;") await key(c)
      await enter()
      for (let i = 0; i < 3; i++) await deadBacktick()
      expect(await ev(`document.getElementById("t").value`)).toBe("# Hello \n\n## World\n\n```ts\nconst ok = 1;\n```")
    } finally {
      proc.kill()
      await Bun.sleep(300)
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
