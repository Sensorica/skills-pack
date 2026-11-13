/**
 * A PR board that knows its batch (`batch:`): the build reads the batch
 * JSON and writes a pill (lane, position) and Next in batch, the next PR of the same lane, opened on its own board.
 * With `flow: batch-review`, the bar shows the batch review flow with Review current. All at build time, so the
 * board stays offline-first; the batch Watch rebuilds the boards whose neighbour moved.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildPR } from "./PR.ts"

const forge = mkdtempSync(join(tmpdir(), "prbatch-"))
afterAll(() => rmSync(forge, { recursive: true, force: true }))
mkdirSync(join(forge, "queues"), { recursive: true })
const row = (number: number, lane: string, title = `PR ${number}`) => ({ number, title, url: `https://github.com/o/r/pull/${number}`, lane })
writeFileSync(join(forge, "queues", "r-v1.batch.json"), JSON.stringify({
  repo: "o/r", milestone: "v1", measuredAt: "2026-10-27T05:00:00Z", lanes: ["ready", "review", "waiting", "ours", "out"],
  counts: { ready: 1, review: 3, waiting: 0, ours: 0, out: 1 },
  prs: [row(320, "ready"), row(338, "review", "gate pending members"), row(7, "review", "Relay"), row(341, "review", "counter-proposals"), row(395, "out")],
}))

const data = {
  forge: "github", repo: "o/r", number: 7, title: "Relay", url: "https://github.com/o/r/pull/7", author: "a", draft: false,
  base: "main", head: "feat", baseSha: "b".repeat(40), headSha: "h".repeat(40), body: "", createdAt: "2026-10-26T00:00:00Z",
  commits: [], checks: [], tree: ["src/relay.rs"], gatheredAt: "2026-10-26T00:00:00Z",
  files: [{ path: "src/relay.rs", status: "added", additions: 1, deletions: 0, old: null, new: ["fn r() {}"], rows: [["a", 0, 1]] }],
}
const dir = join(forge, "pr7")
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify(data))
const build = (fm: string) => buildPR(`---\ntemplate: pr\ndata: pr7.pr.json\n${fm}---\n\n# Relay\n`, { out: join(dir, "pr7.html"), source: "pr7.md", sourcePath: join(dir, "pr7.md"), drawer: false } as any)

describe("Next in batch on the PR board", () => {
  test("the pill names the lane and the position, Next opens the next PR of that lane on its board", () => {
    mkdirSync(join(forge, "pr341"), { recursive: true }); writeFileSync(join(forge, "pr341", "pr341.html"), "<p>b</p>")
    const html = build("batch: ../queues/r-v1.batch.json\n")
    expect(html).toMatch(/<span class="pill batchp"[^>]*>Review · 2\/3<\/span>/)
    expect(html).toMatch(/<a class="btn" id="nextInBatch" href="\.\.\/pr341\/pr341\.html"[^>]*>Next in batch: #341 →<\/a>/)
  })

  test("a next PR whose board is not built yet is named, not linked", () => {
    rmSync(join(forge, "pr341"), { recursive: true, force: true })
    const html = build("batch: ../queues/r-v1.batch.json\n")
    expect(html).toMatch(/<span class="btn off" id="nextInBatch" title="#341 has no board yet">Next in batch: #341<\/span>/)
  })

  test("the last of its lane says so; a PR the batch does not hold says so too", () => {
    const last = JSON.parse(JSON.stringify({ ...data, number: 341, title: "counter-proposals", url: "https://github.com/o/r/pull/341" }))
    writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify(last))
    expect(build("batch: ../queues/r-v1.batch.json\n")).toMatch(/<span class="btn off" id="nextInBatch"[^>]*>last in Review<\/span>/)
    writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify({ ...data, number: 999 }))
    expect(build("batch: ../queues/r-v1.batch.json\n")).toMatch(/<span class="pill warn batchp"[^>]*>not in the batch<\/span>/)
    writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify(data))
  })

  test("a missing batch file stops the build; no batch key, no pill", () => {
    expect(() => build("batch: ../queues/nope.json\n")).toThrow(/batch: \.\.\/queues\/nope\.json not found/)
    const html = build("")
    // the elements, not the words: the stylesheet names both classes on every board
    expect(html).not.toMatch(/<span class="pill[^"]*batchp/)
    expect(html).not.toContain('id="nextInBatch"')
  })

  test("flow: batch-review puts the bar on the batch review flow with Review current", () => {
    const html = build("flow: batch-review\n")
    expect(html).toContain('<nav class="lifecycle" data-flow="batch-review"')
    expect(html).toContain('aria-current="step" data-stage="review">Review<')
  })
})

describe("Next in batch, the edges (pm#75)", () => {
  test("the out lane carries the pill and no Next: out of batch is not a queue", () => {
    writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify({ ...data, number: 395 }))
    const html = build("batch: ../queues/r-v1.batch.json\n")
    expect(html).toMatch(/<span class="pill batchp"[^>]*>Out of batch · 1\/1<\/span>/)
    expect(html).not.toContain('id="nextInBatch"')
    writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify(data))
  })

  test("a corrupt batch JSON stops the build with its path, not a bare SyntaxError", () => {
    writeFileSync(join(forge, "queues", "bad.batch.json"), "{ not json")
    expect(() => build("batch: ../queues/bad.batch.json\n")).toThrow(/batch: \.\.\/queues\/bad\.batch\.json is not valid JSON/)
  })

  test("the flow name is read whatever its case", () => {
    expect(build("flow: Batch-Review\n")).toContain('data-flow="batch-review"')
  })
})

describe("past the end of its lane, the board leads on to the Review lane (pm#172)", () => {
  // #320 alone in Ready: it was just approved, so its board was the one the user had finished, and it led nowhere
  const asReady = () => writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify({ ...data, number: 320, title: "network info", url: "https://github.com/o/r/pull/320" }))

  test("a PR alone in Ready links on to the first PR of Review, named as the next to review", () => {
    asReady()
    mkdirSync(join(forge, "pr338"), { recursive: true }); writeFileSync(join(forge, "pr338", "pr338.html"), "<p>b</p>")
    const html = build("batch: ../queues/r-v1.batch.json\n")
    expect(html).toMatch(/<span class="pill batchp"[^>]*>Ready · 1\/1<\/span>/)
    expect(html).toMatch(/<a class="btn" id="nextInBatch" href="\.\.\/pr338\/pr338\.html" title="[^"]*first PR of the Review lane[^"]*">Next to review: #338 →<\/a>/)
    rmSync(join(forge, "pr338"), { recursive: true, force: true })
    writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify(data))
  })

  test("the first of Review with no board yet is named, not linked", () => {
    asReady()
    const html = build("batch: ../queues/r-v1.batch.json\n")
    expect(html).toMatch(/<span class="btn off" id="nextInBatch" title="#338 has no board yet">Next to review: #338<\/span>/)
    writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify(data))
  })

  test("with nothing left in Review, the end of the lane still says so", () => {
    writeFileSync(join(forge, "queues", "empty-review.batch.json"), JSON.stringify({ repo: "o/r", milestone: "v1", lanes: ["ready", "review", "waiting", "ours", "out"], prs: [row(320, "ready"), row(395, "out")] }))
    asReady()
    expect(build("batch: ../queues/empty-review.batch.json\n")).toMatch(/<span class="btn off" id="nextInBatch"[^>]*>last in Ready<\/span>/)
    writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify(data))
  })
})
