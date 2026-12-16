/**
 * issues/Issues.ts: the Issues Niceboard template, the ProjectManagement board where the reader grooms proposed
 * GitHub issues before any exist. Design: U-ISSUES (slice 1: Proposed rows only).
 *
 *   Backlog     epics in the rail, issues as rows in dependency order, a create / later / skip verdict on each;
 *               a click opens the full body in the side panel, with a rewrite, a milestone and a thread
 *   Graph       the dependency graph generated from depends_on, coloured by verdict; a click opens the panel
 *   Questions   the open questions only the reader can settle: one pick and a thread each
 *
 * A source may also propose changes to what already exists (board-milestones, board-edits, board-project): each is
 * a row with an apply / later / skip verdict, its current state read from the forge at build time (forge.ts) beside
 * the proposed one, and the panel shows the body as a diff the reader can rewrite. They leave in plan.json too.
 *
 * The apply plan (`plan.js`) leaves with the plan.json button; copy my answers carries only what changed. It
 * speaks the Live contract of every board (`.bar`, `#copyAll`, `#saved`, BRAINSTORM_KEY, brainstormAnswers).
 *
 * CLI until Board.ts dispatches it: `bun issues/Issues.ts <source.md> [--out <html>]`.
 */
import { chantierIn, chantierMeta } from "../chantier.ts"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { escapeHtml, inline, render } from "../render/RenderMarkdown.ts"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "../render/DiagramViewer.ts"
import { resolveTheme } from "../render/projectTheme.ts"
import { iconLink, resolveIcon } from "../projectIcon.ts"
import { BoardError, type Manifest, MDCLIENT_TAG, SHARED_JS, diagram, linkCodePaths, linkContext, manifestPath, readManifest, relinkSource } from "../Board.ts"
import { Stamps, stampHtml } from "../shared/newmarks.ts"
import { errsHtml, ERRS_SCRIPT } from "../render/ErrorBanner.ts"
import { pinsMarkup, pinsOn } from "../shared/pinkeys.ts"
import { labelOf, lifecycleHtml, lifecycleOf, LifecycleError } from "../shared/lifecycle.ts"
import { MOTION_CSS } from "../shared/motion.ts"
import { type Edit, type Issue, IssuesError, type MilestoneOp, type ProjectOp, type Question, parseIssues, repoOf, topoOrder } from "./parse.ts"
import { type ForgeReader, type ForgeState, forgeStates, repoKey } from "./forge.ts"
import { milestoneChoices } from "../shared/milestones.ts"
import { chromeFor } from "../shared/chrome.ts"
import { disclosed, disclosureFor } from "../pr/PR.ts"
import { previewFlags, writeBoardFile } from "../shared/writeboard.ts"

const HERE = import.meta.dir

export type IssuesOptions = { since?: Manifest | null; out: string; source: string; sourcePath?: string; themeFile?: string; iconFile?: string; public?: boolean; drawer?: boolean; noDiagrams?: boolean; ext?: IssuesExtension
  /** never ask GitHub for the current state of what the source changes: the cache beside the page, or nothing */
  noGh?: boolean
  /** reads that current state; `gh` unless a test passes its own */
  forge?: ForgeReader }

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
  /** who holds an issue, written on its row as data-owner: a comment pinned on it goes to that agent by default (multi-agent Live) */
  rowOwner?: (id: string) => string | undefined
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
  /** the graph is the first view's main body, after its lead, instead of a tab of its own; the epics follow it in
   * `.ov-list`, for the template's runtime to show as a secondary list (implementation/) */
  graphInOverview?: boolean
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

/** A question is settled once the source carries `picked` or `answer`: it is no longer the reader's to answer. */
export const isSettled = (q: Question) => q.picked !== undefined || q.answer !== undefined
export function splitQuestions(qs: Question[]): { open: Question[]; settled: Question[] } {
  return { open: qs.filter((q) => !isSettled(q)), settled: qs.filter(isSettled) }
}

/** The rail's tally of settled questions, beside the open count (as the architecture rail counts `2/3 decided`). */
/** Module-level, as Requirements.ts keeps its own: set once per build, read by the helpers below. */
let t = chromeFor("en")
const tf = (fr: boolean) => chromeFor(fr ? "fr" : "en")
export const decidedRow = (n: number, fr: boolean) => (n ? `<div class="row2"><span>${tf(fr)("iss.settled")}</span><b>${n}</b></div>` : "")

/** The Questions tab: the open questions on top as full cards, the settled ones (`picked`, `answer`) folded into an
 * archive at the foot, collapsed, one line each: the question, the option chosen, a decided stamp; unfolding gives the
 * card with the option marked, the answer, and the thread. Nothing settled is removed, and no pick button is left on it. */
export function questionsPanel(qs: Question[], fr: boolean, nk: (q: Question) => string = () => ""): string {
  const t = tf(fr)
  const { open, settled } = splitQuestions(qs)
  const card = (q: Question) => `<div class="q" id="q-${escapeHtml(q.id)}" data-q="${escapeHtml(q.id)}"${nk(q)}><div class="q-head"><span class="rid">${escapeHtml(q.id)}</span> <b>${inline(q.q)}</b></div>${q.context ? `<div class="q-ctx">${render(q.context)}</div>` : ""}<div class="opts">${q.options.map((o, n) => `<button type="button" data-opt="${n}"${n === q.lean ? ` class="lean" title="${escapeHtml(q.why ? t("lean.why", { why: q.why }) : t("lean"))}"` : ""}>${n === q.lean ? "★ " : ""}${inline(o)}</button>`).join("")}</div><div class="thr-mount" data-anchor="q:${escapeHtml(q.id)}"></div></div>`
  const done = (q: Question) => {
    const chosen = q.picked !== undefined ? ` → <b>${inline(q.options[q.picked]!)}</b>` : ""
    return `<details class="q-done" id="q-${escapeHtml(q.id)}"${nk(q)}><summary><span class="rid">${escapeHtml(q.id)}</span> ${inline(q.q)}${chosen} <span class="chip decided">✓ ${t("decided")}</span></summary>${q.context ? `<div class="q-ctx">${render(q.context)}</div>` : ""}<ul class="opts-done">${q.options.map((o, n) => `<li${n === q.picked ? ' class="picked"' : ""}>${n === q.picked ? "✓ " : ""}${inline(o)}</li>`).join("")}</ul>${q.answer ? `<div class="q-answer"><b>${t("answer")}</b>${render(q.answer)}</div>` : ""}<div class="thr-mount" data-mount data-anchor="q:${escapeHtml(q.id)}"></div></details>`
  }
  const archive = settled.length ? `<details class="q-archive"><summary>${t("iss.q.archive")} <b>${settled.length}</b></summary>${settled.map(done).join("")}</details>` : ""
  return (open.length ? open.map(card).join("\n") : `<p class="later">${t("iss.q.none")}</p>`) + archive
}

export function buildIssues(src: string, opts: IssuesOptions): string {
  return buildIssuesWith(src, opts).html
}

/** The board and its manifest; `opts.since` is the previous build's manifest, if there was one. A template built on
 * this board through `opts.ext` (implementation/) carries no "new" badges, as before. */
export function buildIssuesWith(src: string, opts: IssuesOptions): { html: string; manifest: Manifest } {
  // what this build shows, for the "new" badges (shared/newmarks.ts): an epic, an issue row, a change to what exists, a question
  const stamps = new Stamps()
  const badges = !opts.ext
  const nk = (kind: string, id: string, content: unknown) => (badges ? stamps.attr(kind, id, content) : "")
  // local links resolve as on every board (Format.md § Links to local files); never on a public build
  const links = opts.sourcePath && !opts.public ? linkContext(opts.sourcePath, opts.out, opts.themeFile, opts.iconFile) : null
  const doc = parseIssues(links ? relinkSource(src, links) : src)
  // code refs in the prose are read at the board's commit, as its declared ones are (shared/codelink.ts)
  if (links) links.sha = doc.frontmatter.sha
  const linked = (html: string) => (links ? linkCodePaths(html, links) : html)
  const order = topoOrder(doc.issues)
  const byId = new Map(doc.issues.map((i) => [i.id, i]))
  const resolved = resolveTheme(opts.out, { themeFile: opts.themeFile, lang: doc.lang })
  const theme = opts.public && resolved.source.startsWith("/") ? { ...resolved, source: basename(resolved.source) } : resolved
  const key = `brainstorm:${basename(opts.out)}`
  const title = doc.title.replace(/[*_`]/g, "")
  const fr = doc.lang === "fr"
  t = chromeFor(doc.lang)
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
  const forge = readForge(doc, opts)
  Object.assign(model, opsModel(doc, forge, linked))
  // the panel's milestone field is a list: GitHub's milestones, then what a board-milestones row renames to
  Object.assign(model, { milestoneChoices: milestoneChoices(forge && forge.mode !== "none" ? forge.milestones : null, doc.milestones, [...doc.issues.filter((i) => !i.repo).map((i) => i.milestone), ...doc.edits.filter((e) => !e.repo).map((e) => e.milestone)]) })
  // an item in another repository offers that repository's milestones, never the page's own (the renames of board-milestones are the page's repository's)
  const abroad = otherRepos(doc)
  if (abroad.length) Object.assign(model, { milestoneChoicesByRepo: Object.fromEntries(abroad.map((r) => {
    const read = forgeIn(forge, r, doc.repo)
    return [repoKey(r), milestoneChoices(read && read.mode !== "none" ? read.milestones : null, [], [...doc.issues.filter((i) => i.repo && repoKey(i.repo) === repoKey(r)).map((i) => i.milestone), ...doc.edits.filter((e) => e.repo && repoKey(e.repo) === repoKey(r)).map((e) => e.milestone)])]
  })) })

  const chip = (cls: string, text: string, extra = "") => `<span class="chip ${cls}"${extra}>${escapeHtml(text)}</span>`
  const row = (id: string) => {
    const i = byId.get(id)!
    const owner = opts.ext?.rowOwner?.(id)
    return `<div class="row" id="iss-${escapeHtml(id)}" data-id="${escapeHtml(id)}"${nk("issue", id, i)}${owner ? ` data-owner="${escapeHtml(owner)}"` : ""} tabindex="0">
<div class="rtop"><span class="rid">${escapeHtml(id)}</span><span class="rtitle">${inline(i.title)}</span><span class="mine" hidden>${t("iss.mine")}</span></div>
<div class="rmeta">${chip(`kind k-${i.kind}`, i.kind)}${chip("size", i.size)}${i.repo ? chip("repo", i.repo, ` title="${escapeHtml(t("iss.repoFiled", { repo: i.repo }))}"`) : ""}<span class="ms-chip">${i.milestone ? chip("ms", i.milestone) : ""}</span><span class="as-chip">${i.assignees.map((a) => chip("as", `@${a}`)).join("")}</span>${i.depends_on.map((d) => `<button type="button" class="chip dep" data-dep="${escapeHtml(d)}" title="${escapeHtml(t("iss.afterTitle", { id: d }))}">${escapeHtml(t("iss.after", { id: d }))}</button>`).join("")}<span class="flag" hidden></span>${opts.ext?.rowExtra?.(id) ?? ""}</div>
${opts.ext?.noVerdict ? "" : `<div class="verdict" role="group" aria-label="${escapeHtml(t("iss.verdictAria", { id }))}"><button type="button" data-v="create">${t("iss.verdict.create")}</button><button type="button" data-v="later">${t("iss.verdict.later")}</button><button type="button" data-v="skip">${t("iss.verdict.skip")}</button></div>\n`}</div>`
  }
  const edits = (epic: string | undefined) => doc.edits.filter((x) => x.epic === epic)
  const editsHead = `<h3 class="ops-h">${t("iss.existing")}</h3>`
  const epicsHtml = doc.epics.map((e) => {
    const ids = order.filter((id) => byId.get(id)!.epic === e.id)
    const mine = edits(e.id)
    return `<section class="epic" id="epic-${escapeHtml(e.id)}" data-epic="${escapeHtml(e.id)}"><h2${nk("epic", e.id, e)}><span class="rid">${escapeHtml(e.id)}</span> ${inline(e.title)}</h2>${e.why ? `<div class="why">${render(e.why)}</div>` : ""}${e.replaces.length ? `<p class="replaces">${t("iss.replaces", { list: e.replaces.map((n) => `#${n}`).join(", ") })}</p>` : ""}${ids.map(row).join("\n")}${mine.length ? editsHead + mine.map((x) => editRow(x, doc.repo, forge, nk)).join("\n") : ""}</section>`
  }).join("\n") + opsSections(doc, forge, fr, edits(undefined), nk)

  const { open: openQs, settled: settledQs } = splitQuestions(doc.questions)
  const questionsHtml = opts.ext?.questions ? opts.ext.questions.html : questionsPanel(doc.questions, fr, (q) => nk("q", q.id, q))

  const drawn = diagram(opts.ext?.graph ?? graphSource(doc.epics, doc.issues), opts.noDiagrams ?? false, false)
  const graph = opts.ext?.graphFigure ? opts.ext.graphFigure(drawn) : drawn
  const graphSection = (tab: boolean) => `<section id="graph"${tab ? " hidden" : ""}>${tab ? `<h2>${t("iss.tab.graph")}</h2>` : ""}<p class="lede">${opts.ext?.graphLede ?? t("iss.graph.lede")}</p>${legend}${graph}</section>`
  const legend = opts.ext?.legend ?? `<div class="legend"><span class="lg"><i class="sw v-create"></i>${t("iss.verdict.create")}</span><span class="lg"><i class="sw v-later"></i>${t("iss.verdict.later")}</span><span class="lg"><i class="sw v-skip"></i>${t("iss.verdict.skip")}</span><span class="lg"><i class="sw v-none"></i>${t("iss.legend.undecided")}</span><span class="lg"><i class="sw flag"></i>${t("iss.legend.flag")}</span></div>`

  // comments pinned on any part of the page, on by default (#232; `pins: off` in the frontmatter turns them off)
  const pins = pinsMarkup(pinsOn(doc.frontmatter), doc.lang)
  const css = [read("../shared/tokens.css"), read("../shared/spec.css"), read("../shared/lifecycle.css"), read("../shared/threads.css"), read("issues.css"), pins.css, badges ? read("../shared/newmarks.css") : "", opts.ext?.css ?? ""].join("")
  const nb = (f: string) => read(f).replaceAll("</script", "\\x3C/script")
  const rail = doc.epics.map((e) => `<a href="#epic-${escapeHtml(e.id)}" data-epic-link="${escapeHtml(e.id)}">${inline(e.title)}<b class="ec" data-count="${escapeHtml(e.id)}">0/${doc.issues.filter((i) => i.epic === e.id).length + doc.edits.filter((x) => x.epic === e.id).length}</b></a>`).join("")
    + OP_SECTIONS(doc, fr).map((x) => `<a href="#epic-${x.key}" data-epic-link="${x.key}">${escapeHtml(x.title)}<b class="ec" data-count="${x.key}">0/${x.n}</b></a>`).join("")
  const decidable = doc.issues.length + doc.edits.length + doc.project.length + doc.milestones.length
  const bk = opts.ext?.backlog
  const qCount = opts.ext?.questions ? opts.ext.questions.count : openQs.length
  const intro = doc.intro ? `<div class="prose">${linked(render(doc.intro))}</div>` : ""

  const chantier = chantierIn(src)
  const manifest: Manifest = { ...stamps.diff(opts.since), ...(chantier ? { chantier } : {}) }
  return { manifest, html: stampHtml(`<!doctype html>
<html lang="${doc.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${chantierMeta(src)}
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
<body class="issues" data-lang="${doc.lang}">
<nav class="bar"><button type="button" class="name" data-top title="${escapeHtml(t("bar.top"))}">${escapeHtml(title)}</button><span class="views" role="tablist"><button type="button" class="on" data-view="backlog"${bk?.key ? ` data-key="${escapeHtml(bk.key)}"` : ""} title="${escapeHtml(bk?.title ?? t("iss.tab.backlogTitle"))}">${escapeHtml(bk?.label ?? t("iss.tab.backlog"))}</button>${opts.ext?.graphInOverview ? "" : `<button type="button" data-view="graph" title="${escapeHtml(t("iss.tab.graphTitle"))}">${t("iss.tab.graph")}</button>`}<button type="button" data-view="questions" title="${escapeHtml(t("iss.tab.questionsTitle"))}">${t("iss.tab.questions")}${qCount ? ` <b>${qCount}</b>` : ""}</button>${(opts.ext?.views ?? []).map((v) => `<button type="button" data-view="${escapeHtml(v.id)}"${v.key ? ` data-key="${escapeHtml(v.key)}"` : ""} title="${escapeHtml(v.title)}">${v.label}</button>`).join("")}</span><span class="sp"></span><span id="saved"></span>${pins.button}<button class="btn" id="reset" type="button">${t("bar.reset")}</button>${opts.ext?.noVerdict ? "" : `<button class="btn" id="planJson" type="button" title="${escapeHtml(t("iss.planTitle"))}">⬇ plan.json</button>`}<button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">${t("bar.copy")}</button></nav>
<div class="rwrap">
<aside class="rail"><nav>${rail}</nav>${opts.ext?.rail ? `<div class="stats">${opts.ext.rail.stats}</div><p class="hint">${opts.ext.rail.hint}</p>` : `<div class="stats"><b class="prog warn" id="issProg"><span id="issN">0</span>/${decidable} ${t("iss.decided")}</b><div class="row2"><span>${t("iss.epics")}</span><b>${doc.epics.length}</b></div><div class="row2"><span>${t("iss.questions")}</span><b>${openQs.length}</b></div>${decidedRow(settledQs.length, fr)}</div><p class="hint">${t("iss.hint", { ops: doc.edits.length + doc.project.length + doc.milestones.length ? t("iss.hintOps") : "" })}</p>`}</aside>
<main>
<header>${lc ? lifecycleHtml(lc) : ""}<div class="kicker">${escapeHtml(labelOf(opts.ext?.stage ?? "project-management", fr ? "fr" : "en"))}</div><h1>${inline(doc.title)}</h1><p class="target">${escapeHtml(doc.repo)}${abroad.length ? ` + ${abroad.map(escapeHtml).join(", ")}` : ""} · ${t("iss.targetProject", { n: doc.board })}${doc.parent ? ` · ${t("iss.targetUnder", { n: doc.parent })}` : ""}</p>${forgeLine(forge, fr)}${intro}</header>
${opts.ext?.graphInOverview ? `<div id="backlog">${bk?.lead ?? ""}${graphSection(false)}<div class="ov-list">${epicsHtml}</div></div>` : `<div id="backlog">${bk?.lead ?? ""}${epicsHtml}</div>
${graphSection(true)}`}
<section id="questions" hidden><h2>${t("iss.tab.questions")}</h2><p class="lede">${t("iss.q.lede")}</p>${questionsHtml}</section>${(opts.ext?.views ?? []).map((v) => `<section id="${escapeHtml(v.id)}" hidden>${v.html}</section>`).join("")}
<h2 id="anything-else">${t("bar.anything")}</h2>
<textarea id="comment" data-md rows="3" placeholder="${escapeHtml(t("iss.comment.ph"))}"></textarea>
<p class="src">${t("bar.source")} <code>${escapeHtml(opts.source)}</code> · ${t("bar.theme")} ${escapeHtml(theme.source)}</p>
</main>
<aside class="panel" id="panel" hidden aria-live="polite"></aside>
</div>
${viewerHtml("btn", doc.lang)}
${pins.body}
<div class="toast" id="toast"></div>
${errsHtml(doc.lang)}
<script>${ERRS_SCRIPT}window.BRAINSTORM_KEY=${scriptJson(key)};window.ISSUES_MODEL=${scriptJson(model)};${opts.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}</script>
${MDCLIENT_TAG}<script>
${SHARED_JS}
${nb("../shared/panel.js")}
${nb("../shared/milestone.js")}
${nb("../shared/lifecycle.js")}
${nb("../shared/threads.js")}
${nb("plan.js")}
${nb("diff.js")}
</script>
<script>
${pins.js}
</script>
<script>
${nb("issues.js")}
</script>${badges ? `
<script>
${nb("../shared/newmarks.js")}
</script>` : ""}${opts.ext?.js ? `
<script>
${opts.ext.js.replaceAll("</script", "\\x3C/script")}
</script>` : ""}
<script>
${VIEWER_SCRIPT}
</script>
</body>
</html>
`, manifest) }
}

// ── changes to what exists: milestones, existing issues, the project board ──

/** The forge's current state: the repository's milestones, which every panel's milestone list needs, and every
 * number and project item the source changes. */
function readForge(doc: ReturnType<typeof parseIssues>, opts: IssuesOptions): ForgeState | null {
  const ghFm = doc.frontmatter.gh
  if (ghFm !== undefined && ghFm !== "off") throw new IssuesError("frontmatter: gh must be off, or absent to read the current state from GitHub")
  const numbers = [...new Set([...doc.edits.filter((e) => !e.repo).map((e) => e.issue), ...doc.project.map((p) => (p.issue ?? p.pull)!)])].sort((a, b) => a - b)
  // each other repository the source names: the issues it changes there, and its milestones for the items filed there
  const others = Object.fromEntries(otherRepos(doc).map((r) => [r, [...new Set(doc.edits.filter((e) => e.repo && repoKey(e.repo) === repoKey(r)).map((e) => e.issue))].sort((a, b) => a - b)]))
  return forgeStates({
    others,
    repo: doc.repo, numbers, board: doc.project.length ? doc.board : null, milestones: doc.milestones.length > 0,
    cacheFile: opts.out.replace(/\.html$/, "") + ".forge.json",
    live: !opts.noGh && ghFm !== "off", offlineWhy: t(ghFm === "off" ? "iss.offline.off" : "iss.offline.noGh"), reader: opts.forge,
  })
}

/** The repositories the source names beyond the page's own, each once, as the first item wrote it. */
export function otherRepos(doc: { issues: { repo?: string }[]; edits: { repo?: string }[] }): string[] {
  const out: string[] = []
  for (const x of [...doc.issues, ...doc.edits]) if (x.repo && !out.some((r) => repoKey(r) === repoKey(x.repo!))) out.push(x.repo)
  return out
}

/** What was read of one repository: the page's own read, or the read of an other repository it names; null when none was made. */
export function forgeIn(f: ForgeState | null, repo: string, home: string): ForgeState | null {
  if (!f) return null
  return repoKey(repo) === repoKey(home) ? f : f.others?.[repoKey(repo)] ?? null
}

const localTime = (iso: string) => {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return iso
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** The line under the target saying where the current state shown beside each change comes from. */
function forgeLine(f: ForgeState | null, fr: boolean): string {
  if (!f) return ""
  const t = f.mode === "live"
    ? tf(fr)("iss.forge.live", { at: localTime(f.at) })
    : f.mode === "cache"
      ? tf(fr)("iss.forge.cache", { at: localTime(f.at), why: f.why })
      : tf(fr)("iss.forge.none", { why: f.why })
  return `<p class="forge-state f-${f.mode}" data-forge="${f.mode}">${escapeHtml(t)}</p>`
}

const issueUrl = (repo: string, n: number, kind = "issues") => `https://github.com/${repo}/${kind}/${n}`
const numLink = (repo: string, n: number, f: ForgeState | null, kind?: "pull") => {
  const cur = f?.issues[n]
  const href = cur?.url || issueUrl(repo, n, kind === "pull" ? "pull" : "issues")
  return `<a class="chip num" href="${escapeHtml(href)}" target="_blank" rel="noopener">#${n}</a>`
}
const stateChip = (f: ForgeState | null, n: number, repo: string) => {
  if (!f || f.mode === "none") return `<span class="chip cur c-unknown">not read</span>`
  const cur = f.issues[n]
  if (!cur) return `<span class="chip cur c-missing">not found</span>`
  const moved = cur.repo && cur.repo.toLowerCase() !== repo.toLowerCase() ? ` · now in ${cur.repo}` : ""
  return `<span class="chip cur c-${escapeHtml(cur.state)}">${escapeHtml(cur.state)}${cur.stateReason ? ` (${escapeHtml(cur.stateReason)})` : ""}${escapeHtml(moved)}</span>`
}
const verdictButtons = (id: string) => `<div class="verdict" role="group" aria-label="${escapeHtml(t("iss.verdictAria", { id }))}"><button type="button" data-v="apply">${t("iss.verdict.apply")}</button><button type="button" data-v="later">${t("iss.verdict.later")}</button><button type="button" data-v="skip">${t("iss.verdict.skip")}</button></div>`

/** The chips naming each write an edit makes. */
export function editChips(e: Edit): string[] {
  const c: string[] = []
  if (e.title !== undefined) c.push("retitle")
  if (e.body !== undefined) c.push("new body")
  if (e.replace.length) c.push(`replace ${e.replace.length}`)
  if (e.append !== undefined) c.push("append")
  for (const l of e.labels_add) c.push(`+${l}`)
  for (const l of e.labels_remove) c.push(`−${l}`)
  for (const a of e.assignees_add) c.push(`+@${a}`)
  for (const a of e.assignees_remove) c.push(`−@${a}`)
  if (e.milestone !== undefined) c.push(e.milestone === null ? "no milestone" : `milestone → ${e.milestone}`)
  if (e.comment !== undefined) c.push("comment")
  if (e.close) c.push(`close: ${e.close}`)
  if (e.transfer) c.push(`transfer → ${e.transfer}`)
  return c
}

type Nk = (kind: string, id: string, content: unknown) => string

function editRow(e: Edit, home: string, forge: ForgeState | null, nk: Nk): string {
  const repo = repoOf(e, home), f = forgeIn(forge, repo, home)
  const cur = f?.issues[e.issue]
  const now = cur?.title ?? ""
  const title = e.title !== undefined
    ? `${now ? `<s class="was">${escapeHtml(now)}</s> → ` : ""}<span class="now">${inline(e.title)}</span>`
    : now ? escapeHtml(now) : `<span class="later">${"title not read"}</span>`
  const kinds = editChips(e).map((k) => `<span class="chip op${k.startsWith("close") || k.startsWith("transfer") ? " op-strong" : ""}">${escapeHtml(k)}</span>`).join("")
  return `<div class="row op op-edit" id="op-${escapeHtml(e.id)}" data-op="${escapeHtml(e.id)}"${nk("edit", e.id, e)} tabindex="0">
<div class="rtop"><span class="rid">${escapeHtml(e.id)}</span>${e.repo ? `<span class="chip repo" title="${escapeHtml(t("iss.repoIn", { repo: e.repo }))}">${escapeHtml(e.repo)}</span>` : ""}${numLink(repo, e.issue, f)}<span class="rtitle">${title}</span><span class="mine" hidden>${t("iss.mine")}</span></div>
<div class="rmeta">${stateChip(f, e.issue, repo)}${kinds}</div>
${e.why ? `<div class="owhy">${render(e.why)}</div>` : ""}${verdictButtons(e.id)}
</div>`
}

/** What a project item holds today, in words: on the board with its values, not on it, or not read. */
function itemNow(p: ProjectOp, repo: string, f: ForgeState | null): string {
  if (!f || f.mode === "none" || !f.project) return "not read"
  const n = (p.issue ?? p.pull)!
  // a board spans repositories: an item is this one only when its repository is named and is the source's
  const it = f.project.find((x) => x.number === n && !!x.repo && x.repo.toLowerCase() === repo.toLowerCase())
  if (!it) return "not on the board"
  const keys = Object.keys(p.set).length ? Object.keys(p.set) : ["status"]
  return `on the board, ${keys.map((k) => `${k}: ${it.fields[k.toLowerCase()] ?? "none"}`).join(", ")}`
}

function projectRow(p: ProjectOp, doc: ReturnType<typeof parseIssues>, f: ForgeState | null, nk: Nk): string {
  const n = (p.issue ?? p.pull)!
  const what = p.op === "archive" ? "archive the item" : Object.entries(p.set).map(([k, v]) => `${k} → ${v}`).join(", ")
  const cur = f?.issues[n]
  return `<div class="row op op-project" id="op-${escapeHtml(p.id)}" data-op="${escapeHtml(p.id)}"${nk("project", p.id, p)} tabindex="0">
<div class="rtop"><span class="rid">${escapeHtml(p.id)}</span><span class="chip op op-strong">${escapeHtml(p.op)}</span>${numLink(doc.repo, n, f, p.pull ? "pull" : undefined)}<span class="rtitle">${cur ? escapeHtml(cur.title) : p.pull ? `PR #${n}` : `issue #${n}`}</span></div>
<div class="rmeta"><span class="chip cur">${escapeHtml(itemNow(p, doc.repo, f))}</span>${what ? `<span class="chip op">${escapeHtml(what)}</span>` : ""}</div>
${p.why ? `<div class="owhy">${render(p.why)}</div>` : ""}${verdictButtons(p.id)}
</div>`
}

function milestoneRow(m: MilestoneOp, f: ForgeState | null, nk: Nk): string {
  const cur = f?.milestones?.find((x) => x.title === m.milestone)
  const state = !f || f.mode === "none" || !f.milestones ? "not read" : cur ? cur.state : "not found"
  return `<div class="row op op-milestone" id="op-${escapeHtml(m.id)}" data-op="${escapeHtml(m.id)}"${nk("milestone", m.id, m)} tabindex="0">
<div class="rtop"><span class="rid">${escapeHtml(m.id)}</span><span class="rtitle">${m.title !== undefined ? `<s class="was">${escapeHtml(m.milestone)}</s> → <span class="now">${escapeHtml(m.title)}</span>` : escapeHtml(m.milestone)}</span><span class="mine" hidden>${t("iss.mine")}</span></div>
<div class="rmeta"><span class="chip cur c-${escapeHtml(state.replace(/\s+/g, "-"))}">${escapeHtml(state)}</span>${m.title !== undefined ? `<span class="chip op">rename</span>` : ""}${m.description !== undefined ? `<span class="chip op">description</span>` : ""}</div>
${m.why ? `<div class="owhy">${render(m.why)}</div>` : ""}${verdictButtons(m.id)}
</div>`
}

/** The sections a source's changes take beyond its epics, in apply order: milestones, edits with no epic, the project. */
const OP_SECTIONS = (doc: ReturnType<typeof parseIssues>, fr: boolean) => [
  { key: "_milestones", title: tf(fr)("iss.milestones"), n: doc.milestones.length },
  { key: "_edits", title: tf(fr)("iss.existing"), n: doc.edits.filter((e) => e.epic === undefined).length },
  { key: "_project", title: tf(fr)("iss.project", { n: doc.board }), n: doc.project.length },
].filter((x) => x.n > 0)

function opsSections(doc: ReturnType<typeof parseIssues>, f: ForgeState | null, fr: boolean, loose: Edit[], nk: Nk): string {
  const body: Record<string, string> = {
    _milestones: doc.milestones.map((m) => milestoneRow(m, f, nk)).join("\n"),
    _edits: loose.map((e) => editRow(e, doc.repo, f, nk)).join("\n"),
    _project: doc.project.map((p) => projectRow(p, doc, f, nk)).join("\n"),
  }
  return OP_SECTIONS(doc, fr).map((x) => `\n<section class="epic ops" id="epic-${x.key}" data-epic="${x.key}"><h2>${escapeHtml(x.title)}</h2>${body[x.key]}</section>`).join("")
}

/** The changes on the page's model: each with what it proposes, its current state, and its prose rendered. */
function opsModel(doc: ReturnType<typeof parseIssues>, f: ForgeState | null, linked: (h: string) => string) {
  if (!f) return {}
  const why = (w?: string) => (w ? linked(render(w)) : "")
  const items = (f.project ?? []).filter((it) => !!it.repo && it.repo.toLowerCase() === doc.repo.toLowerCase() && doc.project.some((p) => (p.issue ?? p.pull) === it.number))
  return {
    forge: {
      mode: f.mode, why: f.why ?? null, at: f.at, issues: f.issues, milestones: (f.milestones ?? []).filter((m) => doc.milestones.some((x) => x.milestone === m.title)), project: f.project ? items : null,
      // the issues each other repository's edits read, by number within that repository
      ...(f.others ? { others: Object.fromEntries(Object.entries(f.others).map(([k, o]) => [k, { mode: o.mode, why: o.why ?? null, at: o.at, issues: o.issues }])) } : {}),
    },
    milestoneOps: doc.milestones.map((m) => ({ ...m, whyHtml: why(m.why) })),
    edits: doc.edits.map((e) => ({ ...e, whyHtml: why(e.why), chips: editChips(e) })),
    projectOps: doc.project.map((p) => ({ ...p, whyHtml: why(p.why) })),
    opSections: OP_SECTIONS(doc, doc.lang === "fr").map((x) => x.key),
  }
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
    const built = buildIssuesWith(readFileSync(src, "utf8"), { since: readManifest(manifestPath(out)), out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined, noDiagrams: argv.includes("--no-diagrams"), noGh: argv.includes("--no-gh") })
    writeBoardFile(out, built.html, previewFlags(argv))
    writeFileSync(manifestPath(out), JSON.stringify(built.manifest, null, 1) + "\n")
    console.log(out)
  } catch (e) {
    console.error(e instanceof IssuesError || e instanceof BoardError || e instanceof LifecycleError ? `Board: ${e.message}` : e)
    process.exit(1)
  }
}
