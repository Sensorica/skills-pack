/**
 * issues/Issues.ts: the Issues Niceboard template, the ProjectManagement board where the reader grooms proposed
 * GitHub issues before any exist. Design: U-ISSUES (slice 1: Proposed rows only).
 *
 *   Backlog     epics in the rail, issues as rows in dependency order, a create / later / skip verdict on each;
 *               a click opens the full body in the side panel, with a rewrite, a milestone and a thread
 *   Graph       the dependency graph generated from depends_on, coloured by verdict; a click opens the panel
 *   Questions   the open questions only the reader can settle: one pick and a thread each
 *
 * The apply plan (`plan.js`) leaves with the plan.json button; copy my answers carries only what changed. It
 * speaks the Live contract of every board (`.bar`, `#copyAll`, `#saved`, BRAINSTORM_KEY, brainstormAnswers).
 *
 * CLI until Board.ts dispatches it: `bun issues/Issues.ts <source.md> [--out <html>]`.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { escapeHtml, inline, render } from "../render/RenderMarkdown.ts"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "../render/DiagramViewer.ts"
import { resolveTheme } from "../render/projectTheme.ts"
import { iconLink, resolveIcon } from "../projectIcon.ts"
import { BoardError, SHARED_JS, diagram, linkCodePaths, linkContext, relinkSource } from "../Board.ts"
import { ERRS_HTML, ERRS_SCRIPT } from "../render/ErrorBanner.ts"
import { pinsMarkup, pinsOn } from "../shared/pinkeys.ts"
import { labelOf, lifecycleHtml, lifecycleOf, LifecycleError } from "../shared/lifecycle.ts"
import { MOTION_CSS } from "../shared/motion.ts"
import { type Issue, IssuesError, parseIssues, topoOrder } from "./parse.ts"
import { disclosed, disclosureFor } from "../pr/PR.ts"

const HERE = import.meta.dir

export type IssuesOptions = { out: string; source: string; sourcePath?: string; themeFile?: string; iconFile?: string; public?: boolean; drawer?: boolean; noDiagrams?: boolean; ext?: IssuesExtension }

/** What a template built on this board adds to it (implementation/Implementation.ts). Without one, an issues
 * board is built exactly as before. */
export type IssuesExtension = {
  /** the template named in the page's header comment */
  template: string
  /** the lifecycle stage named above the title */
  stage: string
  /** the graph's Mermaid source, in place of graphSource's */
  graph?: string
  /** the drawn graph figure, rewritten before it goes on the page */
  graphFigure?: (html: string) => string
  /** the graph's lede, in place of the issues board's */
  graphLede?: string
  /** more chips at the end of an issue's row */
  rowExtra?: (id: string) => string
  /** more views after Questions: a button on the bar (with an optional key) and a section */
  views?: { id: string; label: string; title: string; key?: string; html: string }[]
  css?: string
  js?: string
  /** more fields on the page's model */
  model?: Record<string, unknown>
  /** the first view in place of the Backlog: its tab label, title and key, and markup above the epics */
  backlog?: { label: string; title: string; key?: string; lead?: string }
  /** no create/later/skip verdict on the page (rows, panel, legend), and no plan.json to apply */
  noVerdict?: boolean
  /** the graph legend, in place of the verdict legend */
  legend?: string
  /** the rail's progress and hint, in place of the verdict counter */
  rail?: { stats: string; hint: string }
  /** the Questions section's body and the count its tab shows, in place of the open-question cards */
  questions?: { html: string; count: number }
}

/** JSON inside an inline script: `<` escaped, so no string from the source can close the script. */
const scriptJson = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c")
const read = (p: string) => readFileSync(join(HERE, p), "utf8")
/** A label inside a Mermaid string: quotes and angle brackets as entities, so a title cannot break the source. */
const mm = (s: string) => s.replaceAll('"', "#quot;").replaceAll("<", "#lt;").replaceAll(">", "#gt;")

/** The dependency graph as a Mermaid flowchart, an arrow running from what comes first. A node is `n_<k>`, the
 * issue's index in the model's list, so an id Mermaid would misread (a hyphen reads as an edge) never reaches it;
 * the page maps a node back through that index. */
export function graphSource(epics: { id: string; title: string }[], issues: Issue[]): string {
  const node = new Map(issues.map((i, k) => [i.id, `n_${k}`]))
  const lines = ["flowchart TD"]
  epics.forEach((e, k) => {
    lines.push(`  subgraph ep_${k}["${mm(e.title)}"]`)
    for (const i of issues.filter((x) => x.epic === e.id)) lines.push(`    ${node.get(i.id)}["<b>${mm(i.id)}</b><br/>${mm(i.title)}"]`)
    lines.push("  end")
  })
  for (const i of issues) for (const d of i.depends_on) lines.push(`  ${node.get(d)} --> ${node.get(i.id)}`)
  return lines.join("\n")
}

/** The disclosure a drafted issue body opens with, resolved the PR board's way: the repository's
 * `.local/state/disclosure.json` or the default, and nothing for a repository outside its scope. */
function disclosureLine(repo: string, opts: IssuesOptions): string {
  const d = disclosureFor(dirname(resolve(opts.sourcePath ?? opts.out)))
  return disclosed(repo, d.scope) ? d.text : ""
}

export function buildIssues(src: string, opts: IssuesOptions): string {
  // local links resolve as on every board (Format.md § Links to local files); never on a public build
  const links = opts.sourcePath && !opts.public ? linkContext(opts.sourcePath, opts.out, opts.themeFile, opts.iconFile) : null
  const doc = parseIssues(links ? relinkSource(src, links) : src)
  // code refs in the prose are read at the board's commit, as its declared ones are (shared/codelink.ts)
  if (links) links.sha = doc.frontmatter.sha
  const linked = (html: string) => (links ? linkCodePaths(html, links) : html)
  const order = topoOrder(doc.issues)
  const byId = new Map(doc.issues.map((i) => [i.id, i]))
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile })
  const theme = opts.public && t.source.startsWith("/") ? { ...t, source: basename(t.source) } : t
  const key = `brainstorm:${basename(opts.out)}`
  const title = doc.title.replace(/[*_`]/g, "")
  const fr = doc.lang === "fr"
  const model = {
    title, lang: doc.lang, repo: doc.repo, board: doc.board, parent: doc.parent ?? null, order,
    // the line a drafted body opens with: the repository's own disclosure, or none outside its scope (pr/PR.ts)
    disclosure: disclosureLine(doc.repo, opts),
    epics: doc.epics.map((e) => ({ id: e.id, title: e.title })),
    issues: doc.issues.map((i) => ({ ...i, html: { title: inline(i.title), body: linked(render(i.body)) } })),
    questions: doc.questions,
    ...(opts.ext?.model ?? {}),
  }
  const lc = lifecycleOf(doc.frontmatter, { sourcePath: opts.sourcePath, out: opts.out })

  const chip = (cls: string, text: string, extra = "") => `<span class="chip ${cls}"${extra}>${escapeHtml(text)}</span>`
  const row = (id: string) => {
    const i = byId.get(id)!
    return `<div class="row" id="iss-${escapeHtml(id)}" data-id="${escapeHtml(id)}" tabindex="0">
<div class="rtop"><span class="rid">${escapeHtml(id)}</span><span class="rtitle">${inline(i.title)}</span><span class="mine" hidden>your wording</span></div>
<div class="rmeta">${chip(`kind k-${i.kind}`, i.kind)}${chip("size", i.size)}<span class="ms-chip">${i.milestone ? chip("ms", i.milestone) : ""}</span>${i.depends_on.map((d) => `<button type="button" class="chip dep" data-dep="${escapeHtml(d)}" title="open ${escapeHtml(d)}">after ${escapeHtml(d)}</button>`).join("")}<span class="flag" hidden></span>${opts.ext?.rowExtra?.(id) ?? ""}</div>
${opts.ext?.noVerdict ? "" : `<div class="verdict" role="group" aria-label="verdict on ${escapeHtml(id)}"><button type="button" data-v="create">create</button><button type="button" data-v="later">later</button><button type="button" data-v="skip">skip</button></div>\n`}</div>`
  }
  const epicsHtml = doc.epics.map((e) => {
    const ids = order.filter((id) => byId.get(id)!.epic === e.id)
    return `<section class="epic" id="epic-${escapeHtml(e.id)}" data-epic="${escapeHtml(e.id)}"><h2><span class="rid">${escapeHtml(e.id)}</span> ${inline(e.title)}</h2>${e.why ? `<div class="why">${render(e.why)}</div>` : ""}${e.replaces.length ? `<p class="replaces">replaces ${e.replaces.map((n) => `#${n}`).join(", ")}</p>` : ""}${ids.map(row).join("\n")}</section>`
  }).join("\n")

  const questionsHtml = opts.ext?.questions ? opts.ext.questions.html : doc.questions.length
    ? doc.questions.map((q) => `<div class="q" id="q-${escapeHtml(q.id)}" data-q="${escapeHtml(q.id)}"><div class="q-head"><span class="rid">${escapeHtml(q.id)}</span> <b>${inline(q.q)}</b></div>${q.context ? `<div class="q-ctx">${render(q.context)}</div>` : ""}<div class="opts">${q.options.map((o, n) => `<button type="button" data-opt="${n}"${n === q.lean ? ` class="lean" title="my lean${q.why ? `: ${escapeHtml(q.why)}` : ""}"` : ""}>${n === q.lean ? "★ " : ""}${inline(o)}</button>`).join("")}</div><div class="thr-mount" data-anchor="q:${escapeHtml(q.id)}"></div></div>`).join("\n")
    : `<p class="later">No open question.</p>`

  const drawn = diagram(opts.ext?.graph ?? graphSource(doc.epics, doc.issues), opts.noDiagrams ?? false, false)
  const graph = opts.ext?.graphFigure ? opts.ext.graphFigure(drawn) : drawn
  const legend = opts.ext?.legend ?? `<div class="legend"><span class="lg"><i class="sw v-create"></i>create</span><span class="lg"><i class="sw v-later"></i>later</span><span class="lg"><i class="sw v-skip"></i>skip</span><span class="lg"><i class="sw v-none"></i>undecided</span><span class="lg"><i class="sw flag"></i>kept, but depends on a skipped issue</span></div>`

  // comments pinned on any part of the page, on by default (#232; `pins: off` in the frontmatter turns them off)
  const pins = pinsMarkup(pinsOn(doc.frontmatter))
  const css = [read("../shared/tokens.css"), read("../shared/spec.css"), read("../shared/lifecycle.css"), read("../shared/threads.css"), read("issues.css"), pins.css, opts.ext?.css ?? ""].join("")
  const nb = (f: string) => read(f).replaceAll("</script", "\\x3C/script")
  const rail = doc.epics.map((e) => `<a href="#epic-${escapeHtml(e.id)}" data-epic-link="${escapeHtml(e.id)}">${inline(e.title)}<b class="ec" data-count="${escapeHtml(e.id)}">0/${doc.issues.filter((i) => i.epic === e.id).length}</b></a>`).join("")
  const bk = opts.ext?.backlog
  const qCount = opts.ext?.questions ? opts.ext.questions.count : doc.questions.length
  const intro = doc.intro ? `<div class="prose">${linked(render(doc.intro))}</div>` : ""

  return `<!doctype html>
<html lang="${doc.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<!-- template: ${opts.ext?.template ?? "issues"} · theme: ${escapeHtml(theme.source)} · source: ${escapeHtml(opts.source)} -->
${iconLink(resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)}
<style>
${theme.css}
${MOTION_CSS}
${css}
${VIEWER_CSS}
</style>
</head>
<body class="issues">
<nav class="bar"><button type="button" class="name" data-top title="back to the top">${escapeHtml(title)}</button><span class="views" role="tablist"><button type="button" class="on" data-view="backlog"${bk?.key ? ` data-key="${escapeHtml(bk.key)}"` : ""} title="${escapeHtml(bk?.title ?? "the issues, epic by epic (b)")}">${escapeHtml(bk?.label ?? "Backlog")}</button><button type="button" data-view="graph" title="what depends on what (g)">Graph</button><button type="button" data-view="questions" title="what only you can settle (q)">Questions${qCount ? ` <b>${qCount}</b>` : ""}</button>${(opts.ext?.views ?? []).map((v) => `<button type="button" data-view="${escapeHtml(v.id)}"${v.key ? ` data-key="${escapeHtml(v.key)}"` : ""} title="${escapeHtml(v.title)}">${v.label}</button>`).join("")}</span><span class="sp"></span><span id="saved"></span>${pins.button}<button class="btn" id="reset" type="button">reset</button>${opts.ext?.noVerdict ? "" : `<button class="btn" id="planJson" type="button" title="the apply plan: the issues you kept, in dependency order">⬇ plan.json</button>`}<button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">copy my answers</button></nav>
<div class="rwrap">
<aside class="rail"><nav>${rail}</nav>${opts.ext?.rail ? `<div class="stats">${opts.ext.rail.stats}</div><p class="hint">${opts.ext.rail.hint}</p>` : `<div class="stats"><b class="prog warn" id="issProg"><span id="issN">0</span>/${doc.issues.length} ${fr ? "tranchées" : "decided"}</b><div class="row2"><span>epics</span><b>${doc.epics.length}</b></div><div class="row2"><span>questions</span><b>${doc.questions.length}</b></div></div><p class="hint">Pick create, later or skip on each issue; a click on a row opens its full text beside the page, where you can rewrite it, set a milestone and discuss it. Only what you change leaves with copy my answers or Send; ⬇ plan.json is the plan to apply. <kbd>b</kbd> <kbd>g</kbd> <kbd>q</kbd> switch the view, <kbd>Esc</kbd> closes the panel.</p>`}</aside>
<main>
<header>${lc ? lifecycleHtml(lc) : ""}<div class="kicker">${escapeHtml(labelOf(opts.ext?.stage ?? "project-management", fr ? "fr" : "en"))}</div><h1>${inline(doc.title)}</h1><p class="target">${escapeHtml(doc.repo)} · project ${doc.board}${doc.parent ? ` · under #${doc.parent}` : ""}</p>${intro}</header>
<div id="backlog">${bk?.lead ?? ""}${epicsHtml}</div>
<section id="graph" hidden><h2>Graph</h2><p class="lede">${opts.ext?.graphLede ?? "Each arrow runs from the issue that comes first to the one that needs it. Nodes take the colour of your verdict; a click opens the issue."}</p>${legend}${graph}</section>
<section id="questions" hidden><h2>Questions</h2><p class="lede">Only you can settle these. One pick each, and a thread to discuss it.</p>${questionsHtml}</section>${(opts.ext?.views ?? []).map((v) => `<section id="${escapeHtml(v.id)}" hidden>${v.html}</section>`).join("")}
<h2 id="anything-else">Anything else</h2>
<textarea id="comment" data-md rows="3" placeholder="General comments on this plan…"></textarea>
<p class="src">Source: <code>${escapeHtml(opts.source)}</code> · theme: ${escapeHtml(theme.source)}</p>
</main>
<aside class="panel" id="panel" hidden aria-live="polite"></aside>
</div>
${viewerHtml("btn")}
${pins.body}
<div class="toast" id="toast"></div>
${ERRS_HTML}
<script>${ERRS_SCRIPT}window.BRAINSTORM_KEY=${scriptJson(key)};window.ISSUES_MODEL=${scriptJson(model)};${opts.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}</script>
<script>
${SHARED_JS}
${nb("../shared/panel.js")}
${nb("../shared/lifecycle.js")}
${nb("../shared/threads.js")}
${nb("plan.js")}
</script>
<script>
${pins.js}
</script>
<script>
${nb("issues.js")}
</script>${opts.ext?.js ? `
<script>
${opts.ext.js.replaceAll("</script", "\\x3C/script")}
</script>` : ""}
<script>
${VIEWER_SCRIPT}
</script>
</body>
</html>
`
}

export { isIssuesSource, parseIssues, IssuesError } from "./parse.ts"

// CLI: bun issues/Issues.ts <source.md> [--out <html>]
if (import.meta.main) {
  const argv = process.argv.slice(2)
  const at = (f: string) => { const n = argv.indexOf(f); return n >= 0 ? argv[n + 1] : undefined }
  const src = argv.find((a, n) => !a.startsWith("--") && argv[n - 1] !== "--out" && argv[n - 1] !== "--theme" && argv[n - 1] !== "--icon")
  if (!src) { console.error("usage: bun issues/Issues.ts <source.md> [--out <html>]"); process.exit(64) }
  const out = resolve(at("--out") ?? src.replace(/\.md$/, ".html"))
  try {
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, buildIssues(readFileSync(src, "utf8"), { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined, noDiagrams: argv.includes("--no-diagrams") }))
    console.log(out)
  } catch (e) {
    console.error(e instanceof IssuesError || e instanceof BoardError || e instanceof LifecycleError ? `Board: ${e.message}` : e)
    process.exit(1)
  }
}
