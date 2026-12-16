/**
 * proofs/Proofs.ts: the Proofs board (`template: proofs`), where a release's gates stand. Generic: the gates are
 * data, a JSON a repo's own readiness check writes; the board only renders them and answers one question, is the
 * release ready. Ready means every gate passed, or was deferred with a reason; anything failing or pending says no,
 * and says which.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import { Window } from "happy-dom"
import { buildProofs, parseProofs, ProofsError, readinessOf, type Gates } from "./Proofs.ts"

const dir = mkdtempSync(join(tmpdir(), "proofs-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const gates = (over: Partial<Gates> = {}): Gates => ({
  release: "v1.0.0", measuredAt: "2026-10-27T06:00:00Z",
  gates: [
    { id: "milestone", title: "Milestone issues closed or deferred", state: "pass", detail: "13 closed, 0 open", evidence: [{ label: "milestone", url: "https://github.com/o/r/milestone/1" }] },
    { id: "ci", title: "dev CI green", state: "fail", detail: "sweettest red on dev", evidence: [{ label: "run", url: "https://x/run/1" }] },
    { id: "notes", title: "Release notes", state: "pending" },
    { id: "reset", title: "Network reset notice", state: "deferred", detail: "no reset this release" },
  ], ...over,
})
const SRC = "---\ntemplate: proofs\ngates: g.json\n---\n\n# v1.0.0, the *proofs*\n\nWhat must hold before the tag.\n"
const write = (g: Gates) => writeFileSync(join(dir, "g.json"), JSON.stringify(g))
const build = (src = SRC) => buildProofs(src, { out: join(dir, "p.html"), source: "p.md", sourcePath: join(dir, "p.md"), drawer: false })

function page(html: string) {
  const w = new Window({ url: "http://localhost/p.html", width: 1300, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(html)
  const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "Promise", "Symbol", "Map", "Set", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "globalThis"])
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  return { w, $: (s: string) => w.document.querySelector(s), $$: (s: string) => Array.from(w.document.querySelectorAll(s)) as any[] }
}

describe("readiness", () => {
  test("ready only when every gate passed or was deferred; otherwise not ready, naming what blocks", () => {
    expect(readinessOf(gates())).toEqual({ ready: false, blocking: ["ci", "notes"], counts: { pass: 1, fail: 1, pending: 1, deferred: 1 } })
    const ok = gates({ gates: [{ id: "a", title: "A", state: "pass" }, { id: "b", title: "B", state: "deferred", detail: "later" }] })
    expect(readinessOf(ok).ready).toBe(true)
  })
  test("a deferred gate without a reason does not count as settled", () => {
    expect(readinessOf(gates({ gates: [{ id: "a", title: "A", state: "deferred" }] })).blocking).toEqual(["a"])
  })
})

describe("the Proofs board", () => {
  test("the answer first, then one card per gate in source order with its state, detail and evidence", () => {
    write(gates())
    const p = page(build())
    expect(p.$("#answer").textContent).toContain("Not ready")
    expect(p.$("#answer").textContent).toContain("dev CI green")
    expect(p.$$(".gate").map((g) => [g.dataset.gate, g.dataset.state])).toEqual([["milestone", "pass"], ["ci", "fail"], ["notes", "pending"], ["reset", "deferred"]])
    expect(p.$('.gate[data-gate="ci"] a').getAttribute("href")).toBe("https://x/run/1")
    expect(p.$('.gate[data-gate="milestone"] .detail').textContent).toBe("13 closed, 0 open")
    expect(p.$(".target").textContent).toContain("v1.0.0")
  })

  test("all settled reads Ready", () => {
    write(gates({ gates: [{ id: "a", title: "A", state: "pass" }] }))
    expect(page(build()).$("#answer").textContent).toContain("Ready")
  })

  test("a note per gate leaves with the answers", () => {
    write(gates())
    const p = page(build())
    expect(p.w.brainstormAnswers()).toBe("")
    const t = p.$('.gate[data-gate="ci"] textarea')
    t.value = "rerun after #372"; t.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    expect(p.w.brainstormAnswers()).toContain("- **ci** dev CI green (fail): rerun after #372")
  })

  test("a missing or malformed gates file, or an unknown state, stops the build", () => {
    expect(() => build(SRC.replace("g.json", "nope.json"))).toThrow(ProofsError)
    writeFileSync(join(dir, "bad.json"), "{")
    expect(() => build(SRC.replace("g.json", "bad.json"))).toThrow(/not valid JSON/)
    write(gates({ gates: [{ id: "a", title: "A", state: "green" as any }] }))
    expect(() => build()).toThrow(/a: state must be one of pass, fail, pending, deferred/)
  })

  test("parseProofs reads the frontmatter and the title", () => {
    expect(parseProofs(SRC)).toMatchObject({ gates: "g.json", title: "v1.0.0, the *proofs*" })
  })

  test("Board.ts compiles a template: proofs source", () => {
    write(gates())
    writeFileSync(join(dir, "p.md"), SRC)
    const r = spawnSync("bun", [join(import.meta.dir, "..", "Board.ts"), join(dir, "p.md"), "--no-drawer"], { encoding: "utf8" })
    expect(r.status).toBe(0)
    expect(r.stdout.trim()).toBe(join(dir, "p.html"))
  })
})

describe("the header says when the gates were measured, in Toronto time (the user: every time is local, no zone suffix)", () => {
  const head = () => /<p class="target">([^<]*)</.exec(build())![1]
  test("a UTC measuredAt prints as Toronto wall-clock time and the page never says UTC", () => {
    write(gates({ measuredAt: "2026-11-20T11:53:00Z" }))
    expect(head()).toContain("measured 20 November at 06:53")
    expect(head()).not.toMatch(/UTC|GMT/)
  })
  test("an offset and a zone-less timestamp print the same Toronto time", () => {
    write(gates({ measuredAt: "2026-11-20T06:53:00-05:00" }))
    expect(head()).toContain("measured 20 November at 06:53")
    write(gates({ measuredAt: "2026-11-20T06:53" }))
    expect(head()).toContain("measured 20 November at 06:53")
  })
})

describe("the gates file is checked before it can say Ready (pm#78)", () => {
  test("no gates is never Ready: an empty list stops the build, and readinessOf alone says not ready", () => {
    expect(readinessOf(gates({ gates: [] })).ready).toBe(false)
    write(gates({ gates: [] }))
    expect(() => build()).toThrow(/g\.json has no gates: a readiness check that measured nothing cannot say ready/)
  })
  test("a duplicate gate id, a missing measuredAt, or an evidence link that is not http(s) stops the build", () => {
    write(gates({ gates: [{ id: "a", title: "A", state: "pass" }, { id: "a", title: "B", state: "pass" }] }))
    expect(() => build()).toThrow(/gate a appears twice/)
    write({ ...gates(), measuredAt: undefined as any })
    expect(() => build()).toThrow(/g\.json: measuredAt is required/)
    write(gates({ gates: [{ id: "a", title: "A", state: "pass", evidence: [{ label: "x", url: "javascript:alert(1)" }] }] }))
    expect(() => build()).toThrow(/a: evidence must be an http\(s\) link/)
  })
  test("Board.ts accepts --template proofs", () => {
    write(gates())
    writeFileSync(join(dir, "q.md"), "# no frontmatter\n")
    const r = spawnSync("bun", [join(import.meta.dir, "..", "Board.ts"), join(dir, "q.md"), "--template", "proofs", "--no-drawer"], { encoding: "utf8" })
    expect(r.stderr).not.toMatch(/unknown template|--template must be/)
  })
})

describe("an optional gate shows and counts, and never decides the verdict", () => {
  const withOptional = (state: "pass" | "fail" | "pending") => gates({ gates: [
    { id: "ci", title: "dev CI green", state: "pass" },
    { id: "ds", title: "Design System replica matches the app", state, optional: true, detail: "58 drift items", evidence: [{ label: "design system", url: "https://github.com/o/ds/commit/abc" }] },
  ] })
  test("an optional fail or pending leaves the verdict to the required gates", () => {
    expect(readinessOf(withOptional("fail"))).toMatchObject({ ready: true, blocking: [] })
    expect(readinessOf(withOptional("pending")).ready).toBe(true)
    const required = withOptional("fail")
    required.gates[0]!.state = "fail"
    expect(readinessOf(required)).toMatchObject({ ready: false, blocking: ["ci"] })
  })
  test("a release whose gates are all optional is not ready: nothing required was measured", () => {
    expect(readinessOf(gates({ gates: [{ id: "ds", title: "DS", state: "pass", optional: true }] })).ready).toBe(false)
  })
  test("the board marks the gate optional, counts it in the tally, names it as not blocking, and says the rule", () => {
    write(withOptional("fail"))
    const p = page(build())
    expect(p.$("#answer").textContent).toContain("Ready")
    const card = p.$('.gate[data-gate="ds"]')
    expect(card.dataset.optional).toBe("true")
    expect(card.querySelector(".opt").textContent).toBe("optional")
    expect(p.$(".target").textContent).toContain("1 fail")
    expect(p.$(".target").textContent).toContain("1 optional")
    expect(p.$("#answer .advisory").textContent).toContain("Design System replica matches the app")
    expect(p.$("#answer .advisory a").getAttribute("href")).toBe("#gate-ds")
    expect(p.$("#answer").textContent).toContain("never blocks the verdict")
  })
  test("optional must be a boolean", () => {
    write(gates({ gates: [{ id: "a", title: "A", state: "pass", optional: "yes" as any }] }))
    expect(() => build()).toThrow(/a: optional must be true or false/)
  })
})

// Gates.ts --proofs attaches the ledger's entries to a gate's evidence with their date: the board shows them as the gate's trail
describe("a gate's accumulated proofs read as a dated timeline in its card", () => {
  const withTrail = () => gates({ gates: [
    { id: "changelog", title: "CHANGELOG has the release", state: "pending", detail: "no section yet", evidence: [
      { label: "changelog on dev", url: "https://github.com/o/r/blob/dev/CHANGELOG.md" },
      { label: "older proof", url: "https://github.com/o/r/pull/1", at: "2026-11-01T10:00:00-05:00" },
      { label: "#428 merged", url: "https://github.com/o/r/pull/428", at: "2026-11-02T22:35:00-05:00" },
    ] },
    { id: "core:exchange", title: "Core: exchange", state: "pass", detail: "pass on 2026-11-02: dogfood clean; 2 proofs gathered", evidence: [
      { label: "dogfood clean", url: "https://github.com/o/r/pull/2", at: "2026-11-02T23:10:00-05:00", verdict: "pass" },
      { label: "Heavy green", url: "https://github.com/o/r/actions/runs/1", at: "2026-11-02T22:53:00-05:00" },
    ] },
  ] })

  test("measured evidence stays a link row; dated proofs become the trail, newest first, each with its date and link", () => {
    write(withTrail())
    const p = page(build())
    const card = p.$('.gate[data-gate="changelog"]')
    expect(Array.from(card.querySelectorAll(".ev a")).map((a: any) => a.textContent)).toEqual(["changelog on dev"])
    const items = Array.from(card.querySelectorAll(".trail li")) as any[]
    expect(items.map((li) => li.querySelector("a").textContent)).toEqual(["#428 merged", "older proof"])
    expect(items.map((li) => li.querySelector("time").textContent)).toEqual(["2026-11-02 22:35", "2026-11-01 10:00"])
    expect(items[0].querySelector("time").getAttribute("datetime")).toBe("2026-11-02T22:35:00-05:00")
    expect(items[0].querySelector("a").getAttribute("href")).toBe("https://github.com/o/r/pull/428")
    expect(card.querySelector(".trail .th").textContent).toContain("2 proofs")
  })

  test("a proof that carries a verdict shows it; a core gate counts in the tally like any gate", () => {
    write(withTrail())
    const p = page(build())
    const first = p.$('.gate[data-gate="core:exchange"] .trail li')
    expect(first.querySelector(".state").textContent).toBe("pass")
    expect(p.$('.gate[data-gate="core:exchange"] .trail li:nth-child(2) .state')).toBeNull()
    expect(p.$(".target").textContent).toContain("1 pass")
    expect(p.$(".target").textContent).toContain("1 pending")
    expect(p.$("#answer").textContent).toContain("Not ready")
  })

  test("a proof's date must be an ISO date and its verdict pass or fail, or the build stops", () => {
    write(gates({ gates: [{ id: "a", title: "A", state: "pass", evidence: [{ label: "x", url: "https://x", at: "last night" } as any] }] }))
    expect(() => build()).toThrow(/a: evidence at must be an ISO date/)
    write(gates({ gates: [{ id: "a", title: "A", state: "pass", evidence: [{ label: "x", url: "https://x", at: "2026-11-02T10:00:00Z", verdict: "green" } as any] }] }))
    expect(() => build()).toThrow(/a: evidence verdict must be pass or fail/)
  })
})
