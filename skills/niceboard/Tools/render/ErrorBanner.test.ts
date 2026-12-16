import { Window } from "happy-dom"
import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "../Board.ts"
import { buildMeeting } from "../meeting/Meeting.ts"
import { ERRS_CSS, ERRS_HTML, ERRS_SCRIPT } from "./ErrorBanner.ts"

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

describe("the banner's noise filters", () => {
  test("the browser's own ResizeObserver notices are not board errors", () => {
    const p = page()
    p.error("ResizeObserver loop completed with undelivered notifications.", "http://localhost/x.html")
    p.error("ResizeObserver loop limit exceeded", "http://localhost/x.html")
    expect(p.shown()).toBe(false)
    expect(p.text()).toBe("")
    p.error("real failure", "http://localhost/x.html")
    expect(p.text()).toBe("board error: real failure (x.html:7)")
  })

  test("an identical message is counted, not appended again, and distinct ones sit on their own lines", () => {
    const p = page()
    p.error("boom", "http://localhost/x.html")
    p.error("boom", "http://localhost/x.html")
    p.error("boom", "http://localhost/x.html")
    expect(p.text()).toBe("board error: boom (x.html:7) \u00d73")
    p.error("other", "http://localhost/x.html")
    expect(p.text()).toBe("board error: boom (x.html:7) \u00d73\nboard error: other (x.html:7)")
  })

  test("a message named like an Object property is still counted from one", () => {
    const p = page()
    p.error("toString", "")
    p.error("constructor", "")
    p.error("toString", "")
    expect(p.text()).toBe("board error: toString \u00d72\nboard error: constructor")
  })

  test("dismissing forgets the counts, so the same message shows once again", () => {
    const p = page()
    p.error("boom", "http://localhost/x.html")
    p.error("boom", "http://localhost/x.html")
    p.w.document.getElementById("errsX").click()
    p.error("boom", "http://localhost/x.html")
    expect(p.text()).toBe("board error: boom (x.html:7)")
  })
})

describe("the banner's shared default style", () => {
  test("ERRS_HTML carries it: fixed, themed with a fallback, pre-wrapped, the × floated top-right, a focus ring, and no display", () => {
    expect(ERRS_HTML.startsWith(ERRS_CSS)).toBe(true)
    expect(ERRS_CSS).toContain("position:fixed")
    expect(ERRS_CSS).toContain("var(--errs-bg,")
    expect(ERRS_CSS).toContain("var(--mono,")
    expect(ERRS_CSS).toContain("white-space:pre-wrap")
    expect(ERRS_CSS).toContain("float:right")
    expect(ERRS_CSS).toContain(":where(.errs-x):focus-visible")
    expect(ERRS_CSS).not.toMatch(/display\s*:/)
  })

  test("white text on the banner clears AA (4.5:1) in light and dark, with a token of its own so --bad keeps its meaning", () => {
    const lum = (hex: string) => {
      const h = hex.replace("#", "")
      const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    const ratio = (bg: string) => 1.05 / (lum(bg) + 0.05)
    const light = /:root\{--errs-bg:(#[0-9a-f]+)\}@media/.exec(ERRS_CSS)?.[1]
    const dark = /prefers-color-scheme:dark\)\{:root\{--errs-bg:(#[0-9a-f]+)\}/.exec(ERRS_CSS)?.[1]
    expect(light && dark).toBeTruthy()
    expect(ratio(light!)).toBeGreaterThanOrEqual(4.5)
    expect(ratio(dark!)).toBeGreaterThanOrEqual(4.5)
    expect(ERRS_CSS).not.toContain("var(--bad")
  })

  test("zero specificity: every selector sits in :where(), so a template's own rule always wins", () => {
    const sel = [...ERRS_CSS.matchAll(/([^{}<>]+)\{/g)].map((m) => m[1]!.trim()).filter((x) => x && !x.startsWith("style") && !x.startsWith(":root") && !x.startsWith("@media") && x !== "}")
    expect(sel.length).toBeGreaterThan(0)
    for (const x of sel) expect(x.startsWith(":where(")).toBe(true)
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
