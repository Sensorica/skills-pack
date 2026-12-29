/**
 * pr/PR.ts: the PR Niceboard template. A pull request reviewed the way an editor shows it: the
 * changed files in a tree, each diff side by side, every other file of the repo one click away,
 * Claude's findings sitting on their lines, and the user's comments on any line, leaving through
 * "copy my answers" or Live's Send. No stickies: the blocks are PR blocks (decided 12 October).
 *
 * One board per PR, for its author and its reviewers alike:
 * a switch in the bar flips between the reviewer view and the author view, which hides the review.
 * A --public build carries the author view only. The source is a short markdown file Claude writes
 * after reviewing:
 *
 *   ---
 *   template: pr
 *   data: pr320.pr.json        written by pr/Gather.ts
 *   code: pr320.code           the head-sha worktree the live server serves (optional)
 *   view: review               the view it opens on; author hides the review (the switch in the bar flips it)
 *   ---
 *   # an optional title
 *   prose: the reading of the PR, shown on the Overview tab
 *   ```board-findings  ```board-claims  ```board-verdict
 *
 * Board.ts calls it when the frontmatter says `template: pr` (or `--template pr`).
 */
import { existsSync, readFileSync } from "node:fs"
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path"
import { escapeHtml, inline, render } from "../render/RenderMarkdown.ts"
import { resolveTheme } from "../render/projectTheme.ts"
import { ERRS_HTML, ERRS_SCRIPT } from "../render/ErrorBanner.ts"
import { iconLink, resolveIcon } from "../projectIcon.ts"
import { lifecycleHtml, lifecycleOf } from "../shared/lifecycle.ts"
import { MOTION_CSS } from "../shared/motion.ts"
import { nextOf } from "../batch/next.ts"
import { pinsMarkup, pinsOn } from "../shared/pinkeys.ts"
import type { PRData } from "./Gather.ts"
import { PlanError, planOf } from "./Plan.ts"

const HERE = import.meta.dir

export class PRBoardError extends Error {}

const LANE_WORDS: Record<string, string> = { ready: "Ready", review: "Review", waiting: "Waiting", ours: "Ours", out: "Out of batch" }
export type BatchRow = { number: number; title: string; lane: string; ci: string; verdict: string; href: string | null; current: boolean }
export type StackLink = { number: number; href: string | null }
export type InBatch = {
  lane: string; at: number; total: number; next: (StackLink & { toReview: boolean }) | null
  /** The whole batch, for the Batch view of the activity bar: lanes in the batch's order, PRs in batch order. */
  list: { lane: string; prs: BatchRow[] }[]
  /** This PR's stack inside the batch, from `stackParent`. */
  stack: { parent: StackLink | null; children: StackLink[] }
} | null

const VERDICT_WORDS: Record<string, string> = { approve: "approve", comment: "comment", "request-changes": "changes" }
/** A PR's verdict as its own board's source states it (`board-verdict` lean), or null when it states none. */
function verdictOf(source: string): string | null {
  if (!existsSync(source)) return null
  const block = /```board-verdict\n([\s\S]*?)```/.exec(readFileSync(source, "utf8"))
  const lean = block ? /^lean:\s*"?([\w-]+)"?\s*$/m.exec(block[1]!)?.[1] : undefined
  return lean ? VERDICT_WORDS[lean] ?? lean : null
}

/**
 * Where this PR sits in its batch (`batch:`, the batch JSON batch/Batch.ts wrote, relative to the source): its lane,
 * its position in that lane, and the next PR of the lane with its board when one is built beside it, in
 * <forge>/pr<N>/pr<N>.html. Read at build time so the board stays offline-first. Null: not in the batch.
 */
export function inBatch(batch: string, number: number, opts: { sourcePath: string; out: string }): InBatch {
  const path = resolve(dirname(opts.sourcePath), batch)
  if (!existsSync(path)) throw new PRBoardError(`batch: ${batch} not found (run batch/Batch.ts first)`)
  let parsed: { lanes?: string[]; prs?: { number: number; lane: string; title?: string; ci?: string; stackParent?: number | null }[] }
  try { parsed = JSON.parse(readFileSync(path, "utf8")) } catch (e) { throw new PRBoardError(`batch: ${batch} is not valid JSON (${(e as Error).message})`) }
  // the lane order is the batch JSON's: Batch.ts and the batch Watch write the batch board's hand order into it
  // the JSON is read from disk, not trusted: a PR number is joined into a path, so it must be a positive integer
  if (parsed.prs !== undefined && !Array.isArray(parsed.prs)) throw new PRBoardError(`batch: ${batch}: "prs" must be a list`)
  if (parsed.lanes !== undefined && !Array.isArray(parsed.lanes)) throw new PRBoardError(`batch: ${batch}: "lanes" must be a list`)
  const prs = parsed.prs ?? []
  for (const p of prs) if (!Number.isInteger(p?.number) || p.number <= 0) throw new PRBoardError(`batch: ${batch}: a PR number must be a positive integer (got ${JSON.stringify(p?.number)})`)
  const me = prs.find((p) => p.number === number)
  if (!me) return null
  const lane = prs.filter((p) => p.lane === me.lane)
  const at = lane.findIndex((p) => p.number === number)
  // the next of its lane, or past the end of it the first of Review: the same rule the batch Watch rebuilds on
  const n = nextOf(prs, number)
  // a PR's board, when one is built beside the batch: <forge>/pr<N>/pr<N>.html, relative to this board
  const boardDir = (num: number) => join(dirname(dirname(path)), `pr${num}`)
  const hrefOf = (num: number) => {
    const board = join(boardDir(num), `pr${num}.html`)
    return existsSync(board) ? relative(dirname(resolve(opts.out)), board) : null
  }
  const link = (num: number): StackLink => ({ number: num, href: hrefOf(num) })
  const lanes = parsed.lanes ?? []
  const order = [...lanes, ...prs.map((p) => p.lane)].filter((l, i, a) => a.indexOf(l) === i)
  const list = order
    .map((l) => ({
      lane: l,
      prs: prs.filter((p) => p.lane === l).map((p) => {
        const current = p.number === number
        const href = current ? null : hrefOf(p.number)
        return { number: p.number, title: p.title == null ? "" : String(p.title), lane: l, ci: p.ci == null ? "none" : String(p.ci), verdict: (href ? verdictOf(join(boardDir(p.number), `pr${p.number}.md`)) : null) ?? LANE_WORDS[l] ?? l, href, current }
      }),
    }))
    .filter((g) => g.prs.length)
  const inThis = (num: number | null | undefined) => num != null && num !== number && prs.some((p) => p.number === num)
  const stack = { parent: inThis(me.stackParent) ? link(me.stackParent!) : null, children: prs.filter((p) => p.stackParent === number && p.number !== number).map((p) => link(p.number)) }
  return { lane: me.lane, at, total: lane.length, next: n ? { ...link(n.number), toReview: n.toReview } : null, list, stack }
}

const TONE: Record<string, string> = { green: "ok", red: "bad", pending: "warn", approve: "ok", changes: "bad", comment: "warn" }
/**
 * The Batch view of the activity bar: the batch by lane, each row linked to its board when built and greyed otherwise,
 * the current PR marked. Held in a template that pr.js puts in the side panel when the reader picks Batch, the panel the
 * Files tree uses. Walked by pr.js.
 */
function batchListHtml(ib: NonNullable<InBatch>): string {
  const rowHtml = (p: BatchRow) => {
    const inner = `<b>#${p.number}</b><span class="br-t">${escapeHtml(p.title)}</span><span class="br-v ${TONE[p.verdict] ?? ""}" title="verdict">${escapeHtml(p.verdict)}</span><span class="br-ci ${TONE[p.ci] ?? ""}" title="CI ${escapeHtml(p.ci)}">${escapeHtml(p.ci)}</span>`
    const title = escapeHtml(`#${p.number} ${p.title}`)
    if (p.current) return `<li><span class="br-item cur" tabindex="-1" data-pr="${p.number}" aria-current="page" title="${title}: this board">${inner}</span></li>`
    if (p.href) return `<li><a class="br-item" href="${escapeHtml(p.href)}" data-pr="${p.number}" title="${title}: open its board">${inner}</a></li>`
    return `<li><span class="br-item off" tabindex="-1" data-pr="${p.number}" title="${title}: no board yet">${inner}</span></li>`
  }
  const count = ib.list.reduce((n, g) => n + g.prs.length, 0)
  return `<template id="batchList"><div class="sec-h">Batch <span class="n">${count} PR${count === 1 ? "" : "s"}</span></div>` +
    `<nav class="batchlist" aria-label="PRs of the batch, by lane">` +
    ib.list.map((g) => `<section class="br-lane" data-lane="${escapeHtml(g.lane)}"><h4>${escapeHtml(LANE_WORDS[g.lane] ?? g.lane)} <span class="br-n">${g.prs.length}</span></h4><ul>${g.prs.map(rowHtml).join("")}</ul></section>`).join("") +
    `</nav></template>`
}
/** Stack links in the bar: ↑ the parent, ↓ each child, to its board when built. */
function stackLinksHtml(ib: NonNullable<InBatch>): string {
  const one = (l: StackLink, kind: "parent" | "child") => {
    const word = `${kind === "parent" ? "↑" : "↓"} #${l.number}`
    const what = kind === "parent" ? `the PR this one is stacked on` : `a PR stacked on this one`
    return l.href ? `<a class="pill stackl" data-stack="${kind}" href="${escapeHtml(l.href)}" title="#${l.number}, ${what}: open its board">${word}</a>`
      : `<span class="pill stackl off" data-stack="${kind}" title="#${l.number}, ${what}: no board yet">${word}</span>`
  }
  return [ib.stack.parent ? one(ib.stack.parent, "parent") : "", ...ib.stack.children.map((c) => one(c, "child"))].join("")
}

export const SEVERITIES = ["critical", "high", "medium", "low", "nit"] as const
export type Finding = { id: string; severity: (typeof SEVERITIES)[number]; file: string; line: number; side: "new" | "old"; status: "verified" | "plausible"; title: string; body: string; revised?: string }
export type Claim = { id: string; claim: string; verdict: "confirmed" | "contradicted" | "unverified"; evidence: string; file?: string; line?: number }
/** A comment that is part of the pending review: their words (typos fixed only), on a line or a block. */
export type ReviewComment = { id: string; file: string; line: number; start?: number; side: "new" | "old"; text: string; severity?: (typeof SEVERITIES)[number]; finding?: string; from?: string }
/** My answer in a thread: to one of their replies on a finding, or to a comment of theirs on a line. */
export type Answer = { id: string; text: string; to?: string; finding?: string; file?: string; line?: number; side: "new" | "old" }
export type Verdict = { lean: "approve" | "comment" | "request-changes"; why: string }
export type PRSource = { frontmatter: Record<string, string>; title?: string; summary: string; findings: Finding[]; claims: Claim[]; review: ReviewComment[]; answers: Answer[]; replies: { to: string; text: string }[]; body?: { text: string; from?: string }; publish?: Record<string, unknown>; verdict?: Verdict }

export type PROptions = { out: string; source: string; sourcePath: string; themeFile?: string; iconFile?: string; public?: boolean; drawer?: boolean }

export const DISCLOSURE = "> **AI-assisted analysis.** Drafted with an AI assistant, reviewed and posted by the account owner."
/** The owners whose repos are inside the disclosure scope; anywhere else the name stays off, unless --disclosure says otherwise. */
export const DISCLOSED_OWNERS = ["Sensorica"]
/** A scope entry is an owner ("acme") or one repository ("acme/widgets"), compared without case. */
export const disclosed = (repo: string, scope: string[] = DISCLOSED_OWNERS) => {
  const r = repo.toLowerCase(), owner = r.split("/")[0]!
  return scope.some((o) => (o.includes("/") ? o.toLowerCase() === r : o.toLowerCase() === owner))
}

export type Disclosure = { text: string; scope: string[]; file: string | null }
export const DISCLOSURE_FILE = ".local/state/disclosure.json"
/**
 * The disclosure a repository asks for: `.local/state/disclosure.json` in the nearest folder that has one, from
 * `from` up to the repository root (the first folder holding `.git`), never above it, so a file in the home
 * folder cannot speak for every repository. It holds `text` (the line a review body opens with), `scope` (owners
 * or owner/repo) and `off` (true: no disclosure anywhere). A key it leaves out keeps its default.
 */
export function disclosureFor(from: string): Disclosure {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    const file = join(dir, DISCLOSURE_FILE)
    if (existsSync(file)) {
      const c = JSON.parse(readFileSync(file, "utf8")) as { text?: unknown; scope?: unknown; off?: unknown }
      if (c.text !== undefined && (typeof c.text !== "string" || !c.text.trim())) throw new Error(`${file}: "text" must be a non-empty string`)
      if (c.scope !== undefined && !(Array.isArray(c.scope) && c.scope.every((x) => typeof x === "string"))) throw new Error(`${file}: "scope" must be a list of owners or owner/repo names`)
      return { text: (c.text as string | undefined)?.trim() ?? DISCLOSURE, scope: c.off === true ? [] : ((c.scope as string[] | undefined) ?? DISCLOSED_OWNERS), file }
    }
    if (existsSync(join(dir, ".git")) || dirname(dir) === dir) return { text: DISCLOSURE, scope: DISCLOSED_OWNERS, file: null }
  }
}

/** Whether a source asks for the PR template: `template: pr` in its frontmatter. */
export function isPRSource(src: string): boolean {
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(src)
  return !!fm && /^template:\s*"?pr"?\s*$/m.test(fm[1]!)
}

function fail(block: string, line: number, why: string): never {
  throw new PRBoardError(`board-${block} at line ${line}: ${why}`)
}
const str = (v: unknown, block: string, line: number, field: string): string => {
  if (typeof v === "string" && v.trim()) return v.trim()
  if (typeof v === "number") return String(v)
  fail(block, line, `"${field}" must be a non-empty string`)
}
function oneOf<T extends string>(v: unknown, allowed: readonly T[], block: string, line: number, field: string, dflt?: T): T {
  if (v === undefined && dflt) return dflt
  if (typeof v === "string" && (allowed as readonly string[]).includes(v)) return v as T
  fail(block, line, `"${field}" must be one of ${allowed.join(", ")}`)
}

export function parsePR(src: string): PRSource {
  const fmm = /^---\n([\s\S]*?)\n---\n/.exec(src)
  const frontmatter: Record<string, string> = {}
  if (fmm) for (const l of fmm[1]!.split("\n")) { const m = /^([\w-]+):\s*(.*)$/.exec(l); if (m) frontmatter[m[1]!] = m[2]!.replace(/^["']|["']$/g, "").trim() }
  const body = fmm ? src.slice(fmm[0].length) : src
  const offset = fmm ? fmm[0].split("\n").length - 1 : 0
  const out: PRSource = { frontmatter, summary: "", findings: [], claims: [], review: [], answers: [], replies: [] }
  const prose: string[] = []
  const lines = body.split("\n")
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    const fence = /^```board-(findings|claims|verdict|review|answers|replies|body|publish)\s*$/.exec(l)
    if (!fence) {
      if (!out.title && !prose.some((p) => p.trim()) && /^# /.test(l)) out.title = l.slice(2).trim()
      else prose.push(l)
      continue
    }
    const block = fence[1]!, at = offset + i + 1
    const yaml: string[] = []
    while (++i < lines.length && !/^```\s*$/.test(lines[i]!)) yaml.push(lines[i]!)
    let data: unknown
    try { data = Bun.YAML.parse(yaml.join("\n")) } catch (e) { fail(block, at, `invalid YAML (${(e as Error).message.split("\n")[0]})`) }
    if (block === "publish") {
      // the state of the forge step, written by Claude from Publish.ts: planned (what would go out) or posted
      const o = (data ?? {}) as Record<string, unknown>
      oneOf(o.status, ["planned", "posted"] as const, block, at, "status")
      out.publish = o
      continue
    }
    if (block === "body") {
      const o = (data ?? {}) as Record<string, unknown>
      out.body = { text: str(o.text, block, at, "text"), ...(o.from ? { from: str(o.from, block, at, "from") } : {}) }
      continue
    }
    if (block === "verdict") {
      const o = (data ?? {}) as Record<string, unknown>
      out.verdict = { lean: oneOf(o.lean, ["approve", "comment", "request-changes"] as const, block, at, "lean"), why: str(o.why, block, at, "why") }
      continue
    }
    if (!Array.isArray(data) || !data.length) fail(block, at, "the block must be a non-empty YAML list")
    data.forEach((raw, k) => {
      const o = (raw ?? {}) as Record<string, unknown>
      if (block === "replies") {
        // the author's replies I drafted from their notes: `to` is the item's key on the board (t:<path>#R<line>, or rv:<reviewer>:<at>)
        out.replies.push({ to: str(o.to, block, at, `item ${k + 1}.to`), text: str(o.text, block, at, `item ${k + 1}.text`) })
        return
      }
      if (block === "answers") {
        if (!o.finding && !o.file) fail(block, at, `item ${k + 1}: name the "finding" it answers, or the "file" and "line" of their comment`)
        out.answers.push({ id: `a${out.answers.length + 1}`, text: str(o.text, block, at, `item ${k + 1}.text`), ...(o.to !== undefined ? { to: str(o.to, block, at, `item ${k + 1}.to`) } : {}), side: oneOf(o.side, ["new", "old"] as const, block, at, `item ${k + 1}.side`, "new"), ...(o.finding ? { finding: str(o.finding, block, at, `item ${k + 1}.finding`) } : { file: str(o.file, block, at, `item ${k + 1}.file`), line: Number(o.line) }) })
        return
      }
      if (block === "review") {
        const line = Number(o.line), start = o.start === undefined ? undefined : Number(o.start)
        if (!Number.isInteger(line) || line < 1) fail(block, at, `item ${k + 1}: "line" must be a positive integer`)
        if (start !== undefined && (!Number.isInteger(start) || start < 1 || start > line)) fail(block, at, `item ${k + 1}: "start" must be a line at or before "line"`)
        out.review.push({ id: `r${out.review.length + 1}`, file: str(o.file, block, at, `item ${k + 1}.file`), line, ...(start !== undefined && start < line ? { start } : {}), side: oneOf(o.side, ["new", "old"] as const, block, at, `item ${k + 1}.side`, "new"), text: str(o.text, block, at, `item ${k + 1}.text`), ...(o.severity !== undefined ? { severity: oneOf(o.severity, SEVERITIES, block, at, `item ${k + 1}.severity`) } : {}), ...(o.finding ? { finding: str(o.finding, block, at, `item ${k + 1}.finding`) } : {}), ...(o.from ? { from: str(o.from, block, at, `item ${k + 1}.from`) } : {}) })
        return
      }
      if (block === "findings") {
        const line = Number(o.line)
        if (!Number.isInteger(line) || line < 1) fail(block, at, `item ${k + 1}: "line" must be a positive integer`)
        out.findings.push({
          id: o.id ? str(o.id, block, at, "id") : `f${out.findings.length + 1}`,
          severity: oneOf(o.severity, SEVERITIES, block, at, `item ${k + 1}.severity`),
          file: str(o.file, block, at, `item ${k + 1}.file`),
          line,
          side: oneOf(o.side, ["new", "old"] as const, block, at, `item ${k + 1}.side`, "new"),
          status: oneOf(o.status, ["verified", "plausible"] as const, block, at, `item ${k + 1}.status`, "verified"),
          title: str(o.title, block, at, `item ${k + 1}.title`),
          body: o.body === undefined ? "" : str(o.body, block, at, `item ${k + 1}.body`),
          ...(o.revised ? { revised: str(o.revised, block, at, `item ${k + 1}.revised`) } : {}),
        })
      } else {
        out.claims.push({
          id: `c${out.claims.length + 1}`,
          claim: str(o.claim, block, at, `item ${k + 1}.claim`),
          verdict: oneOf(o.verdict, ["confirmed", "contradicted", "unverified"] as const, block, at, `item ${k + 1}.verdict`),
          evidence: str(o.evidence, block, at, `item ${k + 1}.evidence`),
          ...(o.file ? { file: str(o.file, block, at, `item ${k + 1}.file`) } : {}),
          ...(o.line ? { line: Number(o.line) } : {}),
        })
      }
    })
  }
  out.summary = prose.join("\n").trim()
  return out
}

/** The PR data the frontmatter names, resolved beside the source. */
export function loadData(p: PRSource, sourcePath: string): PRData {
  const rel = p.frontmatter.data
  if (!rel) throw new PRBoardError("template: pr needs `data:` in the frontmatter, the JSON pr/Gather.ts wrote")
  const abs = isAbsolute(rel) ? rel : resolve(dirname(sourcePath), rel)
  if (!existsSync(abs)) throw new PRBoardError(`data: ${rel} not found (run bun pr/Gather.ts <number> first)`)
  return JSON.parse(readFileSync(abs, "utf8")) as PRData
}

/** Every finding names a changed file and a line that exists on its side, or the build stops. */
export function checkAnchors(p: PRSource, d: PRData): void {
  for (const f of p.findings) {
    const file = d.files.find((x) => x.path === f.file)
    if (!file) throw new PRBoardError(`board-findings ${f.id}: ${f.file} is not a changed file of ${d.forge === "local" ? `branch ${d.head}` : `PR ${d.number}`}`)
    const side = f.side === "new" ? file.new : file.old
    if (!side || f.line > side.length) throw new PRBoardError(`board-findings ${f.id}: ${f.file} has no line ${f.line} on its ${f.side} side`)
  }
  for (const r of p.review) {
    const file = d.files.find((x) => x.path === r.file)
    if (!file) throw new PRBoardError(`board-review ${r.id}: ${r.file} is not a changed file of ${d.forge === "local" ? `branch ${d.head}` : `PR ${d.number}`}`)
    const side = r.side === "new" ? file.new : file.old
    if (!side || r.line > side.length) throw new PRBoardError(`board-review ${r.id}: ${r.file} has no line ${r.line} on its ${r.side} side`)
  }
}

const scriptJson = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029")

/** The link from a board in `here` to PR n's board: its own (same folder), a sibling's folder (`../pr<n>/pr<n>.html`), a flat neighbour, or none when n has no board. */
export function stackBoard(here: string, n: number, self: number): string {
  if (n === self) return `pr${n}.html`
  return [`../pr${n}/pr${n}.html`, `pr${n}.html`].find((r) => existsSync(join(here, r))) ?? ""
}

/** The host a local board's review lives on, shown on its link: the board names no forge it does not gather. */
function hostOf(url: string): string {
  try { return new URL(url).hostname || "review" } catch { return "review" }
}

export function buildPR(src: string, opts: PROptions): string {
  const p = parsePR(src)
  const d = loadData(p, opts.sourcePath)
  checkAnchors(p, d)
  // `view:` (or the older `role:`) picks the view the board opens on; a public build has no review in it at all
  const review = !opts.public && d.forge !== "none"
  const view = review && (p.frontmatter.view ?? p.frontmatter.role) !== "author" ? "review" : "author"
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile })
  const theme = opts.public && isAbsolute(t.source) ? { ...t, source: basename(t.source) } : t
  const code = p.frontmatter.code && !opts.public ? relative(dirname(resolve(opts.out)), resolve(dirname(opts.sourcePath), p.frontmatter.code)).split("/").map(encodeURIComponent).join("/") : ""
  const hl = d.hl && !opts.public ? relative(dirname(resolve(opts.out)), resolve(dirname(opts.sourcePath), d.hl)).split("/").map(encodeURIComponent).join("/") : ""
  const xr = d.xr && !opts.public ? relative(dirname(resolve(opts.out)), resolve(dirname(opts.sourcePath), d.xr)).split("/").map(encodeURIComponent).join("/") : ""
  // a local board (`forge: "local"`, gathered with --branch) has no PR: it is named by its branch, links to no forge, publishes nothing
  const local = d.forge === "local"
  // a repo at a sha with no pull request (pr/Ide.ts, #231): the editor alone, none of the review around it
  const ide = d.forge === "none"
  const title = p.title ?? (local || ide ? d.title : `#${d.number} ${d.title}`)
  // each PR of the stack links to its own board when one was built: in its own folder beside this one's (forge/pr<N>/pr<N>.html), or, in a flat forge folder, beside this board
  const here = dirname(resolve(opts.out))
  const stack = d.stack ? { ...d.stack, prs: d.stack.prs.map((x) => ({ ...x, board: stackBoard(here, x.number, d.number) })) } : null
  const key = `brainstorm:${basename(opts.out)}`
  // Read only for a review board: an author board carries no disclosure, so a malformed file cannot break it.
  const disc = review ? disclosureFor(dirname(resolve(opts.sourcePath))) : null
  // the development-lifecycle bar, shared with every board of the chain (pm#84): the PR board is the implementation stage
  // on the batch review flow a PR board is the Review stage unless its source says otherwise
  const fm = p.frontmatter.flow?.trim().toLowerCase() === "batch-review" && !p.frontmatter.lifecycle ? { ...p.frontmatter, lifecycle: "review" } : p.frontmatter
  const lc = lifecycleOf(fm, { sourcePath: opts.sourcePath, out: opts.out })
  // the plan step (Implementation board slice 2): the interfaces board's seeds as cards, statuses read off the branch
  let plan
  if (!opts.public) try { plan = planOf(p.frontmatter, d, opts.sourcePath) } catch (e) { if (e instanceof PlanError) throw new PRBoardError(e.message); throw e }
  const iface = lc?.stages.find((x) => x.name === "interfaces")
  const board = {
    plan: plan ? { ...plan, contract: iface?.href ?? "", live: iface?.live ?? "" } : null,
    view,
    review,
    local,
    stack,
    code,
    hl,
    xr,
    summary: p.summary ? render(p.summary) : "",
    description: d.body ? render(d.body, { mermaid: false }) : "",
    findings: review ? p.findings.map((f) => ({ ...f, raw: f.body ?? "", title: inline(f.title), body: f.body ? render(f.body) : "", ...(f.revised ? { revised: inline(f.revised) } : {}) })) : [],
    claims: review ? p.claims.map((c) => ({ ...c, claim: inline(c.claim), evidence: render(c.evidence) })) : [],
    pending: review ? p.review.map((r) => ({ ...r, raw: r.text, html: render(r.text) })) : [],
    answers: review ? p.answers.map((x) => ({ ...x, html: render(x.text) })) : [],
    replies: review ? p.replies.map((x) => ({ ...x, html: render(x.text) })) : [],
    body: review && p.body ? p.body : null,
    publish: review && p.publish ? p.publish : null,
    reviews: d.reviews ?? [],
    disclosure: disc && disclosed(d.repo, disc.scope) ? disc.text : "",
    // the text to strip and to put back, whatever the scope: a body that went out with it (--disclosure) keeps it (#438)
    disclosureText: disc ? disc.text : "",
    verdict: review ? (p.verdict ? { ...p.verdict, why: inline(p.verdict.why) } : null) : null,
  }
  const ib = p.frontmatter.batch ? inBatch(p.frontmatter.batch, d.number, opts) : undefined
  const laneWord = ib ? LANE_WORDS[ib.lane] ?? ib.lane : ""
  const batchHtml = ib === undefined ? "" : ib === null
    ? `<span class="pill warn batchp" title="the batch JSON holds no PR #${d.number}">not in the batch</span>`
    : `<span class="pill batchp" title="${escapeHtml(`${ib.at + 1} of ${ib.total} in the ${laneWord} lane of the batch`)}">${escapeHtml(laneWord)} · ${ib.at + 1}/${ib.total}</span>` + (
      ib.lane === "out" ? "" : !ib.next ? `<span class="btn off" id="nextInBatch" title="no PR after this one in its lane">last in ${escapeHtml(laneWord)}</span>`
        : ib.next.href ? `<a class="btn" id="nextInBatch" href="${escapeHtml(ib.next.href)}" title="${ib.next.toReview ? `nothing after this one in ${escapeHtml(laneWord)}: open the first PR of the Review lane on its board` : `open the next PR of the ${escapeHtml(laneWord)} lane on its board`}">${ib.next.toReview ? "Next to review" : "Next in batch"}: #${ib.next.number} →</a>`
          : `<span class="btn off" id="nextInBatch" title="#${ib.next.number} has no board yet">${ib.next.toReview ? "Next to review" : "Next in batch"}: #${ib.next.number}</span>`)
  const listHtml = ib ? batchListHtml(ib) : ""
  const stackHtml = ib ? stackLinksHtml(ib) : ""
  // Back to batch: the batch stage of this board's lifecycle, else lifecycle-batch when it is a loopback URL
  const batchStage = lc?.stages.find((s) => s.name === "batch")
  const rawBatch = fm["lifecycle-batch"]?.trim()
  const backHref = batchStage?.href ?? (rawBatch && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(rawBatch) ? rawBatch : null)
  const backHtml = backHref ? `<a class="btn" id="backToBatch" href="${escapeHtml(backHref)}" title="back to the batch board">← Batch</a>` : ""
  // comments pinned on the page around the code, on unless the source says `pins: off` (#232); the code view keeps its line comments
  const pins = pinsMarkup(pinsOn(p.frontmatter))
  const css = readFileSync(join(HERE, "../shared/tokens.css"), "utf8") + readFileSync(join(HERE, "../shared/editor.css"), "utf8") + (lc ? readFileSync(join(HERE, "../shared/lifecycle.css"), "utf8") : "") + readFileSync(join(HERE, "pr.css"), "utf8") + pins.css
  const js = readFileSync(join(HERE, "../shared/editor.js"), "utf8") + "\n" + readFileSync(join(HERE, "../shared/threads.js"), "utf8") + "\n" + (lc ? readFileSync(join(HERE, "../shared/lifecycle.js"), "utf8") + "\n" : "") + readFileSync(join(HERE, "disclosure.js"), "utf8") + "\n;\n" + readFileSync(join(HERE, "pr.js"), "utf8") + "\n" + readFileSync(join(HERE, "contextmenu.js"), "utf8")
  const checks = d.checks
  const failed = checks.filter((c) => /FAILURE|ERROR|CANCELLED|TIMED_OUT/.test(c.conclusion)).length
  const passed = checks.filter((c) => c.conclusion === "SUCCESS").length
  const ciTone = !checks.length ? "" : failed ? "bad" : passed === checks.length ? "ok" : "warn"
  // open PRs say whether they are ready for review or still a draft, then where the review stands
  const stateWord = d.state === "MERGED" ? "merged" : d.state === "CLOSED" ? "closed" : [d.draft ? "draft" : "ready", d.decision === "APPROVED" ? "approved" : d.decision === "CHANGES_REQUESTED" ? "changes requested" : ""].filter(Boolean).join(" · ")
  const stateTone = d.state === "MERGED" || d.decision === "APPROVED" ? "ok" : d.state === "CLOSED" || d.decision === "CHANGES_REQUESTED" ? "warn" : ""
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(ide ? `IDE · ${d.title}` : local ? `Branch · ${d.title}` : `PR #${d.number} · ${d.title}`)}</title>
<!-- template: pr · view: ${view} · theme: ${escapeHtml(theme.source)} · source: ${escapeHtml(opts.source)} · head: ${d.headSha} -->
${iconLink(resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)}
<style>
${theme.css}
${MOTION_CSS}
${css}
</style>
</head>
<body class="prb view-${view}${ide ? " ide-only" : ""}">
<div class="app">
<nav class="bar">
${ide ? `<span class="pr-id">IDE</span>
<span class="ttl"><a class="name" href="#" data-goto-tab="overview" title="${escapeHtml(d.repo)} at ${d.headSha}">${escapeHtml(d.repo)}</a> <span class="refs"><code>${d.headSha.slice(0, 10)}</code></span></span>
` : `<span class="pr-id">${local ? `<b>branch</b>` : `PR <b>#${d.number}</b>`}</span>
<span class="ttl"><a class="name" href="#" data-goto-tab="overview" title="Overview of ${escapeHtml(d.title)}">${escapeHtml(title.replace(/^#\d+\s*/, ""))}</a>
<span class="refs" title="${escapeHtml(`merges ${d.head} into ${d.base}, by ${d.author}`)}"><code>${escapeHtml(d.base)}</code> ← <code>${escapeHtml(d.head)}</code> · ${escapeHtml(d.author)}</span></span>
${stack ? `<a class="pill stackp" href="#" data-goto-tab="overview" title="this PR is ${stack.at + 1} of ${stack.prs.length} in a stack on ${escapeHtml(stack.root)}">stack ${stack.at + 1}/${stack.prs.length}</a>` : ""}
${d.state ? `<span class="pill ${stateTone}" id="prState" title="${d.updatedAt ? `on ${d.forge === "gitea" ? "Gitea" : "GitHub"}, last change ${escapeHtml(d.updatedAt)}` : `on ${d.forge === "gitea" ? "Gitea" : "GitHub"}`}">${escapeHtml(stateWord)}</span>` : ""}
${backHtml}${batchHtml}${stackHtml}
${local ? "" : `<a class="pill ${ciTone}" href="#checks" data-goto="checks" title="CI at ${d.headSha.slice(0, 8)}">${checks.length ? `CI ${passed}/${checks.length}${failed ? ` · ${failed} failed` : ""}` : "no CI"}</a>`}
${review ? `<span class="seg" id="viewAs" role="group" aria-label="view as"><button type="button" data-view-as="author">Author</button><button type="button" data-view-as="review">Reviewer</button></span>` : ""}
${local ? (/^https:\/\//.test(d.url ?? "") ? `<a class="pill" href="${escapeHtml(d.url)}" target="_blank" rel="noopener" title="gathered from local git; the review itself lives here, nothing is published from this board">${escapeHtml(hostOf(d.url))} ↗</a>` : `<span class="pill" title="gathered from local git: no forge PR, nothing is published">local</span>`) : `<a class="pill" href="${escapeHtml(d.url)}" target="_blank" rel="noopener" title="${escapeHtml(d.repo)}#${d.number} on ${d.forge === "gitea" ? "Gitea" : "GitHub"}">${d.forge === "gitea" ? "Gitea" : "GitHub"} ↗</a>`}
`}
<a class="pill back" id="ideBack" href="#" hidden></a>
<span class="sp"></span><span id="saved"></span>
${review && !local ? `<button class="btn go" id="publishGo" type="button" title="Final pass, a drafted summary if yours is empty, and the pending review created on ${d.forge === "gitea" ? "Gitea" : "GitHub"} for you to submit (Shift+P)">Prepare the pending review</button>` : ""}
<button class="btn" id="panelToggle" type="button" aria-controls="panel" aria-expanded="true" title="Show or hide the right panel (r)">panel ▸</button>
${pins.button}<button class="btn" id="reset" type="button">reset</button><button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">copy my answers</button>
</nav>
${lc ? `<div class="lcwrap">${lifecycleHtml(lc)}</div>` : ""}
<div class="ide">
<nav class="acts" aria-label="views">
<button type="button" data-tab-go="overview" title="Overview: the reading, findings, claims, linked boards and the description (o)"><span aria-hidden="true">◎</span><i>Overview</i></button>
<button type="button" data-view="files" class="on" title="Changed files (f)"><span aria-hidden="true">▤</span><i>Files</i></button>
<button type="button" data-view="repo" title="The repository at ${d.headSha.slice(0, 8)} (t)"><span aria-hidden="true">⌥</span><i>Repo</i></button>
<button type="button" data-view="commits" title="Commits"><span aria-hidden="true">◉</span><i>Commits</i></button>
${listHtml ? `<button type="button" data-view="batch" title="Every PR of the batch, by lane, each linked to its board (b)"><span aria-hidden="true">≡</span><i>Batch</i></button>\n` : ""}</nav>
<aside class="side" id="side" aria-label="files"></aside>
<main class="ed" id="ed"><div class="tabs" id="tabs" role="tablist"></div><div class="crumbs" id="crumbs"></div><div class="view" id="view"></div></main>
<aside class="panel" id="panel" aria-label="review"></aside>
</div>
${listHtml}<footer class="status" id="status"><span>⎇ ${escapeHtml(d.head)} @ <code>${d.headSha.slice(0, 8)}</code></span>${ide ? "" : `<span>base <code>${escapeHtml(d.base)}</code> @ <code>${d.baseSha.slice(0, 8)}</code></span>`}<span id="gathered">gathered ${escapeHtml(d.gatheredAt.slice(0, 16).replace("T", " "))} UTC</span><span class="sp"></span><span id="pos"></span><span class="dim">${ide ? "Ctrl+click a name for its definition and references · s symbols · t the tree" : "drag line numbers to comment · Alt+click a declaration · Ctrl+click a name for its references · s symbols · n / p findings · ] / [ files · r panel"}</span></footer>
</div>
${pins.body}
<div class="toast" id="toast"></div>
${ERRS_HTML}
<script>${ERRS_SCRIPT}window.BRAINSTORM_KEY=${scriptJson(key)};${opts.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}</script>
<script>window.PR_DATA=${scriptJson(d)};window.PR_BOARD=${scriptJson(board)};</script>
<script>
${pins.js}
${js.replaceAll("</script", "\\x3C/script")}
</script>
</body>
</html>
`
}
