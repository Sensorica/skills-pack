/**
 * dogfood/Session.ts: the human-session mode of the Dogfooding board (`template: dogfood`, `mode: session`).
 *
 * Run mode (Dogfood.ts) renders a run an agent drove: verdicts, measurements, shots. The session mode is the same
 * template for a run people drive by hand: several named testers walk a scenario checklist, each marks every scenario
 * not started, passed, failed or blocked with a note, files findings with a lane (the repository's `ui` or `backend`
 * label), and the reviewer triages them as decision cards. It reuses run mode's finding card, picks and export
 * shape, the shared pins, Send, the drawer and the zoom viewer, and adds only what a human session needs.
 *
 * One markdown source holds everything, so the design system page reads the file the board compiles: frontmatter,
 * prose in the order the reader needs it, and board blocks in YAML (a markdown list of maps):
 *
 *   ---
 *   template: dogfood
 *   mode: session
 *   ---
 *   # Title
 *   intro prose
 *   ```board-build        release, commit, build_link, seed, dna: {role: hash}; a value in capitals is a placeholder
 *   ```board-testers      - id, name
 *   ```board-scenarios    - id, title, agents, about (markdown), steps: [..], checks: [..]
 *   ```board-limits       - group, items: [..]
 *   ```board-findings     - id, title, tester, scenario, lane, tier, note   (seeds; testers file more in the page)
 *   ```board-calls        - id, question, context, options: [{id, label, effect}], lean, blocked_lean
 *
 * Headings come from the source's own prose, so a block sits under the heading its author wrote.
 * The page answer is computed, never written: the build is ready to install when no value of `board-build` is still a
 * placeholder. `parseSession` returns plain data (JSON round-trips), which is what the design system page imports;
 * `buildSession(..., { plain: true })` renders the same source as a static document with no script.
 */
import { chantierMeta } from "../chantier.ts"
import { basename, join } from "node:path"
import { readFileSync } from "node:fs"
import { LineCounter, isMap, isScalar, isSeq, parseDocument, type Node as YamlNode } from "yaml"
import { escapeHtml, inline, render } from "../render/RenderMarkdown.ts"
import { resolveTheme } from "../render/projectTheme.ts"
import { iconLink, resolveIcon } from "../projectIcon.ts"
import { SHARED_JS } from "../Board.ts"
import { ERRS_HTML, ERRS_SCRIPT } from "../render/ErrorBanner.ts"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "../render/DiagramViewer.ts"
import { pinsMarkup, pinsOn } from "../shared/pinkeys.ts"
import { MOTION_CSS } from "../shared/motion.ts"
import { DogfoodError, TIERS, type DogfoodOptions, type Tier } from "./Dogfood.ts"
import { langOf } from "../shared/chrome.ts"

const HERE = import.meta.dir
const e = escapeHtml

/**
 * The lanes of step R4 of the freeze plan: a finding is classed by what the tester saw. The label is the repository's
 * own; it has no label named `zome`.
 */
export const LANES = [
  { id: "ui", label: "ui", name: "UI", hint: "what you see: a screen, a control, wording, layout" },
  { id: "backend", label: "backend", name: "Backend (zome)", hint: "a write the network refuses, or a read that returns wrong data: a refusal from validation, data missing on the other member" },
] as const
export type Lane = (typeof LANES)[number]["id"]

export const STATUSES = [
  { id: "todo", label: "Not started" }, { id: "passed", label: "Passed" }, { id: "failed", label: "Failed" }, { id: "blocked", label: "Blocked" },
] as const

/** Triage of a finding: run mode's four, with the session's own `known`, a limit the release already states. */
export const SESSION_PICKS = [
  { id: "issue", label: "File an issue", effect: "one issue on the repository, with the lane's label" },
  { id: "fix", label: "Dogfooding fix", effect: "fixed now and merged to dev: the weekend rule lets only dogfooding fixes merge" },
  { id: "known", label: "Known limit", effect: "already stated as a limit of this release: no issue" },
  { id: "notbug", label: "Not a bug", effect: "dropped: the behaviour is as designed" },
  { id: "later", label: "Later", effect: "stays open, no action this session" },
] as const

export type Tester = { id: string; name: string }
export type SessionScenario = { id: string; title: string; agents: string; about: string; steps: string[]; checks: string[] }
export type SessionFinding = { id: string; title: string; tester: string; scenario: string; lane: Lane; tier: Tier; note: string }
export type LimitGroup = { group: string; items: string[] }
export type CallOption = { id: string; label: string; effect?: string }
export type SessionCall = { id: string; question: string; context: string; options: CallOption[]; lean?: string; blocked_lean?: string }
export type Segment = { kind: "prose"; text: string } | { kind: "block"; name: string }
export type SessionModel = {
  title: string; intro: string; frontmatter: Record<string, string>
  build: Record<string, unknown>
  testers: Tester[]; scenarios: SessionScenario[]; limits: LimitGroup[]; findings: SessionFinding[]; calls: SessionCall[]
  segments: Segment[]
}

const BLOCKS = ["build", "testers", "scenarios", "limits", "findings", "calls"] as const

function frontmatterOf(src: string): { fm: Record<string, string>; body: string; bodyLine: number } {
  const fm: Record<string, string> = {}
  let body = src, bodyLine = 1
  const m = /^---\n([\s\S]*?)\n---\n/.exec(src)
  if (m) {
    for (const l of m[1]!.split("\n")) {
      const kv = /^([\w-]+):\s*(.*)$/.exec(l)
      if (kv) fm[kv[1]!] = kv[2]!.replace(/^["']|["']$/g, "").trim()
    }
    body = src.slice(m[0].length)
    bodyLine = m[0].split("\n").length
  }
  return { fm, body, bodyLine }
}

/** True for a dogfood source whose frontmatter says `mode: session`. */
export const isSessionSource = (src: string) => { const { fm } = frontmatterOf(src); return fm.template === "dogfood" && fm.mode === "session" }

const asList = (v: unknown, what: string): any[] => {
  if (v === null || v === undefined) return []
  if (!Array.isArray(v)) throw new DogfoodError(`${what} must be a markdown list of items`)
  return v
}
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim())
const strs = (v: unknown, what: string) => asList(v, what).map(str).filter(Boolean)

/** A value written in capitals (`BUILD_LINK`, `DRY_RUN_COMMIT`) stands for a fact the dry run has not produced yet. */
export const isPlaceholder = (v: unknown) => typeof v === "string" && /^([A-Z][A-Z0-9]*(_[A-Z0-9]+)+|[A-Z]{4,})$/.test(v.trim())

/** Every placeholder still in the build identity, in source order, nested values included. */
export function placeholdersOf(build: Record<string, unknown>): string[] {
  const out: string[] = []
  const walk = (v: unknown) => {
    if (v && typeof v === "object") for (const x of Object.values(v)) walk(x)
    else if (isPlaceholder(v)) out.push(String(v).trim())
  }
  walk(build)
  return out
}

/**
 * Every field of a block's items is text, or a list of text (`steps`, `checks`, `items`); only a call's `options` holds
 * maps. An unquoted item with ": " in it (`- You used a name: an earlier one…`) is read by YAML as a key and a value,
 * and would print as [object Object]: it fails the build on its source line instead.
 */
function textOnly(root: YamlNode | null, block: string, lineOf: (n: YamlNode) => number): void {
  const fail = (n: YamlNode, where: string) => {
    throw new DogfoodError(`board-${block}, line ${lineOf(n)}: ${where} reads as a ${isMap(n) ? "key: value map" : "list"}, not text; put the whole item in double quotes (an unquoted ": " splits it)`)
  }
  const text = (n: unknown, where: string) => { if (n && !isScalar(n) && (isMap(n) || isSeq(n))) fail(n as YamlNode, where) }
  const item = (m: unknown, where: string, depth = 0) => {
    if (!isMap(m)) { text(m, where); return }
    for (const p of m.items) {
      const k = String(isScalar(p.key) ? p.key.value : p.key), v = p.value as YamlNode | null
      if (k === "options" && depth === 0 && isSeq(v)) { v.items.forEach((o, i) => item(o, `${where} options[${i + 1}]`, 1)); continue }
      if (isSeq(v)) { v.items.forEach((x, i) => text(x, `${where} ${k}[${i + 1}]`)); continue }
      text(v, `${where} ${k}`)
    }
  }
  if (isSeq(root)) root.items.forEach((m, i) => {
    const id = isMap(m) ? m.get("id") ?? m.get("group") : undefined
    item(m, id ? `${String(id)}` : `item ${i + 1}`)
  })
}

/**
 * The build identity is `key: text` lines, and one level of `key:` over `name: text` lines (`dna:` and its hashes); that is
 * all the page draws. A deeper map or a list would print as [object Object]: it fails the build on its source line instead.
 */
function buildShape(root: YamlNode | null, lineOf: (n: YamlNode) => number): void {
  const fail = (n: YamlNode, where: string, why: string) => {
    throw new DogfoodError(`board-build, line ${lineOf(n)}: ${where} reads as a ${isMap(n) ? "key: value map" : "list"}, not text; ${why}`)
  }
  if (!isMap(root)) return
  for (const p of root.items) {
    const k = String(isScalar(p.key) ? p.key.value : p.key), v = p.value as YamlNode | null
    if (isSeq(v)) fail(v, k, "a build value is text, or one level of name: text lines (as dna:)")
    if (isMap(v)) for (const q of v.items) {
      const k2 = String(isScalar(q.key) ? q.key.value : q.key), w = q.value as YamlNode | null
      if (w && (isMap(w) || isSeq(w))) fail(w, `${k} ${k2}`, "a build value nests one level at most (as dna: name: hash)")
    }
  }
}

export function parseSession(src: string): SessionModel {
  const { fm, body, bodyLine } = frontmatterOf(src)
  if (fm.mode !== "session") throw new DogfoodError("frontmatter: mode: session is required for a session board")
  if ("run" in fm) throw new DogfoodError("frontmatter: a session board has no run (a run is what an agent drove; a session is what people walk)")
  if ("verdict" in fm || "ready" in fm) throw new DogfoodError("frontmatter: the answer is computed from the build identity and the findings, never written in the source")

  // the body: prose and `board-*` fences in source order; any other fence stays inside the prose it sits in
  const lines = body.split("\n")
  const segments: Segment[] = []
  const raw = new Map<string, string>(), firstLine = new Map<string, number>()
  let prose: string[] = [], title = "", inFence = false
  const flush = () => { const t = prose.join("\n").trim(); if (t) segments.push({ kind: "prose", text: t }); prose = [] }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    const open = /^```(board-[\w-]+)\s*$/.exec(l)
    if (!inFence && open) {
      const name = open[1]!.slice("board-".length)
      if (!(BLOCKS as readonly string[]).includes(name)) throw new DogfoodError(`unknown block board-${name} (a session board has ${BLOCKS.map((b) => `board-${b}`).join(", ")})`)
      if (raw.has(name)) throw new DogfoodError(`board-${name} appears twice`)
      const inner: string[] = []
      let j = i + 1
      while (j < lines.length && !/^```\s*$/.test(lines[j]!)) inner.push(lines[j++]!)
      if (j >= lines.length) throw new DogfoodError(`board-${name} is never closed`)
      flush()
      segments.push({ kind: "block", name })
      raw.set(name, inner.join("\n"))
      firstLine.set(name, bodyLine + i + 1)
      i = j
      continue
    }
    if (/^```/.test(l)) inFence = !inFence
    if (!inFence && !title && /^# /.test(l)) { title = l.slice(2).trim(); continue }
    prose.push(l)
  }
  flush()
  if (!title) throw new DogfoodError("the source needs a # title")

  const yaml = (name: string): unknown => {
    if (!raw.has(name)) return undefined
    const lc = new LineCounter()
    const doc = parseDocument(raw.get(name)!, { lineCounter: lc })
    if (doc.errors.length) throw new DogfoodError(`board-${name} is not valid: ${doc.errors[0]!.message.split("\n")[0]}`)
    const lineOf = (n: YamlNode) => firstLine.get(name)! + lc.linePos(n.range?.[0] ?? 0).line - 1
    if (name === "build") buildShape(doc.contents, lineOf)
    else textOnly(doc.contents, name, lineOf)
    return doc.toJS()
  }

  const buildRaw = yaml("build")
  if (buildRaw !== undefined && (buildRaw === null || typeof buildRaw !== "object" || Array.isArray(buildRaw))) throw new DogfoodError("board-build must be key: value lines")
  const build = (buildRaw ?? {}) as Record<string, unknown>

  if (!raw.has("testers")) throw new DogfoodError("a session board needs a board-testers block: who walks the scenarios")
  const testers: Tester[] = asList(yaml("testers"), "board-testers").map((t) => ({ id: str(t?.id), name: str(t?.name) || str(t?.id) }))
  if (!testers.length || testers.some((t) => !t.id)) throw new DogfoodError("board-testers: every tester needs an id")
  if (new Set(testers.map((t) => t.id)).size !== testers.length) throw new DogfoodError("board-testers: a tester id appears twice")

  if (!raw.has("scenarios")) throw new DogfoodError("a session board needs a board-scenarios block: what the testers walk")
  const scenarios: SessionScenario[] = asList(yaml("scenarios"), "board-scenarios").map((s) => ({ id: str(s?.id), title: str(s?.title), agents: str(s?.agents), about: str(s?.about), steps: strs(s?.steps, "steps"), checks: strs(s?.checks, "checks") }))
  const seenSc = new Set<string>()
  for (const s of scenarios) {
    if (!s.id || !s.title) throw new DogfoodError("board-scenarios: every scenario needs an id and a title")
    if (seenSc.has(s.id)) throw new DogfoodError(`board-scenarios: scenario ${s.id} appears twice`)
    seenSc.add(s.id)
    if (!s.checks.length) throw new DogfoodError(`board-scenarios: scenario ${s.id}: needs at least one check, what a tester looks for`)
  }
  if (!scenarios.length) throw new DogfoodError("board-scenarios: no scenario")

  const limits: LimitGroup[] = asList(yaml("limits"), "board-limits").map((g) => ({ group: str(g?.group), items: strs(g?.items, "items") }))
  if (limits.some((g) => !g.group)) throw new DogfoodError("board-limits: every group needs a name")

  const laneIds = LANES.map((l) => l.id) as string[]
  const findings: SessionFinding[] = asList(yaml("findings"), "board-findings").map((f) => ({ id: str(f?.id), title: str(f?.title), tester: str(f?.tester), scenario: str(f?.scenario), lane: str(f?.lane) as Lane, tier: str(f?.tier) as Tier, note: str(f?.note) }))
  const seenF = new Set<string>()
  for (const f of findings) {
    if (!f.id) throw new DogfoodError("board-findings: every finding needs an id")
    if (seenF.has(f.id)) throw new DogfoodError(`board-findings: finding ${f.id} appears twice`)
    seenF.add(f.id)
    if (!f.title) throw new DogfoodError(`finding ${f.id}: title is required`)
    if (!testers.some((t) => t.id === f.tester)) throw new DogfoodError(`finding ${f.id}: tester ${f.tester || "(none)"} is not named in board-testers`)
    if (f.scenario && !seenSc.has(f.scenario)) throw new DogfoodError(`finding ${f.id}: scenario ${f.scenario} is not a scenario of this board`)
    if (!laneIds.includes(f.lane)) throw new DogfoodError(`finding ${f.id}: lane must be one of ${laneIds.join(", ")} (got ${f.lane || "none"})`)
    if (!(TIERS as readonly string[]).includes(f.tier)) throw new DogfoodError(`finding ${f.id}: tier must be one of ${TIERS.join(", ")} (got ${f.tier || "none"})`)
    if (!f.note) throw new DogfoodError(`finding ${f.id}: note is required: say what happened and what you expected`)
  }

  const calls: SessionCall[] = asList(yaml("calls"), "board-calls").map((c) => ({
    id: str(c?.id), question: str(c?.question), context: str(c?.context),
    options: asList(c?.options, "options").map((o) => ({ id: str(o?.id), label: str(o?.label), ...(str(o?.effect) ? { effect: str(o?.effect) } : {}) })),
    ...(str(c?.lean) ? { lean: str(c?.lean) } : {}), ...(str(c?.blocked_lean) ? { blocked_lean: str(c?.blocked_lean) } : {}),
  }))
  for (const c of calls) {
    if (!c.id || !c.question || c.options.length < 2 || c.options.some((o) => !o.id || !o.label)) throw new DogfoodError(`board-calls: a call needs an id, a question and at least two options with an id and a label`)
    for (const k of ["lean", "blocked_lean"] as const) if (c[k] && !c.options.some((o) => o.id === c[k])) throw new DogfoodError(`call ${c.id}: ${k === "lean" ? "lean" : "blocked_lean"} ${c[k]} is not one of its options`)
  }

  const first = segments[0]
  return { title, intro: first?.kind === "prose" ? first.text : "", frontmatter: fm, build, testers, scenarios, limits, findings, calls, segments }
}

// ── the page ──────────────────────────────────────────────────────────────────────────────────────────────────────

const read = (p: string) => readFileSync(join(HERE, p), "utf8")
const scriptJson = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c")
const nb = (f: string) => read(f).replaceAll("</script", "\\x3C/script")
const label = (k: string) => k.replaceAll("_", " ")

function buildHtml(b: Record<string, unknown>): string {
  const val = (v: unknown): string => {
    const s = str(v)
    if (isPlaceholder(s)) return `<span class="chip ph" title="a placeholder until the dry run has run">${e(s)}</span>`
    if (/^https?:\/\/\S+$/.test(s)) return `<a href="${e(s)}">${e(s.replace(/^https?:\/\//, ""))}</a>`
    // a sentence reads as a sentence; a hash, a seed or a version as code
    return /\s/.test(s) ? e(s) : `<code>${e(s)}</code>`
  }
  const rows = Object.entries(b).flatMap(([k, v]) => v && typeof v === "object" && !Array.isArray(v)
    ? Object.entries(v as Record<string, unknown>).map(([k2, v2]) => [`${label(k)} ${k2}`, val(v2)] as const)
    : [[label(k), val(v)] as const])
  return `<section id="build"><h2>Build under test</h2><dl>${rows.map(([k, v]) => `<div><dt>${e(k)}</dt><dd>${v}</dd></div>`).join("")}</dl></section>`
}

const lanesHtml = () => `<section id="lanes"><h3>Lanes</h3><ul class="lanes">${LANES.map((l) => `<li><b>${e(l.name)}</b>, label <code>${l.label}</code>: ${e(l.hint)}.</li>`).join("")}</ul><p class="dim">The repository has no label named zome: a write the network refuses is <code>backend</code>.</p></section>`

function scenarioHtml(s: SessionScenario, m: SessionModel, interactive: boolean, n: number): string {
  const how = `${s.about ? `<div class="about">${render(s.about)}</div>` : ""}${s.steps.length ? `<p class="dim cap">Steps</p><ol class="steps">${s.steps.map((x) => `<li>${inline(x)}</li>`).join("")}</ol>` : ""}<p class="dim cap">Check</p><ul class="checks">${s.checks.map((x) => `<li>${inline(x)}</li>`).join("")}</ul>`
  const trows = interactive ? `<div class="trows">${m.testers.map((t) => `<div class="trow" data-tester="${e(t.id)}" data-status="todo"><span class="who">${e(t.name)}</span><span class="sts" role="group" aria-label="${e(t.name)}: status">${STATUSES.map((x) => `<button type="button" class="pick st-${x.id}" data-status="${x.id}">${x.label}</button>`).join("")}</span><textarea data-snote data-md data-embed-keep rows="1" placeholder="Note for ${e(t.name)}: what you saw, a link to your issue…"></textarea></div>`).join("")}<p class="pickme dim">To mark this scenario, <a href="#progress">pick who you are</a> first.</p></div>` : ""
  const two = /two/i.test(s.agents)
  return `<article class="scn" id="scn-${e(s.id)}" data-sc="${e(s.id)}"><div class="ftop"><span class="num" aria-hidden="true">${n}</span><h3>${inline(s.title)}</h3><span class="sum"></span></div><div class="meta"><span class="chip">${e(s.id)}</span>${s.agents ? `<span class="chip agents${two ? " two" : ""}">${e(s.agents)}</span>` : ""}</div>${interactive ? `<details class="how"><summary><span class="open">Show the steps and checks</span><span class="close">Hide the steps and checks</span><span class="dim"> · ${s.steps.length} step${s.steps.length === 1 ? "" : "s"}, ${s.checks.length} check${s.checks.length === 1 ? "" : "s"}</span></summary>${how}</details>` : how}${trows}</article>`
}

function progressHtml(m: SessionModel, interactive: boolean, embed: boolean): string {
  if (!interactive) return `<section id="testers"><p>Testers: ${m.testers.map((t) => e(t.name)).join(", ")}.</p></section>`
  const who = `<div class="whoami" role="group" aria-label="Who are you?"><b>You are</b>${m.testers.map((t) => `<button type="button" class="pick" data-me="${e(t.id)}" data-embed-keep>${e(t.name)}</button>`).join("")}${embed ? "" : `<button type="button" class="pick" data-me="" data-embed-keep>Everyone</button>`}</div>`
  const copy = embed
    ? `<p class="results"><button type="button" class="btn" id="sendResults" data-embed-keep hidden>Post my results on GitHub</button> <button type="button" class="btn" id="copyResults" data-embed-keep>Copy my results</button> <span class="dim">Your marks, notes and screenshots stay in this browser only. Post my results on GitHub copies them and opens this session's thread: paste them there, then paste each screenshot (copy image on its thumbnail), and GitHub keeps them. Or copy the words for your issue.</span></p>`
    : `<p class="results"><button type="button" class="btn" id="copyResults" data-embed-keep>Copy my results</button> <span class="dim">Your marks and notes stay in this browser only. Copy them and paste them where the session collects them, or in your issue.</span></p>`
  // one bar per tester: what is marked, in the status colours, and how many of the scenarios are done
  const meters = `<div class="meters">${m.testers.map((t) => `<div class="meter" data-tester="${e(t.id)}"><span class="who">${e(t.name)}</span><span class="track" role="img" aria-label="${e(t.name)}: progress">${STATUSES.filter((x) => x.id !== "todo").map((x) => `<i class="seg st-${x.id}" data-seg="${x.id}" style="width:0%"></i>`).join("")}</span><span class="done dim" data-done>0 of ${m.scenarios.length} marked</span></div>`).join("")}</div>`
  return `<section id="progress">${who}${meters}<div class="tablewrap"><table><thead><tr><th>tester</th>${STATUSES.map((x) => `<th>${x.label.toLowerCase()}</th>`).join("")}</tr></thead><tbody>${m.testers.map((t) => `<tr data-tester="${e(t.id)}"><td><b>${e(t.name)}</b></td>${STATUSES.map((x) => `<td class="num" data-count="${x.id}">${x.id === "todo" ? m.scenarios.length : 0}</td>`).join("")}</tr>`).join("")}</tbody></table></div>${copy}</section>`
}

function formHtml(m: SessionModel): string {
  const sel = (name: string, opts: [string, string][], def?: string) => `<select name="${name}">${opts.map(([v, t]) => `<option value="${e(v)}"${v === def ? " selected" : ""}>${e(t)}</option>`).join("")}</select>`
  return `<form id="fileform" autocomplete="off"><h3>File a finding</h3>
<label>Title <input name="title" type="text" placeholder="What is wrong, in a line"></label>
<div class="frow"><label>Who ${sel("tester", m.testers.map((t) => [t.id, t.name]))}</label><label>Scenario ${sel("scenario", [["", "none"], ...m.scenarios.map((s) => [s.id, `${s.id}: ${s.title}`] as [string, string])])}</label><label>Lane ${sel("lane", LANES.map((l) => [l.id, `${l.name} (label ${l.label})`]))}</label><label>Severity ${sel("tier", TIERS.map((t) => [t, t]), "major")}</label></div>
<label>What happened, and what you expected <textarea name="note" data-md rows="3" placeholder="Steps, what you saw, what you expected, the other member's screen for a two-agent step."></textarea></label>
${lanesHtml()}<div class="frow"><button type="button" id="fileBtn" class="btn">File finding</button><span id="fileerr" class="err"></span></div></form>`
}

function seedHtml(m: SessionModel): string {
  const name = (id: string) => m.testers.find((t) => t.id === id)?.name ?? id
  if (!m.findings.length) return `<p class="empty dim">No finding filed yet.</p>`
  return m.findings.map((f) => `<article class="finding" data-tier="${f.tier}"><div class="ftop"><span class="chip t-${f.tier}">${f.tier}</span><span class="chip lane-${f.lane}">${f.lane}</span><span class="chip">${e(name(f.tester))}</span>${f.scenario ? `<code>${e(f.scenario)}</code>` : ""}</div><h3>${e(f.title)}</h3><p class="mech">${e(f.note)}</p></article>`).join("")
}

/** `embed`: the board a design-system site frames for its visitors (Board.ts --embed, shared/embed.ts). A visitor walks
 * the scenarios and marks them under their own name; the reviewer's side (filing findings in the page, the triage
 * picks, the session's calls, Anything else, the pins) is not drawn, since a visitor files on the forge and comments in
 * the host's own drawer. */
/** Prose with each heading an anchor, so the source can link to any of its sections. */
const anchored = (html: string) => html.replace(/<(h[23])>([\s\S]*?)<\/\1>/g, (_, tag: string, inner: string) => `<${tag} id="${e(slugOf(inner))}">${inner}</${tag}>`)

export type SessionOptions = DogfoodOptions & { plain?: boolean; embed?: boolean }

/** The anchor a heading of the prose takes, so the source can link to it (`[how to report](#report-a-finding)`). */
export const slugOf = (t: string) => t.toLowerCase().replace(/<[^>]+>|[`*_]/g, "").replace(/&[a-z]+;/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")

export function buildSession(src: string, opts: SessionOptions): string {
  const m = parseSession(src)
  const interactive = !opts.plain, embed = interactive && !!opts.embed
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile, lang: m.frontmatter.lang })
  const theme = opts.public && t.source.startsWith("/") ? { ...t, source: basename(t.source) } : t
  const title = m.title.replace(/[*_`]/g, "")
  const pins = pinsMarkup(interactive && !embed && pinsOn(m.frontmatter))
  const open = placeholdersOf(m.build)
  const hasBuild = Object.keys(m.build).length > 0

  // the answer is computed from the build identity, as run mode's is from the verdicts
  const answer = !hasBuild ? "" : open.length
    ? `<section id="answer" class="blocked"><b>Not ready to install</b>: still waiting for ${open.map((p) => `<code>${e(p)}</code>`).join(", ")}. Do not install until this banner reads Ready to install.</section>`
    : `<section id="answer" class="ready"><b>Ready to install</b>: the build identity is filled in${m.build.release ? ` for <code>${e(str(m.build.release))}</code>` : ""}.</section>`

  const body = m.segments.map((s, i) => {
    if (s.kind === "prose") {
      if (i === 0) return ""
      return `<section class="sprose">${anchored(render(s.text))}</section>`
    }
    switch (s.name) {
      case "build": return buildHtml(m.build)
      case "testers": return progressHtml(m, interactive, embed)
      case "scenarios": return `<section id="scenarios">${m.scenarios.map((x, n) => scenarioHtml(x, m, interactive, n + 1)).join("\n")}</section>`
      case "limits": return `<section id="limits">${m.limits.map((g) => `<div class="lgroup"><h3>${inline(g.group)}</h3><ul>${g.items.map((x) => `<li>${inline(x)}</li>`).join("")}</ul></div>`).join("")}</section>`
      default: return ""  // findings and calls render in their own zones below
    }
  }).join("\n")

  const findings = embed ? (m.findings.length ? `<section id="findings"><h2>Findings already filed <span class="dim">${m.findings.length}</span></h2>${seedHtml(m)}</section>` : "") : `<section id="findings"><h2>Findings <span class="dim" id="fcount">${interactive ? "" : m.findings.length}</span></h2>${interactive ? `${formHtml(m)}<div id="cards"></div>` : lanesHtml() + seedHtml(m)}</section>`
  const calls = interactive && !embed && m.calls.length ? `<section id="decisions"><h2>Your calls</h2><p class="dim">Each finding's pick sits on its card. The session's own calls are here.</p>${m.calls.map((c) => `<article class="dec decision" data-call="${e(c.id)}"><h3>${inline(c.question)}</h3>${c.context ? `<p class="ctx">${inline(c.context)}</p>` : ""}<div class="opts" role="group" aria-label="${e(c.question)}">${c.options.map((o) => `<button type="button" class="pick" data-call-pick="${e(o.id)}"${o.effect ? ` title="${e(o.effect)}"` : ""}>${e(o.label)}</button>`).join("")}</div><p class="why-lean dim"></p></article>`).join("")}</section>` : ""

  const css = [read("../shared/tokens.css"), read("../shared/spec.css"), VIEWER_CSS, pins.css, read("dogfood.css"), read("session.css")].join("\n")
  const model = {
    title, testers: m.testers, scenarios: m.scenarios.map((s) => ({ id: s.id, title: s.title })), seeds: m.findings, lanes: LANES, tiers: TIERS, statuses: STATUSES,
    picks: SESSION_PICKS.map((p) => ({ id: p.id, label: p.label, effect: p.effect })), calls: m.calls,
  }
  const head = `<!doctype html>
<html lang="${langOf(m.frontmatter.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${chantierMeta(src)}
<title>${e(title)}</title>
<!-- template: dogfood · mode: session${interactive ? "" : " · plain"} · theme: ${e(theme.source)} · source: ${e(opts.source)} -->
${iconLink(resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)}
<style>
${theme.css}
${MOTION_CSS}
${css}
</style>
</head>
<body data-lang="${langOf(m.frontmatter.lang)}" class="dogfood session${interactive ? "" : " plain"}${embed ? " visitor" : ""}">`
  const header = `<header><div class="kicker">Dogfooding session${m.build.release ? ` · ${e(str(m.build.release))}` : ""}</div><h1>${inline(m.title)}</h1>${m.intro ? `<div class="prose">${anchored(render(m.intro))}</div>` : ""}</header>`
  if (!interactive) return `${head}
<main id="top">
${header}
${answer}
${body}
${findings}
<p class="src">Source: <code>${e(opts.source)}</code></p>
</main>
</body>
</html>
`
  return `${head}
<nav class="bar"><a class="name" href="#top" data-top>${e(title)}</a><span class="sp"></span><span id="saved"></span>${pins.button}<button class="btn" id="reset" type="button">reset</button><button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">copy my answers</button></nav>
<main id="top">
${header}
${answer}
${body}
${findings}
${calls}
${embed ? "" : `<h2 id="anything-else">Anything else</h2>
<textarea id="comment" data-md rows="3" placeholder="General comments on this session…"></textarea>`}
<p class="src">Source: <code>${e(opts.source)}</code>${embed ? "" : ` · theme: ${e(theme.source)}`}</p>
</main>
<div class="toast" id="toast"></div>
${viewerHtml()}
${pins.body}
${ERRS_HTML}
<script>${ERRS_SCRIPT}window.BRAINSTORM_KEY=${scriptJson(`brainstorm:${basename(opts.out)}`)};window.DOGFOOD_MODEL=${scriptJson(model)};${embed ? "window.DOGFOOD_VISITOR=true;" : ""}${opts.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}</script>
<script>
${SHARED_JS}
${pins.js}
</script>
<script>
${nb("session.js")}
</script>
<script>
${VIEWER_SCRIPT}
</script>
</body>
</html>
`
}
