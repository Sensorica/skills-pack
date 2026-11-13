/**
 * batch/Batch.ts: a release batch measured from the forge and sorted into lanes.
 *
 * Lane is a fact and order is a judgment (alpha2 batch review board, call 3): these tests pin the
 * fact half. Membership follows the milestone (call 1), and a PR the milestone does not reach
 * lands in "out of batch" rather than vanishing, so the round can still see it.
 */
import { describe, expect, test } from "bun:test"
import { bodyRefs, checksOf, membershipOf, sortBatch, stackParentOf, type RawPR } from "./Batch.ts"

const pr = (over: Partial<RawPR> = {}): RawPR => ({
  number: 1, title: "a change", url: "https://github.com/o/r/pull/1", author: { login: "sam" },
  headRefOid: "head-of-pr-1", headRefName: "feat/a", baseRefName: "dev", isDraft: false,
  reviewDecision: "", mergeable: "MERGEABLE", labels: [], milestone: { title: "v0.6.0-alpha.2" },
  closingIssuesReferences: [], statusCheckRollup: [], ...over,
})
const run = (name: string, conclusion: string, status = "COMPLETED", startedAt = "2026-10-26T10:00:00Z") =>
  ({ __typename: "CheckRun", name, workflowName: "CI", status, conclusion, startedAt, detailsUrl: `https://x/${name}` })
const M = "v0.6.0-alpha.2"
const milestoneIssues = new Set([200, 201])

describe("checks", () => {
  test("each check keeps its latest run, so a rerun that passed hides the old failure", () => {
    const c = checksOf(pr({ statusCheckRollup: [run("e2e", "FAILURE", "COMPLETED", "2026-10-19T10:00:00Z"), run("e2e", "SUCCESS")] }))
    expect(c.checks).toEqual([{ name: "e2e", workflow: "CI", state: "pass", url: "https://x/e2e" }])
    expect(c.summary).toBe("green")
  })
  test("a failure beats pending, pending beats green, and skipped is neither", () => {
    expect(checksOf(pr({ statusCheckRollup: [run("a", "SUCCESS"), run("b", "", "IN_PROGRESS"), run("c", "FAILURE")] })).summary).toBe("red")
    expect(checksOf(pr({ statusCheckRollup: [run("a", "SUCCESS"), run("b", "", "QUEUED")] })).summary).toBe("pending")
    expect(checksOf(pr({ statusCheckRollup: [run("a", "SUCCESS"), run("heavy", "SKIPPED")] })).summary).toBe("green")
    expect(checksOf(pr({ statusCheckRollup: [] })).summary).toBe("none")
  })
  test("a commit status context is read like a check run", () => {
    const c = checksOf(pr({ statusCheckRollup: [{ __typename: "StatusContext", context: "ci/legacy", state: "ERROR", targetUrl: "https://y" }] }))
    expect(c.checks[0]).toEqual({ name: "ci/legacy", workflow: "", state: "fail", url: "https://y" })
  })
})

describe("membership", () => {
  test("the milestone on the PR comes first", () => {
    expect(membershipOf(pr(), M, milestoneIssues)).toEqual({ in: true, via: "milestone" })
  })
  test("a PR that closes a milestone issue belongs, even untagged", () => {
    expect(membershipOf(pr({ milestone: null, closingIssuesReferences: [{ number: 201 }] }), M, milestoneIssues)).toEqual({ in: true, via: "closes", issue: 201 })
  })
  test("naming a milestone issue only in the title is recorded, and is not membership", () => {
    expect(membershipOf(pr({ milestone: null, title: "follow-up to #200" }), M, milestoneIssues)).toEqual({ in: false, via: "title", issue: 200 })
  })
  test("another milestone, or none, is out", () => {
    expect(membershipOf(pr({ milestone: { title: "v0.7" } }), M, milestoneIssues)).toEqual({ in: false, via: "none" })
    expect(membershipOf(pr({ milestone: null, title: "#2000 and #20 are not milestone issues" }), M, milestoneIssues)).toEqual({ in: false, via: "none" })
  })
})

describe("stack parent", () => {
  test("a PR whose base is another open PR's head is stacked on it", () => {
    const all = [pr({ number: 338, headRefName: "feat/x" }), pr({ number: 339, baseRefName: "feat/x" })]
    expect(stackParentOf(all[1]!, all)).toBe(338)
    expect(stackParentOf(all[0]!, all)).toBeNull()
  })
})

describe("lanes", () => {
  const sort = (prs: RawPR[]) => sortBatch(prs, { repo: "o/r", milestone: M, milestoneIssues, ours: ["the user"], measuredAt: "2026-10-26T23:30:00Z" })
  const laneOf = (prs: RawPR[], n: number) => sort(prs).prs.find((p) => p.number === n)!.lane

  test("approved, mergeable, green and not a draft is ready to merge", () => {
    expect(laneOf([pr({ reviewDecision: "APPROVED", statusCheckRollup: [run("ci", "SUCCESS")] })], 1)).toBe("ready")
  })
  test("green and not yet approved waits on the user's review", () => {
    expect(laneOf([pr({ statusCheckRollup: [run("ci", "SUCCESS")] })], 1)).toBe("review")
    expect(laneOf([pr({ reviewDecision: "CHANGES_REQUESTED" })], 1)).toBe("review")
  })
  test("a conflict, a red or pending check, or a draft waits, and says why", () => {
    const s = sort([
      pr({ number: 1, mergeable: "CONFLICTING", reviewDecision: "APPROVED" }),
      pr({ number: 2, statusCheckRollup: [run("ci", "FAILURE")] }),
      pr({ number: 3, statusCheckRollup: [run("ci", "", "IN_PROGRESS")] }),
      pr({ number: 4, isDraft: true }),
    ])
    const by = (n: number) => s.prs.find((p) => p.number === n)!
    expect([1, 2, 3, 4].map((n) => by(n).lane)).toEqual(["waiting", "waiting", "waiting", "waiting"])
    expect(by(1).why).toContain("conflict")
    expect(by(2).why).toContain("ci red")
    expect(by(3).why).toContain("ci pending")
    expect(by(4).why).toContain("draft")
  })
  test("ours is ours whatever its state, and out of batch beats every other lane", () => {
    expect(laneOf([pr({ author: { login: "the user" }, reviewDecision: "APPROVED" })], 1)).toBe("ours")
    expect(laneOf([pr({ milestone: null, author: { login: "the user" } })], 1)).toBe("out")
  })
  test("the batch keeps every measured field, counts each lane, and lists lanes in board order", () => {
    const s = sort([pr({ number: 7, labels: [{ name: "run:e2e" }] }), pr({ number: 8, milestone: null })])
    expect(s.repo).toBe("o/r")
    expect(s.milestone).toBe(M)
    expect(s.lanes).toEqual(["ready", "review", "waiting", "ours", "out"])
    expect(s.counts).toEqual({ ready: 0, review: 1, waiting: 0, ours: 0, out: 1 })
    const p = s.prs.find((x) => x.number === 7)!
    expect(p).toMatchObject({ head: "head-of-pr-1", draft: false, reviewDecision: "", mergeable: "MERGEABLE", labels: ["run:e2e"], base: "dev", author: "sam", membership: { in: true, via: "milestone" } })
  })
  // the user, 23:40: a stack is the order inside a lane, owned by its author, never a blocker (pm#45)
  test("a stack is not a blocker: a stack sits in review, each parent before its child, then by number", () => {
    const s = sort([
      pr({ number: 9, headRefName: "feat/y" }),
      pr({ number: 4, baseRefName: "feat/x", headRefName: "feat/x2" }),
      pr({ number: 6, headRefName: "feat/x" }),
      pr({ number: 2, baseRefName: "feat/x2" }),
    ])
    expect(s.prs.map((p) => p.lane)).toEqual(["review", "review", "review", "review"])
    expect(s.prs.map((p) => p.number)).toEqual([6, 4, 2, 9])
    expect(s.prs.find((p) => p.number === 4)!.stackParent).toBe(6)
    expect(s.prs.find((p) => p.number === 4)!.why).toEqual([])
  })

  test("a parent in another lane does not pull its child out of order", () => {
    const s = sort([pr({ number: 3, isDraft: true, headRefName: "feat/x" }), pr({ number: 7, baseRefName: "feat/x" }), pr({ number: 5 })])
    expect(s.prs.filter((p) => p.lane === "review").map((p) => p.number)).toEqual([5, 7])
  })

  test("within a lane the order is by number, a neutral default the round reorders by hand", () => {
    const s = sort([pr({ number: 9 }), pr({ number: 3 }), pr({ number: 5 })])
    expect(s.prs.map((p) => p.number)).toEqual([3, 5, 9])
  })
})

// The milestone's issues sit in the lanes too (the user's pin on the batch board): an issue belongs to the lane of the
// first open PR that closes it, in board order; closed is done; open with no PR closing it is unclaimed.
describe("milestone issues in the batch", () => {
  const issue = (number: number, state = "OPEN", title = `issue ${number}`) => ({ number, title, state, url: `https://github.com/o/r/issues/${number}` })
  const sortWith = (prs: RawPR[], issues: ReturnType<typeof issue>[]) =>
    sortBatch(prs, { repo: "o/r", milestone: M, milestoneIssues: new Set(issues.map((i) => i.number)), issues, ours: ["the user"], measuredAt: "2026-10-27T05:00:00Z" })

  test("a PR lists the milestone issues it closes; an issue takes the lane of the first PR closing it", () => {
    const s = sortWith([
      pr({ number: 5, closingIssuesReferences: [{ number: 200 }, { number: 999 }], reviewDecision: "APPROVED", statusCheckRollup: [run("ci", "SUCCESS")] }),
      pr({ number: 9, closingIssuesReferences: [{ number: 200 }, { number: 201 }], statusCheckRollup: [run("ci", "SUCCESS")] }),
    ], [issue(200), issue(201)])
    expect(s.prs.find((p) => p.number === 5)!.closes).toEqual([200])
    expect(s.prs.find((p) => p.number === 9)!.closes).toEqual([200, 201])
    expect(s.issues!.map((i) => [i.number, i.lane, i.closedBy])).toEqual([[200, "ready", [5, 9]], [201, "review", [9]]])
  })

  test("closed is done, open with no PR is unclaimed, and the counts add up", () => {
    const s = sortWith([pr({ number: 5, closingIssuesReferences: [{ number: 200 }] })], [issue(200), issue(201), issue(202, "CLOSED")])
    expect(s.issues!.map((i) => [i.number, i.lane])).toEqual([[200, "review"], [201, "unclaimed"], [202, "done"]])
    expect(s.issueCounts).toEqual({ open: 2, closed: 1, partly: 0, unclaimed: 1 })
  })

  // A stacked PR gets no closing link from GitHub (its base is not the default branch), so its body is read too:
  // on the alpha 2 board 21 issues read as having no PR while #388 counted one for 13 of 14.
  test("a body's Closes counts as closing, and Refs or Impl leaves the issue partly covered", () => {
    const s = sortWith([
      pr({ number: 5, body: "Stacked on #3.\n\nCloses #200, closes #202\nRefs #201" }),
      pr({ number: 6, body: "Impl #203 (closes after the chain runs)" }),
    ], [issue(200), issue(201), issue(202), issue(203), issue(204)])
    expect(s.prs.find((p) => p.number === 5)!.closes).toEqual([200, 202])
    expect(s.issues!.map((i) => [i.number, i.lane, i.closedBy, i.partBy])).toEqual([
      [200, "review", [5], []], [201, "partly", [], [5]], [202, "review", [5], []], [203, "partly", [], [6]], [204, "unclaimed", [], []],
    ])
    expect(s.issueCounts).toEqual({ open: 5, closed: 0, partly: 2, unclaimed: 1 })
  })

  test("bodyRefs closes only the issue after each keyword, as GitHub does; the rest of a list only refers", () => {
    expect(bodyRefs("Fixes #1 and #2. Resolved: #3")).toEqual({ closes: [1, 3], refs: [2] })
    expect(bodyRefs("Closes #13 #14, #15")).toEqual({ closes: [13], refs: [14, 15] })
    expect(bodyRefs("Part of #4, relates to #5, Related #6\nRefs #1\nCloses #1")).toEqual({ closes: [1], refs: [4, 5, 6] })
    expect(bodyRefs("closes after the chain runs, see #12")).toEqual({ closes: [], refs: [] })
    expect(bodyRefs(undefined)).toEqual({ closes: [], refs: [] })
  })

  test("bodyRefs ignores what quotes a keyword: fences, inline code, HTML comments, quoted lines", () => {
    const body = ["```", "Closes #9", "```", "~~~md", "Closes #40", "~~~", "Use `Closes #19` to close.", "<!-- Closes #20 -->", "> Closes #21", "Closes #2", "```", "Closes #41"].join("\n")
    expect(bodyRefs(body)).toEqual({ closes: [2], refs: [] })
  })

  test("without issues the batch is as before", () => {
    const s = sortBatch([pr({ number: 5 })], { repo: "o/r", milestone: M, milestoneIssues: new Set(), ours: [], measuredAt: "x" })
    expect(s.issues).toBeUndefined()
    expect(s.prs[0]!.closes).toEqual([])
  })
})
