/**
 * interfaces/Interfaces.ts: the Interfaces Niceboard template (U-IFACE), the lifecycle stage after architecture.
 * The reader reviews contracts that are code: each file the implementation will start from, highlighted, with the
 * architecture interface it realises, the requirements it carries and the test that will run it. The reader
 * comments on any line or block, gives each file accept, rework or drop, and sends it back.
 *
 *   Coverage   every architecture interface and every accepted Must, each realised by a file or tinted and
 *              counted as a gap (pm#74)
 *   Files      a tree grouped by component, each file with its verdict
 *   Editor     the file highlighted by lang, line numbers, comments as threads under the lines
 *              (shared/editor.js for the gestures, shared/threads.js for the threads)
 *
 * The build reads the architecture source the frontmatter names (`architecture:`), and through it the
 * requirements source, both through the same guarded read: repo-relative, inside the git root, never on a public
 * build. It refuses a file whose interface or requirement those sources lack. Beside the board it writes
 * `<board>.issues.json`: one issue seed per file whose status is accepted in the source, the input of the next
 * stage's board (pm#74 b). Owned by `SoftwareDesign/Workflows/InterfacesBoard.md`. It speaks the Live contract of every
 * board (`.bar`, `#copyAll`, `#saved`, BRAINSTORM_KEY, window.brainstormAnswers, window.brainstormItems).
 */
import { chantierMeta } from "../chantier.ts"
import { readFileSync, writeFileSync } from "node:fs"
import { basename, isAbsolute, join } from "node:path"
import { escapeHtml, inline, render } from "../render/RenderMarkdown.ts"
import { resolveTheme } from "../render/projectTheme.ts"
import { iconLink, resolveIcon } from "../projectIcon.ts"
import { SHARED_JS } from "../Board.ts"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "../render/DiagramViewer.ts"
import { codeLink } from "../shared/codelink.ts"
import { ERRS_HTML, ERRS_SCRIPT } from "../render/ErrorBanner.ts"
import { pinsMarkup, pinsOn } from "../shared/pinkeys.ts"
import { highlightLines } from "../shared/highlight.ts"
import { lifecycleHtml, lifecycleOf } from "../shared/lifecycle.ts"
import { MOTION_CSS } from "../shared/motion.ts"
import { readRepoFile } from "../shared/repoRead.ts"
import { parseThreadAnswers, ThreadsError, type ThreadAnswers } from "../shared/threads.ts"
import { readRequirements, type ArchitectureOptions } from "../architecture/Architecture.ts"
import { parseArchitecture, type ArchitectureDoc, type Interface } from "../architecture/parse.ts"
import type { Requirement } from "../requirements/parse.ts"
import { type FileSpec, type InterfacesDoc, InterfacesError, parseInterfaces, traceFiles } from "./parse.ts"
import { tableHtml, tablesFor } from "./human.ts"
import { langOf } from "../shared/chrome.ts"

const HERE = import.meta.dir

export type InterfacesOptions = { out: string; source: string; sourcePath?: string; themeFile?: string; iconFile?: string; public?: boolean; drawer?: boolean }

const scriptJson = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029")

/** A paragraph that opens on bold text is a lead: its bold opening is set as a small heading. Marked here, not
 *  matched in CSS, because `strong:first-child` ignores text nodes and would also lift a bold word in mid-sentence. */
export const markLeads = (html: string): string => html.replace(/<p><strong>/g, '<p class="lead"><strong>')

/** The architecture source the frontmatter names, read from the source's own repository only: a repo-relative
 * `.md`, resolved through symlinks, never outside the git root, never on a public build. */
export function readArchitecture(doc: InterfacesDoc, opts: InterfacesOptions): { path: string; file: string; arch: ArchitectureDoc } | null {
  const got = readRepoFile("architecture", doc.frontmatter.architecture, opts, InterfacesError)
  return got ? { path: got.path, file: got.file, arch: parseArchitecture(got.text) } : null
}

export type Coverage = {
  interfaces: { id: string; component: string; files: string[]; all: string[] }[]
  musts: { id: string; statement: string; files: string[]; all: string[] }[]
}

/** What each interface and each accepted Must is realised by. A dropped file realises nothing; a file carries
 * its own requirements and those of the interface it realises. `all` keeps the dropped ones too, because the page
 * recomputes each chip's status from the reader's verdicts, and a verdict can take a drop back (pm#105). */
export function coverageOf(files: FileSpec[], ifaces: Interface[], reqs: Requirement[] | null): Coverage {
  const live = files.filter((f) => f.status !== "dropped")
  const byIface = new Map(ifaces.map((i) => [i.id, i]))
  const carries = (f: FileSpec) => new Set([...f.satisfies, ...(f.interface ? byIface.get(f.interface)?.satisfies ?? [] : [])])
  return {
    interfaces: ifaces.map((i) => ({ id: i.id, component: i.component, files: live.filter((f) => f.interface === i.id).map((f) => f.path), all: files.filter((f) => f.interface === i.id).map((f) => f.path) })),
    musts: (reqs ?? []).filter((r) => r.priority === "must" && r.status === "accepted").map((r) => ({ id: r.id, statement: r.revised ?? r.statement, files: live.filter((f) => carries(f).has(r.id)).map((f) => f.path), all: files.filter((f) => carries(f).has(r.id)).map((f) => f.path) })),
  }
}

export type IssueSeed = { title: string; body: string; path: string; lang: string; interface: string | null; requirements: string[]; test: string }

/** One issue seed per file accepted in the source: what the next stage's board imports (pm#74 b). */
export function issueSeeds(files: FileSpec[], ifaces: Interface[], reqs: Requirement[] | null): IssueSeed[] {
  return files.filter((f) => f.status === "accepted").map((f) => seedOf(f, ifaces, reqs))
}

/** A file's issue seed, the same whether the build writes it or the page's ⬇ issue seeds button does. */
export function seedOf(f: FileSpec, ifaces: Interface[], reqs: Requirement[] | null): IssueSeed {
  const byIface = new Map(ifaces.map((i) => [i.id, i])), byReq = new Map((reqs ?? []).map((r) => [r.id, r]))
  {
    const i = f.interface ? byIface.get(f.interface) : undefined
    const requirements = [...new Set([...f.satisfies, ...(i?.satisfies ?? [])])]
    const body = [
      `Implement \`${f.path}\`${i ? `, realising ${i.id} (${i.kind} of ${i.component})` : ""}, from the accepted contract on the interfaces board.`,
      i?.contract ? `**Contract:** ${i.contract}` : "",
      requirements.length ? `**Carries:** ${requirements.map((id) => { const r = byReq.get(id); return r ? `${id} ${r.revised ?? r.statement}` : id }).join("; ")}` : "",
      `**Done when** \`${f.test}\` runs against it and passes.`,
    ].filter(Boolean).join("\n\n")
    return { title: `Implement ${f.path}`, body, path: f.path, lang: f.lang, interface: f.interface ?? null, requirements, test: f.test }
  }
}

const STATUS_WORD: Record<string, string> = { draft: "draft", accepted: "accepted", rework: "rework", dropped: "dropped" }

function coverageHtml(c: Coverage, archPath: string | null, hasReqs: boolean): string {
  if (!archPath) return `<section class="cov" id="coverage"><p class="later">No architecture source to trace against: name one with <code>architecture:</code> in the frontmatter.</p></section>`
  const ig = c.interfaces.filter((i) => !i.files.length).length, mg = c.musts.filter((m) => !m.files.length).length
  // the page repaints each chip's status, icon, tooltip and the counts from the reader's verdicts (interfaces.js)
  const chip = (id: string, files: string[], title: string) => `<a class="cv${files.length ? "" : " gap"}" href="#" data-cv="${escapeHtml(id)}" data-cover="${escapeHtml(files[0] ?? "")}" title="${escapeHtml(title + (files.length ? `: ${files.join(", ")}` : ": realised by no file"))}"><span class="cvi" aria-hidden="true"></span>${escapeHtml(id)}</a>`
  return `<section class="cov" id="coverage" aria-label="coverage">
<div class="cvrow"><b>Interfaces</b> <span data-cvn="interfaces" class="cvn${ig ? " bad" : ""}">${ig ? `${ig} of ${c.interfaces.length} not realised` : `all ${c.interfaces.length} realised`}</span>${c.interfaces.map((i) => chip(i.id, i.files, `${i.id} (${i.component})`)).join("")}</div>
${hasReqs ? `<div class="cvrow"><b>Accepted Musts</b> <span data-cvn="musts" class="cvn${mg ? " bad" : ""}">${mg ? `${mg} of ${c.musts.length} carried by no file` : `all ${c.musts.length} carried`}</span>${c.musts.map((m) => chip(m.id, m.files, `${m.id} ${m.statement}`)).join("")}</div>` : `<div class="cvrow"><span class="later">The architecture names no requirements source, so the Musts are not traced.</span></div>`}
</section>`
}

function headerHtml(f: FileSpec, i: Interface | undefined, known: Map<string, Requirement> | null): string {
  const reqs = [...new Set([...f.satisfies, ...(i?.satisfies ?? [])])]
  const req = (id: string) => { const r = known?.get(id); return `<li><span class="rid">${escapeHtml(id)}</span> ${r ? inline(r.revised ?? r.statement) : `<span class="dim">not in the requirements source</span>`}${r ? ` <span class="pri p-${r.priority}">${escapeHtml(r.priority)}</span>` : ""}</li>` }
  return `<header class="fh">
<div class="fh-top"><code class="fp">${escapeHtml(f.path)}</code><span class="lang">${escapeHtml(f.lang)}</span><span class="sp"></span><button type="button" class="fcm" data-file-comment="${escapeHtml(f.path)}" title="a comment on the whole file, not a line">💬 Comment on this file</button><span class="verdict" role="group" aria-label="verdict on ${escapeHtml(f.path)}"><button type="button" data-verdict="accept">✓ accept</button><button type="button" data-verdict="rework">✎ rework</button><button type="button" data-verdict="drop">✕ drop</button></span></div>
<div class="fh-grid">
<div><b>Realises</b> ${i ? `<span class="rid">${escapeHtml(i.id)}</span> ${escapeHtml(i.kind)} of <b>${escapeHtml(i.component)}</b>${i.contract ? `<p class="contract">${inline(i.contract)}</p>` : ""}` : `<span class="dim">no interface: it carries requirements only</span>`}</div>
<div><b>Carries</b>${reqs.length ? `<ul class="rqs">${reqs.map(req).join("")}</ul>` : ` <span class="dim">nothing beyond its interface</span>`}</div>
<div><b>Proved by</b> <code>${escapeHtml(f.test)}</code></div>
</div>
</header>`
}

/** What a person reads before the code (pm#99): the file's own human: markdown, then the tables the template
 * reads out of a JSON Schema or a policy manifest. Empty when the file has neither: its code then opens. */
/** A markdown table is as wide as its longest row; it scrolls inside its own wrapper instead of widening the page. */
function scrollTables(html: string): string {
  return html.replace(/<table\b[\s\S]*?<\/table>/g, (t) => `<div class="tscroll">${t}</div>`)
}

function humanHtml(f: FileSpec): string {
  return (f.human ? `<div class="hprose">${scrollTables(render(f.human))}</div>` : "") + tablesFor(f.path, f.lang, f.code).map((t) => tableHtml(t, `f:${f.path}`)).join("")
}

/** Each code line a human-table row came from, named by the row's first cell, so a comment there says which row. */
function rowNames(f: FileSpec): Record<number, string> {
  const out: Record<number, string> = {}
  for (const t of tablesFor(f.path, f.lang, f.code)) for (const r of t.rows) if (r.line && !(r.line in out)) out[r.line] = (r.cells[0] ?? "").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").trim()
  return out
}

export function buildInterfaces(src: string, opts: InterfacesOptions): string {
  const doc = parseInterfaces(src)
  const archRead = readArchitecture(doc, opts)
  const ifaces = archRead?.arch.interfaces ?? []
  const reqRead = archRead ? readRequirements(archRead.arch, { ...(opts as ArchitectureOptions), sourcePath: archRead.file }) : null
  const reqs = reqRead?.requirements ?? null
  if (archRead) traceFiles(doc.files, new Set(ifaces.map((i) => i.id)), reqs ? new Set(reqs.map((r) => r.id)) : null)
  const known = reqs ? new Map(reqs.map((r) => [r.id, r])) : null
  const byIface = new Map(ifaces.map((i) => [i.id, i]))
  const componentOf = (f: FileSpec) => (f.interface ? byIface.get(f.interface)?.component : undefined) ?? "requirements only"
  // threads answer a line that exists, or the whole file: anything else stops the build
  const anchors = new Set<string>()
  for (const f of doc.files) { anchors.add(`f:${f.path}`); f.code.split("\n").forEach((_, k) => anchors.add(`f:${f.path}#R${k + 1}`)) }
  let answers: ThreadAnswers = {}
  if (doc.threads) try { answers = parseThreadAnswers(doc.threads.data, doc.threads.line, anchors) } catch (e) { if (e instanceof ThreadsError) throw new InterfacesError(e.message); throw e }
  const cov = coverageOf(doc.files, ifaces, reqs)
  if (!opts.public) writeFileSync(opts.out.replace(/\.html$/, "") + ".issues.json", JSON.stringify({ source: opts.source, seeds: issueSeeds(doc.files, ifaces, reqs) }, null, 2) + "\n")
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile, lang: doc.frontmatter.lang })
  const theme = opts.public && isAbsolute(t.source) ? { ...t, source: basename(t.source) } : t
  const key = `brainstorm:${basename(opts.out)}`
  const title = doc.title.replace(/[*_`]/g, "") || "Interfaces"
  // a contract whose file (or test) already exists at the board's commit opens in the IDE; one still to be written has no link (#231)
  const ideOf = (f: (typeof doc.files)[number]) => {
    if (opts.public || !opts.sourcePath) return {}
    const at = (p: string) => codeLink(`${p}:1`, { sourcePath: opts.sourcePath, out: opts.out, sha: doc.frontmatter?.sha }).href.split("#")[0]
    const file = at(f.path), test = at(f.test)
    return { ...(file ? { ide: file } : {}), ...(test ? { ideTest: test } : {}) }
  }
  const model = {
    title,
    source: opts.source,
    files: doc.files.map((f) => ({ path: f.path, group: componentOf(f), status: f.status, header: headerHtml(f, f.interface ? byIface.get(f.interface) : undefined, known), human: humanHtml(f), rows: rowNames(f), lines: highlightLines(f.code, f.path), plain: f.code.split("\n"), test: f.test, interface: f.interface ?? null, seed: seedOf(f, ifaces, reqs), ...ideOf(f) })),
    answers,
    cover: {
      interfaces: cov.interfaces.map((i) => ({ id: i.id, title: `${i.id} (${i.component})`, all: i.all })),
      musts: cov.musts.map((m) => ({ id: m.id, title: `${m.id} ${m.statement}`, all: m.all })),
    },
  }
  // comments pinned on any part of the page, on by default (#232; `pins: off` in the frontmatter turns them off)
  const pins = pinsMarkup(pinsOn(doc.frontmatter))
  const css = readFileSync(join(HERE, "../shared/tokens.css"), "utf8") + readFileSync(join(HERE, "../shared/editor.css"), "utf8") + readFileSync(join(HERE, "../shared/threads.css"), "utf8") + readFileSync(join(HERE, "../shared/lifecycle.css"), "utf8") + readFileSync(join(HERE, "interfaces.css"), "utf8") + pins.css
  const inlined = (f: string) => readFileSync(join(HERE, f), "utf8").replaceAll("</script", "\\x3C/script")
  const lc = lifecycleOf(doc.frontmatter, { sourcePath: opts.sourcePath, out: opts.out })
  const gaps = cov.interfaces.filter((i) => !i.files.length).length + cov.musts.filter((m) => !m.files.length).length
  return `<!doctype html>
<html lang="${langOf(doc.frontmatter.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${chantierMeta(src)}
<title>${escapeHtml(title)}</title>
<!-- template: interfaces · theme: ${escapeHtml(theme.source)} · source: ${escapeHtml(opts.source)} -->
${iconLink(resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)}
<style>
${theme.css}
${MOTION_CSS}
${css}
${VIEWER_CSS}
</style>
</head>
<body class="interfaces" data-lang="${langOf(doc.frontmatter.lang)}">
<nav class="bar"><button type="button" class="name" id="toTop" title="back to the top (the coverage, the tree and the file)">${escapeHtml(title)}</button><span class="pill${gaps ? " warn" : " ok"}" id="gapN" title="interfaces and accepted Musts realised by no file">${gaps ? `${gaps} gap${gaps === 1 ? "" : "s"}` : "no gap"}</span><span class="pill" id="verdictN" title="files with your verdict"></span><span class="sp"></span><span id="saved"></span>${pins.button}<button class="btn" id="seeds" type="button" title="the accepted files as issue seeds, one per file with its test (JSON)">⬇ issue seeds</button><button class="btn" id="reset" type="button">reset</button><button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">copy my answers</button></nav>
${lc ? `<div class="lcwrap">${lifecycleHtml(lc)}</div>` : ""}
${coverageHtml(cov, archRead?.path ?? null, !!reqs)}
<div class="ide">
<aside class="side" id="side" aria-label="files"></aside>
<main class="ed">${doc.intro ? `<details class="intro" id="intro" open><summary>About these contracts</summary>${markLeads(render(doc.intro))}</details>` : ""}<div class="view" id="view"></div></main>
</div>
<footer class="status"><span>${doc.files.length} file${doc.files.length === 1 ? "" : "s"} · architecture <code>${escapeHtml(archRead?.path ?? "none")}</code></span><span class="sp"></span><span id="pos"></span><span class="dim">click or drag line numbers to comment · Alt+click a declaration · ] / [ files</span></footer>
${viewerHtml()}
${pins.body}
<div class="toast" id="toast"></div>
${ERRS_HTML}
<script>${ERRS_SCRIPT}window.BRAINSTORM_KEY=${scriptJson(key)};window.IFACE_MODEL=${scriptJson(model)};${opts.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}</script>
<script>
${inlined("../shared/fuzzy.js")}
${inlined("../shared/editor.js")}
${SHARED_JS}
${inlined("../shared/threads.js")}
${inlined("../shared/lifecycle.js")}
${pins.js}
</script>
<script>
${inlined("interfaces.js")}
</script>
<script>
${VIEWER_SCRIPT}
</script>
</body>
</html>
`
}

export { isInterfacesSource, parseInterfaces, InterfacesError } from "./parse.ts"
