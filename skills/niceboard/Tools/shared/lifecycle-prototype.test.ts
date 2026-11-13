import { describe, expect, test } from "bun:test"
import { STAGES, lifecycleHtml, lifecycleOf } from "./lifecycle.ts"

// The prototype is an optional stage of the V, between requirements and architecture. It shows only when a board is on it or names it.
const OUT = { out: "/tmp/r.html" }
const names = (lc: NonNullable<ReturnType<typeof lifecycleOf>>) => lc.stages.map((s) => s.name)

describe("the optional prototype stage", () => {
  test("a board that names no prototype draws the bar exactly as before, and Next from requirements is architecture", () => {
    const lc = lifecycleOf({ lifecycle: "requirements" }, OUT)!
    expect(names(lc)).toEqual(STAGES)
    expect(names(lc)).not.toContain("prototype")
    expect(lc.next!.name).toBe("architecture")
    expect(lifecycleHtml(lc)).not.toContain("prototype")
  })

  test("a board naming a prototype sibling draws the Prototype crumb between requirements and architecture, and Next from requirements opens it", () => {
    const lc = lifecycleOf({ lifecycle: "requirements", "lifecycle-prototype": "http://127.0.0.1:4390/p.html" }, OUT)!
    expect(names(lc)).toEqual(["brainstorm", "requirements", "prototype", "architecture", "interfaces", "project-management", "implementation", "proofs", "deployments"])
    expect(lc.next).toEqual({ name: "prototype", label: "Prototype", href: "http://127.0.0.1:4390/p.html" })
    expect(lifecycleHtml(lc)).toContain('href="http://127.0.0.1:4390/p.html" data-stage="prototype">Prototype</a>')
  })

  test("a board on the prototype stage draws it, current, with Next to architecture; a French board says Prototype", () => {
    const lc = lifecycleOf({ lifecycle: "prototype", lang: "fr" }, OUT)!
    expect(lc.stages.find((s) => s.name === "prototype")!.current).toBe(true)
    expect(lc.stages.find((s) => s.name === "prototype")!.label).toBe("Prototype")
    expect(lc.next!.name).toBe("architecture")
  })

  test("the architecture board names the prototype sibling only when it exists, and its Back crumb is the prototype", () => {
    const without = lifecycleOf({ lifecycle: "architecture" }, OUT)!
    expect(names(without)).not.toContain("prototype")
    const withIt = lifecycleOf({ lifecycle: "architecture", "lifecycle-prototype": "http://127.0.0.1:4390/p.html" }, OUT)!
    expect(names(withIt).slice(1, 4)).toEqual(["requirements", "prototype", "architecture"])
  })
})
