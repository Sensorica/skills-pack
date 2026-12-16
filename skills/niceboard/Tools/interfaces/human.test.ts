// The human view (pm#99): a person reads tables and prose first, the code is for agents and stays folded unless the
// file has nothing else to show; a comment on a table row anchors on the code line the row came from.
import { afterAll, describe, expect, test } from "bun:test"
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildInterfaces } from "./Interfaces.ts"
import { policyTables, schemaTable, tableHtml, tablesFor } from "./human.ts"

// the fixtures name repo-relative sources, so they are built from a repo of their own (as interfaces.test.ts does)
const REPO = mkdtempSync(join(tmpdir(), "iface-human-repo-"))
Bun.spawnSync(["git", "init", "-q", REPO])
cpSync(join(import.meta.dir, "fixtures"), join(REPO, "fixtures"), { recursive: true })
const FIX = join(REPO, "fixtures/human.md")
const SRC = readFileSync(FIX, "utf8")
const dir = mkdtempSync(join(tmpdir(), "iface-human-"))
afterAll(() => { rmSync(dir, { recursive: true, force: true }); rmSync(REPO, { recursive: true, force: true }) })
const plain = (h: string) => h.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">")

const SCHEMA = `{
  "title": "P",
  "type": "object",
  "required": ["version", "routes"],
  "properties": {
    "version": { "const": 1 },
    "routes": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["path"],
        "properties": {
          "path": { "type": "string", "pattern": "^/", "description": "where it answers" }
        }
      }
    }
  }
}`

describe("a JSON Schema reads as a field table", () => {
  test("one row per field, nested ones by path, with type, required, allowed values and description", () => {
    const t = schemaTable(SCHEMA)!
    expect(t.head).toEqual(["Field", "Type", "Required", "Allowed values", "Description"])
    expect(t.rows.map((r) => r.cells.map(plain))).toEqual([
      ["version", "1 (fixed)", "yes", "", ""],
      ["routes", "list of object", "yes", "", ""],
      ["routes[].path", "string", "yes", "matches ^/", "where it answers"],
    ])
  })
  test("each row remembers the line of its key, not a line that merely mentions it", () => {
    expect(schemaTable(SCHEMA)!.rows.map((r) => r.line)).toEqual([6, 7, 13])
  })
  test("anything that is not a schema has no table", () => {
    expect(schemaTable("not json")).toBeNull()
    expect(schemaTable('{"a": 1}')).toBeNull()
  })
})

describe("a policy manifest reads as routes and subjects", () => {
  const Y = "version: 1\nsubjects:\n  operator: { from: loopback }\nroutes:\n  - path: /notify\n    methods: [POST]\n    allow: [operator]\n  - path: /jobs\n    methods: [PATCH]\n    allow: [operator]\n    fields: [schedule]\n"
  test("a routes table (route, methods, who may, fields) and a subjects table (name, where from), each row on its line", () => {
    const [routes, subjects] = policyTables(Y)!
    expect(routes!.rows.map((r) => [r.cells.map(plain), r.line])).toEqual([[["/notify", "POST", "operator", "any"], 5], [["/jobs", "PATCH", "operator", "schedule"], 8]])
    expect(subjects!.rows.map((r) => [r.cells.map(plain), r.line])).toEqual([[["operator", "loopback"], 3]])
  })
  test("a YAML without routes, or a TypeScript file, has no table", () => {
    expect(policyTables("a: 1\n")).toBeNull()
    expect(tablesFor("x.ts", "typescript", "export const a = 1")).toEqual([])
  })
})

const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "Promise", "Symbol", "Map", "Set", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "eval", "globalThis", "URL", "Blob"])
// kept: a page that keeps its state, seeded with a previous page's storage, which is what a reload is
function open(kept?: Record<string, string>, src = SRC) {
  const html = buildInterfaces(src, { out: join(dir, "h.html"), source: "human.md", sourcePath: FIX, drawer: false })
  const w = new Window({ url: kept ? "http://localhost/h.html" : "http://localhost/h.html?ephemeral", width: 1400, height: 900 }) as any
  if (kept) for (const [k, v] of Object.entries(kept)) w.localStorage.setItem(k, v)
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(html)
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  const $ = (s: string) => w.document.querySelector(s)
  const $$ = (s: string) => Array.from(w.document.querySelectorAll(s)) as any[]
  const openFile = (p: string) => $(`#side [data-open="${p}"]`).click()
  const storage = () => Object.fromEntries(Array.from({ length: w.localStorage.length }, (_, i) => w.localStorage.key(i)).map((k: string) => [k, w.localStorage.getItem(k)]))
  return { w, $, $$, openFile, storage }
}

describe("each file leads with its human view; the code is for agents", () => {
  test("a schema shows its field table first, its code folded", () => {
    const t = open()
    t.openFile("ui/policy.schema.json")
    expect(t.$(".human .htable figcaption").textContent).toBe("Fields of Policy")
    expect(t.$(".codebox").open).toBe(false)
    expect(t.$(".codebox > summary").textContent).toBe("Code (for agents)")
  })
  test("a file's human: markdown leads, its code folded", () => {
    const t = open()
    t.openFile("ui/src/lib/server/enforce.ts")
    expect(t.$(".human .hprose strong").textContent).toBe("refuses")
    expect(t.$(".codebox").open).toBe(false)
  })
  test("every human table scrolls inside its own wrapper, so a wide one never widens the column", () => {
    const t = open()
    t.openFile("ui/src/lib/server/enforce.ts")
    expect(t.$(".human .hprose .tscroll > table")).not.toBeNull()
    t.openFile("ui/policy.schema.json")
    expect(t.$(".human .htable .tscroll > table")).not.toBeNull()
    const css = t.$$("style").map((s: any) => s.textContent).join("\n")
    expect(css).toMatch(/\.tscroll\s*\{[^}]*overflow-x:\s*auto/)
  })
  test("a file with no human view shows no human section and its code open", () => {
    const t = open()
    t.openFile("ui/src/lib/server/raw.ts")
    expect(t.$(".human")).toBeNull()
    expect(t.$(".codebox").open).toBe(true)
  })
})

describe("a value from the source stays text in the human tables (pm#119)", () => {
  const evil = "<img src=y onerror=alert(2)>"
  test("a hostile schema type, item type, count, enum, pattern, title and description inject no element", () => {
    const schema = JSON.stringify({ title: evil, type: "object", properties: {
      a: { type: evil, description: evil },
      b: { type: ["string", evil] },
      c: { type: "array", items: { type: evil }, minItems: evil },
      d: { type: "object", minProperties: evil, additionalProperties: { type: "string" } },
      e: { enum: [evil], pattern: evil },
    } })
    const html = schemaTable(schema)!.rows.map((r) => r.cells.join("")).join("") + tableHtml(schemaTable(schema)!, "f:x.json")
    expect(html).not.toContain("<img")
    expect(html).toContain("&lt;img")
  })
  test("a hostile route path, method, subject and field inject no element", () => {
    const yaml = `routes:\n  - path: "${evil}"\n    methods: ["${evil}"]\n    allow: ["${evil}"]\n    fields: ["${evil}"]\nsubjects:\n  "${evil}": { from: "${evil}" }\n`
    const html = policyTables(yaml)!.map((t) => tableHtml(t, "f:p.yaml")).join("")
    expect(html).not.toContain("<img")
  })
  test("a quoted route path still finds its line", () => {
    const t = policyTables('version: 1\nroutes:\n  - path: "/notify"\n    allow: [operator]\n')!
    expect(t[0]!.rows[0]!.line).toBe(3)
  })
})

describe("a comment on a table row anchors on the line the row came from", () => {
  test("the row's thread opens under the row and is the same thread as under its code line", () => {
    const t = open()
    t.openFile("ui/policy.yaml")
    const route = t.$('.human tr[data-line] [data-row-comment]')
    expect(route.dataset.rowComment).toBe("f:ui/policy.yaml#R5")
    route.click()
    const mounts = t.$$('.thr-mount[data-anchor="f:ui/policy.yaml#R5"]')
    expect(mounts.map((m) => (m.closest(".human") ? "human" : "code"))).toEqual(["human", "code"])
    const box = mounts[0].querySelector("textarea")
    box.value = "why only operator?"
    box.dispatchEvent(new t.w.Event("input", { bubbles: true }))
    mounts[0].querySelector('[data-act="discuss"]').click()
    expect(t.w.brainstormAnswers()).toContain("`ui/policy.yaml:5`")
    expect(t.$$('.thr-mount[data-anchor="f:ui/policy.yaml#R5"] .thr-you').map((e) => e.textContent)).toEqual(["why only operator?", "why only operator?"])
  })
})

describe("a comment started by mistake closes (pm#101)", () => {
  const start = (t: any, n: number) => { const no = t.$(`#view td.no.R[data-line="${n}"]`); no.dispatchEvent(new t.w.MouseEvent("mousedown", { bubbles: true, button: 0 })); no.dispatchEvent(new t.w.MouseEvent("mouseup", { bubbles: true, button: 0 })) }
  const box = (t: any) => t.$('.thr-mount[data-anchor="f:ui/src/lib/server/raw.ts#R1"] textarea')
  test("typed, then Esc: the box closes, nothing is sent, and opening the same line again brings the words back", () => {
    const t = open()
    t.openFile("ui/src/lib/server/raw.ts")
    start(t, 1)
    box(t).value = "half a thought"
    box(t).dispatchEvent(new t.w.Event("input", { bubbles: true }))
    box(t).dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(box(t)).toBeNull()
    expect(t.w.brainstormItems()).toEqual([])
    expect(t.w.document.activeElement).toBe(t.$('#view td.no.R[data-line="1"]'))
    start(t, 1)
    expect(box(t).value).toBe("half a thought")
  })
  test("empty, then ×: the box closes and no thread is left behind", () => {
    const t = open()
    t.openFile("ui/src/lib/server/raw.ts")
    start(t, 1)
    t.$('.thr-mount[data-anchor="f:ui/src/lib/server/raw.ts#R1"] .thr-x').click()
    expect(box(t)).toBeNull()
    expect(t.$$(".thr-mount").length).toBe(0)
    expect(t.w.brainstormAnswers()).not.toContain("raw.ts")
    start(t, 1)
    expect(box(t).value).toBe("")
  })
  test("an Esc-closed draft is kept across a reload and comes back on its line", () => {
    const t = open({})
    t.openFile("ui/src/lib/server/raw.ts")
    start(t, 1)
    box(t).value = "not done yet"
    box(t).dispatchEvent(new t.w.Event("input", { bubbles: true }))
    box(t).dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(box(t)).toBeNull()
    const kept = t.storage()
    expect(JSON.stringify(kept)).toContain("not done yet")
    const again = open(kept)
    again.openFile("ui/src/lib/server/raw.ts")
    start(again, 1)
    expect(box(again).value).toBe("not done yet")
  })
  test("closing the box of a thread that has a sent comment keeps the comment", () => {
    const t = open()
    t.openFile("ui/src/lib/server/raw.ts")
    start(t, 1)
    box(t).value = "sent once"
    box(t).dispatchEvent(new t.w.Event("input", { bubbles: true }))
    t.$('.thr-mount[data-anchor="f:ui/src/lib/server/raw.ts#R1"] [data-act="discuss"]').click()
    start(t, 1)
    t.$('.thr-mount[data-anchor="f:ui/src/lib/server/raw.ts#R1"] .thr-x').click()
    expect(t.w.brainstormAnswers()).toContain("sent once")
    expect(t.$('.thr-mount[data-anchor="f:ui/src/lib/server/raw.ts#R1"]').textContent).toContain("sent once")
  })
  test("a new draft under a sent comment, closed with Esc, keeps the sent comment and parks the draft", () => {
    const t = open()
    t.openFile("ui/src/lib/server/raw.ts")
    start(t, 1)
    box(t).value = "sent once"
    box(t).dispatchEvent(new t.w.Event("input", { bubbles: true }))
    t.$('.thr-mount[data-anchor="f:ui/src/lib/server/raw.ts#R1"] [data-act="discuss"]').click()
    start(t, 1)
    box(t).value = "and a second thought"
    box(t).dispatchEvent(new t.w.Event("input", { bubbles: true }))
    box(t).dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(t.w.brainstormAnswers()).toContain("sent once")
    start(t, 1)
    expect(box(t).value).toBe("and a second thought")
  })
  test("Cancel beside the actions closes like ×", () => {
    const t = open()
    t.openFile("ui/src/lib/server/raw.ts")
    start(t, 1)
    t.$('.thr-mount[data-anchor="f:ui/src/lib/server/raw.ts#R1"] .thr-cancel').click()
    expect(box(t)).toBeNull()
  })
})
