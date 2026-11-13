/**
 * pr/Gitea.ts: the PR board's forge calls on Gitea and Forgejo, through the REST API v1. Gather reads a pull request
 * into the same shape `gh pr view` gives it, Watch reads its pulse, and Publish creates the pending review.
 *
 * The forge is chosen per repository, from that repository's own `origin` remote, so GitHub and Gitea repos are both
 * first-class in one install and one run: github.com is GitHub; gitea.com, codeberg.org, and any host whose name says
 * gitea or forgejo are Gitea. A self-hosted instance under another name says so in its own repository with
 * `git config niceboard.forge gitea`. There is no global switch: an environment variable would flip every repo at once.
 *
 * Auth: `GITEA_TOKEN` when `GITEA_HOST` names the host (or `FORGEJO_TOKEN` with `FORGEJO_HOST`), else the `tea` login whose URL matches the host, sent as
 * `Authorization: token <t>`, never in a URL. Reads of a public repository work without one; a private repository
 * and every write need it.
 */
import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import type { Conversation, ForgeNote, ForgeThread, MyReview, StackPR } from "./Gather.ts"

export type Remote = { forge: "github" | "gitea"; host: string; owner: string; repo: string }

/** The forge, host and owner/repo of a remote URL (https or ssh), or undefined when it is not one. `declared` is the repository's own `niceboard.forge`, read only for a host that does not name its forge. */
export function remoteOf(url: string, declared?: string): Remote | undefined {
  const m = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)(?::\d+)?[:/](.+?)\/([^/]+?)(?:\.git)?\/?$/i.exec(url.trim())
  if (!m) return undefined
  const host = m[1]!.toLowerCase(), owner = m[2]!.split("/").pop()!, repo = m[3]!
  const named = host === "github.com" ? "github" : /(^|\.)(gitea\.com|codeberg\.org)$/.test(host) || /gitea|forgejo/.test(host) ? "gitea" : undefined
  const gitea = (named ?? (declared === "gitea" || declared === "forgejo" ? "gitea" : "github")) === "gitea"
  return { forge: gitea ? "gitea" : "github", host, owner, repo }
}

/** The remote of a checkout's `origin` as configured (no `insteadOf` rewriting), with the repository's own declaration. */
export function remoteOfRepo(repoDir: string): Remote | undefined {
  const get = (k: string) => { const r = Bun.spawnSync(["git", "config", "--get", k], { cwd: repoDir, stdout: "pipe", stderr: "pipe" }); return r.exitCode === 0 ? r.stdout.toString().trim() : undefined }
  const url = get("remote.origin.url")
  return url ? remoteOf(url, get("niceboard.forge")) : undefined
}

/** The hostname a `GITEA_HOST`-style variable names, given as a bare host or a URL. */
const hostOf = (v: string | undefined): string | undefined => {
  if (!v?.trim()) return undefined
  try { return new URL(/^[a-z+]+:\/\//i.test(v) ? v : `https://${v.trim()}`).hostname.toLowerCase() } catch { return undefined }
}

/** The token for a host: an environment token only for the host its companion variable names (`GITEA_TOKEN` with `GITEA_HOST`, `FORGEJO_TOKEN` with `FORGEJO_HOST`), then tea's login for that host. A token is never sent to a host it was not issued for. */
export function giteaToken(host: string, env: Record<string, string | undefined> = process.env, teaConfig = join(env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "tea", "config.yml")): string | undefined {
  for (const [token, named] of [[env.GITEA_TOKEN, env.GITEA_HOST], [env.FORGEJO_TOKEN, env.FORGEJO_HOST]] as const) {
    if (token && hostOf(named) === host) return token
  }
  try {
    const cfg = Bun.YAML.parse(readFileSync(teaConfig, "utf8")) as { logins?: { url?: string; token?: string }[] } | null
    for (const l of cfg?.logins ?? []) {
      try { if (l.token && new URL(l.url ?? "").hostname.toLowerCase() === host) return l.token } catch {}
    }
  } catch {}
  return undefined
}

export type Api = (path: string, init?: { method?: string; body?: unknown }) => Promise<any>

/** A client for one host. `fetcher` is injectable so tests never touch the network. */
export function giteaApi(host: string, token = giteaToken(host), fetcher: typeof fetch = fetch): Api {
  return async (path, init) => {
    const headers: Record<string, string> = { accept: "application/json" }
    if (token) headers.authorization = `token ${token}`
    if (init?.body !== undefined) headers["content-type"] = "application/json"
    const res = await fetcher(`https://${host}/api/v1${path}`, { method: init?.method ?? "GET", headers, ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}) })
    if (!res.ok) throw new Error(`gitea ${init?.method ?? "GET"} ${path.split("?")[0]}: ${res.status}${res.status === 401 || res.status === 404 ? token ? "" : " (no token for this host: set GITEA_TOKEN with GITEA_HOST, or log tea in)" : ""}`)
    return res.status === 204 ? null : res.json()
  }
}

/** Every page of a list endpoint, fifty at a time. */
export async function all(api: Api, path: string): Promise<any[]> {
  const out: any[] = []
  for (let page = 1; page < 100; page++) {
    const got = (await api(`${path}${path.includes("?") ? "&" : "?"}limit=50&page=${page}`)) as any[] | null
    if (!got?.length) break
    out.push(...got)
    if (got.length < 50) break
  }
  return out
}

/** Gitea's review states in GitHub's words, which the board and Watch already speak; a review request is not a review. */
export const reviewState = (s: string): string | undefined =>
  ({ APPROVED: "APPROVED", REQUEST_CHANGES: "CHANGES_REQUESTED", COMMENT: "COMMENTED", PENDING: "PENDING" } as Record<string, string>)[s]

/** Gitea keeps no review decision; this is the one GitHub would show: any live change request wins, then an approval. */
export function decisionOf(reviews: any[]): string {
  const last = new Map<string, string>()
  for (const r of reviews) {
    const st = reviewState(r.state)
    if (!st || st === "PENDING" || st === "COMMENTED" || r.dismissed || r.stale) continue
    last.set(r.user?.login ?? "", st)
  }
  const v = [...last.values()]
  return v.includes("CHANGES_REQUESTED") ? "CHANGES_REQUESTED" : v.includes("APPROVED") ? "APPROVED" : ""
}

/** A commit status in the `statusCheckRollup` shape: pending stays a status, anything else is a conclusion. */
export const checkOf = (s: any) => ({ name: s.context ?? "", workflowName: "", status: s.status === "pending" ? "PENDING" : "COMPLETED", conclusion: s.status === "pending" ? "" : String(s.status ?? "").toUpperCase(), targetUrl: s.target_url || undefined })

export const prState = (pr: any): "OPEN" | "CLOSED" | "MERGED" => (pr.merged ? "MERGED" : pr.state === "open" ? "OPEN" : "CLOSED")

/** The raw reads one gather makes, so the shaping below is pure and testable from fixtures. */
export type GiteaRaw = { pr: any; commits: any[]; files: any[]; reviews: any[]; reviewComments: Record<string, any[]>; issueComments: any[]; status: any; open: any[]; me?: string }

export async function readPR(api: Api, owner: string, repo: string, n: number): Promise<GiteaRaw> {
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  const pr = await api(`${base}/pulls/${n}`)
  const [commits, files, reviews, issueComments, open] = await Promise.all([
    all(api, `${base}/pulls/${n}/commits?files=false&verification=false`), all(api, `${base}/pulls/${n}/files`),
    all(api, `${base}/pulls/${n}/reviews`), api(`${base}/issues/${n}/comments`), all(api, `${base}/pulls?state=open`),
  ])
  const reviewComments: Record<string, any[]> = {}
  for (const r of reviews) if (r.comments_count) reviewComments[r.id] = (await api(`${base}/pulls/${n}/reviews/${r.id}/comments`)) ?? []
  let status: any = { statuses: [] }
  try { status = await api(`${base}/commits/${pr.head.sha}/status`) } catch {}
  let me: string | undefined
  try { me = (await api(`/user`)).login } catch {}
  return { pr, commits, files, reviews, reviewComments, issueComments: issueComments ?? [], status, open, me }
}

/** The PR in the shape `gh pr view --json` gives Gather, so everything after the forge read stays shared. */
export function viewOf(raw: GiteaRaw) {
  const { pr } = raw
  return {
    number: pr.number, title: pr.title ?? "", url: pr.html_url ?? "", author: { login: pr.user?.login ?? "" }, isDraft: !!pr.draft,
    baseRefName: pr.base?.ref ?? "", headRefName: pr.head?.ref ?? "", headRefOid: pr.head?.sha ?? "", body: pr.body ?? "", createdAt: pr.created_at ?? "",
    commits: raw.commits.map((c) => ({ oid: c.sha, messageHeadline: String(c.commit?.message ?? "").split("\n")[0], authors: [{ login: c.author?.login, name: c.commit?.author?.name }], committedDate: c.commit?.author?.date ?? c.created ?? "" })),
    files: raw.files.map((f) => ({ path: f.filename, additions: f.additions ?? 0, deletions: f.deletions ?? 0 })),
    statusCheckRollup: (raw.status?.statuses ?? []).map(checkOf),
    state: prState(pr), reviewDecision: decisionOf(raw.reviews),
    reviews: raw.reviews.filter((r) => reviewState(r.state) && r.state !== "PENDING").map((r) => ({ author: { login: r.user?.login ?? "" }, state: reviewState(r.state)!, submittedAt: r.submitted_at ?? "" })),
    updatedAt: pr.updated_at ?? "",
  }
}

/** Open PRs as stack members. A fork's branch can never be a base here, so its head is keyed apart: a fork PR from its own `main` must not look like the parent of every PR on `main`. */
export const stackPRsOf = (open: any[]): StackPR[] =>
  open.map((p) => {
    const fork = p.head?.repo_id && p.base?.repo_id && p.head.repo_id !== p.base.repo_id
    return { number: p.number, title: p.title ?? "", head: fork ? `fork ${p.head.repo_id}:${p.head?.ref ?? ""}` : p.head?.ref ?? "", base: p.base?.ref ?? "", draft: !!p.draft, url: p.html_url ?? "", author: p.user?.login ?? "" }
  })

/**
 * Comments, review summaries and line threads in the board's shape. Gitea does not group line comments into
 * threads, so a thread is every comment on one line of one side; a comment is on the new side when it has a
 * `position` and on the old side when only `original_position` is set. Outdated means written at another commit
 * than the head (an approximation: Gitea's own invalidation flag is not in the API).
 */
export function conversationOfGitea(raw: GiteaRaw, render: (md: string) => string): Conversation {
  const note = (c: any, at: string): ForgeNote => ({ author: c.user?.login ?? "ghost", at, html: c.body ? render(c.body) : "", ...(c.html_url ? { url: c.html_url } : {}) })
  const head = raw.pr.head?.sha ?? ""
  const threads = new Map<string, ForgeThread & { at: string }>()
  for (const r of raw.reviews) {
    for (const c of raw.reviewComments[r.id] ?? []) {
      const side = c.position ? "R" : "L", line = c.position || c.original_position
      if (!c.path || !line) continue
      const key = `${c.path}\u0000${side}\u0000${line}`
      const t = threads.get(key) ?? { path: c.path, line, side, resolved: false, outdated: false, pending: false, comments: [], at: c.created_at ?? "" }
      t.comments.push(note(c, c.created_at ?? ""))
      // a line is resolved only when every comment on it has a resolver
      t.resolved = (t.comments.length === 1 || t.resolved) && !!c.resolver
      t.outdated = t.outdated || (!!c.commit_id && !!head && c.commit_id !== head)
      t.pending = t.pending || r.state === "PENDING"
      threads.set(key, t)
    }
  }
  return {
    comments: raw.issueComments.map((c) => note(c, c.created_at ?? "")),
    reviews: raw.reviews.filter((r) => reviewState(r.state) && (r.state !== "PENDING" || r.body)).map((r) => ({ ...note(r, r.submitted_at ?? ""), state: reviewState(r.state)! })),
    threads: [...threads.values()].sort((a, b) => a.at.localeCompare(b.at)).map(({ at: _, comments, ...t }) => ({ ...t, comments: comments.sort((a, b) => a.at.localeCompare(b.at)) })),
    ...(raw.me ? { mine: raw.reviews.filter((r) => r.user?.login === raw.me && reviewState(r.state)).map((r): MyReview => ({ state: reviewState(r.state)!, url: r.html_url ?? "" })) } : {}),
  }
}

/** Watch's pulse, read from Gitea: the same fields as from GitHub, minus the viewed ticks Gitea's API does not expose. */
export async function giteaPulse(api: Api, owner: string, repo: string, n: number) {
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  const pr = await api(`${base}/pulls/${n}`), reviews = await all(api, `${base}/pulls/${n}/reviews`)
  let statuses: any[] = []
  try { statuses = (await api(`${base}/commits/${pr.head.sha}/status`))?.statuses ?? [] } catch {}
  let mine: string | undefined
  try { const me = (await api(`/user`)).login; mine = reviews.filter((r) => r.user?.login === me && reviewState(r.state)).map((r) => `${reviewState(r.state)} ${r.html_url ?? ""}`).sort().join(",") } catch {}
  return {
    ...(mine !== undefined ? { mine } : {}),
    state: prState(pr), decision: decisionOf(reviews), head: pr.head?.sha ?? "", updatedAt: pr.updated_at ?? "", draft: !!pr.draft,
    checks: statuses.map(checkOf).map((c) => `${c.name}:${c.conclusion || c.status}`).sort().join(","),
  }
}

export type GiteaThread = { path: string; line: number; startLine?: number; side: "RIGHT" | "LEFT"; body: string }

/** One line comment of a pending review. Gitea takes a single line; a range keeps its last line and says the range. */
export const reviewCommentOf = (t: GiteaThread) => ({
  path: t.path, body: t.startLine && t.startLine !== t.line ? `Lines ${t.startLine} to ${t.line}:\n\n${t.body}` : t.body,
  new_position: t.side === "RIGHT" ? t.line : 0, old_position: t.side === "LEFT" ? t.line : 0,
})

/**
 * Create the pending review: the comments only, at the gathered head, with no body and no verdict, so the review
 * stays the user's to finish on Gitea. Gitea folds new pending comments into the reviewer's current pending review.
 * Reads the review back and returns it with its comment count on the forge.
 */
export async function postPending(api: Api, owner: string, repo: string, n: number, headSha: string, threads: GiteaThread[]) {
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${n}`
  const review = await api(`${base}/reviews`, { method: "POST", body: { event: "PENDING", commit_id: headSha, body: "", comments: threads.map(reviewCommentOf) } })
  if (!review?.id) throw new Error("gitea returned no review")
  const back = await api(`${base}/reviews/${review.id}`), comments = (await api(`${base}/reviews/${review.id}/comments`)) ?? []
  return { id: review.id as number, state: reviewState(back?.state) ?? back?.state, url: back?.html_url ?? "", onForge: comments.length as number }
}
