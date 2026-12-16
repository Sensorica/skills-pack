import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ArchitectureError, buildArchitecture } from "./Architecture.ts"
import { parseArchitecture } from "./parse.ts"

// the user, 2026-11-20 01:54: "visualise by phases, like layers/overlays"; 02:14: "the specifications organised by phase".
// A source declares its phases in order (`phases:`) and tags each box, arrow or interface with the phase that brings it
// about; the maps and the Specification then show the architecture as it stands after any phase.

const HERE = import.meta.dir
const read = (f: string) => readFileSync(join(HERE, "fixtures", f), "utf8")
const build = (src: string, name: string) => buildArchitecture(src, { out: join(tmpdir(), name), source: `${name}.md`, noDiagrams: true })
// maps.js is a plain script that exports its factory to a module loader, with the phase rule beside it
const c4 = require("./maps.js") as { stateAt: (p: number, c: string, focus: number | null, on: Record<number, boolean>) => string; onUpTo: (phases: string[], k: number | "all") => Record<number, boolean> }

describe("phases: the layer control", () => {
  test("appears only on a page that declares phases, on its maps and over its Specification", () => {
    const html = build(read("phases.md"), "ph.html")
    expect(html).toContain('class="phbar" role="group"')
    expect(html).toContain('class="phbar specbar"')
    expect(html).toContain('data-phases="[&quot;today&quot;,&quot;U1&quot;,&quot;U2&quot;]"')
    for (const ph of ["today", "U1", "U2"]) expect(html).toMatch(new RegExp(`data-phase="\\d"[^>]*>${ph}</button>`))
    // a layer box for every phase after the base, none for the base
    expect(html.match(/data-phon="\d"/g)?.length).toBe(2 * (html.match(/class="phbar[ "]/g)?.length ?? 0))
    const plain = build(read("changes.md"), "noph.html")
    expect(plain).not.toContain('class="phbar')
    expect(plain).not.toContain("data-ph=")
  })

  test("a component, an interface and the spec carry their phase's index and what it does then", () => {
    const html = build(read("phases.md"), "ph2.html")
    expect(html).toMatch(/data-spec="cache" data-ph="1" data-pc="new"/)
    expect(html).toMatch(/data-spec="web" data-ph="2" data-pc="modified"/)
    expect(html).toMatch(/data-spec="legacy" data-ph="2" data-pc="removed"/)
    expect(html).not.toMatch(/data-spec="db" data-ph=/)
    expect(html).toMatch(/data-iface="I2" data-ph="2" data-pc="new"/)
    // a box with a phase and no change is new in it
    expect(parseArchitecture(read("phases.md")).components.find((c) => c.id === "cache")!.change).toBe("new")
  })

  test("a phase must be declared, and a page without phases refuses one", () => {
    expect(() => parseArchitecture(read("phases.md").replace("phase: U1", "phase: U9"))).toThrow(/phase must be one of today, U1, U2/)
    expect(() => parseArchitecture(read("phases.md").replace("phases: today, U1, U2\n", ""))).toThrow(/needs the phases the page declares/)
    expect(() => parseArchitecture(read("phases.md").replace("phases: today, U1, U2", "phases: today, U1, U1"))).toThrow(ArchitectureError)
  })
})

describe("phases: a phase view includes every earlier phase", () => {
  const PH = ["today", "U1", "U2"]
  test("picking U2 shows what U1 brought, unmarked, and U2's own changes marked", () => {
    const on = c4.onUpTo(PH, 2)
    expect(on).toEqual({ 1: true, 2: true })
    expect(c4.stateAt(1, "new", 2, on)).toBe("plain")
    expect(c4.stateAt(2, "new", 2, on)).toBe("focus")
    expect(c4.stateAt(2, "modified", 2, on)).toBe("focus")
    expect(c4.stateAt(2, "removed", 2, on)).toBe("focus")
    expect(c4.stateAt(0, "existing", 2, on)).toBe("plain")
  })

  test("picking U1 shows what U1 brings, nothing of U2 yet, and what U2 will take out still standing", () => {
    const on = c4.onUpTo(PH, 1)
    expect(c4.stateAt(1, "new", 1, on)).toBe("focus")
    expect(c4.stateAt(2, "new", 1, on)).toBe("off")
    expect(c4.stateAt(2, "removed", 1, on)).toBe("plain")
    expect(c4.stateAt(2, "modified", 1, on)).toBe("plain")
  })

  test("a layer turned off over the base hides what it brings and keeps what it takes out", () => {
    const on = { 1: true }
    expect(c4.stateAt(2, "new", null, on)).toBe("off")
    expect(c4.stateAt(2, "removed", null, on)).toBe("plain")
    expect(c4.stateAt(1, "new", null, on)).toBe("plain")
    // with every layer on and nothing picked, a removed part a later phase takes out is gone
    expect(c4.stateAt(2, "removed", null, c4.onUpTo(PH, "all"))).toBe("off")
  })
})
