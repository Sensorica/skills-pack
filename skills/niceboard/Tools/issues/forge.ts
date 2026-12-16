/**
 * issues/forge.ts: what the forge holds today for the things an issues source proposes to change, read at build
 * time so each row shows the current state beside the proposed one.
 *
 * One GraphQL call reads every issue or PR the source names and the repository's milestones; one
 * `gh project item-list` reads the board's items and their field values. A number GraphQL cannot resolve is
 * asked once more over REST, which follows a transfer, so an issue moved to another repository shows where it went.
 *
 * Cached beside the page as `<page>.forge.json`, as the PR board caches its gather: a build that cannot reach
 * GitHub, or one run with `--no-gh` (or `gh: off` in the source), shows the cache and says from when, and a build
 * with neither says the current state was not read. Never a state nobody read.
 */
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"

export type ForgeIssue = {
  number: number
  kind: "issue" | "pull"
  title: string
  body: string
  /** open, closed, or merged for a PR */
  state: string
  stateReason: string | null
  url: string
  /** owner/name where the issue lives now: another repository when it was transferred */
  repo: string
  labels: string[]
  assignees: string[]
  milestone: string | null
}
export type ForgeMilestone = { title: string; description: string; state: string }
/** One item on the project board: its field values keyed by the field's name in lower case, as `gh` names them. */
export type ForgeItem = { id: string; number: number | null; repo: string | null; type: string; fields: Record<string, string> }
export type ForgeRead = { at: string; issues: Record<string, ForgeIssue | null>; milestones: ForgeMilestone[] | null; project: ForgeItem[] | null }
export type ForgeState = ForgeRead & {
  mode: "live" | "cache" | "none"; why?: string
  /** the same read for each other repository the source names, keyed by the repository in lower case (its own issues, its own milestones) */
  others?: Record<string, ForgeState>
}
/** Reads the forge; null when `gh` cannot answer at all. Injectable, so a test never reaches GitHub. */
export type ForgeReader = (repo: string, numbers: number[], board: number | null) => ForgeRead | null

const gh = (args: string[]) => spawnSync("gh", args, { encoding: "utf8", timeout: 60_000, maxBuffer: 64 * 1024 * 1024 })

const ISSUE_FIELDS = "number title body state stateReason url repository { nameWithOwner } labels(first: 50) { nodes { name } } assignees(first: 20) { nodes { login } } milestone { title }"
const PULL_FIELDS = "number title body state url repository { nameWithOwner } labels(first: 50) { nodes { name } } assignees(first: 20) { nodes { login } } milestone { title }"

function issueOf(n: any, kind: "issue" | "pull"): ForgeIssue {
  return {
    number: n.number, kind, title: n.title ?? "", body: n.body ?? "", state: String(n.state ?? "").toLowerCase(), stateReason: n.stateReason ? String(n.stateReason).toLowerCase().replace(/_/g, " ") : null,
    url: n.url ?? n.html_url ?? "", repo: n.repository?.nameWithOwner ?? "",
    labels: (n.labels?.nodes ?? n.labels ?? []).map((l: any) => l.name), assignees: (n.assignees?.nodes ?? n.assignees ?? []).map((a: any) => a.login),
    milestone: n.milestone?.title ?? null,
  }
}

/** The default reader: `gh api graphql`, then REST for the numbers GraphQL could not resolve, then the board. */
export const ghForge: ForgeReader = (repo, numbers, board) => {
  const [owner, name] = repo.split("/") as [string, string]
  const aliases = numbers.map((n) => `i${n}: issueOrPullRequest(number: ${n}) { __typename ... on Issue { ${ISSUE_FIELDS} } ... on PullRequest { ${PULL_FIELDS} } }`).join(" ")
  const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { milestones(first: 100, states: [OPEN, CLOSED]) { nodes { title description state } } ${aliases} } }`
  const r = gh(["api", "graphql", "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`])
  let data: any
  // a number that resolves to nothing makes gh exit 1, with the rest of the answer still on stdout
  try { data = JSON.parse(r.stdout).data?.repository } catch { return null }
  if (!data) return null
  const issues: Record<string, ForgeIssue | null> = {}
  for (const n of numbers) {
    const v = data[`i${n}`]
    if (v) { issues[n] = issueOf(v, v.__typename === "PullRequest" ? "pull" : "issue"); continue }
    // a transferred issue: REST answers with the issue where it lives now
    const rest = gh(["api", `repos/${repo}/issues/${n}`])
    try {
      const j = JSON.parse(rest.stdout)
      const moved = /github\.com\/([^/]+\/[^/]+)\/issues\/\d+$/.exec(j.html_url ?? "")
      issues[n] = rest.status === 0 && j.number ? { ...issueOf(j, j.pull_request ? "pull" : "issue"), state: String(j.state ?? "").toLowerCase(), repo: moved?.[1] ?? repo } : null
    } catch { issues[n] = null }
  }
  let project: ForgeItem[] | null = null
  if (board) {
    const p = gh(["project", "item-list", String(board), "--owner", owner, "--format", "json", "--limit", "2000"])
    try {
      project = (JSON.parse(p.stdout).items as any[]).map((it) => {
        const fields: Record<string, string> = {}
        for (const [k, v] of Object.entries(it)) if (!["id", "content", "title", "repository", "labels", "assignees", "milestone"].includes(k) && (typeof v === "string" || typeof v === "number")) fields[k.toLowerCase()] = String(v)
        return { id: it.id, number: it.content?.number ?? null, repo: it.content?.repository ?? null, type: it.content?.type ?? "", fields }
      })
    } catch { project = null }
  }
  return { at: new Date().toISOString(), issues, milestones: (data.milestones?.nodes ?? []).map((m: any) => ({ title: m.title, description: m.description ?? "", state: String(m.state).toLowerCase() })), project }
}

/**
 * The state a page shows: read live and cached when it may ask GitHub and GitHub answers, else the cache with the
 * reason, else nothing with the reason.
 */
/** How long a milestones-only read stays good for a rebuild. */
export const MILESTONES_TTL_MS = 60_000

export function forgeState(o: { repo: string; numbers: number[]; board: number | null; milestones?: boolean; cacheFile: string; live: boolean; offlineWhy?: string; reader?: ForgeReader }): ForgeState {
  let cache: (ForgeRead & { repo?: string }) | null = null
  if (existsSync(o.cacheFile)) try { const c = JSON.parse(readFileSync(o.cacheFile, "utf8")); if (c.repo === o.repo) cache = c } catch { cache = null }
  const fromCache = (why: string): ForgeState => cache
    ? { mode: "cache", why, at: cache.at, issues: Object.fromEntries(o.numbers.map((n) => [n, cache!.issues?.[n] ?? null])), milestones: cache.milestones ?? null, project: cache.project ?? null }
    : { mode: "none", why, at: "", issues: {}, milestones: null, project: null }
  if (!o.live) return fromCache(o.offlineWhy ?? "built offline")
  // A source that changes nothing that exists reads only the milestones its lists need; a board rebuilt on every ledger
  // append would call gh each time, so a cache under a minute old stands in for the read (like session/covenant.ts).
  // a source that changes a milestone compares against today's, so it reads every build too
  if (!o.numbers.length && o.board === null && !o.milestones && cache?.at && Date.now() - Date.parse(cache.at) < MILESTONES_TTL_MS) return fromCache("read less than a minute ago")
  // a test never reaches GitHub through the default reader: it passes its own, or builds offline
  if (!o.reader && process.env.NODE_ENV === "test") return fromCache("under test")
  const read = (o.reader ?? ghForge)(o.repo, o.numbers, o.board)
  if (!read) return fromCache("gh could not answer")
  writeFileSync(o.cacheFile, JSON.stringify({ repo: o.repo, ...read }, null, 2) + "\n")
  return { mode: "live", ...read }
}

/** The key of a repository in `ForgeState.others`. */
export const repoKey = (repo: string) => repo.toLowerCase()

/** The cache file of another repository's read, beside the page's own: `<page>.forge.<owner>__<name>.json`. */
export const otherCacheFile = (cacheFile: string, repo: string) => cacheFile.replace(/\.json$/, `.${repo.replace("/", "__")}.json`)

/**
 * The state a page shows when it names several repositories: the page's own repository read as `forgeState` reads it
 * (its project board, its numbers), then each other repository on its own, with its own issue numbers and its own
 * milestones, so a number is never looked up in the wrong repository. `others` maps each other repository to the
 * issue numbers the source changes there (an empty list still reads its milestones).
 */
export function forgeStates(o: Parameters<typeof forgeState>[0] & { others?: Record<string, number[]> }): ForgeState {
  const home = forgeState(o)
  const entries = Object.entries(o.others ?? {}).filter(([r]) => repoKey(r) !== repoKey(o.repo))
  if (!entries.length) return home
  const others: Record<string, ForgeState> = {}
  for (const [repo, numbers] of entries) others[repoKey(repo)] = forgeState({ ...o, repo, numbers, board: null, milestones: false, cacheFile: otherCacheFile(o.cacheFile, repo) })
  return { ...home, others }
}
