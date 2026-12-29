import { Window } from "happy-dom"
import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "../Board.ts"
import { buildMeeting } from "../meeting/Meeting.ts"
import { ERRS_HTML, ERRS_SCRIPT } from "./ErrorBanner.ts"

function page() {
  const w = new Window({ url: "http://localhost/x.html" }) as any
  w.document.write(`<body>${ERRS_HTML}</body>`)
  new Function("window", "document", ERRS_SCRIPT)(w, w.document)
  const banner = w.document.getElementById("errs")
  const text = () => w.document.getElementById("errsMsg").textContent as string
  const shown = () => banner.style.display === "block"
  const error = (message: string, filename: string) => w.dispatchEvent(new w.ErrorEvent("error", { message, filename, lineno: 7 }))
  const rejection = (reason: unknown) => {
    const ev = new w.Event("unhandledrejection")
    ev.reason = reason
    w.dispatchEvent(ev)
  }
  return { w, banner, text, shown, error, rejection }
}

describe("the board error banner", () => {
  test("an error from the board's own page shows, with its file and line", () => {
    const p = page()
    p.error("boom", "http://localhost/x.html")
    expect(p.shown()).toBe(true)
    expect(p.text()).toBe("board error: boom (x.html:7)")
  })

  test("an error raised by an extension script is ignored", () => {
    const p = page()
    p.error("Failed to connect to MetaMask", "chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn/scripts/inpage.js")
    p.error("x", "moz-extension://abc/content.js")
    expect(p.shown()).toBe(false)
    expect(p.text()).toBe("")
  })

  test("a rejection whose stack or text points at an extension is ignored, the board's own still shows", () => {
    const p = page()
    const metamask = new Error("Failed to connect to MetaMask")
    metamask.stack = "Error: Failed to connect to MetaMask\n    at s (chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn/scripts/inpage.js:1:16512)"
    p.rejection(metamask)
    p.rejection("safari-web-extension://x/inject.js failed")
    expect(p.shown()).toBe(false)
    p.rejection(new Error("save failed"))
    expect(p.shown()).toBe(true)
    expect(p.text()).toBe("board error: save failed")
  })

  test("the × is a labelled button that hides and clears the banner, and a later error shows alone", () => {
    const p = page()
    const x = p.w.document.getElementById("errsX")
    expect(x.tagName).toBe("BUTTON")
    expect(x.getAttribute("aria-label")).toBe("dismiss board errors")
    p.error("first", "http://localhost/x.html")
    x.click()
    expect(p.shown()).toBe(false)
    expect(p.text()).toBe("")
    p.error("second", "http://localhost/x.html")
    expect(p.shown()).toBe(true)
    expect(p.text()).toBe("board error: second (x.html:7)")
  })
})

describe("every template carries the one banner", () => {
  test("a built board emits the banner and its script", () => {
    const dir = mkdtempSync(join(tmpdir(), "board-errs-"))
    writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
    const html = buildBoard(parseBoard("# T\n\nbody\n"), { out: join(dir, "x.html"), source: "x.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
    expect(html).toContain(ERRS_HTML)
    expect(html).toContain(ERRS_SCRIPT)
  })

  test("a built meeting page emits the banner and its script", () => {
    const dir = mkdtempSync(join(tmpdir(), "meeting-errs-"))
    const src = "---\ntemplate: meeting\ntopic: \"T\"\n---\n\n# T\n\n## TL;DR\n\nDone.\n"
    const html = buildMeeting(src, { out: join(dir, "m.html"), source: "m.md" })
    expect(html).toContain(ERRS_HTML)
    expect(html).toContain(ERRS_SCRIPT)
  })

  test("board, meeting and PR templates take it from here, with no copy of their own", () => {
    for (const f of ["../Board.ts", "../meeting/Meeting.ts", "../pr/PR.ts"]) {
      const src = readFileSync(join(import.meta.dir, f), "utf8")
      expect(src).toContain("${ERRS_HTML}")
      expect(src).toContain("${ERRS_SCRIPT}")
      expect(src).not.toContain('"board error: "')
    }
  })
})
