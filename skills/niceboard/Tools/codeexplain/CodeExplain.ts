/**
 * codeexplain/CodeExplain.ts: the CodeExplain Niceboard template (#229). One page per explanation, built from
 * one model of a codebase at a sha and read through three linked surfaces:
 *
 *   Maps       the navigable C4 maps of the architecture template (architecture/maps.ts, maps.js): Context,
 *              Containers and Components walked in place; a box opens its component, and its page, in the panel
 *   Pages      DeepWiki pages, one per subsystem, reached from its box: prose and diagrams, every claim about the
 *              code a `path:line` citation that resolves at the board's sha; a citation opens the CodeMap there
 *   CodeMap    the shared editor (shared/editor.js, the PR and interfaces boards' gestures): the cited files read
 *              at the sha and highlighted, a trace's numbered, nested steps as cards under their lines, each step
 *              back to its box, predict-then-reveal checks, and a thread on any line ("explain this" or discuss);
 *              the agent's findings as the PR board's cards under their lines (shared/findings.js), a badge on their
 *              file and a list in the side, kept, dismissed or replied to
 *
 * The build reads every file the model cites with `git show <sha>:<path>`, so the board shows that commit whatever
 * the working tree holds, and a component, a page, a step or a citation naming a component the model lacks, a file
 * the commit lacks or a line past its end stops it. Owned by `code-explain/Workflows/Board.md`. It speaks the Live
 * contract of every board (`.bar`, `#copyAll`, `#saved`, BRAINSTORM_KEY, window.brainstormAnswers, brainstormItems).
 */
import { chantierMeta } from "../chantier.ts"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path"
import { COPY_SCRIPT, escapeHtml, inline, render } from "../render/RenderMarkdown.ts"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "../render/DiagramViewer.ts"
import { resolveTheme } from "../render/projectTheme.ts"
import { iconLink, resolveIcon } from "../projectIcon.ts"
import { SHARED_JS, linkContext, localTarget } from "../Board.ts"
import { ERRS_HTML, ERRS_SCRIPT } from "../render/ErrorBanner.ts"
import { pinsMarkup, pinsOn } from "../shared/pinkeys.ts"
import { highlightLines } from "../shared/highlight.ts"
import { chrome, langOf, type Lang } from "../shared/chrome.ts"
import { parseThreadAnswers, ThreadsError, type ThreadAnswers } from "../shared/threads.ts"
import { drawMaps } from "../architecture/maps.ts"
import type { Component } from "../architecture/parse.ts"
import { CODELINK_CSS, codeLink } from "../shared/codelink.ts"
import { SEVERITIES } from "../shared/findings.ts"
import { type CodeExplainDoc, type Ref, type Step, citesOf, CodeExplainError, flatSteps, parseCodeExplain, refOf } from "./parse.ts"
import { type ArchiveNote, type ConceptEntry, type LookupOptions, type OtherBoard, archiveNotes, componentConcepts, componentOfStep, conceptIndex, conceptKey, elsewhere, indexJson, notesFor } from "./concepts.ts"

const HERE = import.meta.dir

export type CodeExplainOptions = {
  out: string; source: string; sourcePath?: string; themeFile?: string; iconFile?: string; public?: boolean; drawer?: boolean; noDiagrams?: boolean
  /** where the other explain boards and the Knowledge Archive are looked up (the Catalogue's roots and the archive by default) */
  lookup?: LookupOptions
  /** where the concept index is written (`<source>.concepts.json`, by Board.ts); nothing is written when absent */
  indexOut?: string
  /** a warning that does not stop the build (a book chapter the commit lacks); stderr by default */
  warn?: (message: string) => void
}

const scriptJson = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029")
const git = (root: string, args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 })

/** The repository the source explains: `repo:` beside the source, or the source's own git root. */
export function repoRoot(doc: CodeExplainDoc, opts: CodeExplainOptions): string {
  const from = dirname(resolve(opts.sourcePath ?? opts.out))
  const dir = doc.repo ? resolve(from, doc.repo) : from
  try { return git(dir, ["rev-parse", "--show-toplevel"]).trim() } catch { throw new CodeExplainError(`${doc.repo ? `repo: ${doc.repo}` : "the source"} is not inside a git repository, so there is no commit to read the code at`) }
}

/** The files the model cites, read at its sha; a missing file or a line past the end stops the build, naming where it was cited. */
export function readAtSha(root: string, sha: string, refs: { ref: Ref; from: string }[]): { full: string; files: Map<string, string> } {
  let full: string
  try { full = git(root, ["rev-parse", "--verify", `${sha}^{commit}`]).trim() } catch { throw new CodeExplainError(`sha ${sha} is not a commit of ${root}`) }
  const files = new Map<string, string>()
  for (const { ref, from } of refs) {
    if (!files.has(ref.path)) {
      try { files.set(ref.path, git(root, ["show", `${full}:${ref.path}`])) } catch { throw new CodeExplainError(`${from}: ${ref.text} names ${ref.path}, which is not in ${full.slice(0, 10)}`) }
    }
    const n = files.get(ref.path)!.replace(/\n$/, "").split("\n").length
    if (ref.to > n) throw new CodeExplainError(`${from}: ${ref.text} goes past the end of ${ref.path}, which has ${n} lines at ${full.slice(0, 10)}`)
  }
  return { full, files }
}

/** Every reference of the model with where it came from, for the build's checks and error messages. */
export function refsOf(doc: CodeExplainDoc): { ref: Ref; from: string }[] {
  const out: { ref: Ref; from: string }[] = []
  for (const c of doc.components) for (const t of c.code) {
    const ref = refOf(t)
    if (!ref) throw new CodeExplainError(`board-components ${c.id}: code ${t} is not a citation: write path:line or path:a-b, a after or at b`)
    out.push({ ref, from: `board-components ${c.id}` })
  }
  for (const p of doc.pages) for (const r of p.cites) out.push({ ref: r, from: `board-pages ${p.id}` })
  // the intro's and the sections' prose link their citations too (citeSpans), so they are checked the same way
  for (const p of doc.intro) if (p.kind === "markdown") for (const r of citesOf(p.text)) out.push({ ref: r, from: "the intro" })
  for (const sec of doc.sections) for (const p of sec.parts) if (p.kind === "markdown") for (const r of citesOf(p.text)) out.push({ ref: r, from: `section ${sec.title}` })
  for (const t of doc.traces) for (const s of flatSteps(t.steps)) out.push({ ref: s.at, from: `board-traces ${t.id} step ${s.n}` })
  // a finding sits on one line of a file at the sha: checked as a citation of that line, and its file is on the board
  for (const f of doc.findings) out.push({ ref: refOf(`${f.file}:${f.line}`)!, from: `board-findings ${f.id}` })
  return out
}

export { componentOfStep }

/** Where a book chapter sends the reader: an http(s) address as written; a path is checked at the sha, opened in the IDE when one is built, else in the working tree. */
export function bookLink(book: string, at: string, root: string, sha: string, opts: CodeExplainOptions, warn: (m: string) => void): { href: string; label: string } | null {
  if (/^https?:\/\//.test(book)) return { href: book, label: book }
  const path = book.replace(/^\.\//, "")
  if (path.startsWith("/") || path.startsWith("~") || path.split("/").includes("..")) { warn(`${at}: book ${book} must be a path inside the repository or an http(s) address`); return null }
  let kind = ""
  try { kind = git(root, ["cat-file", "-t", `${sha}:${path}`]).trim() } catch {}
  if (!kind) { warn(`${at}: book ${book} is not in ${sha.slice(0, 10)}, so the page names no chapter`); return null }
  if (opts.public) return null
  if (kind === "blob") { const l = codeLink(`${path}:1`, { sourcePath: opts.sourcePath, out: opts.out, sha, root }); if (l.href) return { href: l.href, label: path } }
  const target = localTarget(join(root, path), linkContext(opts.sourcePath ?? opts.out, opts.out, opts.themeFile, opts.iconFile))
  if (!target) return { href: "", label: path }
  return { href: relative(dirname(resolve(opts.out)), target).split("/").map(encodeURIComponent).join("/"), label: path }
}

/** How far the board's sha is from the repository's default-branch head: commits behind, and which cited files changed since. */
export function staleness(root: string, sha: string, paths: string[]): { head: string; branch: string; behind: number; changed: string[] } | null {
  const tryGit = (args: string[]) => { try { return git(root, args).trim() } catch { return "" } }
  // the default branch: what origin names as its HEAD, else origin's main or master, else a local one, else what is checked out
  const has = (ref: string) => !!tryGit(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])
  const branch = tryGit(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]) || ["origin/main", "origin/master", "main", "master"].find(has) || tryGit(["symbolic-ref", "--short", "HEAD"]) || "HEAD"
  const head = tryGit(["rev-parse", "--verify", `${branch}^{commit}`])
  if (!head || head === sha) return head ? { head, branch, behind: 0, changed: [] } : null
  const behind = Number(tryGit(["rev-list", "--count", `${sha}..${head}`]) || 0)
  // what the default branch changed since the two parted (three dots): a cited file the board's own side changed is not "changed since"
  const changed = paths.length ? tryGit(["diff", "--name-only", `${sha}...${head}`, "--", ...paths]).split("\n").filter(Boolean).sort() : []
  return { head, branch, behind, changed }
}

const cite = (r: Ref) => `<a class="cite" href="#" data-cite="${escapeHtml(r.text)}" title="open ${escapeHtml(r.text)} in the CodeMap"><code>${escapeHtml(r.text)}</code></a>`
const unescapeHtml = (t: string) => t.replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"')
/** A page body's code spans that are citations become links into the CodeMap; any other code span stays code, and a snippet's header link is left as it is. */
function citeSpans(html: string): string {
  return html.replace(/(<a class="cite"[^>]*>)?<code>([^<]+)<\/code>/g, (all, linked: string | undefined, t: string) => {
    if (linked) return all
    const r = refOf(unescapeHtml(t))
    return r ? cite(r) : all
  })
}

/** The most lines a snippet shows; a longer range stays readable as a link inside a sentence, or as a CodeMap trace. */
export const MAX_SNIPPET_LINES = 40
/** A paragraph whose only content is one code span: rendered markdown, so a code span inside a fence or a sentence never matches. */
const SNIPPET = /<p>\s*<code>([^<]+)<\/code>\s*<\/p>/g
/** The citations of a markdown text that stand alone on their own line, each shown on the board as the code it names. */
export function snippetsOf(markdown: string): Ref[] {
  return [...render(markdown).matchAll(SNIPPET)].map((m) => refOf(unescapeHtml(m[1]!))).filter((r): r is Ref => !!r)
}
/** Every snippet of the model, with where it came from; one over the limit stops the build, naming the page and the citation. */
export function checkSnippets(doc: CodeExplainDoc): void {
  const texts = [...doc.pages.map((p) => ({ text: p.body, from: `board-pages ${p.id}` })), ...doc.intro.flatMap((p) => (p.kind === "markdown" ? [{ text: p.text, from: "the intro" }] : [])), ...doc.sections.flatMap((s) => s.parts.flatMap((p) => (p.kind === "markdown" ? [{ text: p.text, from: `section ${s.title}` }] : [])))]
  for (const { text, from } of texts) for (const r of snippetsOf(text)) {
    const n = r.to - r.from + 1
    if (n > MAX_SNIPPET_LINES) throw new CodeExplainError(`${from}: the snippet ${r.text} shows ${n} lines; a snippet shows at most ${MAX_SNIPPET_LINES}, so cite a narrower range, or cite it inside a sentence to keep it a link`)
  }
}
/** A standalone citation as a block of its lines, coloured in the file's language, under a header that opens the CodeMap there; the line count is in the board's language (shared/chrome.json). */
const snippetHtml = (r: Ref, lines: string[], lang: Lang) => `<figure class="snip" data-snippet="${escapeHtml(r.text)}"><figcaption>${cite(r)} <span class="dim">${escapeHtml(r.from === r.to ? chrome(lang, "cx.snip.line", { n: r.from }) : chrome(lang, "cx.snip.lines", { from: r.from, to: r.to }))}</span></figcaption><pre><code>${lines.slice(r.from - 1, r.to).map((l, i) => `<span class="ln"><i>${r.from + i}</i>${l || " "}</span>`).join("")}</code></pre></figure>`
/** Rendered prose with its standalone citations as snippets, read from the highlighted files at the sha, then every other citation as a link. */
const proseHtml = (markdown: string, lit: Map<string, string[]>, lang: Lang) => citeSpans(render(markdown).replace(SNIPPET, (all, t: string) => {
  const r = refOf(unescapeHtml(t))
  return r && lit.has(r.path) ? snippetHtml(r, lit.get(r.path)!, lang) : all
}))
// a concept is a button: it opens the concept beside the page, with where else it lives
const chips = (xs: string[]) => (xs.length ? `<span class="concepts">${xs.map((c) => `<button type="button" class="concept" data-concept="${escapeHtml(conceptKey(c))}" title="where else ${escapeHtml(c)} lives">${escapeHtml(c)}</button>`).join("")}</span>` : "")
const open = (c: Component) => `<a href="#c-${escapeHtml(c.id)}" data-open="${escapeHtml(c.id)}">${escapeHtml(c.name)}</a>`

/** A thread's mount, filled by codeexplain.js; hidden until the reader opens it or it holds something (the architecture template's, shared/threads.js). */
const threadMount = (anchor: string, what: string) => `<div class="thrbox"><button type="button" class="thr-open" data-thr-open="${escapeHtml(anchor)}" title="discuss ${escapeHtml(what)} with the agent">💬 thread</button><div class="thr-mount" data-anchor="${escapeHtml(anchor)}" hidden></div></div>`

/** A component's section: the panel shows it when its box is clicked, with its page under it. */
function specHtml(c: Component, doc: CodeExplainDoc, concepts: string[]): string {
  const byId = new Map(doc.components.map((x) => [x.id, x]))
  const out = doc.relations.filter((r) => r.from === c.id), inn = doc.relations.filter((r) => r.to === c.id)
  const kids = doc.components.filter((x) => x.parent === c.id)
  const page = doc.pages.find((p) => p.covers.includes(c.id))
  const rel = (other: string, says?: string) => `<li>${open(byId.get(other)!)}${says ? `: ${inline(says)}` : ""}</li>`
  return `<h3>${escapeHtml(c.name)} <span class="dim">${escapeHtml(c.level)} · ${escapeHtml(c.kind)}</span></h3><dl>
${c.does ? `<dt>Does</dt><dd>${render(c.does)}</dd>` : ""}
${c.tech ? `<dt>Technology</dt><dd>${inline(c.tech)}</dd>` : ""}
${concepts.length ? `<dt>Concepts</dt><dd>${chips(concepts)}</dd>` : ""}
${c.code.length ? `<dt>Code</dt><dd>${c.code.map((x) => cite(refOf(x)!)).join(" ")}</dd>` : ""}
${page ? `<dt>Page</dt><dd><a href="#p-${escapeHtml(page.id)}" data-page="${escapeHtml(page.id)}">${inline(page.title)}</a></dd>` : ""}
${c.parent ? `<dt>Part of</dt><dd>${open(byId.get(c.parent)!)}</dd>` : ""}
${kids.length ? `<dt>Holds</dt><dd><ul>${kids.map((k) => `<li>${open(k)}</li>`).join("")}</ul></dd>` : ""}
${out.length ? `<dt>Talks to</dt><dd><ul>${out.map((r) => rel(r.to, r.says)).join("")}</ul></dd>` : ""}
${inn.length ? `<dt>Called by</dt><dd><ul>${inn.map((r) => rel(r.from, r.says)).join("")}</ul></dd>` : ""}
<dt>Thread</dt><dd>${threadMount(`c:${c.id}`, c.name)}</dd>
</dl>`
}

export function buildCodeExplain(src: string, opts: CodeExplainOptions): string {
  const doc = parseCodeExplain(src)
  const root = repoRoot(doc, opts)
  const { full, files } = readAtSha(root, doc.sha, refsOf(doc))
  // a snippet is checked as a citation first (the file and its lines exist at the sha), then for its length
  checkSnippets(doc)
  const paths = [...files.keys()].sort()
  // each cited file highlighted once, for the CodeMap and for the snippets on the pages and in the prose
  const lang = langOf(doc.lang)
  const lit = new Map(paths.map((p) => [p, highlightLines(files.get(p)!.replace(/\n$/, ""), p)]))
  const warn = opts.warn ?? ((m: string) => console.error(`Board: warning: ${m}`))
  // the concepts: what this board says about each, written beside the source for the graph, and where else each lives
  const index = conceptIndex(doc, full, basename(root), opts.source)
  if (opts.indexOut) writeFileSync(opts.indexOut, indexJson(index))
  const others: Map<string, OtherBoard[]> = opts.public ? new Map() : elsewhere(index.concepts.map((c) => c.key), opts.sourcePath, opts.lookup)
  const notes: ArchiveNote[] = opts.public ? [] : archiveNotes(opts.lookup?.knowledgeDir)
  const links = opts.public ? null : linkContext(opts.sourcePath ?? opts.out, opts.out, opts.themeFile, opts.iconFile)
  const hrefOf = (target: string | null) => (target ? relative(dirname(resolve(opts.out)), target).split("/").map(encodeURIComponent).join("/") : "")
  const docBook = doc.book ? bookLink(doc.book, "the frontmatter", root, full, opts, warn) : null
  const bookOf = new Map(doc.pages.map((p) => [p.id, p.book ? bookLink(p.book, `board-pages ${p.id}`, root, full, opts, warn) : docBook]))
  const stale = staleness(root, full, paths)
  const compConcepts = componentConcepts(doc)
  // a thread is answered on a line or a component the board shows, or the build stops
  const anchors = new Set<string>(doc.components.map((c) => `c:${c.id}`))
  for (const p of paths) files.get(p)!.replace(/\n$/, "").split("\n").forEach((_, k) => anchors.add(`l:${p}#R${k + 1}`))
  let answers: ThreadAnswers = {}
  if (doc.threads) try { answers = parseThreadAnswers(doc.threads.data, doc.threads.line, anchors) } catch (e) { if (e instanceof ThreadsError) throw new CodeExplainError(e.message); throw e }
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile, lang: doc.lang })
  const theme = opts.public && isAbsolute(t.source) ? { ...t, source: basename(t.source) } : t
  const key = `brainstorm:${basename(opts.out)}`
  const title = doc.title.replace(/[*_`]/g, "")
  const { context, fig, store } = drawMaps(doc, opts.noDiagrams ?? false)
  const pageOf = Object.fromEntries(doc.pages.flatMap((p) => p.covers.map((c) => [c, p.id])))
  const named = (xs: string[]) => xs.map((c) => ({ key: conceptKey(c), name: c }))
  const flat = (tr: CodeExplainDoc["traces"][number]) => flatSteps(tr.steps).map((s) => ({ n: s.n, depth: s.n.split(".").length - 1, path: s.at.path, from: s.at.from, to: s.at.to, ref: s.at.text, note: inline(s.note), component: componentOfStep(s, doc.components) ?? null, concepts: named(s.concepts) }))
  // the IDE instance at this sha, which the CodeMap opens a file in at its lines (shared/codelink.ts); a note when there is none
  const ide = opts.public || !paths.length ? null : codeLink(`${paths[0]}:1`, { sourcePath: opts.sourcePath, out: opts.out, sha: full, root })
  const model = {
    title,
    sha: full,
    ide: ide?.href ? ide.href.split("#")[0] : "",
    ideNote: ide && !ide.href ? ide.note ?? "" : "",
    // an instance not built yet is a step to take: the note is soft and its title says how (#247)
    ideHint: ide && ide.state === "unbuilt" ? ide.hint ?? "" : "",
    lang: doc.lang,
    files: Object.fromEntries(paths.map((p) => [p, { lines: lit.get(p)!, plain: files.get(p)!.replace(/\n$/, "").split("\n") }])),
    components: doc.components.map((c) => ({ id: c.id, name: c.name, level: c.level, parent: c.parent ?? null })),
    pageOf,
    pages: doc.pages.map((p) => ({ id: p.id, title: p.title.replace(/[*_`]/g, ""), concepts: p.concepts })),
    traces: doc.traces.map((tr) => ({ id: tr.id, title: inline(tr.title), plain: tr.title.replace(/[*_`]/g, ""), question: tr.question ? inline(tr.question) : "", guide: tr.guide ? citeSpans(render(tr.guide)) : "", concepts: named(tr.concepts), steps: flat(tr), checks: tr.checks.map((c, i) => ({ id: `${tr.id}/k${i + 1}`, q: inline(c.q), plainQ: c.q, options: c.options.map(inline), plain: c.options, answer: c.answer, why: c.why ? inline(c.why) : "", after: c.after ?? null })) })),
    concepts: doc.concepts,
    // worst first, then by file and line, as the PR board orders them
    findings: [...doc.findings].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line)).map((f) => ({ ...f, title: inline(f.title), body: f.body ? render(f.body) : "", ...(f.revised ? { revised: inline(f.revised) } : {}) })),
    answers,
  }
  // pages in reading order: each parent, then the pages under it, depth first, the source's order kept among siblings
  const pageById = new Map(doc.pages.map((p) => [p.id, p]))
  const depthOf = (p: CodeExplainDoc["pages"][number]): number => (p.parent ? 1 + depthOf(pageById.get(p.parent)!) : 0)
  const ordered: CodeExplainDoc["pages"] = []
  const visit = (parent: string | undefined) => { for (const p of doc.pages) if (p.parent === parent) { ordered.push(p); visit(p.id) } }
  visit(undefined)
  const pageLink = (p: CodeExplainDoc["pages"][number]) => `<a href="#p-${escapeHtml(p.id)}" data-page="${escapeHtml(p.id)}">${inline(p.title)}</a>`
  const bookHtml = (b: { href: string; label: string } | null | undefined) => (!b ? "" : b.href ? ` <a class="book" href="${escapeHtml(b.href)}" target="_blank" rel="noopener" title="the CodeDocs chapter on this subsystem: ${escapeHtml(b.label)}">📖 the book</a>` : ` <span class="book" title="the CodeDocs chapter on this subsystem">📖 <code>${escapeHtml(b.label)}</code></span>`)
  const pageHtml = (p: CodeExplainDoc["pages"][number]) => {
    const covers = p.covers.map((id) => doc.components.find((c) => c.id === id)!)
    const kids = doc.pages.filter((x) => x.parent === p.id)
    const up = p.parent ? pageById.get(p.parent)! : null
    return `<article class="wiki${up ? " nested" : ""}" id="p-${escapeHtml(p.id)}" data-page-id="${escapeHtml(p.id)}" data-concepts="${escapeHtml(p.concepts.join(","))}" style="--depth:${depthOf(p)}"><h3>${inline(p.title)}</h3>${p.purpose ? `<p class="purpose">${inline(p.purpose)}</p>` : ""}<p class="wmeta">${up ? `under ${pageLink(up)} · ` : ""}${covers.length ? `covers ${covers.map(open).join(", ")} <button type="button" class="btn ring" data-ring="${escapeHtml(p.covers.join(","))}" title="show on the map">⊙ on the map</button>` : ""}${chips(p.concepts)}${bookHtml(bookOf.get(p.id))}</p><div class="prose">${proseHtml(p.body, lit, lang)}</div>${kids.length ? `<p class="wkids">Pages under it: ${kids.map(pageLink).join(", ")}</p>` : ""}</article>`
  }
  const MAX_CITES = 12
  const conceptHtml = (e: ConceptEntry) => {
    const here = [
      ...e.components.map((c) => `<li>component ${open(doc.components.find((x) => x.id === c.id)!)}</li>`),
      ...e.pages.map((x) => `<li>page ${pageLink(pageById.get(x.id)!)}</li>`),
      ...e.traces.map((x) => `<li>trace <a href="#codemap" data-trace-link="${escapeHtml(x.id)}">${escapeHtml(x.title)}</a></li>`),
      ...e.steps.map((x) => `<li>step ${escapeHtml(x.n)} of <a href="#codemap" data-trace-link="${escapeHtml(x.trace)}" data-step-n="${escapeHtml(x.n)}">${escapeHtml(doc.traces.find((t) => t.id === x.trace)!.title.replace(/[*_`]/g, ""))}</a></li>`),
    ]
    const cites = e.citations.slice(0, MAX_CITES).map((c) => cite(refOf(c)!)).join(" ") + (e.citations.length > MAX_CITES ? ` <span class="dim">and ${e.citations.length - MAX_CITES} more</span>` : "")
    const other = others.get(e.key) ?? []
    const otherHtml = other.length
      ? `<ul>${other.map((o) => { const href = hrefOf(o.board ?? (links ? localTarget(o.source, links) : null)); const c = o.concepts.get(e.key)!; return `<li>${href ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener">${escapeHtml(o.title)}</a>` : escapeHtml(o.title)} <span class="dim">${escapeHtml(o.project)}${c.pages.length ? ` · ${escapeHtml(c.pages.join(", "))}` : ""}</span></li>` }).join("")}</ul>`
      : `<p class="dim">${opts.public ? "Not looked up on a public board." : "No other explain board on this machine names it."}</p>`
    const ns = notesFor(e.key, notes)
    const noteHtml = ns.length
      ? `<ul>${ns.map((n) => { const href = hrefOf(links ? localTarget(n.path, links) : null); return `<li>${href ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener">${escapeHtml(n.title)}</a>` : escapeHtml(n.title)} <span class="dim">${escapeHtml(n.type)} · ${escapeHtml(n.slug)}</span></li>` }).join("")}</ul>`
      : `<p class="dim">${opts.public ? "Not looked up on a public board." : "No note in the Knowledge Archive reads as this concept, by title, slug or alias."}</p>`
    return `<section class="cpt" id="k-${escapeHtml(e.key)}" data-concept-key="${escapeHtml(e.key)}"><h3>${escapeHtml(e.name)} <span class="dim">concept</span></h3><dl>
<dt>On this board</dt><dd>${here.length ? `<ul>${here.join("")}</ul>` : `<p class="dim">${e.board ? "Named by the board as a whole." : ""}</p>`}</dd>
${e.citations.length ? `<dt>Cited at</dt><dd>${cites}</dd>` : ""}
<dt>Other explain boards</dt><dd>${otherHtml}</dd>
<dt>Knowledge Archive</dt><dd>${noteHtml}</dd>
</dl></section>`
  }
  const specs = doc.components.map((c) => `<section class="spec lv-${c.level}" id="c-${escapeHtml(c.id)}" data-spec="${escapeHtml(c.id)}">${specHtml(c, doc, compConcepts.get(c.id) ?? [])}</section>`).join("\n")
  const toc = [
    { id: "maps", label: "Map" },
    { id: "pages", label: `Pages <b>${doc.pages.length}</b>` },
    ...ordered.map((p) => ({ id: `p-${p.id}`, label: inline(p.title), sub: true, depth: depthOf(p) })),
    { id: "components", label: `Components <b>${doc.components.length}</b>` },
    { id: "concepts", label: `Concepts <b>${index.concepts.length}</b>` },
    { id: "codemap", label: `CodeMap <b>${doc.traces.length}</b>`, view: "codemap" },
    ...(doc.findings.length ? [{ id: "codemap", label: `Findings <b>${doc.findings.length}</b>`, view: "codemap", sub: true }] : []),
    { id: "anything-else", label: "Anything else" },
  ]
  const staleHtml = !stale ? "" : stale.head === full ? ` · the head of <code>${escapeHtml(stale.branch)}</code> when built` : ` · <span class="stale${stale.changed.length ? " changed" : ""}">${stale.behind} commit${stale.behind === 1 ? "" : "s"} behind <code>${escapeHtml(stale.branch)}</code> (<code>${stale.head.slice(0, 10)}</code>) when built; ${stale.changed.length ? `${stale.changed.length} of the cited files changed since: ${stale.changed.map((f) => `<code>${escapeHtml(f)}</code>`).join(", ")}` : "none of the cited files changed since"}</span>`
  const intro = doc.intro.map((p) => (p.kind === "markdown" ? `<div class="prose">${proseHtml(p.text, lit, lang)}</div>` : p.kind === "mermaid" ? `<div class="prose">${render("```mermaid\n" + p.source + "\n```")}</div>` : "")).join("\n")
  const prose = doc.sections.filter((s) => s.parts.some((p) => p.kind === "markdown" || p.kind === "mermaid"))
  const sectionProse = (s: (typeof doc.sections)[number]) => s.parts.map((p) => (p.kind === "markdown" ? `<div class="prose">${proseHtml(p.text, lit, lang)}</div>` : p.kind === "mermaid" ? `<div class="prose">${render("```mermaid\n" + p.source + "\n```")}</div>` : "")).join("")
  const drawn = intro + doc.pages.map((p) => render(p.body)).join("") + prose.map(sectionProse).join("")
  const hasDiagram = /data-zoom/.test(drawn)
  const inlined = (f: string) => readFileSync(join(HERE, f), "utf8").replaceAll("</script", "\\x3C/script")
  // comments pinned on any part of the page, on by default (#232; `pins: off` in the frontmatter turns them off)
  const pins = pinsMarkup(pinsOn(doc.frontmatter))
  const css = ["../shared/tokens.css", "../shared/spec.css", "../shared/editor.css", "../shared/threads.css", "../shared/findings.css", "../architecture/maps.css", "codeexplain.css"].map((f) => readFileSync(join(HERE, f), "utf8")).join("\n") + pins.css
  const concepts = index.concepts.map((c) => c.name)
  const page = `<!doctype html>
<html lang="${doc.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${chantierMeta(src)}
<title>${escapeHtml(title)}</title>
<!-- template: codeexplain · theme: ${escapeHtml(theme.source)} · source: ${escapeHtml(opts.source)} · sha: ${full} · concepts: ${escapeHtml(concepts.join(", "))} -->
<meta name="concepts" content="${escapeHtml(concepts.join(","))}">
${iconLink(resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)}
<style>
${theme.css}
${css}
${VIEWER_CSS}
${CODELINK_CSS}
</style>
</head>
<body class="codeexplain" data-lang="${doc.lang}">
<nav class="bar"><button type="button" class="name" data-top title="back to the top">${escapeHtml(title)}</button><span class="pill sha${stale && stale.changed.length ? " stale" : ""}" title="every file on this board is read at this commit${stale && stale.behind ? `; ${stale.behind} commits behind ${escapeHtml(stale.branch)}` : ""}">@ <code>${full.slice(0, 10)}</code></span><span class="views" role="tablist"><button type="button" class="on" data-view="explore" title="the map, the pages and the components (e)">Explore</button><button type="button" data-view="codemap" title="the traces through the code (m)">CodeMap</button></span><span class="sp"></span><span id="saved"></span>${pins.button}<button class="btn" id="reset" type="button">reset</button><button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">copy my answers</button></nav>
<div class="rwrap">
<aside class="rail"><nav>${toc.map((x) => `<a href="#${x.id}"${"sub" in x ? ` class="sub"${"depth" in x && x.depth ? ` style="--depth:${x.depth}"` : ""}` : ""}${"view" in x ? ` data-view-link="${x.view}"` : ""}>${x.label}</a>`).join("")}</nav>${concepts.length ? `<div class="rconcepts"><b>Concepts</b>${chips(concepts)}</div>` : ""}<p class="hint">A box on the map opens its component and its page; a <code>path:line</code> on a page opens the CodeMap there; each step of a trace leads back to its box. Click a line number in the CodeMap to ask about that line. <kbd>e</kbd> and <kbd>m</kbd> switch the views, <kbd>c</kbd> comments on any part of the page, <kbd>j</kbd> <kbd>k</kbd> walk a trace's steps.</p></aside>
<main>
<header><div class="kicker">Code explained</div><h1>${inline(doc.title)}</h1><p class="shaline">Read at <code>${full}</code>${staleHtml}</p>${intro}</header>
<div id="explore">
<section id="maps"><h2>Map</h2>${fig(context)}</section>
<section id="pages"><h2>Pages</h2>${doc.pages.length ? ordered.map(pageHtml).join("\n") : `<p class="later">No page in the source yet.</p>`}</section>
<section id="components"><h2>Components</h2><p class="lede">Every box on the map, with its code and its page. A box opens the same section beside the page.</p>${specs}</section>
<section id="concepts"><h2>Concepts</h2><p class="lede">What this board is about, where on the board each concept is, and where else it lives: the other explain boards on this machine that name it, and its note in the Knowledge Archive. A concept anywhere on the board opens the same section beside the page.</p>${index.concepts.length ? index.concepts.map(conceptHtml).join("\n") : `<p class="later">The source names no concept yet: <code>concepts:</code> in its frontmatter, on a page, a trace or a step.</p>`}</section>
${prose.map((s) => `<section class="sect" id="${s.id}"><h2>${inline(s.title)}</h2>${sectionProse(s)}</section>`).join("\n")}
</div>
<section id="codemap" hidden><h2>CodeMap</h2>
<div class="cm">
<aside class="side" id="side" aria-label="files"></aside>
<div class="ed"><div class="crumbs" id="pos"></div><div class="view" id="view"></div></div>
<aside class="steps" id="steps" aria-label="traces"></aside>
</div>
</section>
<h2 id="anything-else">Anything else</h2>
<textarea id="comment" rows="3" placeholder="General comments on this explanation…"></textarea>
<p class="src">Source: <code>${escapeHtml(opts.source)}</code> · theme: ${escapeHtml(theme.source)}</p>
</main>
<aside class="panel" id="panel" hidden aria-live="polite"></aside>
</div>
${store}
${hasDiagram ? viewerHtml("btn") : ""}
${pins.body}
<div class="toast" id="toast"></div>
${ERRS_HTML}
<script>${ERRS_SCRIPT}window.BRAINSTORM_KEY=${scriptJson(key)};window.CX_MODEL=${scriptJson(model)};${opts.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}</script>
<script>
${inlined("../shared/fuzzy.js")}
${inlined("../shared/editor.js")}
${SHARED_JS}
${inlined("../shared/panel.js")}
${inlined("../shared/threads.js")}
${inlined("../shared/findings.js")}
${inlined("../architecture/maps.js")}
${pins.js}
</script>
<script>
${inlined("codeexplain.js")}
</script>
${hasDiagram ? `<script>\n${VIEWER_SCRIPT}\n</script>` : ""}
</body>
</html>
`
  // a fenced block anywhere (prose, a component, a trace guide in the model, a finding) draws a Copy button
  // (render/RenderMarkdown.ts); the page then carries the one document-level script that makes every one of them copy
  return /(?:<|\\u003c)button class=\\?"copy\\?"/.test(page) ? page.replace("</body>\n</html>\n", `${COPY_SCRIPT}\n</body>\n</html>\n`) : page
}

export { isCodeExplainSource, parseCodeExplain, CodeExplainError } from "./parse.ts"
