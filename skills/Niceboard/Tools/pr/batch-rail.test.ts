/**
 * A PR board linked to the rest of its batch. With `batch:`, the activity bar carries a Batch view listing every PR of the batch JSON in the side
 * panel the Files tree uses, grouped by lane in the batch's lane order, each row its number, title, verdict and CI word,
 * linked to its board when one is built beside it and greyed otherwise, the current PR highlighted. The bar links the
 * PR's stack parent and children, and Back to batch leads to the batch board. All read at build time, like Next in
 * batch, so the board stays offline-first.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildPR, inBatch } from "./PR.ts"

const forge = mkdtempSync(join(tmpdir(), "prbatchrail-"))
afterAll(() => rmSync(forge, { recursive: true, force: true }))
mkdirSync(join(forge, "queues"), { recursive: true })
const row = (number: number, lane: string, ci: string, title = `PR ${number}`, stackParent: number | null = null) => ({ number, title, url: `https://github.com/o/r/pull/${number}`, lane, ci, stackParent })
// out of lane order on purpose: the rail follows `lanes`, and the batch order inside a lane. 7 sits on 338, 341 on 7.
writeFileSync(join(forge, "queues", "r.batch.json"), JSON.stringify({
  repo: "o/r", lanes: ["ready", "review", "waiting", "ours", "out"],
  prs: [row(338, "review", "green", "gate <pending> members"), row(320, "ready", "red"), row(7, "review", "pending", "Relay", 338), row(341, "review", "none", "counter-proposals", 7), row(395, "out", "green")],
}))
// 320 and 341 have boards; 320's source carries a verdict, 341's does not
for (const n of [320, 341]) { mkdirSync(join(forge, `pr${n}`), { recursive: true }); writeFileSync(join(forge, `pr${n}`, `pr${n}.html`), "<p>b</p>") }
writeFileSync(join(forge, "pr320", "pr320.md"), "---\ntemplate: pr\ndata: pr320.pr.json\n---\n\n```board-verdict\nlean: request-changes\nwhy: \"x\"\n```\n")
writeFileSync(join(forge, "pr341", "pr341.md"), "---\ntemplate: pr\ndata: pr341.pr.json\n---\n\nno verdict yet\n")

const data = {
  forge: "github", repo: "o/r", number: 7, title: "Relay", url: "https://github.com/o/r/pull/7", author: "a", draft: false,
  base: "main", head: "feat", baseSha: "b".repeat(40), headSha: "h".repeat(40), body: "", createdAt: "2026-10-26T00:00:00Z",
  commits: [], checks: [], tree: ["src/relay.rs"], gatheredAt: "2026-10-26T00:00:00Z",
  files: [{ path: "src/relay.rs", status: "added", additions: 1, deletions: 0, old: null, new: ["fn r() {}"], rows: [["a", 0, 1]] }],
}
const dir = join(forge, "pr7")
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify(data))
const opts = { out: join(dir, "pr7.html"), source: "pr7.md", sourcePath: join(dir, "pr7.md"), drawer: false } as any
const build = (fm = "batch: ../queues/r.batch.json\n") => buildPR(`---\ntemplate: pr\ndata: pr7.pr.json\n${fm}---\n\n# Relay\n`, opts)


describe("inBatch reads the whole batch", () => {
  test("every PR, grouped by lane in the batch's lane order, the batch order kept inside a lane", () => {
    const ib = inBatch("../queues/r.batch.json", 7, opts)!
    expect(ib.list.map((g) => g.lane)).toEqual(["ready", "review", "out"])
    expect(ib.list.find((g) => g.lane === "review")!.prs.map((p) => p.number)).toEqual([338, 7, 341])
  })

  test("a row's verdict is its board's board-verdict lean, else its lane; its link is its board when built", () => {
    const all = inBatch("../queues/r.batch.json", 7, opts)!.list.flatMap((g) => g.prs)
    expect(all.find((p) => p.number === 320)).toEqual({ number: 320, title: "PR 320", lane: "ready", ci: "red", verdict: "changes", href: "../pr320/pr320.html", current: false })
    expect(all.find((p) => p.number === 341)!.verdict).toBe("Review")
    expect(all.find((p) => p.number === 338)!.href).toBeNull()
    expect(all.filter((p) => p.current).map((p) => p.number)).toEqual([7])
  })

  test("the stack around this PR: its parent and its children, from stackParent", () => {
    const ib = inBatch("../queues/r.batch.json", 7, opts)!
    expect(ib.stack).toEqual({ parent: { number: 338, href: null }, children: [{ number: 341, href: "../pr341/pr341.html" }] })
  })
})

describe("a batch JSON the board cannot trust (pm#10)", () => {
  // a PR number is joined into pr<N>/pr<N>.html, so anything but a positive integer could leave the forge folder
  test("a PR whose number is not a positive integer stops the build, naming the file", () => {
    for (const bad of ["../x", 7.5, -3, null]) {
      writeFileSync(join(forge, "queues", "badnum.batch.json"), JSON.stringify({ lanes: ["review"], prs: [{ number: 7, lane: "review" }, { number: bad, lane: "review" }] }))
      expect(() => inBatch("../queues/badnum.batch.json", 7, opts)).toThrow(/badnum\.batch\.json.*positive integer/)
    }
  })

  test("lanes or prs that are not lists stop the build", () => {
    writeFileSync(join(forge, "queues", "badlanes.batch.json"), JSON.stringify({ lanes: { review: 1 }, prs: [{ number: 7, lane: "review" }] }))
    expect(() => inBatch("../queues/badlanes.batch.json", 7, opts)).toThrow(/badlanes\.batch\.json.*lanes/)
    writeFileSync(join(forge, "queues", "badprs.batch.json"), JSON.stringify({ prs: { 7: "review" } }))
    expect(() => inBatch("../queues/badprs.batch.json", 7, opts)).toThrow(/badprs\.batch\.json.*prs/)
  })

  test("a title or CI that is not a string is shown as text, and a PR naming itself as parent has no stack link", () => {
    writeFileSync(join(forge, "queues", "odd.batch.json"), JSON.stringify({ lanes: ["review"], prs: [{ number: 7, lane: "review", title: { x: 1 }, ci: 3, stackParent: 7 }] }))
    const ib = inBatch("../queues/odd.batch.json", 7, opts)!
    expect(ib.list[0]!.prs[0]!.title).toBe("[object Object]")
    expect(ib.list[0]!.prs[0]!.ci).toBe("3")
    expect(ib.stack).toEqual({ parent: null, children: [] })
  })
})

describe("the Batch tab on the board (integrate, never bolt on: the user, 1 November)", () => {
  // the list is one more entry of the activity bar, shown in the side panel the Files tree uses; no column of its own
  const listOf = (html: string) => html.slice(html.indexOf('<template id="batchList">'), html.indexOf("</template>", html.indexOf('<template id="batchList">')))
  test("1. no separate rail column: no #batchRail, no .railwrap, no rail toggle", () => {
    const html = build()
    expect(html).not.toContain('id="batchRail"')
    expect(html).not.toContain('class="railwrap"')
    expect(html).not.toContain('id="railToggle"')
    expect(html).not.toContain(".railwrap")
  })

  test("2. the activity bar has a fourth entry, Batch, built like the others (icon and label)", () => {
    const html = build()
    const acts = html.slice(html.indexOf('<nav class="acts"'), html.indexOf("</nav>", html.indexOf('<nav class="acts"')))
    expect(acts.match(/<button type="button" data-view="/g)!.length).toBe(4)
    expect(acts).toMatch(/<button type="button" data-view="batch" title="[^"]*\(b\)"><span aria-hidden="true">[^<]+<\/span><i>Batch<\/i><\/button>/)
  })

  test("3. the list keeps every row linked or greyed, the current one marked, titles escaped", () => {
    const list = listOf(build())
    expect(list).toMatch(/<nav class="batchlist" aria-label="[^"]+">/)
    expect(list).toMatch(/<a class="br-item" href="\.\.\/pr320\/pr320\.html" data-pr="320"[^>]*>/)
    expect(list).toMatch(/<span class="br-item off" tabindex="-1" data-pr="338"[^>]*>/)
    expect(list).toMatch(/<span class="br-item cur" tabindex="-1" data-pr="7" aria-current="page"[^>]*>/)
    expect(list).toContain("gate &lt;pending&gt; members")
    expect(list).not.toContain("<pending>")
    expect(list).toMatch(/class="br-v bad"[^>]*>changes</)
    expect(list).toMatch(/class="br-ci bad"[^>]*>red</)
    expect(list).toMatch(/<h4[^>]*>Out of batch/)
  })

  test("5. a PR the batch does not hold, or no batch key, has no Batch entry and no list", () => {
    writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify({ ...data, number: 999 }))
    const outside = build()
    expect(outside).not.toContain('data-view="batch"')
    expect(outside).not.toContain('id="batchList"')
    writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify(data))
    const none = build("")
    expect(none).not.toContain('data-view="batch"')
    expect(none).not.toContain('id="batchList"')
  })
})

describe("stack links and Back to batch in the bar", () => {
  test("the parent is named (no board yet), the child links to its board", () => {
    const html = build()
    expect(html).toMatch(/<span class="pill stackl off" data-stack="parent"[^>]*>↑ #338<\/span>/)
    expect(html).toMatch(/<a class="pill stackl" data-stack="child" href="\.\.\/pr341\/pr341\.html"[^>]*>↓ #341<\/a>/)
  })

  test("a PR with no stack around it shows no stack link", () => {
    writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify({ ...data, number: 320 }))
    expect(build()).not.toContain('class="pill stackl')
    writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify(data))
  })

  test("Back to batch leads to lifecycle-batch; without one there is no link", () => {
    expect(build("batch: ../queues/r.batch.json\nlifecycle-batch: http://127.0.0.1:4390/queues/b.html\n")).toMatch(/<a class="btn" id="backToBatch" href="http:\/\/127\.0\.0\.1:4390\/queues\/b\.html"[^>]*>← Batch<\/a>/)
    expect(build()).not.toContain('id="backToBatch"')
  })
})

// The same harness as board-dom.test.ts: happy-dom's own evaluation has no builtins under Bun, so each script runs here.
const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "RangeError", "SyntaxError", "Promise", "Symbol", "Map", "Set", "WeakMap", "WeakSet", "Function", "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent", "decodeURIComponent", "encodeURI", "decodeURI", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "BigInt", "Intl", "ArrayBuffer", "Uint8Array", "eval", "globalThis"])
function open() {
  const w = new Window({ url: "http://localhost/pr7.html?ephemeral", width: 1400, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(build())
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  const $ = (s: string) => w.document.querySelector(s)
  const key = (el: any, k: string) => el.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }))
  const at = () => w.document.activeElement?.dataset?.pr
  return { w, $, key, at }
}

describe("the Batch tab, as the reader drives it", () => {
  const onEntry = (t: any) => t.$(".acts button.on[data-view]")?.dataset.view
  test("2. the board opens on Files with the list hidden; Batch shows it in the side panel, Files brings the tree back", () => {
    const t = open()
    expect(onEntry(t)).toBe("files")
    expect(t.$("#side .br-item")).toBeNull()
    t.$('.acts [data-view="batch"]').click()
    expect(onEntry(t)).toBe("batch")
    expect(t.$("#side .batchlist")).not.toBeNull()
    expect(t.$("#side [data-open]")).toBeNull()
    t.$('.acts [data-view="files"]').click()
    expect(onEntry(t)).toBe("files")
    expect(t.$("#side .br-item")).toBeNull()
    expect(t.$('#side [data-open="file:src/relay.rs"]')).not.toBeNull()
  })

  test("3. inside the list the arrows walk every row and stop at the ends; Escape hands the focus to the activity bar", () => {
    const t = open()
    t.key(t.w.document.body, "b")
    expect(t.at()).toBe("7")
    t.key(t.w.document.activeElement, "ArrowDown"); expect(t.at()).toBe("341")
    t.key(t.w.document.activeElement, "ArrowDown"); expect(t.at()).toBe("395")
    t.key(t.w.document.activeElement, "ArrowDown"); expect(t.at()).toBe("395")
    t.key(t.w.document.activeElement, "Home"); expect(t.at()).toBe("320")
    t.key(t.w.document.activeElement, "ArrowUp"); expect(t.at()).toBe("320")
    t.key(t.w.document.activeElement, "End"); expect(t.at()).toBe("395")
    t.key(t.w.document.activeElement, "Escape")
    expect(t.w.document.activeElement).toBe(t.$('.acts [data-view="batch"]'))
  })

  test("4. b switches to Batch, and back to the previous view when already on it", () => {
    const t = open()
    t.$('.acts [data-view="repo"]').click()
    t.key(t.w.document.body, "b")
    expect(onEntry(t)).toBe("batch")
    expect(t.$("#side .batchlist")).not.toBeNull()
    t.key(t.w.document.body, "b")
    expect(onEntry(t)).toBe("repo")
    expect(t.$("#side .batchlist")).toBeNull()
  })

  test("4. b is ignored while typing in an input, a textarea or a select", () => {
    const t = open()
    for (const tag of ["input", "textarea", "select"]) {
      const el = t.w.document.createElement(tag)
      t.w.document.body.appendChild(el)
      el.focus()
      t.key(el, "b")
      expect(onEntry(t)).toBe("files")
      el.remove()
    }
  })
})
