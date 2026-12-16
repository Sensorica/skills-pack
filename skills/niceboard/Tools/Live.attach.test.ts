// Files in the board's chat drawer: paste images, PDFs and other files into the chat, and see the assistant's
// images there.
import { describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ATTACH_MAX, filesIn, sayImage } from "./attach.ts"
import { drain, inject, listBoards, serve } from "./Live.ts"
import { runPage } from "./shared/pintest.ts"
import { drawerGate } from "./shared/drawer-secret.ts"
// a test never reads or creates the real secret in the user's state directory (demo#503)
process.env.NICEBOARD_DRAWER_SECRET_FILE ??= `${process.env.TMPDIR || "/tmp"}/niceboard-test-secret-${process.pid}`
// These tests exercise the endpoints directly, not the served page that carries the secret (Live.drawer-secret.test.ts covers that).
drawerGate.enforce = false

const BOARD = '<!doctype html><html><head></head><body><div class="zone"></div><script>window.BRAINSTORM_KEY="brainstorm:x.html"</script></body></html>'
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "attach-"))
  writeFileSync(join(dir, "x.html"), BOARD)
  return dir
}
// the shared module the drawer script mounts on (shared/attachments.js): the page carries it in its own script
const ATTACHMENTS = readFileSync(join(import.meta.dir, "shared/attachments.js"), "utf8")
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])

describe("files in the drawer", () => {
  test("a file is written beside the board by the screenshot rule, its folder ignores itself, and the message's FILE lines name it", async () => {
    const dir = fixture(), s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const r = await fetch(`${base}/live/attach?f=x.html&name=${encodeURIComponent("Capture d'écran.png")}`, { method: "POST", headers: { "content-type": "image/png" }, body: PNG })
      expect(r.status).toBe(200)
      const j = await r.json()
      expect(j.file).toMatch(/^x-capture-d-ecran-\d{4}-\d\d-\d\d-\d{4}\.png$/)
      expect(j.marker).toBe(`[image: Capture d'écran.png](attachments/${j.file})`)
      expect(readFileSync(join(dir, "attachments", j.file))).toEqual(Buffer.from(PNG))
      expect(readFileSync(join(dir, "attachments", ".gitignore"), "utf8")).toBe("*\n")
      // the same bytes again are the same file, never a second copy (pm#100: one paste saved twice)
      const j2 = await (await fetch(`${base}/live/attach?f=x.html&name=${encodeURIComponent("Capture d'écran.png")}`, { method: "POST", body: PNG })).json()
      expect(j2.file).toBe(j.file)
      expect(readdirSync(join(dir, "attachments")).filter((f) => f.endsWith(".png"))).toHaveLength(1)
      // a different file of the same name in the same minute does not overwrite the first
      const other = new Uint8Array([...PNG, 1])
      const j3 = await (await fetch(`${base}/live/attach?f=x.html&name=${encodeURIComponent("Capture d'écran.png")}`, { method: "POST", body: other })).json()
      expect(j3.file).not.toBe(j.file)
      // a PDF is a file: its chip shows its size
      const pdf = await (await fetch(`${base}/live/attach?f=x.html&name=plan.pdf`, { method: "POST", headers: { "content-type": "application/pdf" }, body: new Uint8Array(2048) })).json()
      expect(pdf.marker).toMatch(/^\[file: plan\.pdf · 2 KB\]\(attachments\/x-plan-.*\.pdf\)$/)
      // the message carries both; the tail names each by its absolute path
      drain(dir)
      expect((await fetch(`${base}/live/send?f=x.html&kind=chat`, { method: "POST", body: `regarde ça\n\n${j.marker}\n${pdf.marker}` })).ok).toBe(true)
      const told = drain(dir)
      expect(told[0]).toMatch(/^CHAT .* x\.html 4 lines$/)
      expect(told.filter((l) => l.startsWith("FILE "))).toEqual([`FILE ${join(dir, "attachments", j.file)}`, `FILE ${join(dir, "attachments", pdf.file)}`])
      // served as a picture that cannot run, never sniffed
      const got = await fetch(`${base}/attachments/${j.file}`)
      expect(got.headers.get("x-content-type-options")).toBe("nosniff")
      expect(got.headers.get("content-security-policy")).toContain("sandbox")
    } finally { s.stop(true); rmSync(dir, { recursive: true, force: true }) }
  })

  test("empty, nameless and oversized files are refused and nothing is written; a name never leaves the folder", async () => {
    const dir = fixture(), s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      expect((await fetch(`${base}/live/attach?f=x.html&name=a.png`, { method: "POST", body: new Uint8Array(0) })).status).toBe(400)
      expect((await fetch(`${base}/live/attach?f=x.html`, { method: "POST", body: PNG })).status).toBe(400)
      expect((await fetch(`${base}/live/attach?f=x.html&name=big.bin`, { method: "POST", body: new Uint8Array(ATTACH_MAX + 1) })).status).toBe(413)
      expect(existsSync(join(dir, "attachments")) ? readdirSync(join(dir, "attachments")).filter((f) => f !== ".gitignore") : []).toEqual([])
      const j = await (await fetch(`${base}/live/attach?f=x.html&name=${encodeURIComponent("../../etc/passwd")}`, { method: "POST", body: PNG })).json()
      expect(j.file).toMatch(/^x-passwd-.*\.bin$/)
      expect(existsSync(join(dir, "attachments", j.file))).toBe(true)
    } finally { s.stop(true); rmSync(dir, { recursive: true, force: true }) }
  })

  test("an HTML file attached is a sandboxed file, never a board: no live runtime, no board address, not listed", async () => {
    const dir = fixture(), s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const page = "<script>fetch('/live/send?f=x.html&kind=chat',{method:'POST',body:'from the file'})</script>"
      const j = await (await fetch(`${base}/live/attach?f=x.html&name=page.html`, { method: "POST", headers: { "content-type": "text/html" }, body: page })).json()
      expect(j.file).toMatch(/^x-page-.*\.html$/)
      const got = await fetch(`${base}/attachments/${j.file}`)
      expect(got.headers.get("content-security-policy")).toContain("sandbox")
      expect(got.headers.get("x-content-type-options")).toBe("nosniff")
      const text = await got.text()
      expect(text).toBe(page)
      expect(text).not.toContain('id="liveSay"')
      // the attachments folder holds no board: its pages are not listed, and no live endpoint takes one as its board
      expect(listBoards(dir)).toEqual(["x.html"])
      expect((await fetch(`${base}/live/send?f=${j.file}&kind=chat`, { method: "POST", body: "hi" })).status).toBe(404)
      expect((await fetch(`${base}/live/attach?f=${j.file}&name=a.png`, { method: "POST", body: PNG })).status).toBe(404)
    } finally { s.stop(true); rmSync(dir, { recursive: true, force: true }) }
  })

  test("a quote in a file's name stays inside the thumbnail's attributes", () => {
    const out = inject(BOARD, "/d/x.html", "1")
    const { Window } = require("happy-dom")
    const w = new Window() as any
    w.document.write(out.replace(/<script[\s\S]*?<\/script>/g, ""))
    // the drawer draws a message as text; read back through innerHTML, a quote in it comes out bare
    const m = w.document.createElement("div"); m.className = "m you"
    m.textContent = '[image: a" onerror="window.hit=1" x=".png](attachments/x-a-2026-11-10-0000.png)'
    w.document.getElementById("liveMsgs").appendChild(m)
    const script = /<script>\(function\(F\)\{\n([\s\S]*?)\n\}\)\("x\.html"\)<\/script>/.exec(out)![1]!
    new Function("window", "document", ATTACHMENTS)(w, w.document); new Function("F", "window", "document", "fetch", script)("x.html", w, w.document, () => Promise.reject(new Error("no")))
    const img = w.document.querySelector("#liveMsgs .att-img img")
    expect(img).not.toBeNull()
    expect(img.getAttribute("onerror")).toBeNull()
    expect(img.getAttribute("alt")).toBe('a" onerror="window.hit=1" x=".png')
    expect(w.document.querySelector("#liveMsgs .att-img").getAttribute("title")).toBe('a" onerror="window.hit=1" x=".png')
  })

  test("an image opened from the drawer goes full screen above the drawer, and Esc closes the viewer before the drawer", async () => {
    const out = inject(BOARD, "/d/x.html", "1")
    // the drawer stays above every page layer (410); the viewer opened from it must sit higher, the board's own stays below
    expect(out).toContain(".dv.dv-att{z-index:415}")
    // a sent image already in the conversation, as the drawer draws it before the attachment script runs
    const msg = '<div class="m you">[image: shot.png](attachments/x-shot-2026-11-10-0000.png)</div>'
    // the viewer tells its page it closed with a CustomEvent; in a browser that is the page's own, here it must be the DOM's
    const realm = globalThis.CustomEvent, { Window } = require("happy-dom")
    ;(globalThis as any).CustomEvent = new Window().CustomEvent
    let w: any
    try { w = await runPage(out.replace('<div id="liveMsgs" aria-live="polite">', '<div id="liveMsgs" aria-live="polite">' + msg), "http://127.0.0.1:4390/x.html"); (globalThis as any).CustomEvent = w.CustomEvent } catch (e) { globalThis.CustomEvent = realm; throw e }
    try {
    const dv = w.document.getElementById("dv"), say = w.document.getElementById("liveSay")
    w.document.getElementById("liveTab").click()
    expect(say.classList.contains("open")).toBe(true)
    w.document.querySelector("#liveMsgs .att-img").click()
    expect(dv.classList.contains("on")).toBe(true)
    expect(dv.classList.contains("dv-att")).toBe(true)
    w.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    expect(dv.classList.contains("on")).toBe(false)
    expect(dv.classList.contains("dv-att")).toBe(false)
    expect(say.classList.contains("open")).toBe(true)
    } finally { globalThis.CustomEvent = realm }
  })

  test("a marker that names no file of the attachments folder carries no FILE line", () => {
    const dir = fixture()
    writeFileSync(join(dir, "secret.txt"), "no")
    expect(filesIn(dir, "[file: s](attachments/..)\n[file: s](attachments/nothing.png)")).toEqual([])
    rmSync(dir, { recursive: true, force: true })
  })

  test("say --image attaches an image from inside the board's folder, and refuses one outside", () => {
    const dir = fixture(), out = mkdtempSync(join(tmpdir(), "outside-"))
    writeFileSync(join(dir, "cork-sketch.png"), PNG); writeFileSync(join(out, "x.png"), PNG)
    const ok = sayImage(dir, "x", join(dir, "cork-sketch.png"))
    expect(ok.ok && ok.marker).toMatch(/^\[image: cork-sketch\.png\]\(attachments\/x-cork-sketch-.*\.png\)$/)
    // the same image shown again is the file already attached, never a second copy
    const again = sayImage(dir, "x", join(dir, "cork-sketch.png"))
    expect(again.ok && again.marker).toBe(ok.ok && ok.marker)
    expect(readdirSync(join(dir, "attachments")).filter((f) => f.endsWith(".png"))).toHaveLength(1)
    const no = sayImage(dir, "x", join(out, "x.png"))
    expect(no.ok).toBe(false)
    // through the CLI: the reply carries the marker
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "Live.ts"), "say", join(dir, "x.html"), "le croquis", "--image", join(dir, "cork-sketch.png")])
    expect(r.exitCode).toBe(0)
    const last = readFileSync(join(dir, "x.replies.jsonl"), "utf8").trim().split("\n").pop()!
    expect(JSON.parse(last).text).toMatch(/^le croquis\n\n\[image: cork-sketch\.png\]\(attachments\/x-cork-sketch-.*\.png\)$/)
    const refused = Bun.spawnSync(["bun", join(import.meta.dir, "Live.ts"), "say", join(dir, "x.html"), "--image", join(out, "x.png")])
    expect(refused.exitCode).toBe(2)
    rmSync(dir, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true })
  })

  test("the page carries the attachment script, and the zoom viewer when it has none of its own", () => {
    const out = inject(BOARD, "/d/x.html", "1")
    expect(out).toContain("window.liveAttachBlob")
    // the drawer takes its form's first child as its text box: the chips never go inside the form
    const { Window } = require("happy-dom")
    const w = new Window() as any
    w.document.write(out.replace(/<script[\s\S]*?<\/script>/g, ""))
    const script = /<script>\(function\(F\)\{\n([\s\S]*?)\n\}\)\("x\.html"\)<\/script>/.exec(out)![1]!
    new Function("window", "document", ATTACHMENTS)(w, w.document); new Function("F", "window", "document", "fetch", script)("x.html", w, w.document, () => Promise.reject(new Error("no")))
    expect(w.document.querySelector("#liveChat").firstChild.tagName).toBe("TEXTAREA")
    expect(w.document.getElementById("liveFiles").nextElementSibling.id).toBe("liveChat")
    expect(out).toContain('id="dv"')
    expect(out.match(/id="dv"/g)!.length).toBe(1)
    const withViewer = inject(BOARD.replace('<div class="zone">', '<div class="dv" id="dv"></div><div class="zone">'), "/d/x.html", "1")
    expect(withViewer.match(/id="dv"/g)!.length).toBe(1)
  })

  test("a reply box's Send carries its attachments: the tail names each file, the sent copy keeps them, and a path outside the folder is dropped", async () => {
    const dir = fixture(), s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const j = await (await fetch(`${base}/live/attach?f=x.html&name=shot.png`, { method: "POST", headers: { "content-type": "image/png" }, body: PNG })).json()
      drain(dir)
      const text = `## My answers: x\n\n### My reply to Alex\n\nLook\n\n${j.marker}\n`
      expect((await fetch(`${base}/live/send?f=x.html`, { method: "POST", body: text })).ok).toBe(true)
      const told = drain(dir)
      expect(told[0]).toMatch(/^SEND .* x\.html \d+ lines$/)
      expect(told.filter((l) => l.startsWith("FILE "))).toEqual([`FILE ${join(dir, "attachments", j.file)}`])
      const atts = [{ name: "shot.png", type: "image/png", src: `attachments/${j.file}`, marker: j.marker }, { name: "evil", type: "x", src: "../../etc/passwd" }]
      const kept = await (await fetch(`${base}/live/sent?f=x.html`, { method: "POST", body: JSON.stringify({ at: new Date().toISOString(), replies: { "1": { to: "Alex", text: "Look", atts } } }) })).json()
      expect(kept["1"].atts).toHaveLength(1)
      expect(kept["1"].atts[0].src).toBe(`attachments/${j.file}`)
      // a reply of images alone is kept too
      const only = await (await fetch(`${base}/live/sent?f=x.html`, { method: "POST", body: JSON.stringify({ at: new Date().toISOString(), replies: { "2": { to: "Ada", text: "", atts: atts.slice(0, 1) } } }) })).json()
      expect(only["2"].atts).toHaveLength(1)
    } finally { s.stop(true); rmSync(dir, { recursive: true, force: true }) }
  })

  test("a `<` in a file's name never reaches a marker, so the reply box and the drawer both keep the file", async () => {
    const dir = fixture(), s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const j = await (await fetch(`${base}/live/attach?f=x.html&name=${encodeURIComponent("a<b.png")}`, { method: "POST", headers: { "content-type": "image/png" }, body: PNG })).json()
      expect(j.marker).not.toContain("<")
      expect(j.marker).toMatch(/^\[image: a b\.png\]\(attachments\/x-.*\.png\)$/)
      // the server reads it back as a file, and the client module accepts the very item it would build from it
      expect(filesIn(dir, `hello\n\n${j.marker}\n`)).toHaveLength(1)
      const mod = require("./shared/attachments.js")
      expect(mod.good({ name: "a<b.png", type: "image/png", src: `attachments/${j.file}`, marker: j.marker })).toBe(true)
    } finally { s.stop(true); rmSync(dir, { recursive: true, force: true }) }
  })

  test("a file pasted into the drawer chat is uploaded and shows as a chip; a Send while it is still going up is held back", async () => {
    const out = inject(BOARD, "/d/x.html", "1")
    const { Window } = require("happy-dom")
    const w = new Window() as any
    w.document.write(out.replace(/<script[\s\S]*?<\/script>/g, ""))
    const script = /<script>\(function\(F\)\{\n([\s\S]*?)\n\}\)\("x\.html"\)<\/script>/.exec(out)![1]!
    const real = globalThis.fetch, calls: string[] = []
    let land: (v: unknown) => void = () => {}
    globalThis.fetch = ((url: string) => { calls.push(String(url)); return new Promise((r) => { land = r }) }) as any
    try {
      new Function("window", "document", ATTACHMENTS)(w, w.document)
      new Function("F", "window", "document", "fetch", script)("x.html", w, w.document, () => Promise.reject(new Error("no")))
      const form = w.document.getElementById("liveChat")
      let reached = 0
      form.addEventListener("submit", () => { reached++ })
      const e = new w.Event("paste", { bubbles: true, cancelable: true })
      Object.defineProperty(e, "clipboardData", { value: { files: [new w.File([PNG], "shot.png", { type: "image/png" })] } })
      form.querySelector("textarea").dispatchEvent(e)
      expect(e.defaultPrevented).toBe(true)
      await new Promise((r) => setTimeout(r, 80))
      expect(calls[0]).toContain("/live/attach?f=x.html&name=shot.png")
      // still uploading: the chat's own submit never fires
      form.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }))
      expect(reached).toBe(0)
      land({ ok: true, json: async () => ({ ok: true, file: "x-shot-2026-11-19-2040.png", size: 12, marker: "[image: shot.png](attachments/x-shot-2026-11-19-2040.png)" }) })
      await new Promise((r) => setTimeout(r, 80))
      const chips = w.document.getElementById("liveFiles")
      expect(chips.hidden).toBe(false)
      expect(chips.querySelector(".att-chip").textContent).toContain("shot.png")
      expect(w.NB.attachments.busy()).toBe(0)
      // with the chip in place the Send goes
      form.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }))
      expect(reached).toBe(1)
      expect(form.querySelector("textarea").value).toContain("[image: shot.png](attachments/x-shot-2026-11-19-2040.png)")
    } finally { globalThis.fetch = real }
  })

  test("one implementation: the drawer uploads and takes paste and drop through NB.attachments, and the page carries the module once", () => {
    const client = readFileSync(join(import.meta.dir, "attach-client.js"), "utf8")
    expect(client).not.toContain("/live/attach")
    expect(client).not.toContain('addEventListener("paste"')
    expect(client).toContain("NB.attachments.upload(")
    expect(client).toContain("NB.attachments.bind(")
    const out = inject(BOARD, "/d/x.html", "1")
    expect(out.match(/\/\* nb-attachments \*\//g)!.length).toBe(1)
    expect(out).toContain('fetch("/live/attach?f="')
  })
})
