import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

// The Prototype board (`template: prototype`): the running app is the page's main surface, beside the design system's
// declared capabilities and the screens the source names.
const BOARD = join(import.meta.dir, "..", "Board.ts")
const MANIFEST = `---
name: niceboard
description: the acme design system
designsystem:
  spec: 1
  capabilities:
    playbook: { routes: /playbook, categories: 5 }
    prototype-app: { routes: /app, screens: 56, groups: [shell, admin], mode: sketch }
---

# acme
`
const repo = (files: Record<string, string> = {}) => {
  const d = mkdtempSync(join(tmpdir(), "proto-"))
  execFileSync("git", ["init", "-q", d])
  for (const [p, c] of Object.entries({ "design/SKILL.md": MANIFEST, ...files })) {
    mkdirSync(dirname(join(d, p)), { recursive: true })
    writeFileSync(join(d, p), c)
  }
  return d
}
const source = (o: { app?: string; ds?: string; extra?: string; screens?: string } = {}) => `---
template: prototype
lifecycle: prototype
app: ${o.app ?? "http://127.0.0.1:5173/"}
designsystem: ${o.ds ?? "design/SKILL.md"}
${o.extra ?? ""}---

# Offers prototype

Grows with the requirements.
${o.screens ?? ""}`
const SCREENS = "\n```board-screens\n- route: /app/offers\n  title: Offers list\n  implements: [R3, D2]\n- route: /app/new\n  title: New offer\n  implements: R4\n```\n"
const build = (d: string, src: string) => {
  writeFileSync(join(d, "p.md"), src)
  const r = Bun.spawnSync(["bun", BOARD, join(d, "p.md"), "--no-sync", "--no-diagrams", "--no-sketch"], { stdout: "pipe", stderr: "pipe" })
  return { code: r.exitCode, err: r.stderr.toString(), html: r.exitCode === 0 ? readFileSync(join(d, "p.html"), "utf8") : "" }
}

describe("template: prototype", () => {
  test("builds: the frame carries no src and the narrowest sandbox, with no top navigation", () => {
    const { code, err, html } = build(repo(), source())
    expect(code, err).toBe(0)
    const frame = /<iframe id="appFrame"[^>]*>/.exec(html)![0]
    expect(frame).not.toMatch(/\ssrc=/)
    expect(frame).toContain('data-src="http://127.0.0.1:5173/"')
    expect(frame).toContain('sandbox="allow-scripts allow-forms"')
    expect(frame).not.toContain("allow-same-origin")
    expect(frame).not.toContain("top-navigation")
    expect(html).toContain('class="lifecycle"')
    expect(html).toContain("window.PROTOTYPE_MODEL")
  })

  // A sandbox change only applies to the next navigation, so the order is the guarantee: the sandbox is final before src is set.
  const run = (app: string, boardUrl: string) => {
    const { html } = build(repo(), source({ app }))
    const w = new Window({ url: boardUrl }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    const frame = w.document.getElementById("appFrame")
    const log: { name: string; value: string; sandbox: string | null }[] = []
    const set = frame.setAttribute.bind(frame)
    frame.setAttribute = (n: string, v: string) => { log.push({ name: n, value: v, sandbox: frame.getAttribute("sandbox") }); set(n, v) }
    w.BRAINSTORM_KEY = "brainstorm:p.html"
    w.PROTOTYPE_MODEL = { title: "t", app, screens: [] }
    new Function("window", "document", "location", "localStorage", readFileSync(join(import.meta.dir, "prototype.js"), "utf8"))(w, w.document, w.location, w.localStorage)
    return { frame, log }
  }

  test("a cross-origin app gets allow-same-origin for its own origin, decided before src is set", () => {
    const { frame, log } = run("http://127.0.0.1:5173/", "http://127.0.0.1:4431/p.html")
    const src = log.findIndex((l) => l.name === "src")
    expect(src).toBeGreaterThan(-1)
    const lastSandbox = log.map((l) => l.name).lastIndexOf("sandbox")
    expect(lastSandbox).toBeLessThan(src)
    expect(log[src]!.sandbox).toBe("allow-scripts allow-same-origin allow-forms")
    expect(frame.getAttribute("src")).toBe("http://127.0.0.1:5173/")
  })

  test("an app on the board's own origin never gets allow-same-origin, not even before src is set", () => {
    const { frame, log } = run("http://127.0.0.1:4431/app.html", "http://127.0.0.1:4431/p.html")
    for (const l of log) {
      expect(l.sandbox ?? "").not.toContain("allow-same-origin")
      if (l.name === "sandbox") expect(l.value).not.toContain("allow-same-origin")
    }
    const src = log.findIndex((l) => l.name === "src")
    expect(src).toBeGreaterThan(-1)
    expect(log[src]!.sandbox).toBe("allow-scripts allow-forms")
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-forms")
  })

  test("the side list shows the capabilities the manifest declares, prototype-app marked", () => {
    const { html } = build(repo(), source())
    expect(html).toContain('data-capability="playbook"')
    expect(html).toContain('data-capability="prototype-app"')
    expect(html).toContain("screens 56 · groups shell, admin · mode sketch")
  })

  test("board-screens render as links that load each route in the frame, each with its source ids", () => {
    const { html } = build(repo(), source({ screens: SCREENS }))
    expect(html).toContain('<a href="http://127.0.0.1:5173/app/offers" target="appFrame" data-screen="0" data-route="/app/offers"><b>Offers list</b>')
    expect(html).toContain('<a href="http://127.0.0.1:5173/app/new" target="appFrame" data-screen="1"')
    expect(html).toMatch(/<code>R3<\/code> <code>D2<\/code>/)
    expect(html).toMatch(/<code>R4<\/code>/)
  })

  test("without a board-screens block the page says so and still shows the app", () => {
    const { html } = build(repo(), source())
    expect(html).toContain("No screens listed")
    expect(html).toContain('id="appFrame"')
  })

  test("a non-loopback app is refused with the key and the value", () => {
    for (const bad of ["https://example.com/", "http://example.com:5173/", "http://127.0.0.1.evil.com/", "http://user:pw@127.0.0.1:5173/","javascript:alert(1)", "file:///etc/passwd", "https://127.0.0.1:5173/"]) {
      const r = build(repo(), source({ app: bad }))
      expect(r.code, bad).not.toBe(0)
      expect(r.err, bad).toContain(`app: ${bad} must be a loopback http URL`)
    }
  })

  test("a missing manifest, one with no designsystem block, and one without prototype-app are each refused with a clear message", () => {
    expect(build(repo(), source({ ds: "design/missing.md" })).err).toContain("designsystem: design/missing.md not found")
    expect(build(repo({ "design/plain.md": "---\nname: x\n---\n" }), source({ ds: "design/plain.md" })).err).toContain("has no designsystem: block")
    const noApp = "---\nname: x\ndesignsystem:\n  spec: 1\n  capabilities:\n    playbook: { routes: /playbook }\n---\n"
    const r = build(repo({ "design/no-app.md": noApp }), source({ ds: "design/no-app.md" }))
    expect(r.code).not.toBe(0)
    expect(r.err).toContain("declares no prototype-app capability")
    expect(r.err).toContain("capabilities: playbook")
    expect(build(repo(), source({ ds: "../escape.md" })).err).toContain("must be a repo-relative path")
    expect(build(repo(), source({ ds: "/etc/SKILL.md" })).err).toContain("must be a repo-relative path")
  })

  test("a screen route that leaves the app, or has no title, is refused", () => {
    expect(build(repo(), source({ screens: "\n```board-screens\n- route: //evil.com/x\n  title: X\n```\n" })).err).toContain("route must be a path of the app")
    expect(build(repo(), source({ screens: "\n```board-screens\n- route: /a\n```\n" })).err).toContain("title is required")
  })

  test("the prototype stage keeps sibling crumbs: the requirements sibling is a link, architecture is Next", () => {
    const d = repo({ ".local/requirements/r.md": "# r\n", ".local/requirements/r.html": "<p>r</p>" })
    mkdirSync(join(d, ".local", "prototype"), { recursive: true })
    writeFileSync(join(d, ".local", "prototype", "p.md"), source({ extra: "lifecycle-requirements: .local/requirements/r.md\nlifecycle-architecture: http://127.0.0.1:4391/a.html\n" }))
    const r = Bun.spawnSync(["bun", BOARD, join(d, ".local", "prototype", "p.md"), "--no-sync", "--no-diagrams", "--no-sketch"], { stdout: "pipe", stderr: "pipe" })
    expect(r.exitCode, r.stderr.toString()).toBe(0)
    const html = readFileSync(join(d, ".local", "prototype", "p.html"), "utf8")
    expect(html).toContain('href="../requirements/r.html" data-stage="requirements"')
    expect(html).toContain('aria-current="step" data-stage="prototype"')
    expect(html).toContain('data-next="architecture"')
  })
})
