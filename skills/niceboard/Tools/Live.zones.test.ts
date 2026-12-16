// Zones on an image in the drawer.
import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { imageSize, zoneLine, zonesIn } from "./attach.ts"
import { drain, inject, serve } from "./Live.ts"
import { runPage } from "./shared/pintest.ts"
import { drawerGate } from "./shared/drawer-secret.ts"
// a test never reads or creates the real secret in the user's state directory (demo#503)
process.env.NICEBOARD_DRAWER_SECRET_FILE ??= `${process.env.TMPDIR || "/tmp"}/niceboard-test-secret-${process.pid}`
// These tests exercise the endpoints directly, not the served page that carries the secret (Live.drawer-secret.test.ts covers that).
drawerGate.enforce = false

const Z = new Function(readFileSync(join(import.meta.dir, "zone-math.js"), "utf8") + "\nreturn NB_ZONE")() as any
// a PNG header of a given size: signature, IHDR length and tag, width, height
function png(w: number, h: number) {
  const b = new Uint8Array(33); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h)
  return b
}

describe("the geometry of a zone", () => {
  test("a rectangle drawn over the image at any zoom and pan names the same fractions, and they draw back on the same place", () => {
    const f0 = [0.25, 0.4, 0.3, 0.1]
    for (const [s, dx, dy] of [[0.5, 10, 20], [1, -40, 5], [3.2, 300, -120], [7, -900, -600]]) {
      const img = { left: dx!, top: dy!, width: 800 * s!, height: 600 * s! }
      const drawn = Z.fromFractions(f0, img)
      expect(Z.toFractions(drawn, img)).toEqual(f0)
    }
  })
  test("a rectangle that spills past the image is clamped to it", () => {
    expect(Z.toFractions({ left: -50, top: -50, width: 100, height: 100 }, { left: 0, top: 0, width: 200, height: 100 })).toEqual([0, 0, 0.25, 0.5])
  })
  test("a marker carries the zone and the comment on one line, and parses back", () => {
    const m = Z.marker([0.1, 0.2, 0.3, 0.4], "attachments/x.png", "ce bouton\nest coupé")
    expect(m).toBe("[zone: 0.1,0.2,0.3,0.4](attachments/x.png) ce bouton est coupé")
    expect(Z.parse(m)).toEqual({ f: [0.1, 0.2, 0.3, 0.4], label: "", path: "attachments/x.png", text: "ce bouton est coupé" })
  })
  test("a label rides in the marker, cleaned of what would break it, and parses back", () => {
    const m = Z.marker([0.1, 0.2, 0.3, 0.4], "attachments/x.png", "trop serré", "bug")
    expect(m).toBe("[zone: 0.1,0.2,0.3,0.4 · bug](attachments/x.png) trop serré")
    expect(Z.parse(m)).toEqual({ f: [0.1, 0.2, 0.3, 0.4], label: "bug", path: "attachments/x.png", text: "trop serré" })
    expect(Z.label('à [revoir] (vite) · "x"\nfin')).toBe("à revoir vite x fin")
    expect(Z.label("x".repeat(60))).toHaveLength(40)
    // no label, no dot
    expect(Z.marker([0.1, 0.2, 0.3, 0.4], "attachments/x.png", "", "")).toBe("[zone: 0.1,0.2,0.3,0.4](attachments/x.png)")
  })
  test("image sizes are read from PNG, GIF and JPEG headers", () => {
    expect(imageSize(png(800, 600))).toEqual({ w: 800, h: 600 })
    expect(imageSize(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x01, 0xf0, 0x00]))).toEqual({ w: 320, h: 240 })
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03])
    expect(imageSize(jpg)).toEqual({ w: 640, h: 480 })
    expect(imageSize(new TextEncoder().encode("<svg/>"))).toBeNull()
  })
})

describe("a zone goes out as a message and the tail names it", () => {
  test("the ZONE line gives the image, the fractions and the pixels; a bad zone is dropped", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zones-"))
    writeFileSync(join(dir, "x.html"), '<!doctype html><html><head></head><body><script>window.BRAINSTORM_KEY="brainstorm:x.html"</script></body></html>')
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const j = await (await fetch(`${base}/live/attach?f=x.html&name=capture.png`, { method: "POST", body: png(800, 600) })).json()
      const zone = `[zone: 0.25,0.4,0.3,0.1](attachments/${j.file}) ce bouton est coupé`
      expect(zonesIn(dir, zone)[0]).toMatchObject({ f: [0.25, 0.4, 0.3, 0.1], px: [200, 240, 240, 60], text: "ce bouton est coupé" })
      // a zone past the image's edge, or on no attachment, is not a zone
      expect(zonesIn(dir, `[zone: 0.9,0.1,0.3,0.1](attachments/${j.file})\n[zone: 0.1,0.1,0.1,0.1](attachments/none.png)`)).toEqual([])
      drain(dir)
      await fetch(`${base}/live/send?f=x.html&kind=chat`, { method: "POST", body: `regarde\n${zone}` })
      const told = drain(dir)
      expect(told.filter((l) => l.startsWith("ZONE "))).toEqual([`ZONE ${join(dir, "attachments", j.file)} 0.25,0.4,0.3,0.1 px 200,240,240,60`])
      expect(zoneLine(zonesIn(dir, zone)[0]!)).toBe(told.find((l) => l.startsWith("ZONE "))!)
      // a labelled zone names its label on the ZONE line
      const labelled = `[zone: 0.25,0.4,0.3,0.1 · idée](attachments/${j.file}) et si on aérait`
      expect(zonesIn(dir, labelled)[0]).toMatchObject({ label: "idée", text: "et si on aérait" })
      expect(zoneLine(zonesIn(dir, labelled)[0]!)).toBe(`ZONE ${join(dir, "attachments", j.file)} 0.25,0.4,0.3,0.1 px 200,240,240,60 label="idée"`)
    } finally { s.stop(true); rmSync(dir, { recursive: true, force: true }) }
  })
})

describe("a zone in the drawer", () => {
  test("a sent zone draws on its image at its fractions, with its label and comment, and a quote in the comment stays text", () => {
    const BOARD = '<!doctype html><html><head></head><body><div class="zone"></div><script>window.BRAINSTORM_KEY="brainstorm:x.html"</script></body></html>'
    const out = inject(BOARD, "/d/x.html", "1")
    const { Window } = require("happy-dom")
    const w = new Window() as any
    w.document.write(out.replace(/<script[\s\S]*?<\/script>/g, ""))
    const m = w.document.createElement("div"); m.className = "m you"
    m.textContent = 'look\n[zone: 0.1,0.2,0.3,0.25 · bug](attachments/x-shot-2026-11-10-0000.png) cut here" onclick="window.hit=1'
    w.document.getElementById("liveMsgs").appendChild(m)
    const script = /<script>\(function\(F\)\{\n([\s\S]*?)\n\}\)\("x\.html"\)<\/script>/.exec(out)![1]!
    new Function("window", "document", readFileSync(join(import.meta.dir, "shared/attachments.js"), "utf8"))(w, w.document)
    new Function("F", "window", "document", "fetch", script)("x.html", w, w.document, () => Promise.reject(new Error("no")))
    const z = w.document.querySelector("#liveMsgs .att-zone")
    expect(z).not.toBeNull()
    expect(z.getAttribute("data-path")).toBe("attachments/x-shot-2026-11-10-0000.png")
    expect(z.getAttribute("data-f")).toBe("0.1,0.2,0.3,0.25")
    expect(z.getAttribute("data-label")).toBe("bug")
    expect(z.getAttribute("onclick")).toBeNull()
    expect(z.getAttribute("data-text")).toBe('cut here" onclick="window.hit=1')
    expect(z.querySelector(".zlabel").textContent).toBe("bug")
    expect(z.querySelector(".zimg img").getAttribute("src")).toBe("attachments/x-shot-2026-11-10-0000.png")
    const box = z.querySelector(".zimg i").getAttribute("style")
    expect(box).toContain("left:10.00%"); expect(box).toContain("top:20.00%"); expect(box).toContain("width:30.00%"); expect(box).toContain("height:25.00%")
    expect(z.querySelector(".ztext").textContent).toBe('cut here" onclick="window.hit=1')
  })

  test("an image marker after a zone marker on one line is drawn once, apart from the zone, with no stray attribute (demo#602)", () => {
    const BOARD = '<!doctype html><html><head></head><body><div class="zone"></div><script>window.BRAINSTORM_KEY="brainstorm:x.html"</script></body></html>'
    const out = inject(BOARD, "/d/x.html", "1")
    const { Window } = require("happy-dom")
    const w = new Window() as any
    w.document.write(out.replace(/<script[\s\S]*?<\/script>/g, ""))
    const m = w.document.createElement("div"); m.className = "m you"
    m.textContent = '[zone: 0.1,0.1,0.2,0.2](attachments/s.png) c [image: N onmouseover=x](attachments/a.png) <img src=x onerror=window.hit=1>'
    w.document.getElementById("liveMsgs").appendChild(m)
    const script = /<script>\(function\(F\)\{\n([\s\S]*?)\n\}\)\("x\.html"\)<\/script>/.exec(out)![1]!
    new Function("window", "document", readFileSync(join(import.meta.dir, "shared/attachments.js"), "utf8"))(w, w.document)
    new Function("F", "window", "document", "fetch", script)("x.html", w, w.document, () => Promise.reject(new Error("no")))
    const zones = w.document.querySelectorAll("#liveMsgs .att-zone")
    expect(zones.length).toBe(1)
    const z = zones[0]
    expect(z.getAttributeNames().sort()).toEqual(["class", "data-f", "data-label", "data-path", "data-text", "role", "tabindex"])
    expect(z.getAttribute("data-text")).toBe("c")
    expect(z.querySelector(".ztext").textContent).toBe("c")
    // the image is its own element beside the zone, not inside it, and it carries no handler
    const imgs = w.document.querySelectorAll("#liveMsgs .att-img")
    expect(imgs.length).toBe(1)
    expect(z.contains(imgs[0])).toBe(false)
    expect(imgs[0].getAttribute("title")).toBe("N onmouseover=x")
    expect(w.document.querySelectorAll("#liveMsgs img").length).toBe(2)
    expect(w.document.querySelector("#liveMsgs [onmouseover], #liveMsgs [onerror]")).toBeNull()
    // what follows the image stays text
    expect(m.textContent).toContain("<img src=x onerror=window.hit=1>")
  })

  test("a zone's image opens above the drawer from its thumbnail, with annotate a zone, and Esc lowers it again", async () => {
    const BOARD = '<!doctype html><html><head></head><body><div class="zone"></div><script>window.BRAINSTORM_KEY="brainstorm:x.html"</script></body></html>'
    const out = inject(BOARD, "/d/x.html", "1")
    const msg = '<div class="m you">[zone: 0.1,0.2,0.3,0.25 · bug](attachments/x-shot-2026-11-10-0000.png) cut here</div>'
    // the viewer tells its page it opened and closed with CustomEvents; in a browser they are the page's own
    const realm = globalThis.CustomEvent, { Window } = require("happy-dom")
    ;(globalThis as any).CustomEvent = new Window().CustomEvent
    try {
      const w = await runPage(out.replace('<div id="liveMsgs" aria-live="polite">', '<div id="liveMsgs" aria-live="polite">' + msg), "http://127.0.0.1:4390/x.html")
      ;(globalThis as any).CustomEvent = w.CustomEvent
      const dv = w.document.getElementById("dv")
      w.document.getElementById("liveTab").click()
      w.document.querySelector("#liveMsgs .att-zone .zimg").click()
      expect(dv.classList.contains("on")).toBe(true)
      expect(dv.classList.contains("dv-att")).toBe(true)
      expect(w.document.querySelector(".dv-zbtn").hidden).toBe(false)
      w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
      expect(dv.classList.contains("dv-att")).toBe(false)
    } finally { globalThis.CustomEvent = realm }
  })
})

// Zones waiting to go, and the words of a zone box being typed, are kept in localStorage per attachment, given back as
// chips after a reload, and handed to the chat box's own draft when the message goes.
describe("zones waiting to go survive a reload", () => {
  const BOARD = '<!doctype html><html><head></head><body><div class="zone"></div><script>window.BRAINSTORM_KEY="brainstorm:x.html"</script></body></html>'
  const KS = "brainstorm:x.html:v1", IMG = "attachments/x-shot-2026-11-10-0000.png", OTHER = "attachments/x-autre-2026-11-10-0001.png"
  const msg = `<div class="m you">[zone: 0.1,0.2,0.3,0.25 · bug](${IMG}) cut here</div>`
  const seeded = (extra: Record<string, unknown> = {}) => (w: any) => {
    const put: Record<string, unknown> = { [KS + ":zones"]: [IMG, OTHER], [KS + ":zones:" + IMG]: [{ path: IMG, f: [0.5, 0.5, 0.2, 0.2], text: "le bouton déborde", label: "à revoir" }], [KS + ":zones:" + OTHER]: [{ path: OTHER, f: [0.1, 0.1, 0.1, 0.1], text: "autre image", label: "" }], ...extra }
    for (const [k, v] of Object.entries(put)) w.localStorage.setItem(k, JSON.stringify(v))
  }
  async function open(pre?: (w: any) => void, search = "") {
    const out = inject(BOARD, "/d/x.html", "1")
    const realm = globalThis.CustomEvent, { Window } = require("happy-dom")
    ;(globalThis as any).CustomEvent = new Window().CustomEvent
    try {
      const w = await runPage(out.replace('<div id="liveMsgs" aria-live="polite">', '<div id="liveMsgs" aria-live="polite">' + msg), "http://127.0.0.1:4390/x.html" + search, pre)
      ;(globalThis as any).CustomEvent = w.CustomEvent
      return w
    } finally { globalThis.CustomEvent = realm }
  }
  const chipText = (w: any) => [...w.document.querySelectorAll("#liveFiles .att-chip")].map((c: any) => c.textContent)

  test("a reload gives every waiting zone back as a chip, each with its own attachment, label « à revoir » and comment", async () => {
    const w = await open(seeded())
    expect(chipText(w).some((t: string) => t.includes("à revoir") && t.includes("x-shot-2026-11-10-0000.png"))).toBe(true)
    expect(chipText(w).some((t: string) => t.includes("x-autre-2026-11-10-0001.png"))).toBe(true)
    // each attachment keeps its own key: removing the other image's zone leaves this one's untouched
    const bs = [...w.document.querySelectorAll("#liveFiles .att-chip button")] as any[]
    const i = chipText(w).findIndex((t: string) => t.includes("x-autre"))
    bs[i].click()
    expect(w.localStorage.getItem(KS + ":zones:" + OTHER)).toBeNull()
    expect(JSON.parse(w.localStorage.getItem(KS + ":zones:" + IMG))[0]).toMatchObject({ text: "le bouton déborde", label: "à revoir" })
    expect(JSON.parse(w.localStorage.getItem(KS + ":zones"))).toEqual([IMG])
  })

  test("each keystroke in a zone box is kept, and a reload brings those words back as that zone", async () => {
    const w = await open(seeded())
    // the viewer announces dv:open with a CustomEvent; in a browser it is the page's own, here it must be happy-dom's or the
    // dispatch throws inside the viewer's open and the chip's box is never reached (the same swap the test above makes)
    const realm = globalThis.CustomEvent
    ;(globalThis as any).CustomEvent = w.CustomEvent
    try {
    w.document.getElementById("liveTab").click()
    // a waiting zone's chip opens its image in the viewer with its box
    const chip = [...w.document.querySelectorAll("#liveFiles .att-chip")].find((c: any) => c.textContent.includes("x-shot")) as any
    chip.dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    await Bun.sleep(80)
    const ta = w.document.querySelector(".dv-zbox textarea")
    expect(ta).not.toBeNull()
    expect(ta.value).toBe("le bouton déborde")
    ta.value = "à revoir : trop serré"; ta.dispatchEvent(new w.Event("input", { bubbles: true }))
    expect(JSON.parse(w.localStorage.getItem(KS + ":zonebox"))).toMatchObject({ path: IMG, f: [0.5, 0.5, 0.2, 0.2], text: "à revoir : trop serré" })
    const kept: Record<string, string> = {}
    for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); kept[k] = w.localStorage.getItem(k) }
    const again = await open((x: any) => { for (const [k, v] of Object.entries(kept)) x.localStorage.setItem(k, v) })
    expect(JSON.parse(again.localStorage.getItem(KS + ":zones:" + IMG))).toEqual([{ path: IMG, f: [0.5, 0.5, 0.2, 0.2], text: "à revoir : trop serré", label: "à revoir" }])
    expect(again.localStorage.getItem(KS + ":zonebox")).toBeNull()
    } finally { globalThis.CustomEvent = realm }
  })

  test("when the message goes, the zones move into the chat box's draft and their keys are dropped", async () => {
    const w = await open(seeded())
    w.document.getElementById("liveChat").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }))
    expect(w.localStorage.getItem(KS + ":zones")).toBeNull()
    expect(w.localStorage.getItem(KS + ":zones:" + IMG)).toBeNull()
    expect(w.localStorage.getItem(KS + ":chatdraft")).toContain(`(${IMG}) le bouton déborde`)
  })

  test("an ephemeral view restores no zone and keeps none", async () => {
    const w = await open(seeded(), "?ephemeral")
    expect(chipText(w)).toEqual([])
    expect(JSON.parse(w.localStorage.getItem(KS + ":zones"))).toEqual([IMG, OTHER])
  })
})
