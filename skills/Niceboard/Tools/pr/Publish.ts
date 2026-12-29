#!/usr/bin/env bun
/**
 * pr/Publish.ts: turn a PR board's settled review into a GitHub pending review, the forge step of the PR
 * Niceboard. What goes out is what the board holds and they confirmed: the findings they kept, the review
 * comments written from their notes (board-review), and their summary, which GitHub will not take on a
 * pending review, so it is written to a file they paste when they submit (git/Workflows/PendingReview.md
 * Step 4). They submit; nothing here submits or merges.
 *
 *   bun Publish.ts <source.md> --plan <plan.json>            print what would be posted, and why any item cannot be
 *   bun Publish.ts <source.md> --plan <plan.json> --post     create the pending review and its threads, read them back
 *
 * The plan is the board's publish send: { "keep": ["f1", ...], "verdict": "request-changes", "body": "..." }.
 * Every anchor is checked against the PR's diff at the gathered head sha before anything is posted: GitHub
 * only takes a line comment on a line its diff shows, and answers a line outside it with a null thread.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { giteaApi, postPending, prState } from "./Gitea.ts"
import type { PRData } from "./Gather.ts"
import { DISCLOSURE, disclosed, disclosureFor, loadData, parsePR } from "./PR.ts"
// the same strip the board runs, one file for both (#438)
import { stripDisclosure } from "./disclosure.js"

export type Plan = { keep: string[]; verdict?: string; body?: string }
export type Thread = { id: string; path: string; line: number; startLine?: number; side: "RIGHT" | "LEFT"; body: string; from: string }

export { DISCLOSURE, disclosed, disclosureFor } from "./PR.ts"

/** The lines of each side GitHub's diff shows: every changed line and three of context around each hunk. */
export function commentable(d: PRData): Record<string, { R: Set<number>; L: Set<number> }> {
  const out: Record<string, { R: Set<number>; L: Set<number> }> = {}
  for (const f of d.files) {
    const R = new Set<number>(), L = new Set<number>()
    f.rows.forEach((r, i) => {
      if (r[0] === "c") return
      for (let j = Math.max(0, i - 3); j <= Math.min(f.rows.length - 1, i + 3); j++) {
        const x = f.rows[j]!
        if (x[2]) R.add(x[2])
        if (x[1] && x[0] !== "c") L.add(x[1])
      }
    })
    out[f.path] = { R, L }
  }
  return out
}

/** What would go out, from the source and their plan; items that cannot be anchored come back with a reason. */
export function threadsOf(src: string, sourcePath: string, plan: Plan): { threads: Thread[]; refused: { id: string; why: string }[]; data: PRData } {
  const p = parsePR(src), d = loadData(p, sourcePath), ok = commentable(d)
  const threads: Thread[] = [], refused: { id: string; why: string }[] = []
  // a line number means something only at the head it was read at: a re-gather (Watch) moves the data, not the findings
  const head = (p.frontmatter.head ?? "").trim()
  if (!head) return { threads, refused: [{ id: "*", why: "the source has no head: in its frontmatter, the sha its findings were read at" }], data: d }
  if (!d.headSha.startsWith(head)) return { threads, refused: [{ id: "*", why: `the findings were read at ${head.slice(0, 8)} and the PR is now at ${d.headSha.slice(0, 8)}: re-check every anchor, then update head:` }], data: d }
  const anchor = (id: string, path: string, line: number, side: "new" | "old", start: number | undefined, body: string, from: string) => {
    const s = side === "old" ? "L" : "R", set = ok[path]?.[s]
    const lines = start ? Array.from({ length: line - start + 1 }, (_, i) => start + i) : [line]
    const out = lines.filter((n) => !set?.has(n))
    if (!set) return refused.push({ id, why: `${path} is not a changed file` })
    if (out.length) return refused.push({ id, why: `${path}:${out.join(",")} is outside the diff GitHub shows` })
    threads.push({ id, path, line, ...(start ? { startLine: start } : {}), side: side === "old" ? "LEFT" : "RIGHT", body, from })
  }
  // a follow-up round never posts again what an earlier round already put on the forge
  // ...as long as that round is still on GitHub: a pending review they deleted there leaves its comments free to go again
  const mine = d.conversation?.mine, url = p.publish?.url as string | undefined
  const stillThere = !mine || !url || mine.some((r) => r.url === url)
  const out = p.publish?.status === "posted" && stillThere ? ((p.publish.threads as { from: string }[] | undefined) ?? []).map((t) => t.from) : []
  for (const id of plan.keep) {
    if (out.includes(`finding ${id}`)) { refused.push({ id, why: "already posted in the earlier round" }); continue }
    const f = p.findings.find((x) => x.id === id)
    if (!f) { refused.push({ id, why: "no such finding on the board" }); continue }
    anchor(f.id, f.file, f.line, f.side, undefined, `**${f.title}**\n\n${f.body}`.trim(), `finding ${f.id}`)
  }
  for (const r of p.review) if (!out.includes(`review comment ${r.id}`)) anchor(r.id, r.file, r.line, r.side, r.start, r.text, `review comment ${r.id}`)
  return { threads, refused, data: d }
}

/** The summary they paste at submit: the disclosure, then their text as they left it on the board. */
/** The summary without a leading disclosure line, so the line is added once whatever the plan carried. */
export const bareBody = (body: string | undefined, text = DISCLOSURE): string => stripDisclosure(body ?? "", text)
/** Why a post must not go out on this plan, before anything touches the forge: a review goes out with a summary or not at all (Format.md, 2026-10-22). */
export const postStop = (plan: Plan, text = DISCLOSURE) => (bareBody(plan.body, text) ? null : "the plan has no summary body: draft one (board-body) before posting")
export const bodyOf = (plan: Plan, disclose = true, text = DISCLOSURE) => `${disclose ? text + "\n\n" : ""}${bareBody(plan.body, text)}\n`

/** The summary written back into `board-body` once posted: the disclosure exactly once in scope, never out of it (#438). */
export const boardBody = (plan: Plan, disclose: boolean, text = DISCLOSURE) => bodyOf(plan, disclose, text).trimEnd()

/** The source with its `board-body` block set to the posted summary, so the board's summary box shows what went out. A `from` already there is kept. */
export function withBody(src: string, text: string): string {
  const block = /^```board-body\n([\s\S]*?)^```[ \t]*$/m
  const old = block.exec(src)
  let from: unknown
  if (old) try { from = (Bun.YAML.parse(old[1]!) as Record<string, unknown> | null)?.from } catch {}
  const fresh = "```board-body\n" + (typeof from === "string" && from ? `from: ${JSON.stringify(from)}\n` : "") + `text: ${JSON.stringify(text)}\n` + "```"
  if (old) return src.slice(0, old.index) + fresh + src.slice(old.index + old[0].length)
  return src.replace(/\n*$/, "\n\n") + fresh + "\n"
}

function gh(args: string[]): unknown {
  const r = Bun.spawnSync(["gh", ...args], { stdout: "pipe", stderr: "pipe" })
  if (r.exitCode !== 0) throw new Error(r.stderr.toString().trim().split("\n")[0])
  return JSON.parse(r.stdout.toString())
}
const q = (query: string, vars: Record<string, string | number>) =>
  gh(["api", "graphql", "-f", `query=${query}`, ...Object.entries(vars).flatMap(([k, v]) => [typeof v === "number" ? "-F" : "-f", `${k}=${v}`])]) as { data: any; errors?: { message: string }[] }

if (import.meta.main) {
  const argv = process.argv.slice(2), at = (f: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined }
  const src = argv[0], planFile = at("--plan")
  if (!src || !planFile) { console.error("usage: bun Publish.ts <source.md> --plan <plan.json> [--post]"); process.exit(64) }
  const sourcePath = resolve(src), plan = JSON.parse(readFileSync(planFile, "utf8")) as Plan
  const { threads, refused, data } = threadsOf(readFileSync(sourcePath, "utf8"), sourcePath, plan)
  // a local board (gathered with --branch) has no forge PR: nothing to post to, and no call is made
  if (data.forge === "local") { console.error(`${data.head} is a local branch with no forge PR: open the PR, gather it by number, then publish`); process.exit(2) }
  const [owner, repo] = data.repo.split("/") as [string, string]
  const bodyFile = join(dirname(sourcePath), `pr${data.number}-review-body.md`)
  const disc = disclosureFor(dirname(sourcePath))
  const disclose = argv.includes("--disclosure") || disclosed(data.repo, disc.scope)
  writeFileSync(bodyFile, bodyOf(plan, disclose, disc.text))
  const stop = argv.includes("--post") ? postStop(plan, disc.text) : null
  if (stop) { console.log(JSON.stringify({ pr: `${data.repo}#${data.number}`, bodyFile, stop }, null, 2)); process.exit(2) }
  if (data.forge === "gitea" && data.host) await publishGitea(data, threads, refused, plan, bodyFile, sourcePath, argv.includes("--post"), disc.text, disclose)
  const head = (q("query($o:String!,$r:String!,$n:Int!){ repository(owner:$o,name:$r){ pullRequest(number:$n){ id headRefOid reviews(last:30){ nodes{ id state author{login} } } } } }", { o: owner, r: repo, n: data.number }).data.repository.pullRequest) as { id: string; headRefOid: string; reviews: { nodes: { id: string; state: string; author: { login: string } }[] } }
  const me = (gh(["api", "user"]) as { login: string }).login
  const report = { pr: `${data.repo}#${data.number}`, verdict: plan.verdict ?? null, headGathered: data.headSha.slice(0, 8), headNow: head.headRefOid.slice(0, 8), threads: threads.map((t) => ({ id: t.id, at: `${t.path}:${t.startLine ? t.startLine + "-" : ""}${t.line}`, from: t.from })), refused, bodyFile }
  if (head.headRefOid !== data.headSha) { console.log(JSON.stringify({ ...report, stop: "the head moved since gathering: re-gather and re-check every anchor before posting" }, null, 2)); process.exit(2) }
  if (!argv.includes("--post")) { console.log(JSON.stringify({ ...report, posted: false }, null, 2)); process.exit(0) }
  if (refused.length) { console.log(JSON.stringify({ ...report, stop: "some items cannot be anchored; fix them on the board first" }, null, 2)); process.exit(2) }
  // one pending review per author per PR: add to theirs if it exists, else create it
  let review = head.reviews.nodes.find((r) => r.state === "PENDING" && r.author.login === me)?.id
  if (!review) review = q("mutation($p:ID!){ addPullRequestReview(input:{pullRequestId:$p}){ pullRequestReview{ id state } } }", { p: head.id }).data.addPullRequestReview.pullRequestReview.id
  const posted: { id: string; thread: string }[] = []
  for (const t of threads) {
    const vars: Record<string, string | number> = { r: review!, p: t.path, l: t.line, s: t.side, b: t.body }
    const mutation = t.startLine
      ? (vars.sl = t.startLine, "mutation($r:ID!,$p:String!,$l:Int!,$sl:Int!,$s:DiffSide!,$b:String!){ addPullRequestReviewThread(input:{pullRequestReviewId:$r, path:$p, line:$l, startLine:$sl, side:$s, startSide:$s, body:$b}){ thread{ id } } }")
      : "mutation($r:ID!,$p:String!,$l:Int!,$s:DiffSide!,$b:String!){ addPullRequestReviewThread(input:{pullRequestReviewId:$r, path:$p, line:$l, side:$s, body:$b}){ thread{ id } } }"
    const res = q(mutation, vars)
    // a null thread is a failure GitHub reports with exit 0 and no errors (PendingReview.md Step 2)
    const id = res.data?.addPullRequestReviewThread?.thread?.id
    if (!id) { console.log(JSON.stringify({ ...report, review, posted, failed: t.id, errors: res.errors ?? "null thread" }, null, 2)); process.exit(1) }
    posted.push({ id: t.id, thread: id })
  }
  // read back: the pending review must hold exactly what was sent
  const back = q("query($id:ID!){ node(id:$id){ ... on PullRequestReview { state comments(first:100){ totalCount } url } } }", { id: review! }).data.node as { state: string; comments: { totalCount: number }; url: string }
  // what went out is what the board's summary box shows, never a draft only the body file holds
  writeFileSync(sourcePath, withBody(readFileSync(sourcePath, "utf8"), boardBody(plan, disclose, disc.text)))
  console.log(JSON.stringify({ ...report, review, state: back.state, url: back.url, posted, onForge: back.comments.totalCount, submit: "yours: open the review on GitHub, paste the body file, choose the verdict, submit" }, null, 2))
}

/** The same steps on Gitea or Forgejo: head check, dry run or post, read back. The user submits on the forge. */
async function publishGitea(data: PRData, threads: Thread[], refused: { id: string; why: string }[], plan: Plan, bodyFile: string, sourcePath: string, post: boolean, disclosureText?: string, disclose = false): Promise<never> {
  const [owner, repo] = data.repo.split("/") as [string, string], api = giteaApi(data.host!)
  const pr = await api(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${data.number}`)
  const headNow: string = pr.head?.sha ?? ""
  const report = { pr: `${data.repo}#${data.number}`, forge: `gitea ${data.host}`, state: prState(pr), verdict: plan.verdict ?? null, headGathered: data.headSha.slice(0, 8), headNow: headNow.slice(0, 8), threads: threads.map((t) => ({ id: t.id, at: `${t.path}:${t.startLine ? t.startLine + "-" : ""}${t.line}`, from: t.from })), refused, bodyFile }
  if (headNow !== data.headSha) { console.log(JSON.stringify({ ...report, stop: "the head moved since gathering: re-gather and re-check every anchor before posting" }, null, 2)); process.exit(2) }
  if (!post) { console.log(JSON.stringify({ ...report, posted: false }, null, 2)); process.exit(0) }
  if (refused.length) { console.log(JSON.stringify({ ...report, stop: "some items cannot be anchored; fix them on the board first" }, null, 2)); process.exit(2) }
  const back = await postPending(api, owner, repo, data.number, data.headSha, threads)
  writeFileSync(sourcePath, withBody(readFileSync(sourcePath, "utf8"), boardBody(plan, disclose, disclosureText)))
  console.log(JSON.stringify({ ...report, review: back.id, state: back.state, url: back.url, posted: threads.map((t) => ({ id: t.id })), onForge: back.onForge, submit: "yours: open the pending review on Gitea, paste the body file, choose the verdict, submit" }, null, 2))
  process.exit(back.onForge >= threads.length ? 0 : 1)
}
