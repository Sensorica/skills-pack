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
import { iconLink, resolveIcon } from "../projectIcon.ts"
import type { PRData } from "./Gather.ts"

const HERE = import.meta.dir

export class PRBoardError extends Error {}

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
    if (!file) throw new PRBoardError(`board-findings ${f.id}: ${f.file} is not a changed file of PR ${d.number}`)
    const side = f.side === "new" ? file.new : file.old
    if (!side || f.line > side.length) throw new PRBoardError(`board-findings ${f.id}: ${f.file} has no line ${f.line} on its ${f.side} side`)
  }
  for (const r of p.review) {
    const file = d.files.find((x) => x.path === r.file)
    if (!file) throw new PRBoardError(`board-review ${r.id}: ${r.file} is not a changed file of PR ${d.number}`)
    const side = r.side === "new" ? file.new : file.old
    if (!side || r.line > side.length) throw new PRBoardError(`board-review ${r.id}: ${r.file} has no line ${r.line} on its ${r.side} side`)
  }
}

const scriptJson = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029")

export function buildPR(src: string, opts: PROptions): string {
  const p = parsePR(src)
  const d = loadData(p, opts.sourcePath)
  checkAnchors(p, d)
  // `view:` (or the older `role:`) picks the view the board opens on; a public build has no review in it at all
  const review = !opts.public
  const view = review && (p.frontmatter.view ?? p.frontmatter.role) !== "author" ? "review" : "author"
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile })
  const theme = opts.public && isAbsolute(t.source) ? { ...t, source: basename(t.source) } : t
  const code = p.frontmatter.code && !opts.public ? relative(dirname(resolve(opts.out)), resolve(dirname(opts.sourcePath), p.frontmatter.code)).split("/").map(encodeURIComponent).join("/") : ""
  const hl = d.hl && !opts.public ? relative(dirname(resolve(opts.out)), resolve(dirname(opts.sourcePath), d.hl)).split("/").map(encodeURIComponent).join("/") : ""
  const xr = d.xr && !opts.public ? relative(dirname(resolve(opts.out)), resolve(dirname(opts.sourcePath), d.xr)).split("/").map(encodeURIComponent).join("/") : ""
  const title = p.title ?? `#${d.number} ${d.title}`
  // each PR of the stack links to its own board when one was built beside this one (pr<N>.html)
  const stack = d.stack ? { ...d.stack, prs: d.stack.prs.map((x) => ({ ...x, board: existsSync(join(dirname(resolve(opts.out)), `pr${x.number}.html`)) || x.number === d.number ? `pr${x.number}.html` : "" })) } : null
  const key = `brainstorm:${basename(opts.out)}`
  // Read only for a review board: an author board carries no disclosure, so a malformed file cannot break it.
  const disc = review ? disclosureFor(dirname(resolve(opts.sourcePath))) : null
  const board = {
    view,
    review,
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
    verdict: review ? (p.verdict ? { ...p.verdict, why: inline(p.verdict.why) } : null) : null,
  }
  const css = readFileSync(join(HERE, "pr.css"), "utf8")
  const js = readFileSync(join(HERE, "pr.js"), "utf8")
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
<title>${escapeHtml(`PR #${d.number} · ${d.title}`)}</title>
<!-- template: pr · view: ${view} · theme: ${escapeHtml(theme.source)} · source: ${escapeHtml(opts.source)} · head: ${d.headSha} -->
${iconLink(resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)}
<style>
${theme.css}
${css}
</style>
</head>
<body class="prb view-${view}">
<div class="app">
<nav class="bar">
<span class="pr-id">PR <b>#${d.number}</b></span>
<span class="ttl"><a class="name" href="#" data-goto-tab="overview" title="Overview of ${escapeHtml(d.title)}">${escapeHtml(title.replace(/^#\d+\s*/, ""))}</a>
<span class="refs" title="${escapeHtml(`merges ${d.head} into ${d.base}, by ${d.author}`)}"><code>${escapeHtml(d.base)}</code> ← <code>${escapeHtml(d.head)}</code> · ${escapeHtml(d.author)}</span></span>
${stack ? `<a class="pill stackp" href="#" data-goto-tab="overview" title="this PR is ${stack.at + 1} of ${stack.prs.length} in a stack on ${escapeHtml(stack.root)}">stack ${stack.at + 1}/${stack.prs.length}</a>` : ""}
${d.state ? `<span class="pill ${stateTone}" id="prState" title="${d.updatedAt ? `on GitHub, last change ${escapeHtml(d.updatedAt)}` : "on GitHub"}">${escapeHtml(stateWord)}</span>` : ""}
<a class="pill ${ciTone}" href="#checks" data-goto="checks" title="CI at ${d.headSha.slice(0, 8)}">${checks.length ? `CI ${passed}/${checks.length}${failed ? ` · ${failed} failed` : ""}` : "no CI"}</a>
${review ? `<span class="seg" id="viewAs" role="group" aria-label="view as"><button type="button" data-view-as="author">Author</button><button type="button" data-view-as="review">Reviewer</button></span>` : ""}
<a class="pill" href="${escapeHtml(d.url)}" target="_blank" rel="noopener" title="${escapeHtml(d.repo)}#${d.number} on GitHub">GitHub ↗</a>
<span class="sp"></span><span id="saved"></span>
${review ? `<button class="btn go" id="publishGo" type="button" title="Final pass, a drafted summary if yours is empty, and the pending review created on GitHub for you to submit (Shift+P)">Prepare the pending review</button>` : ""}
<button class="btn" id="panelToggle" type="button" aria-controls="panel" aria-expanded="true" title="Show or hide the right panel (r)">panel ▸</button>
<button class="btn" id="reset" type="button">reset</button><button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">copy my answers</button>
</nav>
<div class="ide">
<nav class="acts" aria-label="views">
<button type="button" data-tab-go="overview" title="Overview: the reading, findings, claims, linked boards and the description (o)"><span aria-hidden="true">◎</span><i>Overview</i></button>
<button type="button" data-view="files" class="on" title="Changed files (f)"><span aria-hidden="true">▤</span><i>Files</i></button>
<button type="button" data-view="repo" title="The repository at ${d.headSha.slice(0, 8)} (t)"><span aria-hidden="true">⌥</span><i>Repo</i></button>
<button type="button" data-view="commits" title="Commits"><span aria-hidden="true">◉</span><i>Commits</i></button>
</nav>
<aside class="side" id="side" aria-label="files"></aside>
<main class="ed" id="ed"><div class="tabs" id="tabs" role="tablist"></div><div class="crumbs" id="crumbs"></div><div class="view" id="view"></div></main>
<aside class="panel" id="panel" aria-label="review"></aside>
</div>
<footer class="status" id="status"><span>⎇ ${escapeHtml(d.head)} @ <code>${d.headSha.slice(0, 8)}</code></span><span>base <code>${escapeHtml(d.base)}</code> @ <code>${d.baseSha.slice(0, 8)}</code></span><span id="gathered">gathered ${escapeHtml(d.gatheredAt.slice(0, 16).replace("T", " "))} UTC</span><span class="sp"></span><span id="pos"></span><span class="dim">drag line numbers to comment · Alt+click a declaration · n / p findings · ] / [ files · r panel</span></footer>
</div>
<div class="toast" id="toast"></div>
<div class="errs" id="errs" role="alert"></div>
<script>(function(){function show(m){var e=document.getElementById("errs");e.style.display="block";e.textContent+=(e.textContent?"\\n":"")+"board error: "+m}window.addEventListener("error",function(ev){show(ev.message)});window.addEventListener("unhandledrejection",function(ev){show(String(ev.reason&&ev.reason.message||ev.reason))})})();window.BRAINSTORM_KEY=${scriptJson(key)};${opts.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}</script>
<script>window.PR_DATA=${scriptJson(d)};window.PR_BOARD=${scriptJson(board)};</script>
<script>
${js.replaceAll("</script", "\\x3C/script")}
</script>
</body>
</html>
`
}
