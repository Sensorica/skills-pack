// The review summary to copy (#438): in scope it opens with the disclosure exactly once, whatever the text came
// from and in every state of the review; out of scope never; and the block sits above the summary input.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildPR, DISCLOSURE } from "./PR.ts"
import * as Pub from "./Publish.ts"

const dir = mkdtempSync(join(tmpdir(), "prsum-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const lines = ["fn a() {", "    1", "}"]
function page(repo: string, body: string | null, posted: string | null = null, submitted = false, at = dir) {
  writeFileSync(join(at, "pr7.pr.json"), JSON.stringify({
    forge: "github", repo, number: 7, title: "T", url: `https://github.com/${repo}/pull/7`, author: "a", draft: false,
    base: "main", head: "f", baseSha: "b".repeat(40), headSha: "h".repeat(40), body: "", createdAt: "2026-10-26T00:00:00Z",
    commits: [], checks: [], tree: ["a.rs"], gatheredAt: "2026-10-26T00:00:00Z",
    ...(submitted ? { reviews: [{ author: "me", state: "APPROVED", at: "2026-11-12T09:00:00Z" }] } : {}),
    ...(posted === null ? {} : { conversation: { comments: [], reviews: [], threads: [], mine: [{ state: "PENDING", url: "https://github.com/x/pull/7#pullrequestreview-1" }] } }),
    files: [{ path: "a.rs", status: "added", additions: 3, deletions: 0, old: null, new: lines, rows: lines.map((_, i) => ["a", 0, i + 1]) }],
  }))
  const src = "---\ntemplate: pr\ndata: pr7.pr.json\nview: review\n---\n\n# T\n" + (body === null ? "" : "\n```board-body\ntext: " + JSON.stringify(body) + "\n```\n") + (posted === null ? "" : "\n```board-publish\nstatus: posted\nurl: \"https://github.com/x/pull/7#pullrequestreview-1\"\ncomments: 0\nbody: " + JSON.stringify(posted) + "\n```\n")
  return buildPR(src, { sourcePath: join(at, "pr7.md"), out: join(at, "pr7.html"), source: "pr7.md", drawer: false } as any)
}

const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "RangeError", "SyntaxError", "Promise", "Symbol", "Map", "Set", "WeakMap", "WeakSet", "Function", "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent", "decodeURIComponent", "encodeURI", "decodeURI", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "BigInt", "Intl", "ArrayBuffer", "Uint8Array", "eval", "globalThis"])
function open(html: string) {
  const w = new Window({ url: "http://localhost/pr7.html?ephemeral", width: 1400, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(html)
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  const $ = (s: string) => w.document.querySelector(s)
  // the review body block, the one with a Copy button next to the verdict
  const copyText = () => ($("#panel .code.vbody pre")?.textContent ?? null) as string | null
  const type = (v: string) => { const ta = $("#vnote"); ta.value = v; ta.dispatchEvent(new w.Event("input", { bubbles: true })) }
  return { w, $, copyText, type }
}
const count = (s: string, sub: string) => s.split(sub).length - 1
// the disclosure's own words, from the constant, so the test names no product
const MARK = DISCLOSURE.slice(0, DISCLOSURE.indexOf("**", 4) + 2)
const IN = "acme/widgets", OUT = "someone/else"
mkdirSync(join(dir, ".local", "state"), { recursive: true })
writeFileSync(join(dir, ".local", "state", "disclosure.json"), JSON.stringify({ scope: ["acme"] }))

describe("the review summary to copy", () => {
  test("in scope, a proposal taken with Use this opens with the disclosure once, even when its text already carries it", () => {
    const t = open(page(IN, DISCLOSURE + "\n\nThe design holds."))
    t.$("[data-usebody]").click()
    const c = t.copyText()!
    expect(c.startsWith(DISCLOSURE)).toBe(true)
    expect(count(c, MARK)).toBe(1)
    expect(c).toContain("The design holds.")
  })

  test("in scope, the reader's own typed summary opens with the disclosure once, while typing", () => {
    const t = open(page(IN, null))
    t.type("My own words.")
    const c = t.copyText()!
    expect(c.startsWith(DISCLOSURE)).toBe(true)
    expect(c).toContain("My own words.")
  })

  test("out of scope the block never carries the disclosure", () => {
    const t = open(page(OUT, DISCLOSURE + "\n\nThe design holds."))
    t.$("[data-usebody]").click()
    expect(t.copyText()).not.toContain(MARK)
  })

  test("the block to copy sits above the summary input", () => {
    const t = open(page(IN, null))
    t.type("x")
    const block = t.$("#panel .code.vbody"), input = t.$("#vnote")
    expect(!!block).toBe(true)
    expect(!!(block.compareDocumentPosition(input) & t.w.Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
  })
})

describe("the summary once the pending review is on GitHub", () => {
  test("in scope, the posted body to copy opens with the disclosure once", () => {
    const t = open(page(IN, null, "The design holds."))
    const pres = Array.from(t.w.document.querySelectorAll("#panel .code pre")).map((p: any) => p.textContent as string)
    expect(pres.length > 0).toBe(true)
    for (const c of pres) { expect(c.startsWith(DISCLOSURE)).toBe(true); expect(count(c, MARK)).toBe(1) }
  })
  test("in scope, the proposal shown before Use this opens with the disclosure once", () => {
    const t = open(page(IN, "The design holds."))
    const p = t.$("#panel .proposal .ptext").textContent as string
    expect(p.startsWith(DISCLOSURE)).toBe(true)
    expect(count(p, MARK)).toBe(1)
  })
})

describe("the posted summary written back into board-body", () => {
  test("keeps the disclosure once in scope, and none out of scope, round after round", () => {
    const src = "# T\n"
    const once = Pub.withBody(src, (Pub as any).boardBody({ keep: [], body: "Thanks." }, true))
    const twice = Pub.withBody(once, (Pub as any).boardBody({ keep: [], body: JSON.parse(/text: (".*")/.exec(once)![1]!) }, true))
    expect(count(twice, MARK)).toBe(1)
    const out = Pub.withBody(src, (Pub as any).boardBody({ keep: [], body: DISCLOSURE + "\n\nThanks." }, false))
    expect(out).not.toContain(MARK)
  })
})

describe("every state of the review, one disclosure, one text to copy", () => {
  test("once the review is submitted, the body to copy opens with the disclosure once", () => {
    const t = open(page(IN, null, "The design holds.", true))
    const pres = Array.from(t.w.document.querySelectorAll("#panel .code pre")).map((p: any) => p.textContent as string)
    expect(pres.length).toBe(1)
    expect(pres[0]!.startsWith(DISCLOSURE)).toBe(true)
    expect(count(pres[0]!, MARK)).toBe(1)
  })

  test("once posted, only the posted body is offered to copy, even when the reader's note differs", () => {
    const t = open(page(IN, null, "What went out."))
    t.type("A later thought.")
    const pres = Array.from(t.w.document.querySelectorAll("#panel .code pre")).map((p: any) => p.textContent as string)
    expect(pres.length).toBe(1)
    expect(pres[0]).toContain("What went out.")
  })

  test("Use this fills the box without the disclosure, and counts as in use when board-body carries it", () => {
    const t = open(page(IN, DISCLOSURE + "\n\nThe design holds."))
    t.$("[data-usebody]").click()
    expect(t.$("#vnote").value).toBe("The design holds.")
    expect(t.$("[data-usebody]").textContent).toContain("in use")
  })

  test("a disclosure with a double space, or at the end of the body, is never doubled", () => {
    const t = open(page(IN, DISCLOSURE.replace("> ", ">  ") + "\n\nThe design holds.\n\n" + DISCLOSURE))
    t.$("[data-usebody]").click()
    const c = t.copyText()!
    expect(count(c, MARK)).toBe(1)
    expect(c.startsWith(DISCLOSURE)).toBe(true)
    expect(Pub.bareBody(MARK.replace("> ", ">  ") + " x\n\nBody.\n\n" + DISCLOSURE)).toBe("Body.")
  })

  test("with the disclosure turned off, a posted body that went out with it (--disclosure) keeps it once on the board", () => {
    const root = mkdtempSync(join(tmpdir(), "prsum-off-"))
    mkdirSync(join(root, ".local", "state"), { recursive: true })
    writeFileSync(join(root, ".local", "state", "disclosure.json"), JSON.stringify({ off: true }))
    const t = open(page(IN, null, DISCLOSURE + "\n\nThe design holds.", false, root))
    const c = t.copyText()!
    expect(count(c, MARK)).toBe(1)
    rmSync(root, { recursive: true, force: true })
  })
})
