/**
 * release/Release.ts: the release board (`template: release`), where one release stands: the numbers, the workstreams with
 * every PR and issue, who holds the next step, the plan to the tag, the rules, the open calls and what landed.
 *
 *   ---
 *   template: release
 *   release: <slug>.json          the ReleaseBoard JSON (schema 1), relative to the source
 *   meetings: https://host/meetings   optional: where a `meeting:` link of the JSON points (`<base>/<slug>#<anchor>`)
 *   ---
 *   # Title, then optional prose
 *
 * Generic and derived: every fact on the page is read from the JSON, nothing is typed here. The JSON is the shape a
 * project's own deriver writes (`scripts/release-board.ts` on a design system, or `release/Derive.ts`); a project with no
 * wrapper repo has no pairing card, one with no plan has no timeline, and so on: a section the data does not carry is left
 * out, never an error. A malformed or missing JSON fails the build and names the field. The page is a pure render, so
 * rebuilding after the deriver ran shows the new data. Read-only: nothing is run from the page. Comments, Send, the drawer
 * and live reload are the shared runtime's.
 *
 * CLI: `bun release/Release.ts <source.md> [--out <html>]`, or through Board.ts.
 */
import { chantierMeta } from "../chantier.ts"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { escapeHtml, inline, render } from "../render/RenderMarkdown.ts"
import { resolveTheme } from "../render/projectTheme.ts"
import { iconLink, resolveIcon } from "../projectIcon.ts"
import { BoardError, SHARED_JS } from "../Board.ts"
import { ERRS_HTML, ERRS_SCRIPT } from "../render/ErrorBanner.ts"
import { MOTION_CSS } from "../shared/motion.ts"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "../render/DiagramViewer.ts"
import { pinsMarkup, pinsOn } from "../shared/pinkeys.ts"
import { previewFlags, writeBoardFile } from "../shared/writeboard.ts"
import { langOf } from "../shared/chrome.ts"

const HERE = import.meta.dir
export class ReleaseError extends Error {}

export type Tone = "ok" | "warn" | "bad" | "accent"
export type Inline = string | { text: string; strong: true } | { text: string; href: string; title?: string } | { text: string; meeting: string; anchor?: string; cite?: boolean }
export type Rich = Inline[]
export type Chip = { label: string; href?: string; title?: string; state: string; stateTitle?: string; kind: string; heavy?: { result: "ok" | "bad" | "none"; title: string }; who?: string }
/** A workstream's full lists on GitHub (every PR and issue of the release with its label, open, closed and merged alike), each link's text carrying its count. */
export type StreamLinks = { prs: { text: string; href: string }; issues: { text: string; href: string } }
export type Stream = { id: string; title: string; tone: Tone; tag: string; why: Rich; chips: Chip[]; holds: Rich; next: Rich; pairing?: { verdict: Rich; tone: Tone; rows: { label: string; value: Rich; tone: Tone }[] }; github?: StreamLinks }
export type Step = { kind: "phase" | "milestone"; tone: Tone; from: string; to: string; title: Rich; who?: string; what: Rich }
export type ReleaseBoard = {
  schema: 1; slug: string; title: string; version: string; milestone: { text: string; href: string; state?: string }
  measuredAt: string; measuredLine: string; notesEditedAt?: string; notesEditedLine?: string; notesEditedBy?: string; timeZone: string
  kpis: { n: string; unit: string; label: Rich; src: string; tone: Tone; bar?: number }[]
  streams: Stream[]; legend: Rich; days: string[]; plan: Step[]; decided: Rich; rules: Rich[]; calls: Rich[]
  landedSince: string; landed: { at: string; when: string; n: number; href: string; title: string; who: string }[]
  links: { text: string; href?: string; meeting?: string; anchor?: string }[]; footer: string
}
export type ReleaseOptions = { out: string; source: string; sourcePath?: string; themeFile?: string; iconFile?: string; public?: boolean; drawer?: boolean }
export type ReleaseDoc = { frontmatter: Record<string, string>; title: string; intro: string; release: string; meetings?: string }

export function parseRelease(src: string): ReleaseDoc {
  const frontmatter: Record<string, string> = {}
  let body = src
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(src)
  if (fm) {
    for (const l of fm[1]!.split("\n")) {
      const kv = /^([\w-]+):\s*(.*)$/.exec(l)
      if (kv) frontmatter[kv[1]!] = kv[2]!.replace(/^["']|["']$/g, "").trim()
    }
    body = src.slice(fm[0].length)
  }
  if (!frontmatter.release) throw new ReleaseError("frontmatter: release is required, the ReleaseBoard JSON the project's deriver writes, relative to the source")
  const lines = body.split("\n"), t = lines.findIndex((l) => /^# /.test(l))
  const meetings = frontmatter.meetings?.replace(/\/+$/, "")
  if (meetings && !/^https?:\/\//.test(meetings)) throw new ReleaseError(`frontmatter: meetings must be an http(s) base URL (got ${frontmatter.meetings})`)
  // no # title: the release's own title is used, so a three-line source is a whole board
  return { frontmatter, title: t < 0 ? "" : lines[t]!.slice(2).trim(), intro: lines.filter((_, k) => k !== t).join("\n").trim(), release: frontmatter.release, meetings }
}

const TONES = ["ok", "warn", "bad", "accent"]
const KINDS = ["changes", "draft", "ready", "ok", "merged", "issue", "wip", "none"]
const YMD = /^\d{4}-\d\d-\d\d$/

/** The JSON, checked field by field: the first wrong field is named by its path, so the deriver's author knows where to look. */
export function readBoard(path: string, name: string): ReleaseBoard {
  const bad = (at: string, want: string, got: unknown): never => { throw new ReleaseError(`release: ${name}: ${at} must be ${want} (got ${JSON.stringify(got)?.slice(0, 60)})`) }
  if (!existsSync(path)) throw new ReleaseError(`release: ${name} not found (run the project's deriver first)`)
  let b: any
  try { b = JSON.parse(readFileSync(path, "utf8")) } catch (e) { throw new ReleaseError(`release: ${name} is not valid JSON (${(e as Error).message})`) }
  if (!b || typeof b !== "object" || Array.isArray(b)) bad("the file", "an object", b)
  if (b.schema !== 1) bad("schema", "1", b.schema)
  const str = (v: unknown, at: string, empty = false) => { if (typeof v !== "string" || (!empty && !v.trim())) bad(at, "a non-empty string", v); return v as string }
  const arr = (v: unknown, at: string) => { if (!Array.isArray(v)) bad(at, "a list", v); return v as any[] }
  const tone = (v: unknown, at: string) => { if (!TONES.includes(v as string)) bad(at, `one of ${TONES.join(", ")}`, v) }
  const url = (v: unknown, at: string) => { if (!/^https?:\/\//.test(String(v))) bad(at, "an http(s) link", v) }
  const rich = (v: unknown, at: string) => arr(v, at).forEach((r, i) => {
    if (typeof r === "string") return
    const a = `${at}[${i}]`
    if (!r || typeof r !== "object") return bad(a, "a string or a run", r)
    str(r.text, `${a}.text`, true)
    if ("href" in r) url(r.href, `${a}.href`)
    else if (!("strong" in r) && !("meeting" in r)) bad(a, "a run with href, strong or meeting", r)
    if ("meeting" in r) str(r.meeting, `${a}.meeting`)
  })
  for (const k of ["slug", "title", "version", "measuredAt", "measuredLine", "timeZone"]) str(b[k], k)
  if (Number.isNaN(Date.parse(b.measuredAt))) bad("measuredAt", "an ISO date", b.measuredAt)
  for (const k of ["notesEditedAt", "notesEditedLine", "notesEditedBy"]) if (b[k] !== undefined) str(b[k], k)
  if (b.notesEditedAt !== undefined && Number.isNaN(Date.parse(b.notesEditedAt))) bad("notesEditedAt", "an ISO date", b.notesEditedAt)
  try { new Intl.DateTimeFormat("en-CA", { timeZone: b.timeZone }) } catch { bad("timeZone", "an IANA zone", b.timeZone) }
  if (!b.milestone || typeof b.milestone !== "object") bad("milestone", "an object with text and href", b.milestone)
  str(b.milestone.text, "milestone.text"); url(b.milestone.href, "milestone.href")
  arr(b.kpis, "kpis").forEach((k, i) => {
    str(k?.n, `kpis[${i}].n`); str(k?.unit ?? "", `kpis[${i}].unit`, true); str(k?.src ?? "", `kpis[${i}].src`, true); tone(k?.tone, `kpis[${i}].tone`); rich(k?.label, `kpis[${i}].label`)
    if (k.bar !== undefined && !(typeof k.bar === "number" && k.bar >= 0 && k.bar <= 1)) bad(`kpis[${i}].bar`, "a number from 0 to 1", k.bar)
  })
  const ids = new Set<string>()
  arr(b.streams, "streams").forEach((s, i) => {
    const a = `streams[${i}]`
    str(s?.id, `${a}.id`); str(s.title, `${a}.title`); str(s.tag ?? "", `${a}.tag`, true); tone(s.tone, `${a}.tone`)
    if (ids.has(s.id)) bad(`${a}.id`, "unique", s.id)
    ids.add(s.id)
    rich(s.why, `${a}.why`); rich(s.holds, `${a}.holds`); rich(s.next, `${a}.next`)
    arr(s.chips, `${a}.chips`).forEach((c, j) => {
      const ca = `${a}.chips[${j}]`
      str(c?.label, `${ca}.label`); str(c.state, `${ca}.state`)
      for (const k of ["title", "stateTitle", "who"]) if (c[k] !== undefined) str(c[k], `${ca}.${k}`, true)
      if (!KINDS.includes(c.kind)) bad(`${ca}.kind`, `one of ${KINDS.join(", ")}`, c.kind)
      if (c.href !== undefined) url(c.href, `${ca}.href`)
      if (c.heavy !== undefined) {
        if (!["ok", "bad", "none"].includes(c.heavy?.result)) bad(`${ca}.heavy.result`, "ok, bad or none", c.heavy?.result)
        str(c.heavy.title, `${ca}.heavy.title`, true)
      }
    })
    if (s.pairing !== undefined) {
      rich(s.pairing?.verdict, `${a}.pairing.verdict`); tone(s.pairing.tone, `${a}.pairing.tone`)
      arr(s.pairing.rows, `${a}.pairing.rows`).forEach((r, j) => { str(r?.label, `${a}.pairing.rows[${j}].label`); tone(r.tone, `${a}.pairing.rows[${j}].tone`); rich(r.value, `${a}.pairing.rows[${j}].value`) })
    }
    if (s.github !== undefined) for (const k of ["prs", "issues"]) { str(s.github?.[k]?.text, `${a}.github.${k}.text`); url(s.github[k].href, `${a}.github.${k}.href`) }
  })
  rich(b.legend ?? [], "legend"); rich(b.decided ?? [], "decided")
  arr(b.rules ?? [], "rules").forEach((r, i) => rich(r, `rules[${i}]`))
  arr(b.calls ?? [], "calls").forEach((r, i) => rich(r, `calls[${i}]`))
  for (const k of ["landedSince", "footer"]) if (b[k] !== undefined) str(b[k], k, true)
  b.legend ??= []; b.decided ??= []; b.rules ??= []; b.calls ??= []; b.landed ??= []; b.links ??= []; b.plan ??= []; b.days ??= []; b.footer ??= ""; b.landedSince ??= ""
  arr(b.days, "days").forEach((d, i) => { if (!YMD.test(d)) bad(`days[${i}]`, "YYYY-MM-DD", d) })
  arr(b.plan, "plan").forEach((s, i) => {
    const a = `plan[${i}]`
    if (!["phase", "milestone"].includes(s?.kind)) bad(`${a}.kind`, "phase or milestone", s?.kind)
    tone(s.tone, `${a}.tone`); rich(s.title, `${a}.title`); rich(s.what ?? [], `${a}.what`); s.what ??= []
    if (s.who !== undefined) str(s.who, `${a}.who`, true)
    for (const k of ["from", "to"]) if (!b.days.includes(s[k])) bad(`${a}.${k}`, "one of days", s[k])
  })
  arr(b.landed, "landed").forEach((p, i) => { str(p?.when, `landed[${i}].when`); if (p.at !== undefined) str(p.at, `landed[${i}].at`, true); url(p.href, `landed[${i}].href`); if (typeof p.n !== "number") bad(`landed[${i}].n`, "a number", p.n); str(p.title, `landed[${i}].title`, true); str(p.who ?? "", `landed[${i}].who`, true) })
  arr(b.links, "links").forEach((l, i) => { str(l?.text, `links[${i}].text`); if (l.href !== undefined) url(l.href, `links[${i}].href`); else if (!l.meeting) bad(`links[${i}]`, "a link with href or meeting", l); else str(l.meeting, `links[${i}].meeting`) })
  return b as ReleaseBoard
}

const e = escapeHtml
const scriptJson = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c")
const read = (p: string) => readFileSync(join(HERE, p), "utf8")
const ymd = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(d)
/** How far through the day `at` is in `timeZone`, as a percentage with two decimals (16:00 is 66.67). Minute resolution, read in the board's zone and never the machine's. */
export const dayPercent = (at: Date, timeZone: string): string => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(at)
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
  return ((((n("hour") % 24) * 60 + n("minute")) / 1440) * 100).toFixed(2)
}
const noon = (d: string) => new Date(`${d}T12:00:00Z`)
const dayName = (d: string) => new Intl.DateTimeFormat("en-CA", { weekday: "short", day: "numeric", timeZone: "UTC" }).format(noon(d))
const weekend = (d: string) => [0, 6].includes(noon(d).getUTCDay())

export function buildRelease(src: string, opts: ReleaseOptions): string {
  const doc = parseRelease(src)
  const jsonPath = resolve(dirname(resolve(opts.sourcePath ?? opts.out)), doc.release)
  const b = readBoard(jsonPath, doc.release)
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile, lang: doc.frontmatter.lang })
  const theme = opts.public && t.source.startsWith("/") ? { ...t, source: basename(t.source) } : t
  const title = (doc.title || b.title).replace(/[*_`]/g, "")
  const pins = pinsMarkup(pinsOn(doc.frontmatter))
  const today = ymd(new Date(b.measuredAt), b.timeZone)
  const nowPct = dayPercent(new Date(b.measuredAt), b.timeZone)

  const meet = (slug: string, anchor?: string) => (doc.meetings ? `${doc.meetings}/${encodeURIComponent(slug)}${anchor ? `#${encodeURIComponent(anchor)}` : ""}` : "")
  const R = (runs: Rich): string => runs.map((r) => {
    if (typeof r === "string") return e(r)
    if ("strong" in r) return `<b>${e(r.text)}</b>`
    if ("meeting" in r) {
      const h = meet(r.meeting, r.anchor), cite = r.cite ? `&nbsp;›` : ""
      // a meeting the board cannot reach (no `meetings:` base) stays as its words, never a dead link
      return `${r.cite ? " " : ""}${h ? `<a class="${r.cite ? "cite" : ""}" href="${e(h)}" target="_blank" rel="noopener">${e(r.text)}${cite}</a>` : `<span class="${r.cite ? "cite " : ""}nolink" title="meeting ${e(r.meeting)}">${e(r.text)}${cite}</span>`}`
    }
    return `<a href="${e(r.href)}"${r.title ? ` title="${e(r.title)}"` : ""} target="_blank" rel="noopener">${e(r.text)}</a>`
  }).join("")

  const kpis = b.kpis.map((k, i) => `<div class="kpi t-${k.tone}" data-kpi="${i}"><div class="n">${e(k.n)}${k.unit ? `<small>${e(k.unit)}</small>` : ""}</div>${k.bar !== undefined ? `<div class="meter"><i style="width:${Math.round(k.bar * 100)}%"></i></div>` : ""}<div class="l">${R(k.label)}</div><div class="src">${e(k.src)}</div></div>`).join("")
  const chip = (c: Chip) => `<li class="chip k-${c.kind}" data-chip="${e(c.label)}">${c.href ? `<a class="num" href="${e(c.href)}" target="_blank" rel="noopener"${c.title ? ` title="${e(c.title)}"` : ""}>${e(c.label)}</a>` : `<span class="num">${e(c.label)}</span>`}<span class="st"${c.stateTitle ? ` title="${e(c.stateTitle)}"` : ""}>${e(c.state)}</span>${c.heavy ? `<span class="hv hv-${c.heavy.result}" title="${e(c.heavy.title)}">H</span>` : ""}${c.who ? `<span class="who">${e(c.who)}</span>` : ""}</li>`
  const stream = (s: Stream) => `<article class="stream t-${s.tone}" id="s-${e(s.id)}" data-stream="${e(s.id)}"><header><h3>${e(s.title)}</h3>${s.tag ? `<span class="tag">${e(s.tag)}</span>` : ""}</header>${s.why.length ? `<p class="why">${R(s.why)}</p>` : ""}${s.chips.length ? `<ul class="chips">${s.chips.map(chip).join("")}</ul>` : ""}${s.pairing ? `<div class="pairing t-${s.pairing.tone}"><p class="verdict">${R(s.pairing.verdict)}</p><dl>${s.pairing.rows.map((r) => `<dt class="t-${r.tone}">${e(r.label)}</dt><dd>${R(r.value)}</dd>`).join("")}</dl></div>` : ""}<dl><dt>Holds it</dt><dd>${R(s.holds)}</dd>${s.next.length ? `<dt>Next</dt><dd>${R(s.next)}</dd>` : ""}</dl>${s.github ? `<p class="gh" data-gh="${e(s.id)}">All on GitHub: <a href="${e(s.github.prs.href)}" target="_blank" rel="noopener">${e(s.github.prs.text)}</a> · <a href="${e(s.github.issues.href)}" target="_blank" rel="noopener">${e(s.github.issues.text)}</a></p>` : ""}</article>`
  const streams = b.streams.length ? b.streams.map(stream).join("\n") : `<p class="empty">Nothing open on the ${e(b.milestone.text)}.</p>`

  const col = (d: string) => b.days.indexOf(d) + 1
  const state = (from: string, to: string) => (today > to ? "done" : today >= from ? "now" : "")
  const plan = b.plan.length ? `<h2 id="plan">The plan to the tag</h2><div class="rpanel"><div class="tl" style="--n:${b.days.length}" data-tl>
<div class="tl-days">${b.days.map((d) => `<div class="tl-day${weekend(d) ? " we" : ""}${d === today ? " today" : ""}${d < today ? " past" : ""}" data-d="${d}"><b>${e(dayName(d))}</b>${d === today ? "<em>today</em>" : ""}</div>`).join("")}</div>
<div class="tl-grid">${b.days.map((d, i) => `<div class="tl-bg${weekend(d) ? " we" : ""}${d === today ? " today" : ""}" data-d="${d}" style="grid-column:${i + 1};grid-row:1 / span ${b.plan.length}${d === today ? `;--now:${nowPct}%` : ""}"></div>`).join("")}
${b.plan.map((s, k) => {
    const pos = `grid-column:${col(s.from)} / ${col(s.to) + 1};grid-row:${k + 1}`
    return s.kind === "milestone"
      ? `<div class="tl-ms t-${s.tone} ${state(s.from, s.to)}" data-step="${k}" data-from="${s.from}" data-to="${s.to}" style="${pos}"><i></i><b>${R(s.title)}</b></div>`
      : `<div class="tl-bar t-${s.tone} ${state(s.from, s.to)}" data-step="${k}" data-from="${s.from}" data-to="${s.to}" style="${pos}"><b>${R(s.title)}</b>${s.who ? `<small>${e(s.who)}</small>` : ""}<span>${R(s.what)}</span></div>`
  }).join("\n")}</div></div></div>` : ""

  const rules = b.decided.length || b.rules.length ? `<h2 id="rules">Rules we hold</h2><div class="rpanel">${b.decided.length ? `<p class="decided">${R(b.decided)}</p>` : ""}<ul class="rules">${b.rules.map((r, i) => `<li data-rule="${i}">${R(r)}</li>`).join("")}</ul></div>` : ""
  const calls = b.calls.length ? `<h2 id="calls">Open calls</h2><div class="rpanel"><ul class="calls">${b.calls.map((r, i) => `<li data-call="${i}">${R(r)}</li>`).join("")}</ul></div>` : ""
  const landed = b.landed.length ? `<h2 id="landed">Landed${b.landedSince ? ` since ${e(b.landedSince)}` : ""}</h2><div class="rpanel"><ul class="landed">${b.landed.map((p) => `<li data-landed="${p.n}"><time${p.at ? ` datetime="${e(p.at)}"` : ""}>${e(p.when)}</time> <a href="${e(p.href)}" target="_blank" rel="noopener">#${p.n}</a> <span>${e(p.title)}</span> <em>${e(p.who)}</em></li>`).join("")}</ul></div>` : ""
  const lower = rules || calls || landed ? `<section class="lower"><div>${rules}</div><div>${calls}${landed}</div></section>` : ""
  const links = b.links.length ? `<h2 id="links">Links</h2><p class="links">${b.links.map((l) => {
    const h = l.meeting ? meet(l.meeting, l.anchor) : l.href
    return h ? `<a href="${e(h)}" target="_blank" rel="noopener">${e(l.text)}</a>` : `<span class="nolink">${e(l.text)}</span>`
  }).join("")}</p>` : ""

  const model = { title, slug: b.slug, tz: b.timeZone, measuredAt: b.measuredAt }
  const css = [read("../shared/tokens.css"), read("../shared/spec.css"), VIEWER_CSS, pins.css, read("release.css")].join("\n")
  const nb = (f: string) => read(f).replaceAll("</script", "\\x3C/script")
  return `<!doctype html>
<html lang="${langOf(doc.frontmatter.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${chantierMeta(src)}
<title>${e(title)}</title>
<!-- template: release · theme: ${e(theme.source)} · source: ${e(opts.source)} · release: ${e(doc.release)} -->
${iconLink(resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)}
<style>
${theme.css}
${MOTION_CSS}
${css}
</style>
</head>
<body class="release" data-lang="${langOf(doc.frontmatter.lang)}">
<nav class="bar"><a class="name" href="#top" data-top>${e(title)}</a><span class="sp"></span><span id="saved"></span>${pins.button}<button class="btn" id="reset" type="button">reset</button><button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">copy my answers</button></nav>
<main id="top">
<header class="top"><div><div class="kicker">Release board</div><h1>${inline(doc.title || b.title)}</h1><p class="meta">${e(b.version)} · <a href="${e(b.milestone.href)}" target="_blank" rel="noopener">${e(b.milestone.text)}</a></p>${doc.intro ? `<div class="prose">${render(doc.intro)}</div>` : ""}</div><p class="stamp">Derived from GitHub: ${e(b.measuredLine)}, ${e(b.timeZone.split("/").pop()!.replaceAll("_", " "))} time${b.notesEditedLine ? `<br>Notes last edited: ${e(b.notesEditedLine)}${b.notesEditedBy ? `, by ${e(b.notesEditedBy)}` : ""}` : ""}</p></header>
${b.kpis.length ? `<section class="kpis" id="numbers" aria-label="Where the release stands">${kpis}</section>` : ""}
<h2 id="workstreams">Workstreams</h2>
<section class="grid">${streams}</section>
${b.legend.length ? `<p class="legend">${R(b.legend)}</p>` : ""}
${plan}
${lower}
${links}
${b.footer ? `<footer class="foot">${e(b.footer)}</footer>` : ""}
<h2 id="anything-else">Anything else</h2>
<textarea id="comment" data-md rows="3" placeholder="General comments on this release…"></textarea>
<p class="src">Source: <code>${e(opts.source)}</code> · release: <code>${e(doc.release)}</code> · theme: ${e(theme.source)}</p>
</main>
<div class="toast" id="toast"></div>
${viewerHtml()}
${pins.body}
${ERRS_HTML}
<script>${ERRS_SCRIPT}window.BRAINSTORM_KEY=${scriptJson(`brainstorm:${basename(opts.out)}`)};window.RELEASE_MODEL=${scriptJson(model)};${opts.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}</script>
<script>
${SHARED_JS}
${pins.js}
</script>
<script>
${nb("release.js")}
</script>
<script>
${VIEWER_SCRIPT}
</script>
</body>
</html>
`
}

/** Only the leading frontmatter names the template: a `template: release` line in a code block of another board is prose. */
export const isReleaseSource = (src: string) => /^template:\s*release\s*$/m.test(/^---\n([\s\S]*?)\n---/.exec(src)?.[1] ?? "")

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const at = (f: string) => { const n = argv.indexOf(f); return n >= 0 ? argv[n + 1] : undefined }
  const src = argv.find((a, n) => !a.startsWith("--") && !["--out", "--theme", "--icon"].includes(argv[n - 1]!))
  if (!src) { console.error("usage: bun release/Release.ts <source.md> [--out <html>]"); process.exit(64) }
  const out = resolve(at("--out") ?? src.replace(/\.md$/, ".html"))
  try {
    mkdirSync(dirname(out), { recursive: true })
    writeBoardFile(out, buildRelease(readFileSync(src, "utf8"), { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined }), previewFlags(argv))
    console.log(out)
  } catch (err) {
    console.error(err instanceof ReleaseError || err instanceof BoardError ? `Board: ${(err as Error).message}` : err)
    process.exit(1)
  }
}
