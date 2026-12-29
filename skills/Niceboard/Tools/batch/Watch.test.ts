/**
 * batch/Watch.ts: one pulse for the whole batch and the progress log it writes. Each pulse
 * re-measures the batch, says what moved in one line each, appends those lines to the JSONL log with their
 * evidence, writes the new batch JSON and rebuilds the batch board and the PR boards whose next in lane changed.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { sortBatch, type Batch, type RawPR } from "./Batch.ts"
import { appendLog, diffBatches, everyOf, nextInLane, placeOf, pulse } from "./Watch.ts"
import { applyOrder } from "./Batch.ts"

const pr = (over: Partial<RawPR>): RawPR => ({
  number: 1, title: "a change", url: "https://github.com/o/r/pull/1", author: { login: "sam" }, headRefOid: "head-one",
  headRefName: "feat/a", baseRefName: "dev", isDraft: false, reviewDecision: "", mergeable: "MERGEABLE", labels: [],
  milestone: { title: "v1" }, closingIssuesReferences: [], statusCheckRollup: [], ...over,
})
const run = (conclusion: string, status = "COMPLETED") => ({ __typename: "CheckRun", name: "ci", workflowName: "CI", status, conclusion, startedAt: "2026-10-27T05:00:00Z" })
const issue = (number: number, state = "OPEN") => ({ number, title: `issue ${number}`, state, url: `https://github.com/o/r/issues/${number}` })
const sort = (prs: RawPR[], issues = [issue(200), issue(201)]): Batch =>
  sortBatch(prs, { repo: "o/r", milestone: "v1", milestoneIssues: new Set(issues.map((i) => i.number)), issues, ours: [], measuredAt: "2026-10-27T05:00:00Z" })

describe("what moved between two pulses", () => {
  test("lane, head, CI and review decision, one line each, with the PR as evidence", () => {
    const a = sort([pr({ number: 5, statusCheckRollup: [run("", "IN_PROGRESS")] })])
    const b = sort([pr({ number: 5, headRefOid: "head-two", reviewDecision: "APPROVED", statusCheckRollup: [run("SUCCESS")] })])
    const ev = diffBatches(a, b)
    expect(ev.map((e) => e.text)).toEqual(["#5 waiting -> ready", "#5 head head-one -> head-two", "#5 CI pending -> green", "#5 review approved"])
    expect(new Set(ev.map((e) => e.evidence))).toEqual(new Set(["https://github.com/o/r/pull/1"]))
  })

  test("a PR joins or leaves the batch; one that is out on both sides says nothing", () => {
    const a = sort([pr({ number: 5 }), pr({ number: 7, milestone: null }), pr({ number: 8, milestone: null })])
    const b = sort([pr({ number: 6 }), pr({ number: 7, milestone: null, headRefOid: "moved" })])
    expect(diffBatches(a, b).map((e) => e.text)).toEqual(["#6 joined the batch in review", "#5 left the batch"])
  })

  test("an issue closed, or claimed by a PR, is said", () => {
    const a = sort([pr({ number: 5 })], [issue(200), issue(201)])
    const b = sort([pr({ number: 5, closingIssuesReferences: [{ number: 201 }] })], [issue(200, "CLOSED"), issue(201)])
    expect(diffBatches(a, b).map((e) => e.text)).toEqual(["issue #200 closed", "issue #201 now closed by #5"])
  })

  test("nothing moved, nothing said", () => {
    const a = sort([pr({ number: 5 })])
    expect(diffBatches(a, sort([pr({ number: 5 })]))).toEqual([])
  })

  test("next in lane, to know which PR boards to rebuild", () => {
    const b = sort([pr({ number: 3 }), pr({ number: 5 }), pr({ number: 9, isDraft: true })])
    expect(nextInLane(b)).toEqual(new Map([[3, 5], [5, null], [9, null]]))
  })
})

describe("a pulse", () => {
  const root = mkdtempSync(join(tmpdir(), "batchwatch-"))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const queues = join(root, "queues")
  mkdirSync(queues, { recursive: true })
  const source = join(queues, "b.md"), json = join(queues, "b.batch.json"), log = join(queues, "b.log.jsonl")
  writeFileSync(source, "---\ntemplate: batch\nbatch: b.batch.json\nlog: b.log.jsonl\n---\n# B\n")
  writeFileSync(json, JSON.stringify(sort([pr({ number: 3 }), pr({ number: 5 })])))
  for (const n of [3, 5, 6]) { mkdirSync(join(root, `pr${n}`), { recursive: true }); writeFileSync(join(root, `pr${n}`, `pr${n}.md`), "x") }

  test("writes the batch, logs the moves, rebuilds the batch board and every PR board whose lane, position, total or next changed", () => {
    const built: string[] = []
    const lines = pulse(source, { measure: () => sort([pr({ number: 3 }), pr({ number: 6 }), pr({ number: 5 })]), rebuild: (src) => (built.push(src), true), now: () => "2026-10-27T05:01:00Z" })
    expect(lines).toEqual(["#6 joined the batch in review"])
    expect((JSON.parse(readFileSync(json, "utf8")) as Batch).prs.map((p) => p.number)).toEqual([3, 5, 6])
    const logged = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l))
    expect(logged).toEqual([{ at: "2026-10-27T05:01:00Z", text: "#6 joined the batch in review", evidence: "https://github.com/o/r/pull/1" }])
    // the review lane grew from 2 to 3: every board in it shows the total, so all three rebuild, then the batch board
    expect(built.map((b) => b.replace(root, ""))).toEqual(["/pr3/pr3.md", "/pr5/pr5.md", "/pr6/pr6.md", "/queues/b.md"])
  })

  test("a quiet pulse writes nothing and rebuilds nothing", () => {
    const before = readFileSync(log, "utf8"), built: string[] = []
    const lines = pulse(source, { measure: () => sort([pr({ number: 3 }), pr({ number: 6 }), pr({ number: 5 })]), rebuild: (s) => (built.push(s), true), now: () => "x" })
    expect(lines).toEqual([])
    expect(readFileSync(log, "utf8")).toBe(before)
    expect(built).toEqual([])
  })

  test("the PM's own line goes in the same log", () => {
    appendLog(source, "review #320 first", { evidence: "https://x/320", now: () => "2026-10-27T05:02:00Z" })
    const last = readFileSync(log, "utf8").trim().split("\n").pop()!
    expect(JSON.parse(last)).toEqual({ at: "2026-10-27T05:02:00Z", text: "review #320 first", evidence: "https://x/320", by: "hand" })
  })

  test("a source with no log key logs beside the batch JSON", () => {
    const s2 = join(queues, "c.md")
    writeFileSync(s2, "---\ntemplate: batch\nbatch: b.batch.json\n---\n# C\n")
    appendLog(s2, "hello", { now: () => "t" })
    expect(existsSync(join(queues, "b.log.jsonl"))).toBe(true)
  })
})

describe("one order, written into the batch (pm#75)", () => {
  test("applyOrder puts a lane's hand order first and keeps the rest in computed order", () => {
    const b = applyOrder(sort([pr({ number: 3 }), pr({ number: 5 }), pr({ number: 9 })]), { review: [{ pr: 9, why: "first" }] })
    expect(b.prs.map((p) => p.number)).toEqual([9, 3, 5])
    expect(b.order).toEqual({ review: [{ pr: 9, why: "first" }] })
  })

  test("a hand order naming a PR the lane no longer holds is skipped, not a crash: the forge moved since it was written", () => {
    const b = applyOrder(sort([pr({ number: 3 })]), { review: [{ pr: 77, why: "gone" }] })
    expect(b.prs.map((p) => p.number)).toEqual([3])
  })

  test("place is lane, position, total and next: what a PR board shows", () => {
    expect(placeOf(sort([pr({ number: 3 }), pr({ number: 5 })])).get(3)).toEqual({ lane: "review", at: 0, total: 2, next: 5 })
  })

  test("past the end of a lane, next is the first PR of Review, as the board shows it (pm#172)", () => {
    const b = sort([pr({ number: 9, reviewDecision: "APPROVED" }), pr({ number: 3 }), pr({ number: 5 })])
    expect(placeOf(b).get(9)).toEqual({ lane: "ready", at: 0, total: 1, next: 3, toReview: true })
    // the last of Review itself has nowhere further to send its reader
    expect(placeOf(b).get(5)).toEqual({ lane: "review", at: 1, total: 2, next: null })
  })
})

describe("the pulse writes the board's order and survives a failed rebuild (pm#75)", () => {
  const root = mkdtempSync(join(tmpdir(), "batchwatch2-"))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const queues = join(root, "queues")
  mkdirSync(queues, { recursive: true })
  const source = join(queues, "b.md"), json = join(queues, "b.batch.json")
  writeFileSync(source, "---\ntemplate: batch\nbatch: b.batch.json\n---\n# B\n\n```board-order\nreview:\n  - pr: 9\n    why: \"unblocks\"\n```\n")
  writeFileSync(json, JSON.stringify(sort([pr({ number: 3 }), pr({ number: 9 })])))
  for (const n of [3, 9]) { mkdirSync(join(root, `pr${n}`), { recursive: true }); writeFileSync(join(root, `pr${n}`, `pr${n}.md`), "x") }

  test("the measured batch is written in the board's hand order, so PR boards walk what the batch board shows", () => {
    pulse(source, { measure: () => sort([pr({ number: 3 }), pr({ number: 9, reviewDecision: "APPROVED", mergeable: "CONFLICTING" }), pr({ number: 4 })]), rebuild: () => true, now: () => "t" })
    const written = JSON.parse(readFileSync(json, "utf8")) as Batch
    expect(written.prs.filter((p) => p.lane === "review").map((p) => p.number)).toEqual([3, 4])
    pulse(source, { measure: () => sort([pr({ number: 3 }), pr({ number: 9 }), pr({ number: 4 })]), rebuild: () => true, now: () => "t" })
    expect((JSON.parse(readFileSync(json, "utf8")) as Batch).prs.filter((p) => p.lane === "review").map((p) => p.number)).toEqual([9, 3, 4])
  })

  test("a board whose rebuild failed is retried on the next pulse, even a quiet one", () => {
    const tries: string[] = []
    pulse(source, { measure: () => sort([pr({ number: 3 }), pr({ number: 9 })]), rebuild: (s) => (tries.push(s), !s.includes("pr3")), now: () => "t" })
    expect(tries.some((t) => t.includes("pr3"))).toBe(true)
    const again: string[] = []
    const lines = pulse(source, { measure: () => sort([pr({ number: 3 }), pr({ number: 9 })]), rebuild: (s) => (again.push(s), true), now: () => "t" })
    expect(lines).toEqual([])
    expect(again.map((a) => a.replace(root, ""))).toEqual(["/pr3/pr3.md"])
  })

  test("a quiet pulse refreshes the measured time and writes no log line", () => {
    pulse(source, { measure: () => ({ ...sort([pr({ number: 3 }), pr({ number: 9 })]), measuredAt: "2026-10-27T06:00:00Z" }), rebuild: () => true, now: () => "t" })
    expect((JSON.parse(readFileSync(json, "utf8")) as Batch).measuredAt).toBe("2026-10-27T06:00:00Z")
  })
})

describe("a PR that leaves Review, and the board past the end of its lane (pm#172)", () => {
  const root = mkdtempSync(join(tmpdir(), "batchwatch3-"))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const queues = join(root, "queues")
  mkdirSync(queues, { recursive: true })
  const source = join(queues, "b.md"), json = join(queues, "b.batch.json")
  writeFileSync(source, "---\ntemplate: batch\nbatch: b.batch.json\n---\n# B\n")
  for (const n of [3, 5, 9]) { mkdirSync(join(root, `pr${n}`), { recursive: true }); writeFileSync(join(root, `pr${n}`, `pr${n}.md`), "x") }

  test("approving the first of Review rebuilds its board, now alone in Ready and pointing at the new first of Review", () => {
    writeFileSync(json, JSON.stringify(sort([pr({ number: 3 }), pr({ number: 5 })])))
    const built: string[] = []
    pulse(source, { measure: () => sort([pr({ number: 3, reviewDecision: "APPROVED" }), pr({ number: 5 })]), rebuild: (s) => (built.push(s), true), now: () => "t" })
    expect(built.map((b) => b.replace(root, ""))).toEqual(["/pr3/pr3.md", "/pr5/pr5.md", "/queues/b.md"])
  })

  test("a board alone in Ready is rebuilt when the first of Review changes, though its own lane did not move", () => {
    writeFileSync(json, JSON.stringify(sort([pr({ number: 9, reviewDecision: "APPROVED" }), pr({ number: 3 }), pr({ number: 5 })])))
    const built: string[] = []
    pulse(source, { measure: () => sort([pr({ number: 9, reviewDecision: "APPROVED" }), pr({ number: 5 })]), rebuild: (s) => (built.push(s), true), now: () => "t" })
    expect(built.map((b) => b.replace(root, ""))).toContain("/pr9/pr9.md")
  })
})

describe("the interval", () => {
  test("a number of seconds, at least 30; anything else is the default minute", () => {
    expect(everyOf(["--every=120"])).toBe(120_000)
    expect(everyOf(["--every=5"])).toBe(30_000)
    expect(everyOf(["--every=abc"])).toBe(60_000)
    expect(everyOf([])).toBe(60_000)
  })
})
