import { describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { STAGES, lifecycleHtml, lifecycleOf, LifecycleError } from "./lifecycle.ts"
import { buildArchitecture } from "../architecture/Architecture.ts"
import { buildRequirements } from "../requirements/Requirements.ts"

// pm#68: every development-lifecycle board says where it sits and moves on to the next stage
const repo = () => {
  const d = mkdtempSync(join(tmpdir(), "lc-"))
  execFileSync("git", ["init", "-q", d])
  mkdirSync(join(d, ".local", "requirements"), { recursive: true }); mkdirSync(join(d, ".local", "architecture"), { recursive: true })
  return d
}
const at = (d: string) => ({ sourcePath: join(d, ".local", "architecture", "a.md"), out: join(d, ".local", "architecture", "a.html") })

describe("lifecycleOf reads the stage and its siblings from the frontmatter", () => {
  test("no lifecycle key, no breadcrumb", () => {
    expect(lifecycleOf({}, at(repo()))).toBeNull()
  })

  test("the stages run brainstorm to implementation; earlier stages with a board are links, the current one is marked", () => {
    const d = repo()
    writeFileSync(join(d, ".local", "requirements", "r.md"), "# r\n"); writeFileSync(join(d, ".local", "requirements", "r.html"), "<p>r</p>")
    const lc = lifecycleOf({ lifecycle: "architecture", "lifecycle-requirements": ".local/requirements/r.md" }, at(d))!
    expect(STAGES).toEqual(["brainstorm", "requirements", "architecture", "interfaces", "project-management", "implementation", "proofs", "deployments"])
    expect(lc.stages.find((s) => s.name === "requirements")!.href).toBe("../requirements/r.html")
    expect(lc.stages.find((s) => s.name === "architecture")!.current).toBe(true)
    expect(lc.next).toEqual({ name: "interfaces", label: "Interfaces", href: null })
  })

  test("a sibling is a repo-relative .md or a loopback URL; anything else fails the build", () => {
    const d = repo()
    expect(() => lifecycleOf({ lifecycle: "architecture", "lifecycle-interfaces": "https://example.com/x.html" }, at(d))).toThrow(LifecycleError)
    expect(() => lifecycleOf({ lifecycle: "architecture", "lifecycle-interfaces": "../outside.md" }, at(d))).toThrow(/repo-relative .md or a loopback URL/)
    expect(() => lifecycleOf({ lifecycle: "deploy" }, at(d))).toThrow(/lifecycle must be one of/)
    expect(lifecycleOf({ lifecycle: "architecture", "lifecycle-interfaces": "http://127.0.0.1:4396/i.html" }, at(d))!.next).toEqual({ name: "interfaces", label: "Interfaces", href: "http://127.0.0.1:4396/i.html" })
  })

  test("a .md sibling whose board is not built yet is not a link: the next stage is requested, not opened", () => {
    const d = repo()
    const lc = lifecycleOf({ lifecycle: "requirements", "lifecycle-architecture": ".local/architecture/a.md" }, { sourcePath: join(d, ".local", "requirements", "r.md"), out: join(d, ".local", "requirements", "r.html") })!
    expect(lc.next).toEqual({ name: "architecture", label: "Architecture", href: null })
  })

  test("issues is now Project Management, and its Next is the implementation; each stage speaks the board's language (pm#98, pm#116)", () => {
    const d = repo()
    const lc = lifecycleOf({ lifecycle: "interfaces" }, at(d))!
    expect(lc.next).toEqual({ name: "project-management", label: "Project Management", href: null })
    expect(lifecycleOf({ lifecycle: "project-management" }, at(d))!.next).toEqual({ name: "implementation", label: "Implementation", href: null })
    const fr = lifecycleOf({ lifecycle: "interfaces", lang: "fr" }, at(d))!
    expect(fr.stages.map((s) => s.label)).toEqual(["Remue-méninges", "Exigences", "Architecture", "Interfaces", "Gestion de projet", "Implémentation", "Preuves", "Déploiements"])
    expect(lifecycleHtml(fr)).toContain(">Suivant : Gestion de projet →</button>")
  })

  test("the implementation plan is the implementation board's first step: its old words still read for one release (pm#116)", () => {
    const d = repo()
    expect(lifecycleOf({ lifecycle: "implementation-plan" }, at(d))!.stage).toBe("implementation")
    const lc = lifecycleOf({ lifecycle: "project-management", "lifecycle-implementation-plan": "http://127.0.0.1:4399/impl.html#plan" }, at(d))!
    expect(lc.next).toEqual({ name: "implementation", label: "Implementation", href: "http://127.0.0.1:4399/impl.html#plan" })
    expect(() => lifecycleOf({ lifecycle: "brainstorm", "lifecycle-implementation-plan": "http://127.0.0.1:1/a.html", "lifecycle-implementation": "http://127.0.0.1:1/b.html" }, at(d))).toThrow(/lifecycle-implementation-plan is the old name of lifecycle-implementation: keep one/)
  })

  test("the old issues words still read for one release, and the old key beside the new one is refused (pm#98)", () => {
    const d = repo()
    expect(lifecycleOf({ lifecycle: "issues" }, at(d))!.stage).toBe("project-management")
    const old = lifecycleOf({ lifecycle: "interfaces", "lifecycle-issues": "http://127.0.0.1:4399/pm.html" }, at(d))!
    expect(old.next).toEqual({ name: "project-management", label: "Project Management", href: "http://127.0.0.1:4399/pm.html" })
    expect(() => lifecycleOf({ lifecycle: "interfaces", "lifecycle-issues": "http://127.0.0.1:4399/a.html", "lifecycle-project-management": "http://127.0.0.1:4399/b.html" }, at(d))).toThrow(/lifecycle-issues is the old name of lifecycle-project-management: keep one/)
    // pm#110: tests is now proofs, the same one-release alias
    expect(lifecycleOf({ lifecycle: "tests" }, at(d))!.stage).toBe("proofs")
    expect(lifecycleOf({ lifecycle: "implementation", "lifecycle-tests": "http://127.0.0.1:4399/p.html" }, at(d))!.next).toEqual({ name: "proofs", label: "Proofs", href: "http://127.0.0.1:4399/p.html" })
  })

  test("the breadcrumb and the one primary button", () => {
    const d = repo()
    const html = lifecycleHtml(lifecycleOf({ lifecycle: "architecture", "lifecycle-interfaces": "http://127.0.0.1:4396/i.html" }, at(d))!)
    expect(html).toContain('class="lifecycle"')
    expect(html).toMatch(/<span class="stage current"[^>]*>Architecture<\/span>/)
    expect(html).toMatch(/<button[^>]*id="nextStage"[^>]*data-next="interfaces"[^>]*data-href="http:\/\/127\.0\.0\.1:4396\/i\.html"[^>]*>Next: Interfaces/)
  })
})

async function runPage(html: string) {
  const { Window } = await import("happy-dom")
  const w = new Window({ url: "http://localhost/page.html" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
  for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
  return w
}

const ARCH = (extra: string) => `---\ntemplate: architecture\nlifecycle: architecture\n${extra}---\n# A\n\n## C\n\n\`\`\`board-components\n- id: app\n  name: App\n  level: system\n  kind: service\n\`\`\`\n`

describe("the button on a page", () => {
  test("with no next board yet, Next sends the stage request with what this board settled, and says requested", async () => {
    const d = repo()
    writeFileSync(join(d, ".local", "architecture", "a.md"), ARCH(""))
    const w = await runPage(buildArchitecture(ARCH(""), { ...at(d), source: "a.md", noDiagrams: true }))
    const b = w.document.getElementById("nextStage")
    expect(b.textContent).toContain("Next: Interfaces")
    b.click()
    expect(w.brainstormAnswers()).toContain("## Next stage: Interfaces (`interfaces`)")
    expect(w.document.getElementById("nextStage").textContent).toContain("requested")
  })

  test("the requirements board carries the same breadcrumb and button", () => {
    const d = repo()
    const src = "---\ntemplate: requirements\nlifecycle: requirements\n---\n# R\n\n## G\n\n```board-requirements\n- id: R1\n  statement: s\n  falsifier: f\n  source: x\n  priority: must\n  kind: functional\n```\n"
    const html = buildRequirements(src, { out: join(d, ".local", "requirements", "r.html"), source: "r.md", sourcePath: join(d, ".local", "requirements", "r.md") })
    expect(html).toContain('class="lifecycle"')
    expect(html).toContain('data-next="architecture"')
  })

  test("both templates inline the one shared module, never a copy", () => {
    const js = readFileSync(join(import.meta.dir, "lifecycle.js"), "utf8")
    for (const f of ["../architecture/architecture.js", "../requirements/requirements.js"]) expect(readFileSync(join(import.meta.dir, f), "utf8")).not.toContain("Next stage:")
    expect(js).toContain("Next stage:")
  })
})

describe("a sibling's link stays a link (pm#115)", () => {
  test("a link is escaped in the bar: a quote in a loopback URL never opens an attribute", () => {
    const lc = lifecycleOf({ lifecycle: "architecture", "lifecycle-requirements": 'http://127.0.0.1:4392/r.html" onmouseover="alert(1)' }, { out: "/tmp/a.html" })!
    const html = lifecycleHtml(lc)
    expect(html).not.toContain('" onmouseover="')
    expect(html).toContain("&quot; onmouseover=&quot;")
  })

  test("a relative path whose first segment holds a colon is anchored with ./, so it never reads as a scheme", () => {
    const d = repo()
    const dir = join(d, "javascript:alert(1)")
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, "r.html"), "<p>r</p>")
    const out = join(d, "a.html")
    const lc = lifecycleOf({ lifecycle: "architecture", "lifecycle-requirements": "javascript:alert(1)/r.md" }, { sourcePath: join(d, "a.md"), out })!
    const href = lc.stages.find((s) => s.name === "requirements")!.href!
    expect(href).toBe("./javascript:alert(1)/r.html")
    expect(new URL(href, "http://h/").protocol).toBe("http:")
  })
})

// Siblings served from different folders (brainstorms on :4390, architecture on :4392): a relative link out of this
// board's folder resolves from disk only. When no live server holds the sibling's folder at build, the page has no
// address to swap in and the link 404s over http, so the build says so and names both ways out.
describe("a sibling outside this board's folder with no live address warns at build", () => {
  const withBoard = (d: string) => {
    writeFileSync(join(d, ".local", "requirements", "r.md"), "---\nlifecycle: requirements\n---\n# r\n")
    writeFileSync(join(d, ".local", "requirements", "r.html"), "<p>r</p>")
  }
  const quiet = <T>(f: () => T): { out: T; said: string[] } => {
    const said: string[] = [], was = console.warn
    console.warn = (...a: unknown[]) => { said.push(a.join(" ")) }
    try { return { out: f(), said } } finally { console.warn = was }
  }

  test("no server for the sibling's folder: a warning naming the key, the folder, a loopback URL and a rebuild", () => {
    const d = repo(); withBoard(d)
    const { out, said } = quiet(() => lifecycleOf({ lifecycle: "architecture", "lifecycle-requirements": ".local/requirements/r.md" }, at(d))!)
    expect(out.warnings).toHaveLength(1)
    expect(out.warnings[0]).toContain("lifecycle-requirements")
    expect(out.warnings[0]).toContain(".local/requirements")
    expect(out.warnings[0]).toContain("loopback URL")
    expect(out.warnings[0]).toContain("rebuild")
    expect(said).toEqual(out.warnings.map((w) => `lifecycle: ${w}`))
  })

  test("a live server holds the sibling's folder: its address is kept and nothing is said", () => {
    const d = repo(); withBoard(d)
    const dir = join(d, ".local", "requirements")
    mkdirSync(join(dir, ".live"), { recursive: true })
    writeFileSync(join(dir, ".live", "server.json"), JSON.stringify({ port: 4999, pid: process.pid, dir }))
    const { out, said } = quiet(() => lifecycleOf({ lifecycle: "architecture", "lifecycle-requirements": ".local/requirements/r.md" }, at(d))!)
    expect(out.stages.find((s) => s.name === "requirements")!.live).toBe("http://127.0.0.1:4999/r.html")
    expect(out.warnings).toEqual([])
    expect(said).toEqual([])
  })

  test("a loopback URL, or a sibling in this board's own folder, needs no warning", () => {
    const d = repo()
    writeFileSync(join(d, ".local", "architecture", "r.md"), "x"); writeFileSync(join(d, ".local", "architecture", "r.html"), "<p>r</p>")
    const same = quiet(() => lifecycleOf({ lifecycle: "architecture", "lifecycle-requirements": ".local/architecture/r.md" }, at(d))!)
    expect(same.out.warnings).toEqual([])
    const url = quiet(() => lifecycleOf({ lifecycle: "architecture", "lifecycle-requirements": "http://127.0.0.1:4390/r.html" }, at(d))!)
    expect(url.out.warnings).toEqual([])
    expect(same.said.concat(url.said)).toEqual([])
  })
})

// A board declares its flow; the development lifecycle (the V) is the default, and the batch review flow is the first other
// one: batch, review, proofs, deployments (architecture interface I4, 2026-10-27). One table holds every flow.
describe("flows on the bar", () => {
  test("a board with no flow is on the V, exactly as before", () => {
    const lc = lifecycleOf({ lifecycle: "architecture" }, { out: "/tmp/a.html" })!
    expect(lc.flow).toBe("v")
    expect(lc.stages.map((s) => s.name)).toEqual(STAGES)
  })

  test("flow: batch-review draws batch, review, proofs, deployments, with Next to the stage after this one", () => {
    const lc = lifecycleOf({ lifecycle: "batch", flow: "batch-review" }, { out: "/tmp/b.html" })!
    expect(lc.flow).toBe("batch-review")
    expect(lc.stages.map((s) => s.name)).toEqual(["batch", "review", "proofs", "deployments"])
    expect(lc.stages.map((s) => s.label)).toEqual(["Batch", "Review", "Proofs", "Deployments"])
    expect(lc.next!.name).toBe("review")
    const html = lifecycleHtml(lc)
    expect(html).toContain('data-flow="batch-review"')
    expect(html).toContain('aria-current="step" data-stage="batch">Batch<')
  })

  test("each stage speaks French on a French board", () => {
    const lc = lifecycleOf({ lifecycle: "review", flow: "batch-review", lang: "fr" }, { out: "/tmp/b.html" })!
    expect(lc.stages.map((s) => s.label)).toEqual(["Lot", "Revue", "Preuves", "Déploiements"])
  })

  test("a sibling key names a stage of the board's own flow; a stage outside the flow, or an unknown flow, fails the build", () => {
    const lc = lifecycleOf({ lifecycle: "review", flow: "batch-review", "lifecycle-batch": "http://127.0.0.1:4391/queues/b.html" }, { out: "/tmp/r.html" })!
    expect(lc.stages.find((s) => s.name === "batch")!.href).toBe("http://127.0.0.1:4391/queues/b.html")
    expect(() => lifecycleOf({ lifecycle: "architecture", flow: "batch-review" }, { out: "/tmp/r.html" })).toThrow(/architecture is not a stage of the batch-review flow/)
    expect(() => lifecycleOf({ lifecycle: "batch" }, { out: "/tmp/r.html" })).toThrow(/batch is not a stage of the v flow/)
    expect(() => lifecycleOf({ lifecycle: "batch", flow: "kanban" }, { out: "/tmp/r.html" })).toThrow(/flow must be one of v, batch-review/)
  })
})
