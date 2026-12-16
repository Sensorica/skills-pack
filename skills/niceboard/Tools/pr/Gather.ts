#!/usr/bin/env bun
/**
 * pr/Gather.ts: everything a PR Niceboard needs about one pull request, read from the forge and
 * from local git, written as one JSON beside the board source. The board is compiled from that
 * file, so a rebuild never calls the forge again and the page stays offline.
 *
 *   bun Gather.ts <number|url> [--repo <dir>] [--out <dir>] [--no-code]
 *       [--no-index]: skip the SCIP index (Tools/Scip.ts) that gives the board go-to-definition
 *       writes <out>/pr<N>.pr.json (default out: <repo>/.local/forge/pr<N>, one folder per PR), and, unless --no-code, a
 *       detached worktree of the head sha at <out>/pr<N>.code that the live server serves read-only,
 *       so every file of the repo at that commit opens from the board (call 7 of 12 October), and
 *       <out>/pr<N>.hl/, every text file of that tree highlighted by Pygments, so it opens coloured
 *       (with --no-code, a previous hl of the same head is kept, so whole files stay coloured)
 *   bun Gather.ts --branch <name> --base <ref> [--repo <dir>] [--out <dir>] [--no-code] [--no-index]
 *       a branch with no forge PR, from local git alone: writes <out>/<slug>.pr.json (default out:
 *       <repo>/.local/forge/<slug>, the slug being the branch name made safe for a path), nothing fetched or posted
 *   bun Gather.ts clean <number> [--repo <dir>] [--out <dir>]
 *       removes that worktree once the review is closed
 *   `--chantier` <slug> on either gather: the Orient `chantier` the board belongs to (`../chantier.ts`, Orient's rule),
 *       written into the .pr.json; a later gather without the flag keeps the one already there
 *
 * Read-only on the forge: `gh pr view` (or Gitea's REST API, pr/Gitea.ts) and `git fetch` of the PR head, nothing
 * posted. GitHub only.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { viewedOf } from "./Forge.ts"
import { ChantierError, checkChantier, chantierProblem } from "../chantier.ts"
import { conversationOfGitea, giteaApi, readPR, remoteOfRepo, stackPRsOf, viewOf, type Api } from "./Gitea.ts"
import { highlightLines, highlightLinesAsync } from "../shared/highlight.ts"
import { indexRepo, type Xref } from "../Scip.ts"
import { render } from "../render/RenderMarkdown.ts"

/** Everything a PR brings (its body, its docs, its comments) is outside content: no mermaid run on it. */
const UNTRUSTED = { mermaid: false } as const

/** One row of a side-by-side diff: kind, then the old and new line numbers (0 = no line on that side). */
export type Row = [kind: "c" | "a" | "d" | "m", oldNo: number, newNo: number]
export type PRFile = {
  path: string
  /** their "Viewed" tick on GitHub at gather time */
  viewed?: boolean
  oldPath?: string
  status: "added" | "modified" | "deleted" | "renamed"
  additions: number
  deletions: number
  binary?: boolean
  /** highlighted lines of each side, null when the side does not exist */
  old: string[] | null
  new: string[] | null
  rows: Row[]
  /** a markdown file's rendered page, each side, for the preview */
  preview?: { old: string | null; new: string | null }
}
export type PRCheck = { name: string; workflow: string; status: string; conclusion: string; url?: string }
export type PRCommit = { sha: string; headline: string; author: string; date: string }
/** One PR of a stack: the open PRs whose base and head branches chain into this one's. */
export type StackPR = { number: number; title: string; head: string; base: string; draft: boolean; url: string; author: string }
/** The stack this PR sits in, bottom first; `at` is this PR's index. Absent when the PR stands alone. */
export type Stack = { prs: StackPR[]; at: number; root: string }
/** The conversation on the forge, bodies rendered to safe HTML at gather time (raw HTML in them is escaped). */
export type ForgeNote = { author: string; at: string; html: string; url?: string }
export type ForgeReview = ForgeNote & { state: string }
/** A line thread: anchored like a board comment (side L or R), with GitHub's resolved and outdated flags; pending is a review not yet submitted. */
export type ForgeThread = { id?: string; path: string; line: number; side: "L" | "R"; resolved: boolean; outdated: boolean; pending: boolean; comments: ForgeNote[] }
/** The viewer's own reviews on the PR, the pending one included (GitHub shows a pending review to its author only). */
export type MyReview = { state: string; url: string }
export type Conversation = { comments: ForgeNote[]; reviews: ForgeReview[]; threads: ForgeThread[]; mine?: MyReview[] }

const CONVERSATION = `query($o:String!,$r:String!,$n:Int!){ viewer{ login } repository(owner:$o,name:$r){ pullRequest(number:$n){
  comments(first:100){ nodes{ author{login} body createdAt url } }
  reviews(first:100){ nodes{ author{login} state body submittedAt url } }
  mine: reviews(last:20){ nodes{ author{login} state url } }
  reviewThreads(first:100){ nodes{ id isResolved isOutdated path line originalLine diffSide
    comments(first:50){ nodes{ author{login} body createdAt url pullRequestReview{ state } } } } } } } }`

/** Comments, review summaries and line threads of a PR, in the board's shape. */
export function conversationOf(raw: any): Conversation {
  const pr = raw?.data?.repository?.pullRequest ?? {}
  const me = raw?.data?.viewer?.login
  const note = (n: any, at: string): ForgeNote => ({ author: n.author?.login ?? "ghost", at, html: n.body ? render(n.body, UNTRUSTED) : "", ...(n.url ? { url: n.url } : {}) })
  return {
    comments: (pr.comments?.nodes ?? []).map((n: any) => note(n, n.createdAt)),
    reviews: (pr.reviews?.nodes ?? []).filter((n: any) => n.state !== "PENDING" || n.body).map((n: any) => ({ ...note(n, n.submittedAt ?? ""), state: n.state })),
    threads: (pr.reviewThreads?.nodes ?? []).filter((t: any) => t.line ?? t.originalLine).map((t: any) => ({
      ...(t.id ? { id: t.id } : {}), path: t.path, line: t.line ?? t.originalLine, side: t.diffSide === "LEFT" ? "L" : "R", resolved: !!t.isResolved, outdated: !!t.isOutdated,
      // a reply still pending in a review makes the thread pending, wherever it sits in the thread
      pending: (t.comments?.nodes ?? []).some((n: any) => n?.pullRequestReview?.state === "PENDING"),
      comments: (t.comments?.nodes ?? []).map((n: any) => note(n, n.createdAt)),
    })),
    ...(me ? { mine: (pr.mine?.nodes ?? []).filter((r: any) => r.author?.login === me).map((r: any) => ({ state: r.state, url: r.url })) } : {}),
  }
}

/**
 * The board's data file, written. A gather knows nothing of the board's `chantier`, so the one the previous file held
 * (set by `--chantier`) is carried over: re-gathering a PR never drops it.
 */
export function writeData(json: string, data: PRData): void {
  if (data.chantier === undefined && existsSync(json)) {
    try { const was = JSON.parse(readFileSync(json, "utf8")); if (typeof was?.chantier === "string" && !chantierProblem(was.chantier)) data.chantier = was.chantier } catch {}
  }
  writeFileSync(json, JSON.stringify(data))
}

/** `--chantier <slug>` on a gathered board: checked by Orient's rule, then written into its data file. */
export function setDataChantier(json: string, slug: string): void {
  const data = JSON.parse(readFileSync(json, "utf8")) as PRData
  data.chantier = checkChantier(slug, "--chantier")
  writeFileSync(json, JSON.stringify(data))
}

/** A submitted review: who, the verdict, when. Pending reviews are not listed (GitHub shows them to their author only). */
export type PRReview = { author: string; state: string; at: string }
export type PRData = {
  /** the Orient `chantier` the board belongs to (`--chantier <slug>` on this command, `../chantier.ts`); a re-gather keeps it */
  chantier?: string
  /** "local": gathered from git alone (`--branch`), for a branch with no forge PR; nothing is read from or posted to a forge.
   * "none": a repo at a sha with no pull request, the IDE alone (pr/Ide.ts, #231) */
  forge: "github" | "gitea" | "local" | "none"
  /** the Gitea or Forgejo host, for Watch and Publish; absent on GitHub */
  host?: string
  repo: string
  /** the PR's number on its forge; absent on a local board, which the slug names instead */
  number?: number
  /** a local board's name, from its branch: its folder and files are `<slug>.*` where a PR's are `pr<N>.*` */
  slug?: string
  title: string
  url: string
  author: string
  draft: boolean
  base: string
  head: string
  baseSha: string
  headSha: string
  body: string
  createdAt: string
  commits: PRCommit[]
  checks: PRCheck[]
  files: PRFile[]
  tree: string[]
  stack?: Stack
  /** where the PR stands on the forge: open, closed or merged, the review decision, and every submitted review */
  state?: "OPEN" | "CLOSED" | "MERGED"
  decision?: string
  reviews?: PRReview[]
  updatedAt?: string
  conversation?: Conversation
  /** the folder beside the JSON holding every text file of the tree, highlighted, as `<path>.json`; absent with --no-code */
  hl?: string
  /** definitions and references at the head sha, from the SCIP index (Tools/Scip.ts); absent with --no-code or --no-index */
  xref?: Xref
  /** the folder of per-file indexes for files outside the diff, `pr<N>.xref`, loaded by the Repo tab; absent when not indexed */
  xr?: string
  gatheredAt: string
}

/** The file names of one board's gathered data: `pr<N>` for a pull request, a plain name (`ide`) for a repo at a sha. */
export const stemOf = (n: number | string) => (typeof n === "number" ? `pr${n}` : n)

export const isMarkdown = (p: string) => /\.(md|markdown|mdx)$/i.test(p)

/** What names a board's files: `pr<N>` for a forge PR, the slug for a local branch. A number is a PR number. */
export const boardId = (d: { number?: number; slug?: string } | number | string): string =>
  typeof d === "number" ? `pr${d}` : typeof d === "string" ? d : d.slug || `pr${d.number}`

/** A branch name as a file and folder name: `feat/comments-x` becomes `feat-comments-x`. */
export function slugOf(branch: string): string {
  // no dots: Live reads a dotted name as a board's own matter (pr320.code), so release/1.2 would be no board at all
  const s = branch.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "")
  // a name with no ASCII word character would leave the board's files at the forge root, hidden
  if (!s) return `branch-${Buffer.from(branch).toString("hex").slice(0, 16)}`
  // pr<N> is a forge PR's folder and queues the queue pages': a local board never takes them
  return /^pr\d+$|^queues$/.test(s) ? `branch-${s}` : s
}

/** Files never coloured: images, fonts, archives. Anything else holding a NUL byte is skipped too. */
const BINARY = /\.(png|jpe?g|gif|webp|ico|bmp|avif|woff2?|ttf|otf|eot|pdf|zip|gz|tgz|wasm|dna|happ|webhapp|mp3|mp4|ogg|wav)$/i

/**
 * Every text file of the tree at `sha`, highlighted by Pygments into `<dir>/<path>.json` (an array of
 * HTML lines), so a file outside the diff opens coloured when the board is served live. Eight
 * pygmentize processes at a time; a file that fails is written plain rather than left out.
 */
export async function highlightTree(repoDir: string, sha: string, tree: string[], dir: string): Promise<number> {
  rmSync(dir, { recursive: true, force: true })
  const todo = tree.filter((p) => !BINARY.test(p))
  let next = 0, done = 0
  const worker = async () => {
    while (next < todo.length) {
      const p = todo[next++]!
      const r = Bun.spawnSync(["git", "show", `${sha}:${p}`], { cwd: repoDir, stdout: "pipe", stderr: "pipe" })
      if (r.exitCode !== 0) continue
      const bytes = r.stdout
      if (bytes.includes(0)) continue
      const out = join(dir, `${p}.json`), text = new TextDecoder().decode(bytes)
      mkdirSync(dirname(out), { recursive: true })
      writeFileSync(out, JSON.stringify(await highlightLinesAsync(text, p)))
      if (isMarkdown(p)) writeFileSync(join(dir, `${p}.preview.html`), render(text, UNTRUSTED)) // writeboard-ok: a rendered markdown fragment for the diff viewer, not a board page
      done++
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  return done
}

export function sh(cmd: string[], cwd: string, input?: string): string {
  const r = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe", ...(input ? { stdin: new TextEncoder().encode(input) } : {}) })
  // the reason is the last line git prints (a fetch opens with "From <remote>"), so that line is the one kept
  if (r.exitCode !== 0) throw new Error(`${cmd.slice(0, 3).join(" ")}: ${r.stderr.toString().trim().split("\n").filter((l) => l.trim()).at(-1) ?? ""}`)
  return r.stdout.toString()
}

/**
 * The stack around one PR, from the repo's open PRs: down through the PR whose head is this one's base, up
 * through the PRs based on this one's head, so a hand-wired chain and a native `gh stack` read the same.
 * A fork (two PRs on one head) keeps the first and lists the rest after it.
 */
export function stackOf(open: StackPR[], number: number): Stack | undefined {
  const me = open.find((p) => p.number === number)
  if (!me) return undefined
  const below: StackPR[] = []
  let cur = me
  for (let guard = 0; guard < 50; guard++) {
    const parent = open.find((p) => p.head === cur.base && p.number !== cur.number)
    if (!parent || below.includes(parent)) break
    below.unshift(parent); cur = parent
  }
  const above: StackPR[] = []
  let tops = [me]
  for (let guard = 0; guard < 50 && tops.length; guard++) {
    const kids = open.filter((p) => tops.some((t) => p.base === t.head) && !above.includes(p) && p !== me)
    above.push(...kids); tops = kids
  }
  if (!below.length && !above.length) return undefined
  const prs = [...below, me, ...above]
  return { prs, at: below.length, root: prs[0]!.base }
}

/**
 * The rows of a full-context unified diff (`git diff -U<huge>`), with each run of deleted lines
 * paired against the run of added lines that follows it, so a changed line sits beside its new form.
 */
export function diffRows(unified: string): Row[] {
  const rows: Row[] = []
  let o = 0, n = 0
  let dels: number[] = [], adds: number[] = [], inHunk = false
  const flush = () => {
    const k = Math.max(dels.length, adds.length)
    for (let i = 0; i < k; i++) {
      const d = dels[i] ?? 0, a = adds[i] ?? 0
      rows.push([d && a ? "m" : d ? "d" : "a", d, a])
    }
    dels = []; adds = []
  }
  for (const line of unified.split("\n")) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (h) { flush(); o = +h[1]! - 1; n = +h[2]! - 1; inHunk = true; continue }
    // the file header (diff, index, ---, +++) comes before the first hunk; inside one, "---" is a deleted "--" line
    if (!inHunk) continue
    if (line.startsWith("-")) dels.push(++o)
    else if (line.startsWith("+")) adds.push(++n)
    else if (line.startsWith(" ")) { flush(); rows.push(["c", ++o, ++n]) }
  }
  flush()
  return rows
}

/** Rows for a file whose diff git could not give in full context (binary, or one side only): every line on its side. */
const oneSide = (count: number, side: "a" | "d"): Row[] => Array.from({ length: count }, (_, i) => (side === "a" ? ["a", 0, i + 1] : ["d", i + 1, 0]) as Row)

/**
 * The board's cross-reference for one head sha, cached in `<out>/pr<N>.xref.json`: Watch regathers on every CI or
 * review change, and rust-analyzer costs about a minute and gigabytes per run, so a head is indexed once. Without
 * a code worktree only the cache can answer.
 */
export function xrefFor(outDir: string, number: number | string, headSha: string, codeDir: string | undefined, files: string[], indexer: typeof indexRepo = indexRepo): Xref | undefined {
  const cache = join(outDir, `${boardId(number)}.xref.json`)
  let stale: Xref | undefined
  try {
    const c = JSON.parse(readFileSync(cache, "utf8")) as { head: string; v?: number; xref: Xref }
    // a cache from before hover and the symbol table (v 2) lacks both: reindexed when a worktree can, served otherwise
    if (c.head === headSha) { if (c.v === XREF_CACHE_V) return c.xref; stale = c.xref }
  } catch {}
  if (!codeDir) return stale
  const { rest, symbols, ...xref } = indexer(codeDir, { files, rest: true, symbols: true })
  if (!xref.tools.length && !xref.notes.length) xref.notes.push("no SCIP indexer covers this repository's languages")
  writeRest(outDir, number, headSha, rest ?? {}, symbols ?? [])
  writeFileSync(cache, JSON.stringify({ head: headSha, v: XREF_CACHE_V, xref }))
  return xref
}
/** Bumped when the cached cross-reference gains fields a board reads, so an older cache is rebuilt rather than trusted */
export const XREF_CACHE_V = 2

/**
 * Every file outside the diff gets its own `<out>/pr<N>.xref/<path>.json`, which the board's Repo tab loads when it
 * opens that file, so the page carries only the changed files. The repo's symbol table goes in `.symbols`, loaded by
 * the symbol search on first use (no `.json` suffix, so no file of the repo can land on it). `.head` is written
 * last: a folder without it, or for another head, is never used.
 */
function writeRest(outDir: string, number: number | string, headSha: string, rest: NonNullable<Xref["rest"]>, symbols: NonNullable<Xref["symbols"]> = []) {
  const dir = join(outDir, `${boardId(number)}.xref`)
  rmSync(dir, { recursive: true, force: true })
  for (const [path, x] of Object.entries(rest)) {
    const file = join(dir, `${path}.json`)
    if (!file.startsWith(dir + "/")) continue
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(x))
  }
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, ".symbols"), JSON.stringify(symbols))
  writeFileSync(join(dir, ".head"), headSha)
}

/** The per-file index folder for this head, when a gather of the same head wrote it completely. */
export function restDir(outDir: string, number: number | string, headSha: string): string | undefined {
  const dir = `${boardId(number)}.xref`
  try { if (readFileSync(join(outDir, dir, ".head"), "utf8").trim() === headSha) return dir } catch {}
  return undefined
}

/** The `hl` folder the previous gather of this PR wrote, when it was for the same head and is still on disk. */
export function keptHl(outDir: string, number: number | string, headSha: string): string | undefined {
  try {
    const old = JSON.parse(readFileSync(join(outDir, `${boardId(number)}.pr.json`), "utf8")) as Partial<PRData>
    if (old.headSha === headSha && old.hl && existsSync(join(outDir, old.hl))) return old.hl
  } catch {}
  return undefined
}

/**
 * Every file changed between two commits, in the board's shape: both sides highlighted, the rows of the
 * diff, and a rendered preview for markdown. The one diff path of the board, whether the PR came from a
 * forge or from a local branch. `stats` gives the additions and deletions when the forge reported them;
 * without it they are counted from git.
 */
export function filesOf(repoDir: string, baseSha: string, headSha: string, stats?: { path: string; additions: number; deletions: number }[]): PRFile[] {
  const show = (sha: string, p: string) => { try { return sh(["git", "show", `${sha}:${p}`], repoDir) } catch { return null } }
  const status = sh(["git", "diff", "--name-status", "-M", baseSha, headSha], repoDir).trim().split("\n").filter(Boolean)
  return status.map((l) => {
    const [st, a, b] = l.split("\t") as [string, string, string?]
    const path = b ?? a, oldPath = b ? a : undefined
    const kind = st.startsWith("A") ? "added" : st.startsWith("D") ? "deleted" : st.startsWith("R") ? "renamed" : "modified"
    const stat = stats?.find((f) => f.path === path)
    const numstat = sh(["git", "diff", "--numstat", "-M", baseSha, headSha, "--", ...(oldPath ? [oldPath, path] : [path])], repoDir).trim()
    const binary = numstat.startsWith("-\t-")
    const oldText = kind === "added" || binary ? null : show(baseSha, oldPath ?? path)
    const newText = kind === "deleted" || binary ? null : show(headSha, path)
    let rows: Row[] = []
    if (!binary) {
      if (oldText === null && newText !== null) rows = oneSide(newText.split("\n").length - (newText.endsWith("\n") ? 1 : 0), "a")
      else if (newText === null && oldText !== null) rows = oneSide(oldText.split("\n").length - (oldText.endsWith("\n") ? 1 : 0), "d")
      else rows = diffRows(sh(["git", "diff", "--no-color", "-U1000000", "-M", baseSha, headSha, "--", ...(oldPath ? [oldPath, path] : [path])], repoDir))
    }
    return {
      path, ...(oldPath ? { oldPath } : {}), status: kind,
      additions: stat?.additions ?? (binary ? 0 : Number(numstat.split("\t")[0]) || 0), deletions: stat?.deletions ?? (binary ? 0 : Number(numstat.split("\t")[1]) || 0), ...(binary ? { binary } : {}),
      old: oldText === null ? null : highlightLines(oldText, oldPath ?? path),
      new: newText === null ? null : highlightLines(newText, path),
      rows,
      ...(isMarkdown(path) ? { preview: { old: oldText === null ? null : render(oldText, UNTRUSTED), new: newText === null ? null : render(newText, UNTRUSTED) } } : {}),
    }
  })
}

/**
 * A repository at one commit, with no pull request: the IDE alone (#231). The same files a PR gather writes, under
 * `<out>/ide.*`: the tree, every text file highlighted (`ide.hl`), a detached worktree the live server serves
 * (`ide.code`), and the SCIP index (`ide.xref.json`, `ide.xref/`). Nothing is read from a forge.
 */
export async function gatherSha(rev: string, repoDir: string, outDir: string, code = true, index = true): Promise<{ data: PRData; json: string; codeDir?: string; highlighted?: number }> {
  const headSha = sh(["git", "rev-parse", "--verify", `${rev}^{commit}`], repoDir).trim()
  const root = sh(["git", "rev-parse", "--show-toplevel"], repoDir).trim()
  const name = root.split("/").pop()!
  const data: PRData = {
    forge: "none", repo: name, number: 0, title: `${name} @ ${headSha.slice(0, 10)}`, url: "", author: "", draft: false,
    base: "", head: rev === headSha ? headSha.slice(0, 10) : rev, baseSha: headSha, headSha, body: "", createdAt: "",
    commits: [], checks: [], files: [],
    tree: sh(["git", "ls-tree", "-r", "--name-only", headSha], root).trim().split("\n").filter(Boolean),
    gatheredAt: new Date().toISOString(),
  }
  mkdirSync(outDir, { recursive: true })
  let highlighted: number | undefined
  if (code) {
    data.hl = "ide.hl"
    highlighted = await highlightTree(root, headSha, data.tree, join(outDir, data.hl))
  } else if (existsSync(join(outDir, "ide.hl"))) data.hl = "ide.hl"
  let codeDir: string | undefined
  if (code) {
    codeDir = join(outDir, "ide.code")
    if (existsSync(codeDir)) sh(["git", "-C", codeDir, "checkout", "-q", "--detach", headSha], root)
    else sh(["git", "worktree", "add", "-q", "--detach", codeDir, headSha], root)
  }
  if (index) {
    const xref = xrefFor(outDir, "ide", headSha, codeDir, [])
    if (xref) data.xref = xref
    const xr = restDir(outDir, "ide", headSha)
    if (xr) data.xr = xr
  }
  const json = join(outDir, "ide.pr.json")
  writeData(json, data)
  return { data, json, codeDir, highlighted }
}

/** The forge calls gather makes, one set per run, chosen per repository from its remote; injectable so a test gathers without the network. */
export type ForgeDeps = { gh: (args: string[], cwd: string) => string; gitea: (host: string) => Api; viewed: (repo: string, n: number) => Record<string, boolean> }
export const forgeDeps: ForgeDeps = { gh: (args, cwd) => sh(["gh", ...args], cwd), gitea: (host) => giteaApi(host), viewed: viewedOf }

export async function gather(ref: string, repoDir: string, outDir: string, code = true, index = true, deps: ForgeDeps = forgeDeps): Promise<{ data: PRData; json: string; codeDir?: string; highlighted?: number }> {
  const num = /(\d+)\/?$/.exec(ref)?.[1] ?? ref
  // a Gitea or Forgejo remote is read through its REST API into the same shapes gh gives
  const remote = remoteOfRepo(repoDir), gitea = remote?.forge === "gitea" ? remote : undefined
  const raw = gitea ? await readPR(deps.gitea(gitea.host), gitea.owner, gitea.repo, Number(num)) : undefined
  const v = raw ? viewOf(raw) : JSON.parse(deps.gh(["pr", "view", num, "--json", "number,title,url,author,isDraft,baseRefName,headRefName,headRefOid,body,createdAt,commits,files,statusCheckRollup,state,reviewDecision,reviews,updatedAt"], repoDir))
  const nameWithOwner = gitea ? `${gitea.owner}/${gitea.repo}` : JSON.parse(deps.gh(["repo", "view", "--json", "nameWithOwner"], repoDir)).nameWithOwner as string
  // `+`: refs/pr/N is Gather's own copy of the head, so a rebased or force-pushed PR replaces it
  // no `-q`: a quiet fetch prints no reason when it is refused, and sh reports git's last line on failure
  sh(["git", "fetch", "origin", `+pull/${v.number}/head:refs/pr/${v.number}`], repoDir)
  sh(["git", "fetch", "origin", v.baseRefName], repoDir)
  const headSha: string = v.headRefOid
  const baseSha = sh(["git", "merge-base", `origin/${v.baseRefName}`, headSha], repoDir).trim()
  const files = filesOf(repoDir, baseSha, headSha, v.files as { path: string; additions: number; deletions: number }[])
  // their viewed ticks on GitHub, so the board opens where they left off there
  let viewed: Record<string, boolean> = {}
  if (!gitea) try { viewed = deps.viewed(nameWithOwner, v.number) } catch {}
  for (const f of files) if (f.path in viewed) f.viewed = viewed[f.path]
  const data: PRData = {
    forge: gitea ? "gitea" : "github",
    ...(gitea ? { host: gitea.host } : {}),
    repo: nameWithOwner,
    number: v.number,
    title: v.title,
    url: v.url,
    author: v.author?.login ?? "",
    draft: !!v.isDraft,
    base: v.baseRefName,
    head: v.headRefName,
    baseSha,
    headSha,
    body: v.body ?? "",
    createdAt: v.createdAt,
    commits: (v.commits ?? []).map((c: { oid: string; messageHeadline: string; authors?: { login?: string; name?: string }[]; committedDate: string }) => ({ sha: c.oid, headline: c.messageHeadline, author: c.authors?.[0]?.login || c.authors?.[0]?.name || "", date: c.committedDate })),
    checks: (v.statusCheckRollup ?? []).map((c: { name?: string; context?: string; workflowName?: string; status?: string; state?: string; conclusion?: string; detailsUrl?: string; targetUrl?: string }) => ({ name: c.name ?? c.context ?? "", workflow: c.workflowName ?? "", status: c.status ?? c.state ?? "", conclusion: c.conclusion ?? c.state ?? "", url: c.detailsUrl ?? c.targetUrl })),
    files,
    tree: sh(["git", "ls-tree", "-r", "--name-only", headSha], repoDir).trim().split("\n").filter(Boolean),
    stack: stackOf(raw ? stackPRsOf(raw.open) : JSON.parse(deps.gh(["pr", "list", "--state", "open", "--limit", "200", "--json", "number,title,headRefName,baseRefName,isDraft,url,author"], repoDir)).map((p: { number: number; title: string; headRefName: string; baseRefName: string; isDraft: boolean; url: string; author?: { login?: string } }) => ({ number: p.number, title: p.title, head: p.headRefName, base: p.baseRefName, draft: p.isDraft, url: p.url, author: p.author?.login ?? "" })), v.number),
    state: v.state,
    ...(v.reviewDecision ? { decision: v.reviewDecision } : {}),
    reviews: (v.reviews ?? []).filter((r: { state: string }) => r.state !== "PENDING").map((r: { author?: { login?: string }; state: string; submittedAt: string }) => ({ author: r.author?.login ?? "", state: r.state, at: r.submittedAt })),
    updatedAt: v.updatedAt,
    conversation: raw ? conversationOfGitea(raw, (md) => render(md, UNTRUSTED)) : conversationOf(JSON.parse(deps.gh(["api", "graphql", "-f", `query=${CONVERSATION}`, "-f", `o=${nameWithOwner.split("/")[0]}`, "-f", `r=${nameWithOwner.split("/")[1]}`, "-F", `n=${v.number}`], repoDir))),
    gatheredAt: new Date().toISOString(),
  }
  return finishGather(data, repoDir, outDir, code, index)
}


/**
 * A board for a branch that has no forge PR, read from local git alone (Implementation board, slice 1):
 * the commits `base..head`, the changed files, the tree at the head, and the same highlighted tree, head
 * worktree and index a forge PR gets. Nothing is fetched and nothing is posted; `deps` is accepted only
 * so a test can hand it a forge that throws and prove it is never called.
 */
export async function gatherLocal(branch: string, base: string, repoDir: string, outDir: string, code = true, index = true, _deps: ForgeDeps = forgeDeps): Promise<{ data: PRData; json: string; codeDir?: string; highlighted?: number }> {
  const rev = (ref: string) => sh(["git", "rev-parse", "--verify", `${ref}^{commit}`], repoDir).trim()
  const headSha = rev(branch)
  const baseSha = sh(["git", "merge-base", rev(base), headSha], repoDir).trim()
  const commits: PRCommit[] = sh(["git", "log", "--reverse", "--format=%H%x1f%s%x1f%an%x1f%cI", `${baseSha}..${headSha}`], repoDir).trim().split("\n").filter(Boolean).map((l) => {
    const [sha, headline, author, date] = l.split("\x1f") as [string, string, string, string]
    return { sha, headline, author, date }
  })
  const top = sh(["git", "rev-parse", "--show-toplevel"], repoDir).trim()
  // the review a local board is about (on a forge the board does not gather) is named by hand in its .pr.json; a re-gather,
  // as Watch runs on every new head, keeps it rather than writing the board back to "local"
  let url = ""
  try { const old = JSON.parse(readFileSync(join(outDir, `${slugOf(branch)}.pr.json`), "utf8")) as Partial<PRData>; if (typeof old.url === "string" && /^https:\/\//.test(old.url)) url = old.url } catch {}
  const data: PRData = {
    forge: "local",
    repo: basename(top),
    slug: slugOf(branch),
    title: branch,
    url,
    author: commits.at(-1)?.author ?? "",
    draft: false,
    base,
    head: branch,
    baseSha,
    headSha,
    body: "",
    createdAt: commits[0]?.date ?? new Date().toISOString(),
    commits,
    checks: [],
    files: filesOf(repoDir, baseSha, headSha),
    tree: sh(["git", "ls-tree", "-r", "--name-only", headSha], repoDir).trim().split("\n").filter(Boolean),
    reviews: [],
    gatheredAt: new Date().toISOString(),
  }
  return finishGather(data, repoDir, outDir, code, index)
}

/** Removes a board's head worktree, highlighted tree and cross-reference once its review is closed; the board, its
 * data and the reader's answers stay. Returns the worktree removed, or nothing when there was none. */
export function cleanBoard(outDir: string, id: string, repoDir: string): string | undefined {
  const dir = join(outDir, `${id}.code`)
  if (!existsSync(dir)) return undefined
  sh(["git", "worktree", "remove", "--force", dir], repoDir)
  rmSync(join(outDir, `${id}.hl`), { recursive: true, force: true })
  rmSync(join(outDir, `${id}.xref.json`), { force: true })
  rmSync(join(outDir, `${id}.xref`), { recursive: true, force: true })
  return dir
}

/** What every gather ends with, forge or local: the highlighted tree, the head worktree, the SCIP index, the JSON. */
async function finishGather(data: PRData, repoDir: string, outDir: string, code: boolean, index: boolean): Promise<{ data: PRData; json: string; codeDir?: string; highlighted?: number }> {
  mkdirSync(outDir, { recursive: true })
  let highlighted: number | undefined
  if (code) {
    data.hl = `${boardId(data)}.hl`
    highlighted = await highlightTree(repoDir, data.headSha, data.tree, join(outDir, data.hl))
  } else {
    // without the code step the highlighted tree of an unmoved head is still right: keep pointing at it
    const hl = keptHl(outDir, boardId(data), data.headSha)
    if (hl) data.hl = hl
  }
  let codeDir: string | undefined
  if (code) {
    codeDir = join(outDir, `${boardId(data)}.code`)
    if (existsSync(codeDir)) sh(["git", "-C", codeDir, "checkout", "-q", "--detach", data.headSha], repoDir)
    else sh(["git", "worktree", "add", "-q", "--detach", codeDir, data.headSha], repoDir)
  }
  // go-to-definition and references on the board, at the head sha; a missing or failing indexer is a note
  if (index) {
    const xref = xrefFor(outDir, boardId(data), data.headSha, codeDir, data.files.filter((f) => f.status !== "deleted").map((f) => f.path))
    if (xref) data.xref = xref
    const xr = restDir(outDir, boardId(data), data.headSha)
    if (xr) data.xr = xr
  }
  const json = join(outDir, `${boardId(data)}.pr.json`)
  writeData(json, data)
  return { data, json, codeDir, highlighted }
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const at = (f: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined }
  const repo = resolve(at("--repo") ?? ".")
  const branch = at("--branch")
  // the Orient `chantier` the board belongs to: checked before anything is fetched, kept by every later re-gather
  const chantier = at("--chantier")
  if (chantier !== undefined) try { checkChantier(chantier, "--chantier") } catch (e) {
    console.error(e instanceof ChantierError ? `Gather: ${e.message}` : e)
    process.exit(1)
  }
  let written = ""
  process.on("exit", (code) => { if (code === 0 && chantier !== undefined && written) setDataChantier(written, chantier) })
  if (branch) {
    const base = at("--base")
    if (!base) { console.error("usage: bun Gather.ts --branch <name> --base <ref> [--repo <dir>] [--out <dir>] [--no-code] [--no-index] [--chantier <slug>]"); process.exit(1) }
    const out = resolve(at("--out") ?? join(repo, ".local", "forge", slugOf(branch)))
    const { data, json, codeDir, highlighted } = await gatherLocal(branch, base, repo, out, !argv.includes("--no-code"), !argv.includes("--no-index"))
    written = json
    console.log(JSON.stringify({ json, codeDir, highlighted, files: data.files.length, rows: data.files.reduce((n, f) => n + f.rows.length, 0), commits: data.commits.length, tree: data.tree.length }))
    process.exit(0)
  }
  // each PR gets its own folder, forge/pr<N>/, holding its board and everything the board reads
  const num = (argv[0] === "clean" ? argv[1] : argv[0])?.match(/^(\d+)$|\/pulls?\/(\d+)/)?.slice(1).find(Boolean)
  const out = resolve(at("--out") ?? join(repo, ".local", "forge", num ? `pr${num}` : ""))
  if (argv[0] === "clean") {
    if (!argv[1]) { console.error("usage: bun Gather.ts clean <number|branch|slug> [--repo <dir>] [--out <dir>]"); process.exit(1) }
    // a PR number names pr<N>; anything else is a local board, named by its branch's slug (a slug is its own slug)
    const id = num ? `pr${num}` : slugOf(argv[1])
    const dir = cleanBoard(resolve(at("--out") ?? join(repo, ".local", "forge", id)), id, repo)
    console.log(dir ? `removed ${dir} and its highlighted copy` : `nothing to clean for ${id}`)
    process.exit(0)
  }
  if (!argv[0] || argv[0].startsWith("--")) {
    console.error("usage: bun Gather.ts <number|url> [--repo <dir>] [--out <dir>] [--no-code] [--chantier <slug>] | clean <number|branch|slug>")
    process.exit(1)
  }
  const { data, json, codeDir, highlighted } = await gather(argv[0], repo, out, !argv.includes("--no-code"), !argv.includes("--no-index"))
  written = json
  console.log(JSON.stringify({ json, codeDir, highlighted, files: data.files.length, rows: data.files.reduce((n, f) => n + f.rows.length, 0), commits: data.commits.length, checks: data.checks.length, tree: data.tree.length }))
}
