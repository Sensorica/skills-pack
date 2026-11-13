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
 *              back to its box, predict-then-reveal checks, and a thread on any line ("explain this" or discuss)
 *
 * The build reads every file the model cites with `git show <sha>:<path>`, so the board shows that commit whatever
 * the working tree holds, and a component, a page, a step or a citation naming a component the model lacks, a file
 * the commit lacks or a line past its end stops it. Owned by `code-explain/Workflows/Board.md`. It speaks the Live
 * contract of every board (`.bar`, `#copyAll`, `#saved`, BRAINSTORM_KEY, window.brainstormAnswers, brainstormItems).
 */
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { basename, dirname, isAbsolute, join, resolve } from "node:path"
import { escapeHtml, inline, render } from "../render/RenderMarkdown.ts"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "../render/DiagramViewer.ts"
import { resolveTheme } from "../render/projectTheme.ts"
import { iconLink, resolveIcon } from "../projectIcon.ts"
import { SHARED_JS } from "../Board.ts"
import { ERRS_HTML, ERRS_SCRIPT } from "../render/ErrorBanner.ts"
import { pinsMarkup, pinsOn } from "../shared/pinkeys.ts"
import { highlightLines } from "../shared/highlight.ts"
import { parseThreadAnswers, ThreadsError, type ThreadAnswers } from "../shared/threads.ts"
import { drawMaps } from "../architecture/maps.ts"
import type { Component } from "../architecture/parse.ts"
import { CODELINK_CSS, codeLink } from "../shared/codelink.ts"
import { type CodeExplainDoc, type Ref, type Step, citesOf, CodeExplainError, flatSteps, parseCodeExplain, refOf } from "./parse.ts"

const HERE = import.meta.dir

export type CodeExplainOptions = { out: string; source: string; sourcePath?: string; themeFile?: string; iconFile?: string; public?: boolean; drawer?: boolean; noDiagrams?: boolean }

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
  return out
}

/** The component a step belongs to: the one it names, else the first whose code is in the step's file. */
export function componentOfStep(s: Step, components: Component[]): string | undefined {
  return s.component ?? components.find((c) => c.code.some((x) => refOf(x)?.path === s.at.path))?.id
}

const cite = (r: Ref) => `<a class="cite" href="#" data-cite="${escapeHtml(r.text)}" title="open ${escapeHtml(r.text)} in the CodeMap"><code>${escapeHtml(r.text)}</code></a>`
/** A page body's code spans that are citations become links into the CodeMap; any other code span stays code. */
function citeSpans(html: string): string {
  return html.replace(/<code>([^<]+)<\/code>/g, (all, t: string) => {
    const r = refOf(t.replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"'))
    return r ? cite(r) : all
  })
}
const chips = (xs: string[]) => (xs.length ? `<span class="concepts">${xs.map((c) => `<span class="concept">${escapeHtml(c)}</span>`).join("")}</span>` : "")
const open = (c: Component) => `<a href="#c-${escapeHtml(c.id)}" data-open="${escapeHtml(c.id)}">${escapeHtml(c.name)}</a>`

/** A component's section: the panel shows it when its box is clicked, with its page under it. */
function specHtml(c: Component, doc: CodeExplainDoc): string {
  const byId = new Map(doc.components.map((x) => [x.id, x]))
  const out = doc.relations.filter((r) => r.from === c.id), inn = doc.relations.filter((r) => r.to === c.id)
  const kids = doc.components.filter((x) => x.parent === c.id)
  const page = doc.pages.find((p) => p.covers.includes(c.id))
  const rel = (other: string, says?: string) => `<li>${open(byId.get(other)!)}${says ? `: ${inline(says)}` : ""}</li>`
  return `<h3>${escapeHtml(c.name)} <span class="dim">${escapeHtml(c.level)} · ${escapeHtml(c.kind)}</span></h3><dl>
${c.does ? `<dt>Does</dt><dd>${render(c.does)}</dd>` : ""}
${c.tech ? `<dt>Technology</dt><dd>${inline(c.tech)}</dd>` : ""}
${c.code.length ? `<dt>Code</dt><dd>${c.code.map((x) => cite(refOf(x)!)).join(" ")}</dd>` : ""}
${page ? `<dt>Page</dt><dd><a href="#p-${escapeHtml(page.id)}" data-page="${escapeHtml(page.id)}">${inline(page.title)}</a></dd>` : ""}
${c.parent ? `<dt>Part of</dt><dd>${open(byId.get(c.parent)!)}</dd>` : ""}
${kids.length ? `<dt>Holds</dt><dd><ul>${kids.map((k) => `<li>${open(k)}</li>`).join("")}</ul></dd>` : ""}
${out.length ? `<dt>Talks to</dt><dd><ul>${out.map((r) => rel(r.to, r.says)).join("")}</ul></dd>` : ""}
${inn.length ? `<dt>Called by</dt><dd><ul>${inn.map((r) => rel(r.from, r.says)).join("")}</ul></dd>` : ""}
</dl>`
}

export function buildCodeExplain(src: string, opts: CodeExplainOptions): string {
  const doc = parseCodeExplain(src)
  const root = repoRoot(doc, opts)
  const { full, files } = readAtSha(root, doc.sha, refsOf(doc))
  const paths = [...files.keys()].sort()
  // a thread is answered on a line the board shows, or the build stops
  const anchors = new Set<string>()
  for (const p of paths) files.get(p)!.replace(/\n$/, "").split("\n").forEach((_, k) => anchors.add(`l:${p}#R${k + 1}`))
  let answers: ThreadAnswers = {}
  if (doc.threads) try { answers = parseThreadAnswers(doc.threads.data, doc.threads.line, anchors) } catch (e) { if (e instanceof ThreadsError) throw new CodeExplainError(e.message); throw e }
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile })
  const theme = opts.public && isAbsolute(t.source) ? { ...t, source: basename(t.source) } : t
  const key = `brainstorm:${basename(opts.out)}`
  const title = doc.title.replace(/[*_`]/g, "")
  const { context, fig } = drawMaps(doc, opts.noDiagrams ?? false)
  const pageOf = Object.fromEntries(doc.pages.flatMap((p) => p.covers.map((c) => [c, p.id])))
  const flat = (tr: CodeExplainDoc["traces"][number]) => flatSteps(tr.steps).map((s) => ({ n: s.n, depth: s.n.split(".").length - 1, path: s.at.path, from: s.at.from, to: s.at.to, ref: s.at.text, note: inline(s.note), component: componentOfStep(s, doc.components) ?? null }))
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
    files: Object.fromEntries(paths.map((p) => { const text = files.get(p)!.replace(/\n$/, ""); return [p, { lines: highlightLines(text, p), plain: text.split("\n") }] })),
    components: doc.components.map((c) => ({ id: c.id, name: c.name, level: c.level, parent: c.parent ?? null })),
    pageOf,
    pages: doc.pages.map((p) => ({ id: p.id, title: p.title.replace(/[*_`]/g, ""), concepts: p.concepts })),
    traces: doc.traces.map((tr) => ({ id: tr.id, title: inline(tr.title), plain: tr.title.replace(/[*_`]/g, ""), question: tr.question ? inline(tr.question) : "", steps: flat(tr), checks: tr.checks.map((c, i) => ({ id: `${tr.id}/k${i + 1}`, q: inline(c.q), plainQ: c.q, options: c.options.map(inline), plain: c.options, answer: c.answer, why: c.why ? inline(c.why) : "", after: c.after ?? null })) })),
    concepts: doc.concepts,
    answers,
  }
  const pageHtml = (p: CodeExplainDoc["pages"][number]) => {
    const covers = p.covers.map((id) => doc.components.find((c) => c.id === id)!)
    return `<article class="wiki" id="p-${escapeHtml(p.id)}" data-page-id="${escapeHtml(p.id)}" data-concepts="${escapeHtml(p.concepts.join(","))}"><h3>${inline(p.title)}</h3><p class="wmeta">${covers.length ? `covers ${covers.map(open).join(", ")} <button type="button" class="btn ring" data-ring="${escapeHtml(p.covers.join(","))}" title="show on the map">⊙ on the map</button>` : ""}${chips(p.concepts)}${p.book ?? doc.book ? ` <a class="book" href="${escapeHtml(p.book ?? doc.book!)}" target="_blank" rel="noopener" title="the CodeDocs book on this subsystem">📖 the book</a>` : ""}</p><div class="prose">${citeSpans(render(p.body))}</div></article>`
  }
  const specs = doc.components.map((c) => `<section class="spec lv-${c.level}" id="c-${escapeHtml(c.id)}" data-spec="${escapeHtml(c.id)}">${specHtml(c, doc)}</section>`).join("\n")
  const toc = [
    { id: "maps", label: "Map" },
    { id: "pages", label: `Pages <b>${doc.pages.length}</b>` },
    ...doc.pages.map((p) => ({ id: `p-${p.id}`, label: inline(p.title), sub: true })),
    { id: "components", label: `Components <b>${doc.components.length}</b>` },
    { id: "codemap", label: `CodeMap <b>${doc.traces.length}</b>`, view: "codemap" },
    { id: "anything-else", label: "Anything else" },
  ]
  const intro = doc.intro.map((p) => (p.kind === "markdown" ? `<div class="prose">${citeSpans(render(p.text))}</div>` : p.kind === "mermaid" ? `<div class="prose">${render("```mermaid\n" + p.source + "\n```")}</div>` : "")).join("\n")
  const prose = doc.sections.filter((s) => s.parts.some((p) => p.kind === "markdown" || p.kind === "mermaid"))
  const sectionProse = (s: (typeof doc.sections)[number]) => s.parts.map((p) => (p.kind === "markdown" ? `<div class="prose">${citeSpans(render(p.text))}</div>` : p.kind === "mermaid" ? `<div class="prose">${render("```mermaid\n" + p.source + "\n```")}</div>` : "")).join("")
  const hasDiagram = /data-zoom/.test(intro + doc.pages.map((p) => render(p.body)).join("") + prose.map(sectionProse).join(""))
  const inlined = (f: string) => readFileSync(join(HERE, f), "utf8").replaceAll("</script", "\\x3C/script")
  // comments pinned on any part of the page, on by default (#232; `pins: off` in the frontmatter turns them off)
  const pins = pinsMarkup(pinsOn(doc.frontmatter))
  const css = ["../shared/tokens.css", "../shared/spec.css", "../shared/editor.css", "../shared/threads.css", "../architecture/maps.css", "codeexplain.css"].map((f) => readFileSync(join(HERE, f), "utf8")).join("\n") + pins.css
  const concepts = [...new Set([...doc.concepts, ...doc.pages.flatMap((p) => p.concepts)])]
  return `<!doctype html>
<html lang="${doc.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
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
<nav class="bar"><button type="button" class="name" data-top title="back to the top">${escapeHtml(title)}</button><span class="pill sha" title="every file on this board is read at this commit">@ <code>${full.slice(0, 10)}</code></span><span class="views" role="tablist"><button type="button" class="on" data-view="explore" title="the map, the pages and the components (e)">Explore</button><button type="button" data-view="codemap" title="the traces through the code (m)">CodeMap</button></span><span class="sp"></span><span id="saved"></span>${pins.button}<button class="btn" id="reset" type="button">reset</button><button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">copy my answers</button></nav>
<div class="rwrap">
<aside class="rail"><nav>${toc.map((x) => `<a href="#${x.id}"${"sub" in x ? ` class="sub"` : ""}${"view" in x ? ` data-view-link="${x.view}"` : ""}>${x.label}</a>`).join("")}</nav>${concepts.length ? `<div class="rconcepts"><b>Concepts</b>${chips(concepts)}</div>` : ""}<p class="hint">A box on the map opens its component and its page; a <code>path:line</code> on a page opens the CodeMap there; each step of a trace leads back to its box. Click a line number in the CodeMap to ask about that line. <kbd>e</kbd> and <kbd>m</kbd> switch the views, <kbd>c</kbd> comments on any part of the page, <kbd>j</kbd> <kbd>k</kbd> walk a trace's steps.</p></aside>
<main>
<header><div class="kicker">Code explained</div><h1>${inline(doc.title)}</h1><p class="shaline">Read at <code>${full}</code></p>${intro}</header>
<div id="explore">
<section id="maps"><h2>Map</h2>${fig(context)}</section>
<section id="pages"><h2>Pages</h2>${doc.pages.length ? doc.pages.map(pageHtml).join("\n") : `<p class="later">No page in the source yet.</p>`}</section>
<section id="components"><h2>Components</h2><p class="lede">Every box on the map, with its code and its page. A box opens the same section beside the page.</p>${specs}</section>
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
${hasDiagram ? viewerHtml("btn") : ""}
${pins.body}
<div class="toast" id="toast"></div>
${ERRS_HTML}
<script>${ERRS_SCRIPT}window.BRAINSTORM_KEY=${scriptJson(key)};window.CX_MODEL=${scriptJson(model)};${opts.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}</script>
<script>
${inlined("../shared/editor.js")}
${SHARED_JS}
${inlined("../shared/panel.js")}
${inlined("../shared/threads.js")}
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
}

export { isCodeExplainSource, parseCodeExplain, CodeExplainError } from "./parse.ts"
