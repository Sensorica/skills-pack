#!/usr/bin/env bun
/**
 * batch/Batch.ts: a release batch, measured from the forge and sorted into lanes, written as one
 * JSON a batch surface (or a round's queue page) reads without calling the forge again.
 *
 *   bun Batch.ts --repo <owner/name> --milestone <title> [--source <batch-board.md>] [--ours a,b] [--dir <repo checkout>] [--out <file>]
 *       --source writes the batch board's hand order (its board-order block) into the JSON
 *       writes <dir>/.local/forge/queues/<repo>-<milestone>.batch.json (default dir: the cwd)
 *
 * Lane is a fact and order is a judgment (alpha2 batch review board, call 3): this computes the
 * lane from forge state; inside a lane a stack orders its PRs, parent first, then numbers, and the round reorders by hand.
 * Membership follows the milestone (call 1): the milestone on the PR, or closing one of its
 * issues; a PR that only names a milestone issue in its title is recorded and stays out.
 *
 * Read-only on the forge: `gh pr list` and `gh issue list`, nothing posted.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

type Check = { __typename?: string; name?: string; context?: string; workflowName?: string; status?: string; conclusion?: string; state?: string; startedAt?: string; detailsUrl?: string; targetUrl?: string }

/** One open PR as `gh pr list --json` returns it. */
export type RawPR = {
  number: number
  title: string
  url: string
  author: { login: string }
  headRefOid: string
  headRefName: string
  baseRefName: string
  isDraft: boolean
  reviewDecision: string
  mergeable: string
  labels: { name: string }[]
  milestone: { title: string } | null
  closingIssuesReferences: { number: number }[]
  statusCheckRollup: Check[]
  /** the PR description; a stacked PR gets no closing link from GitHub, so its `Closes #N` is only here */
  body?: string
}

/** What `gh pr list --json` can give; closing issues are not among its fields, so they come from GraphQL. */
export const GH_FIELDS = "number,title,url,author,headRefOid,headRefName,baseRefName,isDraft,reviewDecision,mergeable,labels,milestone,statusCheckRollup,body"

const CLOSING_QUERY = `query($owner: String!, $name: String!, $endCursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: 100, after: $endCursor) {
      nodes { number closingIssuesReferences(first: 50) { nodes { number } } }
      pageInfo { hasNextPage endCursor }
    }
  }
}`

export type CheckState = "pass" | "fail" | "pending" | "skipped"
export type BatchCheck = { name: string; workflow: string; state: CheckState; url: string }
export type Membership = { in: boolean; via: "milestone" | "closes" | "title" | "none"; issue?: number }
export const LANES = ["ready", "review", "waiting", "ours", "out"] as const
export type Lane = (typeof LANES)[number]

export type BatchPR = {
  number: number
  title: string
  url: string
  author: string
  head: string
  base: string
  draft: boolean
  reviewDecision: string
  mergeable: string
  labels: string[]
  checks: BatchCheck[]
  ci: "green" | "red" | "pending" | "none"
  stackParent: number | null
  membership: Membership
  lane: Lane
  why: string[]
  /** the milestone issues this PR closes */
  closes: number[]
  /** the milestone issues its body names as covered without closing them (Refs, Impl, Part of) */
  refs: number[]
}

/** One milestone issue as `gh issue list --json number,title,state,url` returns it. */
export type RawIssue = { number: number; title: string; state: string; url: string }
/** An issue in the batch: the lane of the first open PR closing it in board order, done when closed, partly when a PR only refers to it, unclaimed when no PR names it. */
export type BatchIssue = { number: number; title: string; url: string; state: "open" | "closed"; closedBy: number[]; partBy: number[]; lane: Lane | "done" | "partly" | "unclaimed" }

export type Batch = {
  repo: string
  milestone: string
  measuredAt: string
  lanes: readonly Lane[]
  counts: Record<Lane, number>
  prs: BatchPR[]
  issues?: BatchIssue[]
  issueCounts?: { open: number; closed: number; partly: number; unclaimed: number }
  /** the batch board's hand order, already applied to `prs`: the one order the batch board and every PR board walk */
  order?: Partial<Record<Lane, { pr: number; why: string }[]>>
}

/**
 * The batch with a hand order applied: in each lane, the PRs the order names first, in its order, then the rest in
 * the computed order. A named PR the lane no longer holds is skipped, since the forge moved after the order was
 * written. Written into the batch JSON, so the batch board and every PR board read one order.
 */
export function applyOrder(b: Batch, order: Partial<Record<Lane, { pr: number; why: string }[]>> | undefined): Batch {
  if (!order || !Object.keys(order).length) return b
  const prs: BatchPR[] = []
  for (const lane of b.lanes) {
    const here = b.prs.filter((p) => p.lane === lane)
    const hand = (order[lane] ?? []).map((o) => here.find((p) => p.number === o.pr)).filter((p): p is BatchPR => !!p)
    prs.push(...hand, ...here.filter((p) => !hand.includes(p)))
  }
  return { ...b, prs, order }
}

const stateOf = (c: Check): CheckState => {
  if (c.__typename === "StatusContext") {
    const s = (c.state ?? "").toUpperCase()
    return s === "SUCCESS" ? "pass" : s === "PENDING" || s === "EXPECTED" ? "pending" : "fail"
  }
  if ((c.status ?? "").toUpperCase() !== "COMPLETED") return "pending"
  const k = (c.conclusion ?? "").toUpperCase()
  if (k === "SUCCESS" || k === "NEUTRAL") return "pass"
  if (k === "SKIPPED") return "skipped"
  return "fail"
}

/** Every check at its latest run, and the PR's CI in one word: a failure beats pending beats green. */
export function checksOf(p: RawPR): { checks: BatchCheck[]; summary: BatchPR["ci"] } {
  const latest = new Map<string, Check>()
  for (const c of p.statusCheckRollup ?? []) {
    const key = `${c.workflowName ?? ""}/${c.name ?? c.context ?? ""}`
    const prev = latest.get(key)
    if (!prev || (c.startedAt ?? "") >= (prev.startedAt ?? "")) latest.set(key, c)
  }
  const checks = [...latest.values()].map((c) => ({
    name: c.name ?? c.context ?? "", workflow: c.workflowName ?? "", state: stateOf(c), url: c.detailsUrl ?? c.targetUrl ?? "",
  }))
  const states = new Set(checks.map((c) => c.state))
  const summary = states.has("fail") ? "red" : states.has("pending") ? "pending" : states.has("pass") ? "green" : "none"
  return { checks, summary }
}

// GitHub closes only the issue right after each keyword: "Closes #1, #2" closes #1 alone, and the docs ask for
// "Resolves #10, resolves #123". So the first number is closed and the rest of a list only refers to its issues.
const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b\s*:?\s*#(\d+)\b((?:[\s,]*(?:and\s+)?#\d+\b)*)/gi
const REFERRING = /\b(?:refs?|related|relates\s+to|impl(?:ements|emented|ementation\s+of)?|part\s+of|covers)\b\s*:?\s*((?:#\d+\b[\s,]*(?:and\s+)?)+)/gi
const numbersIn = (s: string) => [...s.matchAll(/#(\d+)/g)].map((m) => Number(m[1]))

/** A body without what quotes or hides a keyword: code fences, inline code, HTML comments and quoted lines. */
const prose = (body: string) => body
  .replace(/^(```|~~~)[^\n]*\n[\s\S]*?(?:^\1[^\n]*$|(?![\s\S]))/gm, "")
  .replace(/`[^`\n]*`/g, "")
  .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
  .replace(/^\s*>.*$/gm, "")

/** The issues a PR body closes and the ones it only refers to, by GitHub's closing keywords and our Refs/Related/Impl/Part of. */
export function bodyRefs(body: string | undefined): { closes: number[]; refs: number[] } {
  const text = prose(body ?? "")
  const hits = [...text.matchAll(CLOSING)]
  const closes = [...new Set(hits.map((m) => Number(m[1])))]
  const listed = hits.flatMap((m) => numbersIn(m[2] ?? ""))
  const refs = [...new Set([...listed, ...[...text.matchAll(REFERRING)].flatMap((m) => numbersIn(m[1]!))])].filter((n) => !closes.includes(n))
  return { closes, refs }
}

/** Every issue a PR closes: GitHub's closing links, plus the body's closing keywords that a stacked PR does not get linked. */
export const closingOf = (p: RawPR): number[] => [...new Set([...(p.closingIssuesReferences ?? []).map((i) => i.number), ...bodyRefs(p.body).closes])]

/** Whether the milestone reaches this PR, and by which road. */
export function membershipOf(p: RawPR, milestone: string, milestoneIssues: Set<number>): Membership {
  if (p.milestone?.title === milestone) return { in: true, via: "milestone" }
  const closes = closingOf(p).find((n) => milestoneIssues.has(n))
  if (closes !== undefined) return { in: true, via: "closes", issue: closes }
  for (const m of p.title.matchAll(/#(\d+)\b/g)) {
    const n = Number(m[1])
    if (milestoneIssues.has(n)) return { in: false, via: "title", issue: n }
  }
  return { in: false, via: "none" }
}

/** The open PR this one is stacked on: the one whose head branch is this one's base. */
export function stackParentOf(p: RawPR, all: RawPR[]): number | null {
  return all.find((o) => o.number !== p.number && o.headRefName === p.baseRefName)?.number ?? null
}

export type SortOptions = { repo: string; milestone: string; milestoneIssues: Set<number>; ours: string[]; measuredAt: string; issues?: RawIssue[] }

export function sortBatch(raw: RawPR[], o: SortOptions): Batch {
  const ours = new Set(o.ours.map((s) => s.toLowerCase()))
  const prs = raw.map((p): BatchPR => {
    const { checks, summary } = checksOf(p)
    const membership = membershipOf(p, o.milestone, o.milestoneIssues)
    const stackParent = stackParentOf(p, raw)
    const why: string[] = []
    if (p.isDraft) why.push("draft")
    if (p.mergeable === "CONFLICTING") why.push("conflict")
    if (summary === "red") why.push("ci red")
    if (summary === "pending") why.push("ci pending")
    let lane: Lane
    if (!membership.in) lane = "out"
    else if (ours.has(p.author.login.toLowerCase())) lane = "ours"
    else if (why.length) lane = "waiting"
    else if (p.reviewDecision === "APPROVED" && p.mergeable === "MERGEABLE") lane = "ready"
    else lane = "review"
    return {
      number: p.number, title: p.title, url: p.url, author: p.author.login, head: p.headRefOid, base: p.baseRefName,
      draft: p.isDraft, reviewDecision: p.reviewDecision ?? "", mergeable: p.mergeable, labels: p.labels.map((l) => l.name),
      checks, ci: summary, stackParent, membership, lane, why,
      closes: closingOf(p).filter((n) => o.milestoneIssues.has(n)),
      refs: bodyRefs(p.body).refs.filter((n) => o.milestoneIssues.has(n) && !closingOf(p).includes(n)),
    }
  })
  const sorted = ordered(prs)
  const batch: Batch = { repo: o.repo, milestone: o.milestone, measuredAt: o.measuredAt, lanes: LANES, counts: countsOf(prs), prs: sorted }
  if (o.issues) {
    batch.issues = o.issues.map((i): BatchIssue => {
      const closedBy = sorted.filter((p) => p.closes.includes(i.number)).map((p) => p.number)
      const state = i.state.toUpperCase() === "CLOSED" ? "closed" : "open"
      const partBy = sorted.filter((p) => p.refs.includes(i.number)).map((p) => p.number)
      const lane = state === "closed" ? "done" : closedBy.length ? sorted.find((p) => p.number === closedBy[0])!.lane : partBy.length ? "partly" : "unclaimed"
      return { number: i.number, title: i.title, url: i.url, state, closedBy, partBy, lane }
    }).sort((a, b) => a.number - b.number)
    batch.issueCounts = { open: batch.issues.filter((i) => i.state === "open").length, closed: batch.issues.filter((i) => i.state === "closed").length, partly: batch.issues.filter((i) => i.lane === "partly").length, unclaimed: batch.issues.filter((i) => i.lane === "unclaimed").length }
  }
  return batch
}

const countsOf = (prs: BatchPR[]) => Object.fromEntries(LANES.map((l) => [l, prs.filter((p) => p.lane === l).length])) as Record<Lane, number>

/**
 * Lanes in board order; inside a lane, each stack parent before its child, then by number. A stack is the order
 * inside a lane, owned by its author, and never a blocker. A parent in another lane pulls
 * nothing: the child keeps its own place by number.
 */
function ordered(prs: BatchPR[]): BatchPR[] {
  const out: BatchPR[] = []
  for (const lane of LANES) {
    const here = prs.filter((p) => p.lane === lane).sort((a, b) => a.number - b.number)
    const byNumber = new Map(here.map((p) => [p.number, p]))
    const done = new Set<number>()
    const visit = (p: BatchPR, seen: Set<number>) => {
      if (done.has(p.number) || seen.has(p.number)) return
      seen.add(p.number)
      const parent = p.stackParent === null ? undefined : byNumber.get(p.stackParent)
      if (parent) visit(parent, seen)
      done.add(p.number)
      out.push(p)
    }
    for (const p of here) visit(p, new Set())
  }
  return out
}

const gh = (args: string[]): unknown => {
  const r = Bun.spawnSync(["gh", ...args], { stdout: "pipe", stderr: "pipe" })
  if (r.exitCode !== 0) throw new Error(`gh ${args.join(" ")}: ${r.stderr.toString().trim()}`)
  return JSON.parse(r.stdout.toString())
}

export const slugOf = (repo: string, milestone: string) =>
  `${repo.split("/").pop()}-${milestone}`.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-|-$/g, "")

/** One measurement of a milestone's batch, read-only on the forge: what the CLI and the batch Watch both run. */
export function measure(repo: string, milestone: string, ours: string[]): Batch {
  const [owner, name] = repo.split("/")
  const closing = new Map<number, { number: number }[]>()
  const pages = Bun.spawnSync(["gh", "api", "graphql", "--paginate", "-F", `owner=${owner}`, "-F", `name=${name}`, "-f", `query=${CLOSING_QUERY}`,
    "--jq", ".data.repository.pullRequests.nodes[] | [.number, [.closingIssuesReferences.nodes[].number]] | @json"], { stdout: "pipe", stderr: "pipe" })
  if (pages.exitCode !== 0) throw new Error(`gh api graphql: ${pages.stderr.toString().trim()}`)
  for (const line of pages.stdout.toString().split("\n").filter(Boolean)) {
    const [n, refs] = JSON.parse(line) as [number, number[]]
    closing.set(n, refs.map((number) => ({ number })))
  }
  const raw = (gh(["pr", "list", "-R", repo, "--state", "open", "--limit", "500", "--json", GH_FIELDS]) as RawPR[])
    .map((p) => ({ ...p, closingIssuesReferences: closing.get(p.number) ?? [] }))
  const issues = gh(["issue", "list", "-R", repo, "--milestone", milestone, "--state", "all", "--limit", "500", "--json", "number,title,state,url"]) as RawIssue[]
  return sortBatch(raw, { repo, milestone, milestoneIssues: new Set(issues.map((i) => i.number)), issues, ours, measuredAt: new Date().toISOString() })
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const flag = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined }
  const repo = flag("repo"), milestone = flag("milestone")
  if (!repo || !milestone) {
    console.error("usage: bun Batch.ts --repo <owner/name> --milestone <title> [--source <batch-board.md>] [--ours a,b] [--dir <checkout>] [--out <file>]")
    process.exit(2)
  }
  let batch = measure(repo, milestone, (flag("ours") ?? "the user").split(",").map((s) => s.trim()).filter(Boolean))
  // the batch board's hand order goes into the JSON, so every PR board walks the order the batch board shows
  const source = flag("source")
  if (source) {
    const { parseBatchBoard } = await import("./BatchBoard.ts")
    batch = applyOrder(batch, parseBatchBoard(readFileSync(source, "utf8")).order)
  }
  const out = flag("out") ?? join(flag("dir") ?? process.cwd(), ".local", "forge", "queues", `${slugOf(repo, milestone)}.batch.json`)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, `${JSON.stringify(batch, null, 2)}\n`)
  console.log(`${out}\n${batch.prs.length} open PRs: ${LANES.map((l) => `${l} ${batch.counts[l]}`).join(", ")}`)
}
