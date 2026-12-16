/**
 * shared/codelink.ts: the one opener for a code reference on any niceboard (#231). A `path:line` or `path:a-b`
 * becomes a link into the IDE, the PR board's editor opened on a repository at a sha with no pull request
 * (`pr/Ide.ts`), on that file at those lines, at the sha the board records: its `sha:` frontmatter, else the
 * repository's HEAD at build time.
 *
 * One instance per repository and sha, `<repo>/.local/ide/<sha12>/ide.html`, shared by every board of the series.
 * When a Live server serves a folder holding it, the link is its loopback address; opened from disk the IDE can only
 * show its tree, so the served address is the one to follow. A missing file, a line past its end, a sha that is not
 * a commit or an instance not built yet is a visible note on the link, never a dead link.
 *
 * The board the reader left is carried at the click by shared/page.js, which every template inlines:
 * `?from=<this page>#<element>&label=<what>`, which the IDE turns into its way back.
 */
import { execFileSync } from "node:child_process"
import { existsSync, realpathSync } from "node:fs"
import { basename, dirname, join, relative, resolve } from "node:path"
import { escapeHtml } from "../render/RenderMarkdown.ts"
import { liveUrlOf } from "./lifecycle.ts"

export type CodeRef = { path: string; from: number; to: number }
/** `note`: why it cannot open, shown on the board; `hint`: what would make it open better, in the title only.
 * `state` says which: `ok`, `unbuilt` (the file is there, the IDE instance is not built yet), `missing` (no such file at
 * the sha), `past-end`, `bad-sha`, `not-ref`, `no-repo`. */
export type CodeLinkState = "ok" | "unbuilt" | "missing" | "past-end" | "bad-sha" | "not-ref" | "no-repo"
export type CodeLink = { ref: string; href: string; state: CodeLinkState; note?: string; hint?: string; sha?: string }
/** `root`: the repository the refs name when it is not the board's own (CodeExplain's `repo:`). */
export type CodeLinkOpts = { sourcePath?: string; out: string; sha?: string; root?: string }

const REF = /^([^:\s]+):(\d+)(?:-(\d+))?$/

/** `path:line` or `path:a-b`, repo-relative, or null when the text is not a code reference. */
export function codeRefOf(text: string): CodeRef | null {
  const m = REF.exec(text.trim())
  if (!m) return null
  const path = m[1]!, from = Number(m[2]), to = m[3] ? Number(m[3]) : from
  if (path.startsWith("/") || path.startsWith("~") || path.split("/").includes("..") || from < 1 || to < from) return null
  return { path, from, to }
}

const git = (dir: string, args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 })
// a board names dozens of refs and each one asked git for the root and the commit again (#247): a folder's root does
// not change, a full sha names one commit for good, and a name like HEAD is kept for the length of one build
// a failure is never kept: a folder that becomes a repository, or a sha fetched later, is asked again
const roots = new Map<string, string>()
const gitRoot = (dir: string) => {
  const hit = roots.get(dir)
  if (hit !== undefined) return hit
  try { const r = git(dir, ["rev-parse", "--show-toplevel"]).trim(); roots.set(dir, r); return r } catch { return null }
}
const commits = new Map<string, { sha: string | null; at: number }>()
const NAME_TTL = 5000
function commitOf(root: string, want: string): string | null {
  const k = `${root}\0${want}`, hit = commits.get(k), fixed = /^[0-9a-f]{40}$/.test(want)
  if (hit && (fixed || Date.now() - hit.at < NAME_TTL)) return hit.sha
  let sha: string | null = null
  try { sha = git(root, ["rev-parse", "--verify", `${want}^{commit}`]).trim() } catch {}
  if (sha) commits.set(k, { sha, at: Date.now() })
  return sha
}

/** The instance folder of a repository at a sha. */
export const ideDir = (root: string, sha: string) => join(root, ".local", "ide", sha.slice(0, 12))

/** The repository and commit a board's code references are read at: `sha:` when given, else HEAD. */
export function boardCommit(opts: CodeLinkOpts): { root: string; sha: string } | { why: string } {
  const root = opts.root ? gitRoot(opts.root) : gitRoot(dirname(resolve(opts.sourcePath ?? opts.out)))
  if (!root) return { why: "the board is not inside a git repository" }
  const want = opts.sha?.trim() || "HEAD"
  const sha = commitOf(root, want)
  return sha ? { root, sha } : { why: `sha ${want} is not a commit of ${root.split("/").pop()}` }
}

// the texts last read, at most TEXTS of them: a long-running server that builds boards at many shas holds the recent ones
const texts = new Map<string, string | null>()
const TEXTS = 200
/** A file's text at a full sha, read once: a commit never changes, so the snippet beside a ref reuses the read. */
export function fileAt(root: string, sha: string, path: string): string | null {
  const k = `${root}\0${sha}\0${path}`
  if (texts.has(k)) { const t = texts.get(k)!; texts.delete(k); texts.set(k, t); return t }
  let t: string | null = null
  try { t = git(root, ["show", `${sha}:${path}`]) } catch {}
  texts.set(k, t)
  if (texts.size > TEXTS) texts.delete(texts.keys().next().value!)
  return t
}
/** How many lines a file has at a sha, or null when the commit lacks it. */
function linesAt(root: string, sha: string, path: string): number | null {
  const t = fileAt(root, sha, path)
  return t === null ? null : t.replace(/\n$/, "").split("\n").length
}

/** The link a code reference opens, with the note that says why it cannot when it cannot. */
export function codeLink(text: string, opts: CodeLinkOpts): CodeLink {
  const ref = text.trim(), r = codeRefOf(ref)
  if (!r) return { ref, href: "", state: "not-ref", note: `${ref} is not path:line or path:a-b` }
  const at = boardCommit(opts)
  if ("why" in at) return { ref, href: "", state: /not a commit/.test(at.why) ? "bad-sha" : "no-repo", note: at.why }
  const short = at.sha.slice(0, 8), n = linesAt(at.root, at.sha, r.path)
  if (n === null) return { ref, href: "", state: "missing", sha: at.sha, note: `${r.path} is not in ${short}` }
  if (r.to > n) return { ref, href: "", state: "past-end", sha: at.sha, note: `${ref} goes past the end of ${r.path} (${n} lines at ${short})` }
  const page = join(ideDir(at.root, at.sha), "ide.html")
  const hash = `#r=${r.path.split("/").map(encodeURIComponent).join("/")}:${r.from}${r.to > r.from ? `-${r.to}` : ""}`
  // the file is there and the lines too: only the instance is missing, which is a step to take, not a broken ref
  if (!existsSync(page)) return { ref, href: "", state: "unbuilt", sha: at.sha, note: "IDE not built yet", hint: `bun ../../Tools/pr/Ide.ts ${at.root} --sha ${short}` }
  return opened(ref, hash, page, at, opts)
}

/** The link into a built instance: its loopback address when a Live server holds it, else the page on disk with a hint. */
function opened(ref: string, hash: string, page: string, at: { root: string; sha: string }, opts: CodeLinkOpts): CodeLink {
  const live = liveUrlOf(page, at.root)
  if (live) return { ref, href: live + hash, state: "ok", sha: at.sha }
  const rel = relative(dirname(resolve(opts.out)), page).split("/").map(encodeURIComponent).join("/")
  return { ref, href: rel + hash, state: "ok", sha: at.sha, hint: `the IDE at ${at.sha.slice(0, 8)} is not served, so only its tree opens: bun ../../Tools/Live.ts serve ${relative(at.root, dirname(dirname(page)))}` }
}

// whether a path names a file (not a folder) at a sha: a commit never changes, so the answer is kept, the most recent
// BLOBS of them, as the texts are, so a long-running server does not grow without bound
const blobs = new Map<string, boolean>()
const BLOBS = 2000
function isBlobAt(root: string, sha: string, path: string): boolean {
  const k = `${root}\0${sha}\0${path}`
  let hit = blobs.get(k)
  if (hit === undefined) {
    try { hit = git(root, ["cat-file", "-t", `${sha}:${path}`]).trim() === "blob" } catch { hit = false }
    blobs.set(k, hit)
    if (blobs.size > BLOBS) blobs.delete(blobs.keys().next().value!)
  }
  return hit
}

/** A path with its symlinks resolved, as far as it exists on disk: a file the working tree lacks keeps its own name. */
function realOf(p: string): string {
  let head = resolve(p), tail = ""
  while (!existsSync(head) && head !== dirname(head)) { tail = tail ? join(basename(head), tail) : basename(head); head = dirname(head) }
  return tail ? join(realpathSync(head), tail) : realpathSync(head)
}

/**
 * The IDE link for a code span naming a whole file of the repository, with no lines (`src/store.ts`): the file opens in
 * the IDE at the board's commit. `abs` is the span already resolved on disk; null when it is no file of the repository
 * at that commit, or the instance is not built yet, so the caller keeps its plain file link.
 */
export function fileLink(text: string, abs: string, opts: CodeLinkOpts): CodeLink | null {
  const at = boardCommit(opts)
  if ("why" in at) return null
  // the root git reports is a real path; a span reached through a symlink is compared on the same footing
  const path = relative(realpathSync(at.root), realOf(abs))
  if (!path || path.startsWith("..") || path.startsWith("/") || path.split("/").includes(".git")) return null
  if (!isBlobAt(at.root, at.sha, path)) return null
  const page = join(ideDir(at.root, at.sha), "ide.html")
  if (!existsSync(page)) return null
  return opened(text.trim(), `#r=${path.split("/").map(encodeURIComponent).join("/")}`, page, at, opts)
}

/**
 * The anchor for a code reference: `<a class="idelink">` into the IDE, or the reference as code with its note
 * beside it. `from` is the id of the element on this board the reader returns to, `label` what to call it.
 */
export function codeLinkHtml(text: string, opts: CodeLinkOpts, back: { from?: string; label?: string } = {}, link?: CodeLink): string {
  const l = link ?? codeLink(text, opts)
  const code = `<code>${escapeHtml(l.ref)}</code>`
  const attrs = `${back.from ? ` data-from="${escapeHtml(back.from)}"` : ""}${back.label ? ` data-from-label="${escapeHtml(back.label)}"` : ""}`
  // an instance not built yet is a step to take, never a struck-out ref: the ref reads as code, the note says what to run
  if (l.state === "unbuilt") return `<span class="idelink pending" title="${escapeHtml(`${l.note}: ${l.hint}`)}">${code}<span class="idenote soft">${escapeHtml(l.note ?? "")}</span></span>`
  if (!l.href) return `<span class="idelink missing" title="${escapeHtml(l.note ?? "")}">${code}<span class="idenote">${escapeHtml(l.note ?? "")}</span></span>`
  return `<a class="idelink" href="${escapeHtml(l.href)}" target="_blank" rel="noopener"${attrs} title="${escapeHtml(`open ${l.ref} in the IDE at ${l.sha!.slice(0, 8)}${l.hint ? `; ${l.hint}` : ""}`)}">${code}</a>`
}

/** The look of a code ref and of its note, for every template that draws one. */
export const CODELINK_CSS = `.idelink.missing code{opacity:.75;text-decoration:line-through dotted}.idenote{display:inline-block;margin-left:.4em;font-size:.78em;color:var(--warn,#c98a1b)}a.idelink code{text-decoration:underline dotted;text-underline-offset:2px}.idenote.soft{color:var(--dim,#888)}`
