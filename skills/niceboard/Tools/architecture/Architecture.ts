/**
 * architecture/Architecture.ts: the Architecture Niceboard template. The page leads with what the reader
 * acts on:
 *
 *   Decisions       one card per architecture decision: options with their effects, my lean starred, a
 *                   pick and a note, carried by copy my answers and Live's Send
 *   Traceability    the requirements from the requirements source against the components and decisions
 *                   that carry them; a requirement nothing carries is tinted and counted
 *   Specification   every component as a section read top to bottom: what it does, what it carries, its
 *                   code, what it talks to and what calls it
 *   Map             the C4 diagrams generated from the components and relations (diagrams.ts); a click
 *                   on a box opens that component's spec beside the map, ⤢ opens the zoom viewer
 *
 * Each decision, component and interface has a thread (shared/threads.js): Discuss with Claude, and the answers a
 * `board-threads` block gives, shown under the entry they answer. A decision card keeps its note beside its thread
 *: the note travels with the pick, the thread carries the discussion.
 * Comments: the brainstorm's own pin system (shared/pins.js). "comment on…" in the bar, or c,
 * then a click on a decision card, a box on any map level (board or full page), a spec section or field, an
 * interface signature, or a paragraph, list point or table of the prose pins a comment there; the page declares
 * what is pickable and keys it, the module does the rest. They leave with copy my answers and Send as
 * "### Comments I pinned on the board".
 *
 * The panel shows the same Specification section a box or a link names, so the spec is written once.
 * Owned by `SoftwareDesign/Workflows/Board.md`; design in U-ARCH. Board.ts calls it when the frontmatter
 * says `template: architecture` (or `--template architecture`). It speaks the Live contract of every board
 * (`.bar`, `#copyAll`, `#saved`, BRAINSTORM_KEY, window.brainstormAnswers).
 */
import { chantierIn, chantierMeta } from "../chantier.ts"
import { readFileSync } from "node:fs"
import { basename, dirname, isAbsolute, join, resolve } from "node:path"
import { escapeHtml, inline, render } from "../render/RenderMarkdown.ts"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "../render/DiagramViewer.ts"
import { resolveTheme } from "../render/projectTheme.ts"
import { iconLink, resolveIcon } from "../projectIcon.ts"
import { MDCLIENT_TAG, SHARED_JS, diagram, linkCodePaths, linkContext, relinkSource } from "../Board.ts"
import { ERRS_HTML, ERRS_SCRIPT } from "../render/ErrorBanner.ts"
import { codeSnippet } from "../requirements/Requirements.ts"
import { CODELINK_CSS } from "../shared/codelink.ts"
import { highlightLines } from "../shared/highlight.ts"
import { pinsMarkup, pinsOn } from "../shared/pinkeys.ts"
import { lifecycleHtml, lifecycleOf } from "../shared/lifecycle.ts"
import { MOTION_CSS } from "../shared/motion.ts"
import { Stamps, stampHtml } from "../shared/newmarks.ts"
import type { Manifest } from "../Board.ts"
import { gitRoot, readRepoFile, repoPath } from "../shared/repoRead.ts"
import { parseRequirements, type Requirement } from "../requirements/parse.ts"
import { type Adr, type ArchitectureDoc, type Change, type ChangeLabels, type Component, type Interface, type Link, ANCHOR, ArchitectureError, LANGS, LEVELS, changeLabelsOf, parseArchitecture } from "./parse.ts"
import { changeName } from "./diagrams.ts"
import { drawMaps } from "./maps.ts"
import { langOf } from "../shared/chrome.ts"

const HERE = import.meta.dir

export type ArchitectureOptions = { out: string; source: string; sourcePath?: string; themeFile?: string; iconFile?: string; public?: boolean; drawer?: boolean; noDiagrams?: boolean; since?: Manifest | null }

/** JSON inside an inline script: `<` escaped, so no string from the source can close the script. */
const scriptJson = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c")

// what this build shows, for the "new" badges (shared/newmarks.ts): a component, a relation, a decision, an interface
let stamps = new Stamps()


export type SectionKey = "context" | "decisions" | "specification" | "prose"
const SECTION_KEYS: SectionKey[] = ["context", "decisions", "specification", "prose"]

/** The page's section order from the frontmatter `order:` (`context, prose, decisions, specification`). Absent, it is the
 * fixed order; a part the key leaves out follows in that fixed order; an unknown or repeated part fails the build. */
export function sectionOrder(value: string | undefined): SectionKey[] {
  if (value === undefined || value.trim() === "") return [...SECTION_KEYS]
  const named = value.split(/[,\s]+/).filter(Boolean).map((w) => w.toLowerCase())
  for (const w of named) if (!SECTION_KEYS.includes(w as SectionKey)) throw new ArchitectureError(`frontmatter order: \`${w}\` is not a section; use ${SECTION_KEYS.join(", ")}`)
  const dup = named.find((w, i) => named.indexOf(w) !== i)
  if (dup) throw new ArchitectureError(`frontmatter order: \`${dup}\` is named twice`)
  return [...(named as SectionKey[]), ...SECTION_KEYS.filter((k) => !named.includes(k))]
}

/** The requirements the frontmatter names, read from the source's own repository only: a repo-relative
 * `.md`, resolved through symlinks, never outside the git root, never on a public build. */
export function readRequirements(doc: ArchitectureDoc, opts: ArchitectureOptions): { path: string; requirements: Requirement[] } | null {
  const got = readRepoFile("requirements", doc.frontmatter.requirements, opts, ArchitectureError)
  return got ? { path: got.path, requirements: parseRequirements(got.text).requirements } : null
}

const PRI: Record<string, string> = { must: "Must", should: "Should", could: "Could", wont: "Won't now" }
/** One requirement a component or a decision carries, spelled out: its words (the
 * agreed rewording when there is one), its kind, its priority and status, and a way to its row: the link to
 * the requirements board when the frontmatter names one (`requirements-board:`), its falsifier otherwise. */
function reqLines(ids: string[], known: Map<string, Requirement> | null, board?: string): string {
  if (!ids.length) return `<span class="dim">no requirement named</span>`
  return `<ul class="rqs">${ids.map((id) => {
    const r = known?.get(id)
    if (!r) return `<li><span class="req">${escapeHtml(id)}</span></li>`
    const kind = `${r.kind}${r.quality ? ` · ${r.quality}` : ""}`
    return `<li class="rq st-${r.status}"><span class="rid">${escapeHtml(r.id)}</span> ${inline(r.revised ?? r.statement)}<div class="rqm"><span class="kind k-${r.kind}">${escapeHtml(kind)}</span> <span class="pri p-${r.priority}">${PRI[r.priority]}</span> <span class="rst">${escapeHtml(r.status)}</span>${board ? ` <a class="toreq" href="${escapeHtml(board)}#${encodeURIComponent(r.id)}" target="_blank" rel="noopener">open on the requirements board ↗</a>` : ""}</div>${board ? "" : `<div class="rqf"><b>Falsifier:</b> ${inline(r.falsifier)}</div>`}</li>`
  }).join("")}</ul>`
}

/** The executable annexe (pm#86): each item names the test that executes it; the item is live once that file
 * exists in the source's repository and names the item, pending until then, unchecked on a public build or with no source. */
function annexeHtml(doc: ArchitectureDoc, opts: ArchitectureOptions): string {
  const items = (doc.later.annexe ?? []) as Record<string, unknown>[]
  if (!items.length) return ""
  const root = !opts.public && opts.sourcePath ? gitRoot(dirname(resolve(opts.sourcePath))) : null
  const rows = items.map((o, n) => {
    const name = String(o.id ?? o.name ?? `item ${n + 1}`), t = String(o.test)
    // live once the test exists and names the item: a file that never mentions it executes something else
    const p = root ? repoPath(root, t) : null
    const state = !p ? "unchecked" : "file" in p && readFileSync(p.file, "utf8").includes(name) ? "live" : "pending"
    const what = typeof o.does === "string" ? o.does : typeof o.what === "string" ? o.what : ""
    return `<li class="ax ax-${state}" data-annexe="${escapeHtml(name)}"><span class="axst">${state}</span><b>${escapeHtml(name)}</b>${what ? ` ${inline(what)}` : ""}<div class="axt">test: <code>${escapeHtml(t)}</code></div></li>`
  })
  return `<section id="annexe"><h2>Executable annexe</h2><p class="lede">Each item is live once the test it names exists in the repository and names the item, pending until then.</p><ul class="annexe">${rows.join("")}</ul></section>`
}

/** What the design does to a part, in words: a chip, its sentence in the title. */
const CHANGE_WORDS: Record<Change, string> = { existing: "there today, unchanged", new: "new: this design adds it", modified: "modified: this design changes it", removed: "removed: this design takes it out" }
/** A board that renames a status (`change-new: planified`) shows its word in the chip and the sentence: "planified: this design adds it". */
const changeWords = (ch: Change, labels: ChangeLabels) => (ch !== "existing" && labels[ch] ? `${labels[ch]}: ${CHANGE_WORDS[ch].replace(/^[a-z]+: /, "")}` : CHANGE_WORDS[ch])
const changeChip = (ch: Change | undefined, labels: ChangeLabels) => (ch ? ` <span class="chg ch-${ch}" title="${escapeHtml(changeWords(ch, labels))}">${escapeHtml(changeName(ch, labels))}</span>` : "")
/** A thread's mount, filled by architecture.js; hidden until the reader opens it or it holds something. */
const threadMount = (anchor: string, what: string) => `<div class="thrbox"><button type="button" class="cm" data-thr-open="${escapeHtml(anchor)}" title="discuss ${escapeHtml(what)} with Claude">💬 thread</button><div class="thr-mount" data-anchor="${escapeHtml(anchor)}" hidden></div></div>`

const link = (id: string, label: string) => `<a href="#c-${escapeHtml(id)}" data-open="${escapeHtml(id)}">${escapeHtml(label)}</a>`

/** A decision settled in the source (`picked`): folded to one line, the pick marked among the options when it opens, never an open question. */
function adrDoneCard(a: Adr, doc: ArchitectureDoc, known: Map<string, Requirement> | null, board: string | undefined, fr: boolean): string {
  const byId = new Map(doc.components.map((c) => [c.id, c]))
  const word = fr ? "décidé" : "decided"
  return `<details class="adr decided adr-done" id="${escapeHtml(a.id)}" data-adr="${escapeHtml(a.id)}"${stamps.attr("adr", a.id, a)}>
<summary class="adr-head"><span class="rid">${escapeHtml(a.id)}</span> <b>${inline(a.title)}</b> → <b>${inline(a.options[a.picked!]!.pick)}</b> <span class="chip decided">✓ ${word}</span></summary>
${a.context ? `<div class="adr-ctx">${render(a.context)}</div>` : ""}
<ul class="opts-done">${a.options.map((o, i) => `<li${i === a.picked ? ' class="picked"' : ""}>${i === a.picked ? "✓ " : ""}${inline(o.pick)}${o.effect ? ` <span class="eff">${inline(o.effect)}</span>` : ""}</li>`).join("")}</ul>
${a.why ? `<p class="why"><b>My lean${a.lean !== undefined ? `, ${escapeHtml(a.options[a.lean]!.pick)}` : ""}:</b> ${inline(a.why)}</p>` : ""}
${a.consequences ? `<p class="cons"><b>Consequences:</b> ${inline(a.consequences)}</p>` : ""}
<p class="meta">${a.touches.length ? `<button type="button" class="btn ring" data-ring="${escapeHtml(a.touches.join(","))}" title="ring the components this decision touches on the diagrams">⊙ show on the diagrams</button> touches ${a.touches.map((t) => link(t, byId.get(t)?.name ?? t)).join(", ")}` : ""}</p>
${a.satisfies.length ? `<div class="carries"><b>Carries</b>${reqLines(a.satisfies, known, board)}</div>` : ""}
${threadMount(ANCHOR.adr(a.id), a.id)}
</details>`
}

/** The Decisions section's cards: the open ones as full cards, then the decided ones folded one line each (open by default, so the lines show; each card inside is folded). */
function adrCards(doc: ArchitectureDoc, known: Map<string, Requirement> | null, board?: string): string {
  const fr = doc.lang === "fr"
  const open = doc.adrs.filter((a) => a.picked === undefined), done = doc.adrs.filter((a) => a.picked !== undefined)
  const archive = done.length ? `<details class="adr-archive" open><summary>${fr ? "Tranchées" : "Decided"} <b>${done.length}</b></summary>${done.map((a) => adrDoneCard(a, doc, known, board, fr)).join("\n")}</details>` : ""
  return open.map((a) => adrCard(a, doc, known, board)).join("\n") + archive
}

function adrCard(a: Adr, doc: ArchitectureDoc, known: Map<string, Requirement> | null, board?: string): string {
  const byId = new Map(doc.components.map((c) => [c.id, c]))
  const status = a.picked !== undefined ? "decided" : "proposed"
  return `<div class="adr ${status}" id="${escapeHtml(a.id)}" data-adr="${escapeHtml(a.id)}"${stamps.attr("adr", a.id, a)}>
<div class="adr-head"><span class="rid">${escapeHtml(a.id)}</span> <b>${inline(a.title)}</b> <span class="adr-st">${status}</span></div>
${a.context ? `<div class="adr-ctx">${render(a.context)}</div>` : ""}
<div class="opts">${a.options.map((o, i) => `<button type="button" data-opt="${i}" class="${i === a.lean ? "lean" : ""}${i === a.picked ? " folded" : ""}"><span class="pick">${i === a.lean ? "★ " : ""}${inline(o.pick)}</span>${o.effect ? `<span class="eff">${inline(o.effect)}</span>` : ""}</button>`).join("")}</div>
${a.why ? `<p class="why"><b>My lean${a.lean !== undefined ? `, ${escapeHtml(a.options[a.lean]!.pick)}` : ""}:</b> ${inline(a.why)}</p>` : ""}
${a.consequences ? `<p class="cons"><b>Consequences:</b> ${inline(a.consequences)}</p>` : ""}
<p class="meta">${a.touches.length ? `<button type="button" class="btn ring" data-ring="${escapeHtml(a.touches.join(","))}" title="ring the components this decision touches on the diagrams">⊙ show on the diagrams</button> touches ${a.touches.map((t) => link(t, byId.get(t)?.name ?? t)).join(", ")}` : ""}</p>
${a.satisfies.length ? `<div class="carries"><b>Carries</b>${reqLines(a.satisfies, known, board)}</div>` : ""}
<textarea class="note" data-note="${escapeHtml(a.id)}" data-md rows="2" placeholder="A note on ${escapeHtml(a.id)}: why this pick, or what is missing (Enter is a new line)"></textarea>
${threadMount(ANCHOR.adr(a.id), a.id)}
</div>`
}

function matrixHtml(doc: ArchitectureDoc, reqs: { path: string; requirements: Requirement[] } | null): string {
  if (!reqs) return `<p class="later">No requirements source to trace against${doc.frontmatter.requirements ? " on a public build" : ": name one with <code>requirements:</code> in the frontmatter"}.</p>`
  const cols: { id: string; label: string; title: string; sat: string[]; adr: boolean }[] = [
    ...doc.components.filter((c) => c.satisfies.length).map((c) => ({ id: c.id, label: c.id, title: c.name, sat: c.satisfies, adr: false })),
    ...doc.adrs.map((a) => ({ id: a.id, label: a.id, title: a.title, sat: a.satisfies, adr: true })),
  ]
  const live = reqs.requirements.filter((r) => r.status !== "rejected")
  const rows = live.map((r) => {
    const hit = cols.filter((c) => c.sat.includes(r.id))
    return `<tr data-req="${escapeHtml(r.id)}" class="${hit.length ? "" : "gap"}${r.status !== "accepted" ? ` st-${r.status}` : ""}"><th scope="row"><span class="rid">${escapeHtml(r.id)}</span>${r.status !== "accepted" ? ` <span class="rst">${escapeHtml(r.status)}</span>` : ""}<span class="rs">${inline(r.revised ?? r.statement)}</span></th>${cols.map((c) => `<td class="${c.sat.includes(r.id) ? "on" : ""}">${c.sat.includes(r.id) ? "●" : ""}</td>`).join("")}</tr>`
  }).join("")
  const gaps = live.filter((r) => !cols.some((c) => c.sat.includes(r.id))).length
  return `<p class="lede">Every requirement in <code>${escapeHtml(reqs.path)}</code> that is not rejected, against what carries it. <b>${gaps}</b> of ${live.length} are carried by no component and no decision; they are tinted.</p>
<div class="mwrap"><table class="matrix"><thead><tr><th></th>${cols.map((c) => `<th scope="col" class="${c.adr ? "adrcol" : ""}"><a href="#${c.adr ? escapeHtml(c.id) : `c-${escapeHtml(c.id)}`}"${c.adr ? "" : ` data-open="${escapeHtml(c.id)}"`} title="${escapeHtml(c.title)}">${escapeHtml(c.label)}</a></th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`
}

/** architecture.js with its entry points block (between its two markers) kept, or cut out whole with the line it opens. */
export function entryRuntime(js: string, keep: boolean): string {
  return keep ? js : js.replace(/^[ \t]*\/\* entry points: \*\/\n[\s\S]*?^[ \t]*\/\* :entry points \*\/\n/m, "")
}

/** The pages that explain an item, as one list of links that open beside the board. */
const linksHtml = (links: Link[] | undefined, cls = "links") => (links?.length ? `<ul class="${cls}">${links.map((l) => `<li><a href="${escapeHtml(l.url)}" target="_blank" rel="noopener">${escapeHtml(l.label)}</a></li>`).join("")}</ul>` : "")

/** A code ref's page on GitHub at the board's commit, when the frontmatter names the repository (`repo:` and `sha:`). */
export function githubHref(ref: string, fm: Record<string, string>): string | undefined {
  if (!fm.repo || !fm.sha) return undefined
  const m = /^([^:\s]+):(\d+)(?:-(\d+))?$/.exec(ref)
  if (!m) return undefined
  const path = m[1]!.split("/").map(encodeURIComponent).join("/")
  return `https://github.com/${fm.repo}/blob/${fm.sha}/${path}#L${m[2]}${m[3] ? `-L${m[3]}` : ""}`
}

/** One component's spec, the same HTML the page's Specification shows and the panel opens. */
function specHtml(c: Component, doc: ArchitectureDoc, opts: ArchitectureOptions, known: Map<string, Requirement> | null, board?: string): string {
  const labels = changeLabelsOf(doc.frontmatter)
  const byId = new Map(doc.components.map((x) => [x.id, x]))
  const kids = doc.components.filter((x) => x.parent === c.id)
  const out = doc.relations.filter((r) => r.from === c.id), inn = doc.relations.filter((r) => r.to === c.id)
  // a relation is drawn under both its ends, and both are the same change
  const rel = (r: (typeof doc.relations)[number], other: string) => `<li${stamps.attr("relation", `${r.from}->${r.to}`, r)}>${link(other, byId.get(other)!.name)}${r.says ? `: ${inline(r.says)}` : ""}${r.via ? ` <span class="dim">(${escapeHtml(r.via)})</span>` : ""}${changeChip(r.change, labels)}${linksHtml(r.links, "links rlinks")}</li>`
  const decided = doc.adrs.filter((a) => a.touches.includes(c.id))
  const snips = opts.public ? [] : c.code.map((r) => codeSnippet(r, { ...opts, sha: doc.frontmatter.sha }))
  const snippet = (s: ReturnType<typeof codeSnippet>) => {
    // the ref opens in the IDE (shared/codelink.ts); one it cannot open carries the reason, never a dead link
    const pending = "pending" in s && s.pending
    const note = s.note ? `<span class="idenote${pending ? " soft" : ""}">${escapeHtml(s.note)}</span>` : ""
    const gh = githubHref(s.ref, doc.frontmatter)
    const ghLink = gh ? ` <a class="ghlink" href="${escapeHtml(gh)}" target="_blank" rel="noopener">GitHub</a>` : ""
    const head = (s.href ? `<a class="sref idelink" href="${escapeHtml(s.href)}" target="_blank" rel="noopener" data-from="c-${escapeHtml(c.id)}" data-from-label="${escapeHtml(c.name)}"><code>${escapeHtml(s.ref)}</code></a>${note}` : `<span class="sref idelink ${pending ? "pending" : "missing"}"${pending ? ` title="${escapeHtml(`${s.note}: ${s.hint}`)}"` : ""}><code>${escapeHtml(s.ref)}</code></span>${note}`) + ghLink
    if ("missing" in s) return `<div class="snip">${head}${s.note ? "" : ` <span class="unc">not found in the repository</span>`}</div>`
    return `<div class="snip">${head}<pre><code>${s.lines.map((l, i) => { const n = s.from + i; return `<span class="ln${n >= s.hit[0] && n <= s.hit[1] ? " hit" : ""}"><i>${n}</i>${l || " "}</span>` }).join("")}</code></pre></div>`
  }
  return `<h3>${escapeHtml(c.name)} <span class="dim">${escapeHtml(c.level)} · ${escapeHtml(c.kind)}</span>${changeChip(c.change, labels)}</h3><dl>
${c.change ? `<dt>Change</dt><dd class="chgline">${escapeHtml(changeWords(c.change, labels))}</dd>` : ""}${c.entry ? `<dt>Entry point</dt><dd class="entryline">▶ the system is entered here${c.entry === true ? "" : `: ${inline(c.entry)}`}</dd>` : ""}
${c.tech ? `<dt>Technology</dt><dd>${inline(c.tech)}</dd>` : ""}
${c.does ? `<dt>Does</dt><dd>${render(c.does)}</dd>` : ""}
${c.satisfies.length || doc.frontmatter.requirements ? `<dt>Carries</dt><dd>${reqLines(c.satisfies, known, board)}</dd>` : ""}
${decided.length ? `<dt>Decided by</dt><dd>${decided.map((a) => `<a href="#${escapeHtml(a.id)}">${escapeHtml(a.id)}</a> ${inline(a.title)}`).join("<br>")}</dd>` : ""}
${c.parent ? `<dt>Part of</dt><dd>${link(c.parent, byId.get(c.parent)!.name)}</dd>` : ""}
${kids.length ? `<dt>Holds</dt><dd><ul>${kids.map((k) => `<li>${link(k.id, k.name)} <span class="dim">${k.level}</span></li>`).join("")}</ul></dd>` : ""}
${out.length ? `<dt>Talks to</dt><dd><ul>${out.map((r) => rel(r, r.to)).join("")}</ul></dd>` : ""}
${inn.length ? `<dt>Called by</dt><dd><ul>${inn.map((r) => rel(r, r.from)).join("")}</ul></dd>` : ""}
${doc.interfaces.some((i) => i.component === c.id) ? `<dt>Interfaces</dt><dd>${doc.interfaces.filter((i) => i.component === c.id).map((i) => ifaceHtml(i, known, board, doc)).join("")}</dd>` : ""}
<dt>Thread</dt><dd>${threadMount(ANCHOR.component(c.id), c.name)}</dd>
${c.code.length ? `<dt>Code</dt><dd>${snips.length ? snips.map(snippet).join("") : `<ul>${c.code.map((x) => { const gh = githubHref(x, doc.frontmatter); return `<li>${gh ? `<a class="ghlink" href="${escapeHtml(gh)}" target="_blank" rel="noopener"><code>${escapeHtml(x)}</code></a>` : `<code>${escapeHtml(x)}</code>`}</li>` }).join("")}</ul>`}</dd>` : ""}
${c.links?.length ? `<dt>Links</dt><dd>${linksHtml(c.links)}</dd>\n` : ""}</dl>`
}

/** A component's or an interface's phase, as the page's runtime reads it (maps.ts markPhases): the index of its phase
 * in the frontmatter's order and what it does then. Nothing on a page that declares no phases. */
function phaseAttrs(x: { phase?: string; change?: Change }, doc: ArchitectureDoc): string {
  return doc.phases.length && x.phase ? ` data-ph="${doc.phases.indexOf(x.phase)}" data-pc="${x.change ?? "new"}"` : ""
}

/** An interface: its signature highlighted in its language, its contract, what it satisfies spelled out. */
function ifaceHtml(i: Interface, known: Map<string, Requirement> | null, board?: string, doc?: ArchitectureDoc): string {
  const lines = highlightLines(i.signature, `signature.${LANGS[i.lang]}`)
  return `<div class="iface" data-iface="${escapeHtml(i.id)}"${doc ? phaseAttrs(i, doc) : ""}${stamps.attr("iface", i.id, i)}><div class="ihead"><span class="rid">${escapeHtml(i.id)}</span> <span class="ikind">${escapeHtml(i.kind)}</span> <span class="ilang">${escapeHtml(i.lang)}</span></div><pre class="isig"><code>${lines.join("\n")}</code></pre>${i.contract ? `<div class="icontract"><b>Contract:</b> ${render(i.contract)}</div>` : ""}${i.satisfies.length ? `<div class="carries"><b>Satisfies</b>${reqLines(i.satisfies, known, board)}</div>` : ""}${i.links?.length ? `<div class="ilinks"><b>Links</b>${linksHtml(i.links)}</div>` : ""}${threadMount(ANCHOR.iface(i.id), i.id)}</div>`
}

/** Components in reading order: each system, then its containers, each followed by its components. */
function treeOrder(doc: ArchitectureDoc): Component[] {
  const out: Component[] = []
  const walk = (parent: string | undefined, level: number) => {
    for (const c of doc.components.filter((x) => x.parent === parent && x.level === LEVELS[level])) { out.push(c); if (level < 2) walk(c.id, level + 1) }
  }
  walk(undefined, 0)
  return out
}

export function buildArchitecture(src: string, opts: ArchitectureOptions): string {
  return buildArchitectureWith(src, opts).html
}

/** The board and its manifest; `opts.since` is the previous build's manifest, if there was one. */
export function buildArchitectureWith(src: string, opts: ArchitectureOptions): { html: string; manifest: Manifest } {
  stamps = new Stamps()
  // local links resolve as on every board (Format.md § Links to local files); never on a public build
  const links = opts.sourcePath && !opts.public ? linkContext(opts.sourcePath, opts.out, opts.themeFile, opts.iconFile) : null
  const doc = parseArchitecture(links ? relinkSource(src, links) : src)
  // code refs in the prose are read at the board's commit, as its declared ones are (shared/codelink.ts)
  if (links) links.sha = doc.frontmatter.sha
  const linked = (html: string) => (links ? linkCodePaths(html, links) : html)
  const reqs = readRequirements(doc, opts)
  const known = reqs ? new Map(reqs.requirements.map((r) => [r.id, r])) : null
  // the served requirements board, when the source names one: each carried requirement links to its row
  const board = reqs && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(doc.frontmatter["requirements-board"] ?? "") ? doc.frontmatter["requirements-board"] : undefined
  // a requirement id the requirements source does not have is a typo the matrix would hide
  if (known) for (const x of [...doc.components, ...doc.adrs, ...doc.interfaces]) for (const r of x.satisfies) if (!known.has(r)) throw new ArchitectureError(`${x.id}: satisfies ${r}, which is not in ${reqs!.path}`)
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile, lang: doc.lang })
  const theme = opts.public && isAbsolute(t.source) ? { ...t, source: basename(t.source) } : t
  const key = `brainstorm:${basename(opts.out)}`
  const title = doc.title.replace(/[*_`]/g, "")
  // a thread answer is drawn by threads.js from the model, so its stamp rides in the model, not in an attribute
  const keyed = Object.entries(doc.threads).map(([anchor, list]) => [anchor, list.map((x) => ({ ...x, nk: stamps.key("thread", `${anchor}/${x.id}`, x) }))] as const)
  const model = { title, adrs: doc.adrs.map((a) => ({ id: a.id, title: a.title, options: a.options.map((o) => o.pick), lean: a.lean, picked: a.picked })), components: doc.components.map((c) => ({ id: c.id, name: c.name, level: c.level, parent: c.parent, kind: c.kind, tech: c.tech })), interfaces: doc.interfaces.map((i) => ({ id: i.id, component: i.component, kind: i.kind })), relations: doc.relations.map((r) => ({ from: r.from, to: r.to, says: r.says })), answers: {} as Record<string, unknown> }
  // comments pinned on any part of the page, on unless the source says `pins: off` (#232)
  const pins = pinsMarkup(pinsOn(doc.frontmatter))
  const css = readFileSync(join(HERE, "../shared/tokens.css"), "utf8") + readFileSync(join(HERE, "../shared/spec.css"), "utf8") + readFileSync(join(HERE, "../shared/lifecycle.css"), "utf8") + readFileSync(join(HERE, "../shared/threads.css"), "utf8") + readFileSync(join(HERE, "maps.css"), "utf8") + pins.css + readFileSync(join(HERE, "architecture.css"), "utf8") + readFileSync(join(HERE, "../shared/newmarks.css"), "utf8") + readFileSync(join(HERE, "../shared/picker.css"), "utf8")
  // the entry points' runtime ships only with a page that marks one, so a page without stays as it was
  const js = entryRuntime(readFileSync(join(HERE, "architecture.js"), "utf8"), doc.components.some((c) => c.entry))
  const panelJs = readFileSync(join(HERE, "../shared/panel.js"), "utf8")
  const mapsJs = readFileSync(join(HERE, "maps.js"), "utf8")
  const threadsJs = readFileSync(join(HERE, "../shared/threads.js"), "utf8")
  const newmarksJs = readFileSync(join(HERE, "../shared/newmarks.js"), "utf8")
  const lifecycleJs = readFileSync(join(HERE, "../shared/lifecycle.js"), "utf8")
  const lc = lifecycleOf(doc.frontmatter, { sourcePath: opts.sourcePath, out: opts.out })
  // a diagram sits where it explains: the context opens the page, the containers
  // open the Specification, each container's components open its own section
  const { context, containerFigs, componentFig, fig, store, bar } = drawMaps({ ...doc, changeLabels: changeLabelsOf(doc.frontmatter) }, opts.noDiagrams ?? false, { lang: doc.lang })
  const prose = doc.sections.filter((s) => s.parts.some((p) => p.kind === "markdown" || p.kind === "mermaid"))
  const sectionProse = (s: (typeof doc.sections)[number]) => s.parts.map((p) => (p.kind === "markdown" ? `<div class="prose">${render(p.text)}</div>` : p.kind === "mermaid" ? `<div class="prose">${render("```mermaid\n" + p.source + "\n```")}</div>` : "")).join("")
  // a board with no decision to settle shows no Decisions part, and one with nothing to trace shows no Traceability tab
  // (a named requirements source keeps it): a board that explores an app has neither to offer
  const hasAdrs = doc.adrs.length > 0
  const hasTrace = hasAdrs || !!doc.frontmatter.requirements
  // the rail counts progress, not what is left (pm#90): ok once every decision is decided, warn while any is open
  const decided = doc.adrs.filter((a) => a.picked !== undefined).length
  const progress = doc.adrs.length ? ` <b class="prog ${decided === doc.adrs.length ? "ok" : "warn"}" id="adrProg"><span id="decN">${decided}</span>/${doc.adrs.length} ${doc.lang === "fr" ? "tranchées" : "decided"}</b>` : ""
  const gaps = reqs ? reqs.requirements.filter((r) => r.status !== "rejected" && ![...doc.components, ...doc.adrs].some((x) => x.satisfies.includes(r.id))).length : null
  // `order:` in the frontmatter sets the section order; without it the order is the fixed one (context, decisions,
  // specification, then every prose section). A part the key leaves out follows, in that fixed order.
  const order = sectionOrder(doc.frontmatter.order)
  const tocParts: Record<SectionKey, { id: string; label: string; sub?: boolean }[]> = {
    context: [{ id: "context", label: "Context" }],
    decisions: hasAdrs ? [{ id: "decisions", label: `Decisions${progress}` }] : [],
    specification: [
      { id: "specification", label: `Specification <b>${doc.components.length}</b>` },
      ...containerFigs.map((d) => ({ id: `map-${d.id}`, label: d.title, sub: true })),
      ...[...componentFig.values()].map((d) => ({ id: `map-${d.id}`, label: d.title, sub: true })),
    ],
    prose: prose.map((s) => ({ id: s.id, label: inline(s.title) })),
  }
  const toc = [...order.flatMap((k) => tocParts[k]), { id: "anything-else", label: "Anything else" }]
  const traceLink = !hasTrace ? "" : `<a href="#trace" data-view-link="trace" class="tracelink">Traceability${gaps === null ? "" : ` <b>${gaps} gap${gaps === 1 ? "" : "s"}</b>`}</a>`
  const intro = doc.intro.map((p) => (p.kind === "markdown" ? `<div class="prose">${render(p.text)}</div>` : "")).join("\n")
  const blocks: Record<SectionKey, string> = {
    context: `<section id="context"><h2>Context</h2>${fig(context)}</section>`,
    decisions: !hasAdrs ? "" : `<section id="decisions"><h2>Decisions</h2><p class="lede">${doc.adrs.length > 0 && doc.adrs.every((a) => a.picked !== undefined) ? (doc.lang === "fr" ? "Toutes les décisions sont tranchées : ouvre-en une pour lire l'option retenue." : "Every decision is settled: open one to read the option chosen.") : "Pick one option per decision; my lean is starred. Nothing below is decided until you pick, and your picks and notes leave with copy my answers or Send."}</p>${doc.adrs.length ? adrCards(doc, known, board) : `<p class="later">No decision in the source.</p>`}</section>`,
    specification: `<section id="specification"><h2>Specification</h2><p class="lede">Every component, read top to bottom. A box on a diagram or a component's name opens its spec beside the page; ⤢ zoom opens a diagram in the viewer.</p>${bar ? bar.replace('class="phbar"', 'class="phbar specbar"') : ""}${containerFigs.map(fig).join("\n")}${treeOrder(doc).map((c) => `<section class="spec lv-${c.level}" id="c-${escapeHtml(c.id)}" data-spec="${escapeHtml(c.id)}"${phaseAttrs(c, doc)}${stamps.attr("component", c.id, c)}>${specHtml(c, doc, opts, known, board)}${fig(componentFig.get(c.id) ?? null)}</section>`).join("\n")}</section>
${annexeHtml(doc, opts)}`,
    prose: `${prose.map((s) => `<section class="sect" id="${s.id}"><h2>${inline(s.title)}</h2>${sectionProse(s)}</section>`).join("\n")}`,
  }
  const body = `
<div id="arch">
${order.map((k) => blocks[k]).join("\n")}
</div>
${hasTrace ? `<section id="trace" hidden><h2>Traceability</h2>${matrixHtml(doc, reqs)}</section>` : ""}`
  const stats = `${LEVELS.map((l) => `<div class="row"><span>${l}s</span><b>${doc.components.filter((c) => c.level === l).length}</b></div>`).join("")}<div class="row"><span>relations</span><b>${doc.relations.length}</b></div>`
  // the `chantier` rides in the manifest as it does for every board (`chantier.ts`)
  const chantier = chantierIn(src)
  const manifest = { ...stamps.diff(opts.since, doc.lang), ...(chantier ? { chantier } : {}) }
  const fresh = new Set(manifest.stamped)
  model.answers = Object.fromEntries(keyed.map(([anchor, list]) => [anchor, list.map((x) => (fresh.has(x.nk) ? { ...x, nv: manifest.elements[x.nk] } : x))]))
  return { manifest, html: stampHtml(`<!doctype html>
<html lang="${doc.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${chantierMeta(src)}
<title>${escapeHtml(title)}</title>
<!-- template: architecture · theme: ${escapeHtml(theme.source)} · source: ${escapeHtml(opts.source)} -->
${iconLink(resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)}
<style>
${theme.css}
${MOTION_CSS}
${css}
${VIEWER_CSS}
${CODELINK_CSS}
</style>
</head>
<body class="architecture" data-lang="${doc.lang}">
<nav class="bar"><button type="button" class="name" data-top title="back to the top">${escapeHtml(title)}</button><button class="btn" id="find" type="button" title="find a component, an interface or a relation, and go to it on the map (Ctrl+P; Ctrl+K too where there is no Claude drawer)" aria-label="find on the map">${doc.lang === "fr" ? "chercher" : "find"}<kbd>Ctrl P</kbd></button>${hasTrace ? `<span class="views" role="tablist"><button type="button" class="on" data-view="arch" title="context, decisions and the specification (t)">Architecture</button><button type="button" data-view="trace" title="what carries each requirement (g)">Traceability</button></span>` : ""}<span class="sp"></span><span id="saved"></span>${pins.button}<button class="btn" id="reset" type="button">reset</button><button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">copy my answers</button></nav>
<div class="rwrap">
<aside class="rail"><nav>${toc.map((x) => `<a href="#${x.id}"${"sub" in x ? ` class="sub"` : ""}>${x.label}</a>`).join("")}${traceLink}</nav><div class="stats">${stats}</div>${hasAdrs ? `<p class="hint">Pick on each decision card and add a note; 💬 thread on a decision, a component or an interface discusses it with Claude; the matrix shows what carries each requirement; a component name, a matrix column or a box on the map opens its spec beside the page. <kbd>t</kbd> and <kbd>g</kbd> switch between the architecture and the traceability tab, <kbd>Esc</kbd> closes the panel. <kbd>c</kbd> then a click comments on a decision, a box on a map, a spec field, a signature or a paragraph.</p>` : `<p class="hint">💬 thread on a component or an interface discusses it with Claude;${hasTrace ? " the matrix shows what carries each requirement;" : ""} a component name${hasTrace ? ", a matrix column" : ""} or a box on the map opens its spec beside the page. ${hasTrace ? "<kbd>t</kbd> and <kbd>g</kbd> switch between the architecture and the traceability tab, " : ""}<kbd>Esc</kbd> closes the panel. <kbd>c</kbd> then a click comments on a box on a map, a spec field, a signature or a paragraph.</p>`}</aside>
<main>
<header>${lc ? lifecycleHtml(lc) : ""}<div class="kicker">Architecture</div><h1>${inline(doc.title)}</h1>${linked(intro)}</header>
${linked(body)}
<h2 id="anything-else">Anything else</h2>
<textarea id="comment" data-md rows="3" placeholder="General comments on this architecture…"></textarea>
<p class="src">Source: <code>${escapeHtml(opts.source)}</code> · theme: ${escapeHtml(theme.source)}</p>
</main>
<aside class="panel" id="panel" hidden aria-live="polite"></aside>
</div>
${store}
${viewerHtml("btn")}
${pins.body}
<div class="toast" id="toast"></div>
${ERRS_HTML}
<script>${ERRS_SCRIPT}window.BRAINSTORM_KEY=${scriptJson(key)};window.ARCH_MODEL=${scriptJson(model)};${opts.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}</script>
${MDCLIENT_TAG}<script>
${SHARED_JS}
${panelJs.replaceAll("</script", "\\x3C/script")}
${readFileSync(join(HERE, "../shared/fuzzy.js"), "utf8").replaceAll("</script", "\\x3C/script")}
${readFileSync(join(HERE, "../shared/picker.js"), "utf8").replaceAll("</script", "\\x3C/script")}
${lifecycleJs.replaceAll("</script", "\\x3C/script")}
${mapsJs.replaceAll("</script", "\\x3C/script")}
${threadsJs.replaceAll("</script", "\\x3C/script")}
${pins.js}
</script>
<script>
${js.replaceAll("</script", "\\x3C/script")}
</script>
<script>
${newmarksJs.replaceAll("</script", "\\x3C/script")}
</script>
<script>
${VIEWER_SCRIPT}
</script>
</body>
</html>
`, manifest) }
}

export { isArchitectureSource, parseArchitecture, ArchitectureError } from "./parse.ts"
