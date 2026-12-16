/**
 * requirements/Requirements.ts: the Requirements Niceboard template. A spec settled line by line, not
 * a wall: every requirement is a row of one table (ID, statement, priority, status, note), a click
 * opens its side panel (falsifier, source, the code it names, the checks that prove it), a
 * traceability view sets source against check against code and flags the rows nothing proves yet,
 * and the reader leaves with either their changes (copy my answers, Live's Send) or the whole settled
 * spec as REQUIREMENTS.md with one acceptance claim per Must and Should.
 *
 * Board.ts calls it when the frontmatter says `template: requirements` (or `--template requirements`).
 * Built from: the meeting template's page shell and Live contract (`.bar`, `#copyAll`, `#saved`,
 * BRAINSTORM_KEY, window.brainstormAnswers), the renderer for prose and mermaid, the shared zoom
 * viewer, Board.ts's YAML guard and tally, the project theme and favicon.
 */
import { chantierIn, chantierMeta } from "../chantier.ts"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, statSync } from "node:fs"
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { escapeHtml, inline, render } from "../render/RenderMarkdown.ts"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "../render/DiagramViewer.ts"
import { resolveTheme } from "../render/projectTheme.ts"
import { iconLink, resolveIcon } from "../projectIcon.ts"
import { MOTION_CSS } from "../shared/motion.ts"
import { MDCLIENT_TAG, SHARED_JS, linkCodePaths, linkContext, relinkSource, tallyHtml } from "../Board.ts"
import { errsHtml, ERRS_SCRIPT } from "../render/ErrorBanner.ts"
import { highlightLines } from "../shared/highlight.ts"
import { lifecycleHtml, lifecycleOf } from "../shared/lifecycle.ts"
import { CODELINK_CSS, boardCommit, codeLinkHtml, codeLink, codeRefOf, fileAt } from "../shared/codelink.ts"
import { Stamps, stampHtml } from "../shared/newmarks.ts"
import { pinsMarkup, pinsOn } from "../shared/pinkeys.ts"
import { chromeFor } from "../shared/chrome.ts"
import type { Manifest } from "../Board.ts"
import { type Part, type Question, type Requirement, type RequirementsDoc, KINDS, PRIORITIES, QUALITIES, STATUSES, parseRequirements } from "./parse.ts"

const HERE = import.meta.dir

export type RequirementsOptions = { out: string; source: string; sourcePath?: string; themeFile?: string; iconFile?: string; public?: boolean; drawer?: boolean; since?: Manifest | null }

/** The page's words, in the language of the source being built (set once per build, as `stamps` is). */
let t = chromeFor("en")
const nameOf = (p: string) => t(`req.pri.${p}`)

/** JSON inside an inline script: `<` escaped, so no string from the source can close the script. */
const scriptJson = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c")

// what this build shows, for the "new" badges (shared/newmarks.ts): a row, a question, a thread answer
let stamps = new Stamps()

function gitRoot(dir: string): string | null {
  try { return execFileSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() } catch { return null }
}

/** `path:line` to its link into the IDE at the board's sha (shared/codelink.ts), or "" when it cannot open. */
export function codeHref(ref: string, opts: RequirementsOptions & { sha?: string }): string {
  return codeLink(ref, opts).href
}

/** `note`: why the ref cannot open in the IDE (a missing file, a line past its end, no instance yet), shown beside it. */
type SnipBase = { ref: string; href: string; note?: string; pending?: true; hint?: string }
export type Snippet = (SnipBase & { from: number; hit: [number, number]; lines: string[] }) | (SnipBase & { missing: true })

/** The lines a code ref names, with three lines around them, read at the board's sha and coloured by the PR editor's highlighter (Pygments at build time). */
export function codeSnippet(ref: string, opts: RequirementsOptions & { sha?: string }): Snippet {
  const l = codeLink(ref, opts), r = codeRefOf(ref)
  // `pending`: the file is there but the IDE instance is not built yet, a step to take rather than a broken ref (#247)
  const base = { ref, href: l.href, ...(l.note ? { note: l.note } : {}), ...(l.state === "unbuilt" ? { pending: true as const, hint: l.hint } : {}) }
  const at = boardCommit(opts)
  // only a file of the board's repository, at its commit, is ever read into the page
  if (!r || "why" in at) return { ...base, missing: true }
  const text = fileAt(at.root, at.sha, r.path)
  if (text === null) return { ...base, missing: true }
  const all = highlightLines(text, r.path)
  if (r.from > all.length) return { ...base, missing: true }
  const end = Math.min(all.length, r.to + 3, r.from + 23)
  const start = Math.max(1, r.from - 3)
  return { ...base, from: start, hit: [r.from, Math.min(r.to, end)], lines: all.slice(start - 1, end) }
}

type KindPart = { id: string; kind: "functional" | "non-functional"; quality?: string; label: string; rows: Requirement[] }

/** pm#57: rows as labelled parts, Functional first, then Non-functional divided by its ISO/IEC 25010
 * quality; a part with no row is not drawn. Each part is its own table, sorted on its own. */
export function kindParts(rows: Requirement[]): KindPart[] {
  const out: KindPart[] = []
  const fn = rows.filter((r) => r.kind === "functional")
  if (fn.length) out.push({ id: "functional", kind: "functional", label: t("req.group.functional"), rows: fn })
  for (const q of [...QUALITIES, undefined]) {
    const nf = rows.filter((r) => r.kind === "non-functional" && r.quality === q)
    if (nf.length) out.push({ id: `nf-${q ?? "other"}`, kind: "non-functional", quality: q, label: t(`req.quality.${q ?? "other"}`), rows: nf })
  }
  return out
}

function splitHtml(rows: Requirement[], gid: string, doc: RequirementsDoc): string {
  const parts = kindParts(rows), fn = parts.filter((p) => p.kind === "functional"), nf = parts.filter((p) => p.kind === "non-functional")
  const n = (k: number) => `<span class="kn">${k}</span>`
  const nfCount = nf.reduce((a, p) => a + p.rows.length, 0)
  return fn.map((p) => `<div class="ksec" id="${gid}-functional"><h3 class="ksub">${t("req.group.functional")} ${n(p.rows.length)}</h3>${reqTable(p.rows, doc)}</div>`).join("") +
    (nf.length ? `<div class="ksec nf" id="${gid}-non-functional"><h3 class="ksub">${t("req.group.nonfunctional")} ${n(nfCount)}</h3>${nf.map((p) => `<div class="kq" id="${gid}-${p.id}"><h4>${p.label} ${n(p.rows.length)}</h4>${reqTable(p.rows, doc)}</div>`).join("")}</div>` : "")
}

/** The rail under a group's link: its Functional and Non-functional parts with their counts, each quality under Non-functional. */
function railSplit(doc: RequirementsDoc, gid: string): string {
  const g = doc.groups.find((x) => x.id === gid)
  if (!g) return ""
  const ids = new Set(g.parts.flatMap((p) => (p.kind === "requirements" ? p.ids : [])))
  const parts = kindParts(doc.requirements.filter((r) => ids.has(r.id)))
  const nf = parts.filter((p) => p.kind === "non-functional")
  const a = (id: string, label: string, n: number, cls: string) => `<a class="${cls}" href="#${gid}-${id}">${label} <b>${n}</b></a>`
  return parts.filter((p) => p.kind === "functional").map((p) => a("functional", t("req.group.functional"), p.rows.length, "sub")).join("") +
    (nf.length ? a("non-functional", t("req.group.nonfunctional"), nf.reduce((s, p) => s + p.rows.length, 0), "sub") + nf.map((p) => a(p.id, p.label, p.rows.length, "sub sub2")).join("") : "")
}

function partHtml(p: Part, doc: RequirementsDoc, opts: RequirementsOptions, gid = "intro"): string {
  switch (p.kind) {
    case "markdown": return `<div class="prose">${render(p.text)}</div>`
    case "mermaid": return `<div class="prose">${render("```mermaid\n" + p.source + "\n```")}</div>`
    case "tally": return tallyHtml(p.items)
    // every requirements block of a group is drawn once, at the first, split by kind (pm#57)
    case "requirements": {
      const g = doc.groups.find((x) => x.id === gid)
      const blocks = g ? g.parts.filter((x) => x.kind === "requirements") : [p]
      if (blocks[0] !== p) return ""
      return splitHtml(blocks.flatMap((b) => (b as { ids: string[] }).ids).map((id) => doc.requirements.find((r) => r.id === id)!), gid, doc)
    }
    case "questions": return p.ids.map((id) => {
      const q = doc.questions.find((x) => x.id === id)!
      if (q.picked !== undefined || q.answer !== undefined) return settledCard(q, stamps.attr("q", q.id, q))
      return `<div class="q" id="${escapeHtml(q.id)}" data-q="${escapeHtml(q.id)}"${stamps.attr("q", q.id, q)}><div class="q-head"><span class="rid">${escapeHtml(q.id)}</span> <b>${inline(q.q)}</b></div>${q.context ? `<div class="q-ctx">${render(q.context)}</div>` : ""}<div class="opts">${q.options.map((o, i) => `<button type="button" data-opt="${i}"${i === q.lean ? ` class="lean" title="${escapeHtml(q.why ? t("lean.why", { why: q.why }) : t("lean"))}"` : ""}>${i === q.lean ? "★ " : ""}${inline(o)}</button>`).join("")}</div><div class="thr-mount" data-anchor="q:${escapeHtml(q.id)}"></div></div>`
    }).join("")
  }
}

/** A question settled in the source (`picked`, `answer`): decided, folded to one line in its group (the question, the option chosen, a decided stamp) and unfolding to the card with the option marked and the answer shown; no pick button (the issues board's archive card, in place). */
function settledCard(q: Question, stamp: string): string {
  const chosen = q.picked !== undefined ? ` → <b>${inline(q.options[q.picked]!)}</b>` : ""
  return `<details class="q q-decided settled" id="${escapeHtml(q.id)}" data-q="${escapeHtml(q.id)}"${stamp}><summary class="q-head"><span class="rid">${escapeHtml(q.id)}</span> <b>${inline(q.q)}</b>${chosen} <span class="chip decided">✓ ${t("decided")}</span></summary>${q.context ? `<div class="q-ctx">${render(q.context)}</div>` : ""}<ul class="opts-done">${q.options.map((o, i) => `<li${i === q.picked ? ' class="picked"' : ""}>${i === q.picked ? "✓ " : ""}${inline(o)}</li>`).join("")}</ul>${q.answer ? `<div class="q-answer"><b>${t("answer")}</b>${render(q.answer)}</div>` : ""}<div class="thr-mount" data-anchor="q:${escapeHtml(q.id)}"></div></details>`
}

function prioCell(r: Requirement): string {
  return `<div class="prio" role="group" aria-label="${escapeHtml(t("req.pri.aria", { id: r.id }))}">${PRIORITIES.map((p) => `<button type="button" data-p="${p}" class="p-${p}${p === r.priority ? " lean" : ""}"${p === r.priority ? ` title="${escapeHtml(r.why ? t("lean.why", { why: r.why }) : t("lean"))}"` : ""}>${p === r.priority ? "★" : ""}${nameOf(p)}</button>`).join("")}</div>`
}

export const STATUS_MARKS: Record<string, string> = { proposed: "○", accepted: "✓", reworded: "✎", rejected: "✕" }
const STATUS_KEYS: Record<string, string> = { proposed: "p", accepted: "a", reworded: "w", rejected: "x" }

function statusCell(r: Requirement): string {
  return `<div class="stat" role="group" aria-label="${escapeHtml(t("req.status.aria", { id: r.id }))}">${STATUSES.map((s) => `<button type="button" data-s="${s}" class="s-${s}" title="${escapeHtml(t("req.status.title", { status: t(`req.status.${s}`), key: STATUS_KEYS[s]! }))}">${STATUS_MARKS[s]} <span class="w">${t(`req.status.${s}`)}</span></button>`).join("")}</div>`
}

/** functional, or non-functional with its ISO/IEC 25010 characteristic */
export function kindBadge(r: Requirement): string {
  return `<span class="kind k-${r.kind}" title="${escapeHtml(t(`req.kindTitle.${r.kind}`) + (r.kind !== "functional" && r.quality ? t("req.kindTitle.quality", { q: t(`req.quality.${r.quality}`).toLowerCase() }) : ""))}">${t(`req.kind.${r.kind}`)}${r.quality ? ` · ${t(`req.quality.${r.quality}`).toLowerCase()}` : ""}</span>`
}

function reqTable(rows: Requirement[], doc: RequirementsDoc): string {
  return `<table class="req"><thead><tr><th>${t("req.th.id")}</th><th>${t("req.th.requirement")}</th><th>${t("req.th.priority")}</th><th>${t("req.th.status")}</th></tr></thead><tbody>${rows.map((r) => `<tr id="${escapeHtml(r.id)}" data-id="${escapeHtml(r.id)}" data-n="${doc.requirements.indexOf(r)}"${stamps.attr("req", r.id, { ...r, status: undefined })} tabindex="0"><td class="rid">${escapeHtml(r.id)}<button type="button" class="resort" hidden title="${escapeHtml(t("req.resortTitle"))}">↕</button>${r.checks.length ? "" : `<span class="unc" title="${escapeHtml(t("req.uncoveredRowTitle"))}">${t("req.uncoveredRow")}</span>`}</td><td class="st"><div class="stmt">${inline(r.revised ?? r.statement)}${r.revised ? ` <span class="rev" title="${escapeHtml(t("req.revisedTitle", { was: r.statement }))}">${t("req.revised")}</span>` : ""}</div>${kindBadge(r)}<div class="reword" hidden></div><button type="button" class="cm" data-cm title="${escapeHtml(t("req.threadTitle"))}">${t("req.thread")}</button><div class="thr-mount" data-anchor="r:${escapeHtml(r.id)}" hidden></div></td><td>${prioCell(r)}</td><td>${statusCell(r)}</td></tr>`).join("")}</tbody></table>`
}

function traceHtml(doc: RequirementsDoc, opts: RequirementsOptions): string {
  const list = (xs: string[], f: (x: string) => string) => (xs.length ? `<ul>${xs.map((x) => `<li>${f(x)}</li>`).join("")}</ul>` : "")
  // the same split as the table (pm#57): Functional, then each quality
  const tr = (r: Requirement) => `<tr data-id="${escapeHtml(r.id)}" class="${r.checks.length ? "" : "uncovered"}"><td class="src">${inline(r.source)}</td><td><a href="#" data-open="${escapeHtml(r.id)}"><span class="rid">${escapeHtml(r.id)}</span></a> ${inline(r.statement)}</td><td>${r.checks.length ? list(r.checks, inline) : `<span class="unc">${t("req.noCheck")}</span>`}</td><td>${r.code.length ? list(r.code, (c) => (opts.public ? `<code>${escapeHtml(c)}</code>` : codeLinkHtml(c, { ...opts, sha: doc.frontmatter.sha }, { from: `trace`, label: r.id }))) : `<span class="dim">${t("req.noneNamed")}</span>`}</td></tr>`
  const rows = kindParts(doc.requirements).map((p) => `<tr class="ksplit"><th colspan="4">${p.kind === "functional" ? t("req.group.functional") : t("req.group.nonfunctionalOf", { label: p.label })}</th></tr>${p.rows.map(tr).join("")}`).join("")
  const unc = doc.requirements.filter((r) => !r.checks.length).length
  return `<section id="trace" hidden><h2>${t("req.trace.h")}</h2><p class="lede">${t("req.trace.lede", { n: unc, total: doc.requirements.length })}</p><table class="trace"><thead><tr><th>${t("req.th.source")}</th><th>${t("req.th.requirement")}</th><th>${t("req.th.check")}</th><th>${t("req.th.code")}</th></tr></thead><tbody>${rows}</tbody></table></section>`
}

export function buildRequirements(src: string, opts: RequirementsOptions): string {
  return buildRequirementsWith(src, opts).html
}

/** The board and its manifest; `opts.since` is the previous build's manifest, if there was one. */
export function buildRequirementsWith(src: string, opts: RequirementsOptions): { html: string; manifest: Manifest } {
  stamps = new Stamps()
  // local links resolve as on every board (Format.md § Links to local files): a .md is rendered into
  // <source>.files/, a file path in a code span becomes a link; never on a public build
  const links = opts.sourcePath && !opts.public ? linkContext(opts.sourcePath, opts.out, opts.themeFile, opts.iconFile) : null
  const doc = parseRequirements(links ? relinkSource(src, links) : src)
  t = chromeFor(doc.lang)
  // code refs in the prose are read at the board's commit, as its declared ones are (shared/codelink.ts)
  if (links) links.sha = doc.frontmatter.sha
  const linked = (html: string) => (links ? linkCodePaths(html, links) : html)
  const resolved = resolveTheme(opts.out, { themeFile: opts.themeFile, lang: doc.lang })
  const theme = opts.public && isAbsolute(resolved.source) ? { ...resolved, source: basename(resolved.source) } : resolved
  const key = `brainstorm:${basename(opts.out)}`
  const title = doc.title.replace(/[*_`]/g, "")
  // comments pinned on any part of the page, on by default (#232; `pins: off` in the frontmatter turns them off)
  const pins = pinsMarkup(pinsOn(doc.frontmatter), doc.lang)
  const css = readFileSync(join(HERE, "../shared/tokens.css"), "utf8") + readFileSync(join(HERE, "../shared/spec.css"), "utf8") + readFileSync(join(HERE, "../shared/lifecycle.css"), "utf8") + readFileSync(join(HERE, "../shared/threads.css"), "utf8") + readFileSync(join(HERE, "requirements.css"), "utf8") + readFileSync(join(HERE, "../shared/newmarks.css"), "utf8") + pins.css
  const js = readFileSync(join(HERE, "requirements.js"), "utf8")
  const exp = readFileSync(join(HERE, "export.js"), "utf8")
  const threads = readFileSync(join(HERE, "../shared/threads.js"), "utf8")
  const newmarksJs = readFileSync(join(HERE, "../shared/newmarks.js"), "utf8")
  const panelJs = readFileSync(join(HERE, "../shared/panel.js"), "utf8")
  const lifecycleJs = readFileSync(join(HERE, "../shared/lifecycle.js"), "utf8")
  const lc = lifecycleOf(doc.frontmatter, { sourcePath: opts.sourcePath, out: opts.out })
  const toc = [...doc.groups.map((g) => ({ id: g.id, label: g.title })), { id: "anything-else", label: t("bar.anything") }]
  const groups = doc.groups.map((g) => `<section class="group" id="${g.id}"><h2>${inline(g.title)}</h2>${g.parts.map((p) => partHtml(p, doc, opts, g.id)).join("\n")}</section>`).join("\n")
  const introHtml = doc.intro.map((p) => partHtml(p, doc, opts)).join("\n")
  const hasDiagram = /data-zoom/.test(groups + introHtml)
  // a thread answer is drawn by threads.js from the model, so its stamp rides in the model, not in an attribute
  const keyed = Object.entries(doc.threads).map(([anchor, list]) => [anchor, list.map((x) => ({ ...x, nk: stamps.key("thread", `${anchor}/${x.id}`, x) }))] as const)
  // the `chantier` rides in the manifest as it does for every board (`chantier.ts`)
  const chantier = chantierIn(src)
  const manifest = { ...stamps.diff(opts.since, doc.lang), ...(chantier ? { chantier } : {}) }
  const fresh = new Set(manifest.stamped)
  const answers = Object.fromEntries(keyed.map(([anchor, list]) => [anchor, list.map((x) => (fresh.has(x.nk) ? { ...x, nv: manifest.elements[x.nk] } : x))]))
  const model = {
    title,
    lang: doc.lang,
    requirements: doc.requirements.map((r) => ({
      ...r,
      html: { statement: inline(r.statement), falsifier: inline(r.falsifier), source: inline(r.source), why: r.why ? inline(r.why) : "", detail: r.detail ? render(r.detail) : "", checks: r.checks.map(inline) },
      // a public build carries no local path and no file content: the refs stay as text
      links: opts.public ? r.code.map(() => "") : r.code.map((c) => codeHref(c, { ...opts, sha: doc.frontmatter.sha })),
      snippets: opts.public ? [] : r.code.map((c) => codeSnippet(c, { ...opts, sha: doc.frontmatter.sha })),
    })),
    questions: doc.questions,
    answers,
  }
  return { manifest, html: stampHtml(`<!doctype html>
<html lang="${doc.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${chantierMeta(src)}
<title>${escapeHtml(title)}</title>
<!-- template: requirements · theme: ${escapeHtml(theme.source)} · source: ${escapeHtml(opts.source)} -->
${iconLink(resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)}
<style>
${theme.css}
${MOTION_CSS}
${css}
${hasDiagram ? VIEWER_CSS : ""}
${CODELINK_CSS}
</style>
</head>
<body class="requirements" data-lang="${doc.lang}">
<nav class="bar"><button type="button" class="name" data-top title="${escapeHtml(t("bar.top"))}">${escapeHtml(title)}</button><span class="views" role="tablist"><button type="button" class="on" data-view="table" title="${escapeHtml(t("req.tab.tableTitle"))}">${t("req.tab.table")}</button><button type="button" data-view="trace" title="${escapeHtml(t("req.tab.traceTitle"))}">${t("req.tab.trace")}</button></span><input id="q" type="search" name="requirements-filter-${escapeHtml(basename(opts.out).replace(/\.html?$/, ""))}" placeholder="${escapeHtml(t("req.filter.ph"))}" aria-label="${escapeHtml(t("req.filter.aria"))}"><span class="filters">${PRIORITIES.map((p) => `<button type="button" class="p-${p}" data-fp="${p}">${nameOf(p)}</button>`).join("")}<button type="button" data-fu title="${escapeHtml(t("req.uncoveredTitle"))}">${t("req.uncovered")}</button></span><span class="sp"></span><span id="saved"></span>${pins.button}<button class="btn" id="reset" type="button">${t("bar.reset")}</button><button class="btn" id="spec" type="button" title="${escapeHtml(t("req.specTitle"))}">⬇ REQUIREMENTS.md</button><button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">${t("bar.copy")}</button></nav>
<div class="rwrap">
<aside class="rail"><nav>${toc.map((x) => `<a href="#${x.id}">${inline(x.label)}</a>${railSplit(doc, x.id)}`).join("")}</nav><div class="rctl"><div class="seg" role="group" aria-label="${escapeHtml(t("req.orderAria"))}"><span>${t("req.order")}</span><button type="button" data-order="priority" title="${escapeHtml(t("req.order.priorityTitle"))}">${t("req.order.priority")}</button><button type="button" data-order="source" title="${escapeHtml(t("req.order.sourceTitle"))}">${t("req.order.source")}</button></div><div class="seg" role="group" aria-label="${escapeHtml(t("req.kindAria"))}"><span>${t("req.kind")}</span>${KINDS.map((k) => `<button type="button" class="k-${k}" data-fk="${k}">${t(`req.kind.${k}`)}</button>`).join("")}</div></div><div class="stats" id="stats"></div><p class="hint">${t("req.hint")}</p></aside>
<main>
<header>${lc ? lifecycleHtml(lc) : ""}<div class="kicker">${t("req.kicker")}</div><h1>${inline(doc.title)}</h1><p class="stlegend">${t("req.stlegend", { list: STATUSES.map((s) => `<span class="s-${s}">${STATUS_MARKS[s]} ${t(`req.status.${s}`)}</span>`).join(" · ") })}</p>${linked(introHtml)}</header>
<div id="table">${linked(groups)}</div>
${traceHtml(doc, opts)}
<h2 id="anything-else">${t("bar.anything")}</h2>
<textarea id="comment" data-md rows="3" placeholder="${escapeHtml(t("req.comment.ph"))}"></textarea>
<p class="src">${t("bar.source")} <code>${escapeHtml(opts.source)}</code> · ${t("bar.theme")} ${escapeHtml(theme.source)}</p>
</main>
<aside class="panel" id="panel" hidden aria-live="polite"></aside>
</div>
${hasDiagram ? viewerHtml("btn", doc.lang) : ""}
${pins.body}
<div class="toast" id="toast"></div>
${errsHtml(doc.lang)}
<script>${ERRS_SCRIPT}window.BRAINSTORM_KEY=${scriptJson(key)};window.REQ_MODEL=${scriptJson(model)};${opts.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}</script>
${MDCLIENT_TAG}<script>
${SHARED_JS}
${panelJs.replaceAll("</script", "\\x3C/script")}
${lifecycleJs.replaceAll("</script", "\\x3C/script")}
${threads.replaceAll("</script", "\\x3C/script")}
${pins.js}
</script>
<script>
${exp.replaceAll("</script", "\\x3C/script")}
</script>
<script>
${js.replaceAll("</script", "\\x3C/script")}
</script>
<script>
${newmarksJs.replaceAll("</script", "\\x3C/script")}
</script>
${hasDiagram ? `<script>\n${VIEWER_SCRIPT}\n</script>` : ""}
</body>
</html>
`, manifest) }
}

export { isRequirementsSource, parseRequirements, RequirementsError } from "./parse.ts"
