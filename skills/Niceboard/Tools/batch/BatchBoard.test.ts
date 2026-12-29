/**
 * batch/BatchBoard.ts: the batch board (`template: batch`), the first stage of the batch review flow. It reads the
 * batch JSON Batch.ts wrote and shows the lanes in board order, each PR with what was measured; the order inside a
 * lane is computed (stack parent first, then number) unless the source sets it by hand with a reason per PR. One
 * bulk card proposes the milestone for PRs reviewed with the release but not tied to it. The reader's notes and
 * picks leave through copy my answers or Live's Send, like every board.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import { Window } from "happy-dom"
import { BatchBoardError, buildBatchBoard, parseBatchBoard } from "./BatchBoard.ts"
import { sortBatch, type RawPR } from "./Batch.ts"

const root = mkdtempSync(join(tmpdir(), "batchboard-"))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const queues = join(root, ".local", "forge", "queues")
mkdirSync(queues, { recursive: true })

const pr = (over: Partial<RawPR>): RawPR => ({
  number: 1, title: "a change", url: "https://github.com/o/r/pull/1", author: { login: "sam" }, headRefOid: "head-of-the-pr",
  headRefName: "feat/a", baseRefName: "dev", isDraft: false, reviewDecision: "", mergeable: "MERGEABLE", labels: [],
  milestone: { title: "v1" }, closingIssuesReferences: [], statusCheckRollup: [], ...over,
})
const run = (conclusion: string) => ({ __typename: "CheckRun", name: "ci", workflowName: "CI", status: "COMPLETED", conclusion, startedAt: "2026-10-26T10:00:00Z" })
const batch = sortBatch([
  pr({ number: 320, title: "integrity zome names", reviewDecision: "APPROVED", statusCheckRollup: [run("SUCCESS")], url: "https://github.com/o/r/pull/320" }),
  pr({ number: 338, title: "gate pending members", headRefName: "feat/x", statusCheckRollup: [run("SUCCESS")] }),
  pr({ number: 339, title: "decide applications", baseRefName: "feat/x", statusCheckRollup: [run("SUCCESS")] }),
  pr({ number: 341, title: "counter-proposals", statusCheckRollup: [run("SUCCESS")] }),
  pr({ number: 362, title: "one live interest", isDraft: true }),
  pr({ number: 390, title: "batch the reads", author: { login: "the user" } }),
  pr({ number: 395, title: "run every store Effect", milestone: null }),
  pr({ number: 401, title: "validation enforces", milestone: null }),
], { repo: "o/r", milestone: "v1", milestoneIssues: new Set(), ours: ["the user"], measuredAt: "2026-10-27T04:30:00Z" })
writeFileSync(join(queues, "r-v1.batch.json"), JSON.stringify(batch))
// a PR board already built for #338: its row links to it
mkdirSync(join(root, ".local", "forge", "pr338"), { recursive: true })
writeFileSync(join(root, ".local", "forge", "pr338", "pr338.html"), "<p>board</p>")
mkdirSync(join(root, ".local", "forge", "pr339"), { recursive: true })
writeFileSync(join(root, ".local", "forge", "pr339", "pr339.html"), "<p>board</p>")

const SRC = `---
template: batch
batch: r-v1.batch.json
---

# Alpha 2, *batch*

The release batch, measured from the milestone.

\`\`\`board-order
review:
  - pr: 341
    why: "Unblocks the exchange stack."
\`\`\`

\`\`\`board-membership
propose: [395, 401]
why: "Reviewed with the release, not tagged on GitHub."
\`\`\`
`
const sourcePath = join(queues, "r-v1.md"), out = join(queues, "r-v1.html")
const build = (src = SRC) => buildBatchBoard(src, { out, source: "r-v1.md", sourcePath, drawer: false })

function page(html: string) {
  const w = new Window({ url: "http://localhost/r-v1.html", width: 1300, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(html)
  const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "Promise", "Symbol", "Map", "Set", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "globalThis"])
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  return { w, $: (s: string) => w.document.querySelector(s), $$: (s: string) => Array.from(w.document.querySelectorAll(s)) as any[] }
}

describe("the batch board", () => {
  test("the lanes in board order, each counted, each PR a row with its number, title, head and link", () => {
    const p = page(build())
    expect(p.$$("section.lane").map((s) => s.dataset.lane)).toEqual(["ready", "review", "waiting", "ours", "out"])
    expect(p.$('section.lane[data-lane="review"] .count').textContent).toBe("3")
    const row = p.$('.prow[data-pr="320"]')
    expect(row.closest("section").dataset.lane).toBe("ready")
    expect(row.querySelector("a.num").getAttribute("href")).toBe("https://github.com/o/r/pull/320")
    expect(row.textContent).toContain("integrity zome names")
    expect(row.querySelector(".head").textContent).toBe("head-of-")
  })

  test("a hand order goes first in its lane with its reason; the rest keep the computed order, stack parent first", () => {
    const p = page(build())
    expect(p.$$('section.lane[data-lane="review"] .prow').map((r) => Number(r.dataset.pr))).toEqual([341, 338, 339])
    expect(p.$('.prow[data-pr="341"] .reason').textContent).toBe("Unblocks the exchange stack.")
    expect(p.$('.prow[data-pr="339"] .stack').textContent).toBe("on #338")
  })

  test("waiting says why, ours and out are their own lanes", () => {
    const p = page(build())
    expect(p.$('.prow[data-pr="362"]').closest("section").dataset.lane).toBe("waiting")
    expect(p.$('.prow[data-pr="362"] .why').textContent).toContain("draft")
    expect(p.$('.prow[data-pr="390"]').closest("section").dataset.lane).toBe("ours")
    expect(p.$('.prow[data-pr="395"]').closest("section").dataset.lane).toBe("out")
    // out of batch is folded, the work lanes are not
    expect(p.$('.prow[data-pr="395"]').closest("details").open).toBe(false)
    expect(p.$('.prow[data-pr="341"]').closest("details")).toBeNull()
  })

  test("a PR whose board is built links to it; the others do not pretend", () => {
    const p = page(build())
    expect(p.$('.prow[data-pr="338"] a.board').getAttribute("href")).toBe("../pr338/pr338.html")
    expect(p.$('.prow[data-pr="341"] a.board')).toBeNull()
  })

  test("each lane opens with a strip of its PR boards, in the order the lane shows, and only PRs with a board", () => {
    // a hand order that is not numeric: 339 first, then 341 (no board), then 338 by computed order
    const p = page(build(SRC.replace("review:\n  - pr: 341", "review:\n  - pr: 339\n    why: \"First.\"\n  - pr: 341")))
    const lane = p.$('section.lane[data-lane="review"]')
    expect(lane.querySelectorAll(".prow").length).toBe(3)
    const chips = Array.from(lane.querySelectorAll("nav.boards a.bchip")) as any[]
    expect(chips.map((a) => a.textContent)).toEqual(["#339 board", "#338 board"])
    expect(chips.map((a) => a.getAttribute("href"))).toEqual(["../pr339/pr339.html", "../pr338/pr338.html"])
    // the strip comes before the rows
    expect(lane.querySelector("nav.boards").compareDocumentPosition(lane.querySelector(".prow")) & 4).toBe(4)
    // a lane with no built board shows no strip at all
    expect(p.$('section.lane[data-lane="ready"] nav.boards')).toBeNull()
  })

  test("out of batch keeps its strip inside its fold, so a lane that is not work stays folded", () => {
    const dir = join(root, ".local", "forge", "pr395")
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, "pr395.html"), "<p>board</p>")
    try {
      const strip = page(build()).$('section.lane[data-lane="out"] nav.boards')
      expect(strip.textContent).toBe("#395 board")
      expect(strip.closest("details.fold")).not.toBeNull()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  test("the membership card lists the proposed PRs, and its pick and the notes leave with the answers", () => {
    const p = page(build())
    const card = p.$("#membership")
    expect(card.querySelectorAll("[data-member]").length).toBe(2)
    expect(card.textContent).toContain("Reviewed with the release, not tagged on GitHub.")
    expect(p.w.brainstormAnswers()).toBe("")
    card.querySelector('[data-mpick="tag"]').click()
    const note = p.$('.prow[data-pr="339"] textarea')
    note.value = "wait for #338"; note.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    const a = p.w.brainstormAnswers()
    expect(a).toContain("## Membership")
    expect(a).toContain("tag v1 on #395, #401")
    expect(a).toContain("- **#339** decide applications: wait for #338")
  })

  test("the progress log, when there is one, newest first", () => {
    writeFileSync(join(queues, "r-v1.log.jsonl"), [
      JSON.stringify({ at: "2026-10-27T04:00:00Z", text: "#320 approved", evidence: "https://x/1" }),
      JSON.stringify({ at: "2026-10-27T04:20:00Z", text: "#338 CI ci pending -> pass" }),
    ].join("\n") + "\n")
    const p = page(build(SRC.replace("batch: r-v1.batch.json", "batch: r-v1.batch.json\nlog: r-v1.log.jsonl")))
    expect(p.$$("#log li").map((l) => l.querySelector(".what").textContent)).toEqual(["#338 CI ci pending -> pass", "#320 approved"])
    expect(p.$("#log li:last-child a").getAttribute("href")).toBe("https://x/1")
  })

  test("a missing batch file, an unknown lane in the order, or a PR not in the batch stops the build", () => {
    expect(() => build(SRC.replace("r-v1.batch.json", "nope.json"))).toThrow(BatchBoardError)
    expect(() => build(SRC.replace("review:\n  - pr: 341", "later:\n  - pr: 341"))).toThrow(/board-order.*later/)
    expect(() => build(SRC.replace("propose: [395, 401]", "propose: [395, 999]"))).toThrow(/999/)
  })

  test("parseBatchBoard reads the frontmatter, the title and both blocks", () => {
    const d = parseBatchBoard(SRC)
    expect(d.batch).toBe("r-v1.batch.json")
    expect(d.title).toBe("Alpha 2, *batch*")
    expect(d.order.review).toEqual([{ pr: 341, why: "Unblocks the exchange stack." }])
    expect(d.membership).toEqual({ propose: [395, 401], why: "Reviewed with the release, not tagged on GitHub." })
  })

  test("Board.ts accepts --template batch", () => {
    writeFileSync(join(queues, "nofm.md"), "# no frontmatter\n")
    const r = spawnSync("bun", [join(import.meta.dir, "..", "Board.ts"), join(queues, "nofm.md"), "--template", "batch", "--no-drawer"], { encoding: "utf8" })
    expect(r.stderr).not.toMatch(/unknown template/)
  })

  test("Board.ts compiles a template: batch source", () => {
    writeFileSync(sourcePath, SRC)
    const r = spawnSync("bun", [join(import.meta.dir, "..", "Board.ts"), sourcePath, "--no-drawer"], { encoding: "utf8" })
    expect(r.status).toBe(0)
    expect(r.stdout.trim()).toBe(out)
  })
})

describe("the milestone's issues on the batch board", () => {
  const issue = (number: number, state = "OPEN", title = `issue ${number}`) => ({ number, title, state, url: `https://github.com/o/r/issues/${number}` })
  const issues = [issue(200, "OPEN", "interest per listing"), issue(201, "OPEN", "dark mode contrast"), issue(202, "CLOSED"), issue(203, "OPEN", "timeframe presets")]
  const withIssues = sortBatch([
    pr({ number: 338, title: "gate pending members", closingIssuesReferences: [{ number: 200 }], statusCheckRollup: [run("SUCCESS")] }),
    pr({ number: 341, title: "counter-proposals", body: "Refs #203", statusCheckRollup: [run("SUCCESS")] }),
  ], { repo: "o/r", milestone: "v1", milestoneIssues: new Set([200, 201, 202, 203]), issues, ours: [], measuredAt: "2026-10-27T05:00:00Z" })
  writeFileSync(join(queues, "r-v1-issues.batch.json"), JSON.stringify(withIssues))
  const html = () => buildBatchBoard(SRC.replace("batch: r-v1.batch.json", "batch: r-v1-issues.batch.json").replace(/```board-order[\s\S]*?```\n\n```board-membership[\s\S]*?```\n/, ""), { out, source: "r-v1.md", sourcePath, drawer: false })

  test("a PR row names the milestone issues it closes, each a link", () => {
    const p = page(html())
    const closes = p.$('.prow[data-pr="338"] .closes a')
    expect(closes.textContent).toBe("#200 interest per listing")
    expect(closes.getAttribute("href")).toBe("https://github.com/o/r/issues/200")
    expect(p.$('.prow[data-pr="341"] .closes')).toBeNull()
  })

  test("a lane counts the issues it carries, and the issues no PR closes yet have their own list", () => {
    const p = page(html())
    expect(p.$('section.lane[data-lane="review"] .icount').textContent).toBe("1 issue")
    expect(p.$$("#issues .unclaimed li").map((l) => l.textContent)).toEqual(["#201 dark mode contrast"])
    expect(p.$("#issues .tally").textContent).toBe("3 open · 1 closed · 1 partly covered · 1 with no PR yet")
  })

  test("an issue a PR only refers to is listed as partly covered, with a link to that PR", () => {
    const p = page(html())
    expect(p.$$("#issues .partly li").map((l) => l.textContent)).toEqual(["#203 timeframe presets · #341"])
    expect(p.$("#issues .partly li .by a").getAttribute("href")).toBe("https://github.com/o/r/pull/341")
  })

  test("a batch measured without issues shows no issue section", () => {
    const p = page(build())
    expect(p.$("#issues")).toBeNull()
  })
})

// Ctrl+Shift+Enter is Live's Send when Live is on: the batch board must not copy the answers on the same press,
// as the issues board already refuses to
describe("Ctrl+Shift+Enter on the batch board", () => {
  const press = (p: ReturnType<typeof page>) => p.w.document.dispatchEvent(new p.w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }))
  const copies = (p: ReturnType<typeof page>) => { let n = 0; p.$("#copyAll").addEventListener("click", () => n++); return () => n }

  test("copies the answers when the board is not live", () => {
    const p = page(build()), n = copies(p)
    press(p)
    expect(n()).toBe(1)
  })

  test("leaves the press to Live's Send when the board is live", () => {
    const p = page(build()), n = copies(p)
    const send = p.w.document.createElement("button"); send.id = "liveSend"; p.w.document.body.appendChild(send)
    press(p)
    expect(n()).toBe(0)
  })
})

// A release review is run from the batch board: what can be done now sits on top, every row leads with its PR
// board, says what the row asks for and what the board concluded, warns when that board predates the head, and
// names its stack neighbours. Measured on its own forge so the boards it builds do not touch the cases above.
describe("running a release review from the batch board", () => {
  const r2 = mkdtempSync(join(tmpdir(), "batchrun-"))
  afterAll(() => rmSync(r2, { recursive: true, force: true }))
  const forge = join(r2, ".local", "forge"), q2 = join(forge, "queues")
  mkdirSync(q2, { recursive: true })
  const ok = [run("SUCCESS")]
  const b2 = sortBatch([
    pr({ number: 500, title: "fix(ui): keep faker out of the build (#363)", headRefOid: "head-500-new-push", statusCheckRollup: ok }),
    pr({ number: 501, title: "docs: what validation enforces", headRefOid: "head-501-now", statusCheckRollup: ok }),
    pr({ number: 502, title: "feat: encrypted inbox", headRefOid: "head-502-tip", headRefName: "feat/p", statusCheckRollup: ok }),
    pr({ number: 503, title: "feat: role messages", headRefOid: "head-503", baseRefName: "feat/p", statusCheckRollup: ok }),
    pr({ number: 504, title: "a draft", headRefOid: "3333cccc", isDraft: true }),
    pr({ number: 505, title: "fix(ui): escape every toast", headRefOid: "5555eeee", milestone: null, statusCheckRollup: ok }),
  ], { repo: "o/r", milestone: "v1", milestoneIssues: new Set([600]), issues: [{ number: 600, title: "an issue", state: "OPEN", url: "https://github.com/o/r/issues/600" }], ours: [], measuredAt: "2026-11-01T04:30:00Z" })
  writeFileSync(join(q2, "r-v2.batch.json"), JSON.stringify(b2))
  const board = (n: number, head: string, lean: string) => {
    mkdirSync(join(forge, `pr${n}`), { recursive: true })
    writeFileSync(join(forge, `pr${n}`, `pr${n}.md`), `---\ntemplate: pr\nhead: ${head}\n---\n\n# PR ${n}\n\n\`\`\`board-verdict\nlean: ${lean}\nwhy: "measured"\n\`\`\`\n`)
    writeFileSync(join(forge, `pr${n}`, `pr${n}.html`), "<p>board</p>")
  }
  board(500, "head-500", "approve")
  board(501, "head-501-old", "request-changes") // built for an older push
  board(502, "head-502", "comment")
  const SRC2 = `---
template: batch
batch: r-v2.batch.json
---

# Run the release

\`\`\`board-order
review:
  - pr: 500
    why: "MERGE. Approved at head-500: faker out of the build, measured over several long clauses that run on and on."
  - pr: 501
    why: "FIX (Ada, 2 lines). Docs claim rules dev does not have."
  - pr: 502
    why: "Decide (you): needs run:sweettest."
  - pr: 503
    why: "WAITS on #502, which needs a decision."
waiting:
  - pr: 504
    why: "Mergeable once it leaves draft."
out:
  - pr: 505
    why: "merge(if you take it) approved today."
\`\`\`
`
  const html = () => buildBatchBoard(SRC2, { out: join(q2, "r-v2.html"), source: "r-v2.md", sourcePath: join(q2, "r-v2.md"), drawer: false })
  const nums = (els: any[]) => els.map((e) => Number(e.dataset.pr))

  test("a What you can do now strip above the lanes groups MERGE, DECIDE and FIX, each card linking its PR board", () => {
    const p = page(html())
    const now = p.$("#now")
    expect(now).not.toBeNull()
    expect(now.compareDocumentPosition(p.$("section.lane")) & 4).toBe(4) // the lanes follow it
    expect(p.$$("#now .ngroup").map((g) => g.dataset.action)).toEqual(["merge", "decide", "fix"])
    expect(nums(p.$$('#now .ngroup[data-action="merge"] .ncard'))).toEqual([500, 505])
    expect(nums(p.$$('#now .ngroup[data-action="decide"] .ncard'))).toEqual([502])
    expect(nums(p.$$('#now .ngroup[data-action="fix"] .ncard'))).toEqual([501])
    expect(p.$$("#now .ncard").some((c) => [503, 504].includes(Number(c.dataset.pr)))).toBe(false)
    const c500 = p.$('#now .ncard[data-pr="500"]')
    expect(c500.querySelector("a.go").getAttribute("href")).toBe("../pr500/pr500.html")
    expect(c500.querySelector(".ntitle").textContent).toBe("keep faker out of the build")
    expect(c500.querySelector(".nwho")).toBeNull()
    expect(p.$('#now .ncard[data-pr="501"] .nwho').textContent).toBe("waits on Ada")
    expect(p.$('#now .ncard[data-pr="502"] .nwho').textContent).toBe("waits on you")
    expect(p.$('#now .ncard[data-pr="505"] a.go')).toBeNull()
    expect(p.$('#now .ncard[data-pr="505"] .go.none').textContent).toBe("no board yet")
  })

  test("every row leads with its PR board link, then #N and title, then an action chip and a verdict chip", () => {
    const p = page(html())
    const first = (n: number) => p.$(`.prow[data-pr="${n}"] .ptop`).firstElementChild
    expect(first(500).matches("a.board")).toBe(true)
    expect(first(500).getAttribute("href")).toBe("../pr500/pr500.html")
    expect(first(503).matches("span.board.none")).toBe(true)
    expect(first(503).textContent).toBe("no board yet")
    expect(first(500).nextElementSibling.matches("a.num")).toBe(true)
    const chips = (n: number, sel: string) => p.$(`.prow[data-pr="${n}"] .ptop ${sel}`)?.textContent ?? null
    expect(chips(500, ".act")).toBe("merge")
    expect(chips(501, ".act")).toBe("fix")
    expect(chips(502, ".act")).toBe("decide")
    expect(chips(503, ".act")).toBe("waits")
    expect(chips(504, ".act")).toBeNull() // "Mergeable" is not an action word
    expect(chips(505, ".act")).toBe("merge")
    expect(p.$('.prow[data-pr="500"] .verdict').className).toContain("v-approve")
    expect(chips(500, ".verdict")).toBe("approve")
    expect(chips(501, ".verdict")).toBe("changes")
    expect(chips(502, ".verdict")).toBe("discuss")
    expect(chips(503, ".verdict")).toBeNull()
  })

  test("a board stale chip where the PR board was built for an older head", () => {
    const p = page(html())
    expect(p.$('.prow[data-pr="501"] .stale')).not.toBeNull()
    expect(p.$('.prow[data-pr="501"] .stale').getAttribute("title")).toContain("head-501-old")
    expect(p.$('.prow[data-pr="500"] .stale')).toBeNull()
    expect(p.$('.prow[data-pr="502"] .stale')).toBeNull()
    expect(p.$('.prow[data-pr="503"] .stale')).toBeNull()
  })

  test("a row names its stack parent and children, each a chip linking its board", () => {
    const p = page(html())
    const parent = p.$('.prow[data-pr="503"] .stackp a')
    expect(parent.textContent).toBe("on #502")
    expect(parent.getAttribute("href")).toBe("../pr502/pr502.html")
    const kids = p.$$('.prow[data-pr="502"] .stackc a')
    expect(kids.map((a) => a.textContent)).toEqual(["#503 above"])
    expect(kids[0].getAttribute("href")).toBe("#pr-503") // no board yet: the row on this page
    expect(p.$('.prow[data-pr="500"] .stackp')).toBeNull()
    expect(p.$('.prow[data-pr="500"] .stackc')).toBeNull()
  })

  test("the reason is one line with the whole of it on hover, and the issues fold away like out of batch", () => {
    const p = page(html())
    const reason = p.$('.prow[data-pr="500"] .reason')
    expect(reason.getAttribute("title")).toBe(reason.textContent)
    const fold = p.$("#issues details")
    expect(fold).not.toBeNull()
    expect(fold.open).toBe(false)
    expect(p.$('.prow[data-pr="505"]').closest("details").open).toBe(false)
  })
})

// Hostile input: markup in a title or a waiter is text, and a PR board source that is broken, has a bare head:,
// or cannot be read gives no verdict and no stale chip rather than a wrong one or a failed build.
describe("the batch board on hostile PR boards and reasons", () => {
  const r3 = mkdtempSync(join(tmpdir(), "batchhostile-"))
  afterAll(() => rmSync(r3, { recursive: true, force: true }))
  const forge = join(r3, ".local", "forge"), q3 = join(forge, "queues")
  mkdirSync(q3, { recursive: true })
  const ok = [run("SUCCESS")]
  writeFileSync(join(q3, "h.batch.json"), JSON.stringify(sortBatch([
    pr({ number: 700, title: `fix: <b>"bold"</b> title`, headRefOid: "head-700", statusCheckRollup: ok }),
    pr({ number: 701, title: "an unreadable board", headRefOid: "head-701", statusCheckRollup: ok }),
  ], { repo: "o/r", milestone: "v1", milestoneIssues: new Set(), ours: [], measuredAt: "2026-11-01T05:00:00Z" })))
  // #700: a bare head: (the next line must not be read as the head) and a board-verdict block never closed
  mkdirSync(join(forge, "pr700"), { recursive: true })
  writeFileSync(join(forge, "pr700", "pr700.md"), "---\nhead:\ntemplate: pr\n---\n\n# PR 700\n\n```board-verdict\nlean: approve\n")
  writeFileSync(join(forge, "pr700", "pr700.html"), "<p>board</p>")
  // #701: its source is a directory, so reading it throws
  mkdirSync(join(forge, "pr701", "pr701.md"), { recursive: true })
  const SRC3 = `---
template: batch
batch: h.batch.json
---

# Hostile

\`\`\`board-order
review:
  - pr: 700
    why: 'FIX (<i>"Ada"</i>) then <script>x</script>.'
  - pr: 701
    why: "MERGE. fine."
\`\`\`
`
  const html = () => buildBatchBoard(SRC3, { out: join(q3, "h.html"), source: "h.md", sourcePath: join(q3, "h.md"), drawer: false })

  test("markup in a waiter or a title renders as text; a broken, bare-headed or unreadable board gives no verdict and no stale chip", () => {
    const p = page(html())
    const card = p.$('#now .ncard[data-pr="700"]')
    expect(card.querySelector(".nwho").textContent).toBe(`waits on <i>"Ada"</i>`)
    expect(card.querySelector(".ntitle").textContent).toBe(`<b>"bold"</b> title`)
    expect(!!card.querySelector("i, b")).toBe(false)
    const row = p.$('.prow[data-pr="700"]')
    expect(row.querySelector(".ptitle").textContent).toBe(`fix: <b>"bold"</b> title`)
    expect(row.querySelector(".reason").textContent).toBe(`FIX (<i>"Ada"</i>) then <script>x</script>.`)
    expect(!!row.querySelector("i, b, script")).toBe(false)
    expect(!!row.querySelector(".verdict")).toBe(false)
    expect(!!row.querySelector(".stale")).toBe(false)
    expect(!!p.$('.prow[data-pr="701"] .verdict')).toBe(false)
    expect(!!p.$('.prow[data-pr="701"] .stale')).toBe(false)
  })
})
