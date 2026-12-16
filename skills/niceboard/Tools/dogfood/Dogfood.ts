/**
 * dogfood/Dogfood.ts: the Dogfooding board (`template: dogfood`), where a Dogfooding run is read and triaged. Owned
 * by the skill that drives the runs; the code sits here beside the other templates.
 *
 *   ---
 *   template: dogfood
 *   run: .                      a run directory (results.json, findings.new.json, delta.json, shots/), relative to the source
 *   dogfood: ../..              optional: the dogfood directory (scenarios.json, findings.json); default two levels above a run directory
 *   ---
 *   # Title, then prose
 *
 * The board is a run's one report (since 2026-11-15; a run from before the one board wrote two pages). A run is data and the board
 * only renders it: build identity and run coordinates, the release answer computed from the verdicts and the findings
 * (never from the source: a `verdict:` key is refused), a tally, the triage since the baseline (regressed, new, fixed,
 * coverage) read from DiffRuns' delta.json, the scenario matrix filtered by status, area and driver, then the findings
 * as cards (functional beside the design critique), each with its shots in the shared zoom viewer, its verbatim
 * measurement (a finding without one is refused), its source anchor, its status against the baseline and the lane that
 * found it, and the reviewer's triage pick (file an issue, fix now, not a bug, later). Then what already works, the
 * run's own call (promote it as the baseline or keep the current one) and the full screenshot record by scenario. Copy
 * my answers and Live's Send carry the picks as a work order grouped by pick. Pins are the shared module's.
 *
 * `mode: session` in the frontmatter turns the same template into the board of a run people drive by hand (Session.ts).
 *
 * CLI: `bun dogfood/Dogfood.ts <source.md> [--out <html>]`, or through Board.ts.
 */
import { chantierMeta } from "../chantier.ts"
import { existsSync, mkdirSync, openSync, readFileSync, readSync, closeSync, writeFileSync } from "node:fs"
import { basename, dirname, join, relative, resolve } from "node:path"
import { escapeHtml, inline, render } from "../render/RenderMarkdown.ts"
import { resolveTheme } from "../render/projectTheme.ts"
import { iconLink, resolveIcon } from "../projectIcon.ts"
import { BoardError, MDCLIENT_TAG, SHARED_JS, TALLY_CSS, tallyHtml } from "../Board.ts"
import { ERRS_HTML, ERRS_SCRIPT } from "../render/ErrorBanner.ts"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "../render/DiagramViewer.ts"
import { pinsMarkup, pinsOn } from "../shared/pinkeys.ts"
import { MOTION_CSS } from "../shared/motion.ts"
import { previewFlags, writeBoardFile } from "../shared/writeboard.ts"
import { buildSession, isSessionSource } from "./Session.ts"
import { langOf } from "../shared/chrome.ts"

const HERE = import.meta.dir
export class DogfoodError extends Error {}

export const VERDICTS = ["fail", "error", "blocked", "partial", "pass"] as const
export type Verdict = (typeof VERDICTS)[number]
export const TIERS = ["blocker", "major", "minor"] as const
export type Tier = (typeof TIERS)[number]
export type Status = "new" | "open" | "fixed" | "regressed"
export const PICKS = [
  { id: "issue", label: "File an issue", effect: "an issue is opened with the evidence and the shot" },
  { id: "fix", label: "Fix now", effect: "fixed in this session, then the scenario is driven again" },
  { id: "notbug", label: "Not a bug", effect: "dropped from the critique; the next run will not raise it" },
  { id: "later", label: "Later", effect: "stays open in the ledger, no action tonight" },
] as const
/** The baseline call: Run.md promotes a baseline only when the user accepts a run. */
export const RUN_PICKS = [
  { id: "promote", label: "Promote as the baseline", effect: "DiffRuns --promote-baseline: the next run is triaged against this one" },
  { id: "keep", label: "Keep the current baseline", effect: "the next run is triaged against the same baseline as this one" },
] as const

type Anchor = { kind?: string; file?: string; symbol?: string; member?: string; note?: string }
type Shot = { label: string; file: string; kind?: string; selector?: string; width?: number; height?: number; buildTag?: string }
export type ScenarioRow = { id: string; title: string; verdict: Verdict; elapsedMs: number; area: string; driver: string; anchor: string; expectation: string; assertions: { kind: string; selector?: string; pass: boolean; actual?: string; expected?: string; error?: string }[]; shots: Shot[]; stepError?: { index: number; op: string; message: string }; note?: string; viewport?: { requested: { w: number; h: number }; achieved: { w: number; h: number } | null; exact: boolean } }
export type FindingCard = { id: string; scenarioId: string; kind: "functional" | "design"; tier: Tier; title: string; mechanism: string; evidence: string; status: Status; firstSeen: string; lastSeen: string; driver: string; anchor: string; shots: Shot[] }
export type RunModel = {
  runId: string; appName: string; baseUrl: string; startedAt: string; finishedAt: string; harness: string
  identity: { start?: string; end?: string; moved: boolean; assets: Record<string, string> }
  baseline: string | null; diffed: boolean
  /** The baseline run's report, absolute: its board, else the e2e.html of a run from before the one board; null when it has neither. */
  baselinePage: string | null
  scenarios: ScenarioRow[]; findings: FindingCard[]; fixed: { id: string; title: string; tier: string }[]
  coverage: { added: string[]; retired: string[] }
  /** Shots that name a file, and those whose file is not in shots/. */
  shots: { total: number; missing: number }
}
export type DogfoodDoc = { frontmatter: Record<string, string>; title: string; intro: string; run: string; dogfood?: string }
export type DogfoodOptions = { out: string; source: string; sourcePath?: string; themeFile?: string; iconFile?: string; public?: boolean; drawer?: boolean; plain?: boolean; embed?: boolean }

export function parseDogfood(src: string): DogfoodDoc {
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
  if (!frontmatter.run) throw new DogfoodError("frontmatter: run is required, the run directory relative to the source")
  if ("verdict" in frontmatter || "ready" in frontmatter) throw new DogfoodError("frontmatter: the verdict is computed from the run, never written in the source")
  const lines = body.split("\n"), t = lines.findIndex((l) => /^# /.test(l))
  if (t < 0) throw new DogfoodError("the source needs a # title")
  return { frontmatter, title: lines[t]!.slice(2).trim(), intro: lines.filter((_, k) => k !== t).join("\n").trim(), run: frontmatter.run, dogfood: frontmatter.dogfood }
}

function json<T>(path: string, label: string, optional = false): T | null {
  if (!existsSync(path)) { if (optional) return null; throw new DogfoodError(`${label} not found at ${path} (run the Dogfooding Run workflow first)`) }
  try { return JSON.parse(readFileSync(path, "utf8")) as T } catch (e) { throw new DogfoodError(`${label} is not valid JSON (${(e as Error).message})`) }
}

/** The image format a capture's bytes start with (PNG, JPEG, WebP, GIF), or null when they are not an image. */
export function imageKind(bytes: Uint8Array): "png" | "jpeg" | "webp" | "gif" | null {
  const at = (i: number, sig: number[]) => sig.every((b, k) => bytes[i + k] === b)
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0))
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png"
  if (at(0, [0xff, 0xd8, 0xff])) return "jpeg"
  if (at(0, ascii("RIFF")) && at(8, ascii("WEBP"))) return "webp"
  if (at(0, ascii("GIF87a")) || at(0, ascii("GIF89a"))) return "gif"
  return null
}
const head = (path: string) => { const fd = openSync(path, "r"); try { const b = Buffer.alloc(16); const n = readSync(fd, b, 0, 16, 0); return b.subarray(0, n) } finally { closeSync(fd) } }

const anchorText = (a?: Anchor) => !a ? "" : [a.file ? `${a.file}${a.symbol ? ` › ${a.symbol}${a.member ? `.${a.member}` : ""}` : ""}` : "", a.note ?? ""].filter(Boolean).join(" · ") || (a.kind ?? "")

/** Read a run directory and its dogfood directory into the one model the page renders. */
export function loadRun(runDir: string, dogfoodDir = resolve(runDir, "..", "..")): RunModel {
  const res = json<any>(join(runDir, "results.json"), "results.json")!
  if (!Array.isArray(res?.scenarios)) throw new DogfoodError("results.json has no scenarios list")
  const crit = json<any>(join(runDir, "findings.new.json"), "findings.new.json", true)
  const delta = json<any>(join(runDir, "delta.json"), "delta.json", true)
  const ledger = json<any>(join(dogfoodDir, "findings.json"), "findings.json", true)
  const scen = json<any>(join(dogfoodDir, "scenarios.json"), "scenarios.json", true)
  const meta = new Map<string, any>((scen?.scenarios ?? []).map((s: any) => [s.id, s]))
  const scenarios: ScenarioRow[] = res.scenarios.map((s: any) => {
    if (!(VERDICTS as readonly string[]).includes(s.verdict)) throw new DogfoodError(`results.json: ${s.id}: verdict must be one of ${VERDICTS.join(", ")} (got ${s.verdict})`)
    const m = meta.get(s.id) ?? {}
    return { ...s, assertions: s.assertions ?? [], shots: (s.shots ?? []).filter((x: Shot) => x.file), area: m.area ?? m.shape ?? s.id.split(":")[0], driver: m.driver ?? "", anchor: anchorText(m.anchor), expectation: m.expectation ?? "" }
  })
  const byScen = new Map(scenarios.map((s) => [s.id, s]))
  // a finding's shot label is looked up on its own scenario first, then on the one other scenario that carries it
  // a label found on several other scenarios is refused: two matches would pick a capture by chance
  const shotFor = (fid: string, own: ScenarioRow | undefined, label: string): Shot => {
    const mine = own?.shots.find((x) => x.label === label)
    if (mine) return mine
    const others = scenarios.filter((s) => s !== own && s.shots.some((x) => x.label === label))
    if (!others.length) throw new DogfoodError(`finding ${fid}: shot "${label}" names nothing this run captured`)
    if (others.length > 1) throw new DogfoodError(`finding ${fid}: shot "${label}" is ambiguous: it is not on scenario ${own?.id ?? "?"} and matches ${others.map((s) => s.id).join(", ")}`)
    return others[0]!.shots.find((x) => x.label === label)!
  }
  const bodies = new Map<string, any>()
  for (const f of ledger?.findings ?? []) bodies.set(f.id, f)
  for (const f of crit?.findings ?? []) bodies.set(f.id, { ...bodies.get(f.id), ...f })  // the critique carries no firstSeen/lastSeen; the ledger does
  const statusOf = new Map<string, Status>()
  if (delta) for (const k of ["new", "regressed", "open", "fixed"] as Status[]) for (const id of delta.findings?.[k] ?? []) statusOf.set(id, k)
  // a run's own critique is what it saw; without a diff every finding reads new and the page says so
  const seen: string[] = delta ? [...(delta.findings?.new ?? []), ...(delta.findings?.regressed ?? []), ...(delta.findings?.open ?? [])] : (crit?.findings ?? []).map((f: any) => f.id)
  const findings: FindingCard[] = [...new Set(seen)].filter((id) => bodies.has(id)).map((id) => {
    const f = bodies.get(id), s = byScen.get(f.scenarioId), m = meta.get(f.scenarioId) ?? {}
    if (!(TIERS as readonly string[]).includes(f.tier)) throw new DogfoodError(`finding ${id}: tier must be one of ${TIERS.join(", ")} (got ${f.tier})`)
    // Reports.md: every finding carries a verbatim measurement produced by its own drive, and one without it does not ship
    if (typeof f.evidence !== "string" || !f.evidence.trim()) throw new DogfoodError(`finding ${id}: no measurement (its evidence is empty); a finding without a verbatim measurement does not ship`)
    const shots = (f.shots?.length ? (f.shots as string[]).map((l) => shotFor(id, s, l)) : s?.shots) ?? []
    // a capture the card shows must be on disk and be an image: otherwise the card makes a visual claim with no capture
    for (const x of shots) {
      const p = join(runDir, "shots", x.file)
      if (!existsSync(p)) throw new DogfoodError(`finding ${id}: capture shots/${x.file} is missing (no such file in shots/)`)
      if (!imageKind(head(p))) throw new DogfoodError(`finding ${id}: capture shots/${x.file} is not an image (its bytes are not PNG, JPEG, WebP or GIF)`)
    }
    return { ...f, firstSeen: f.firstSeen ?? res.runId, lastSeen: f.lastSeen ?? res.runId, status: statusOf.get(id) ?? "new", driver: f.lane ?? f.driver ?? m.driver ?? "", anchor: f.anchor ?? anchorText(m.anchor), shots }
  })
  const fixed = (delta?.findings?.fixed ?? []).map((id: string) => ({ id, title: bodies.get(id)?.title ?? id, tier: bodies.get(id)?.tier ?? "" }))
  const baseline: string | null = delta?.baselineRunId ?? null
  const baseDir = baseline ? join(dirname(runDir), baseline) : ""
  // the baseline's own report: its board, else the e2e page a run from before the one board wrote instead
  const baselinePage = baseline ? ["board.html", "e2e.html"].map((f) => join(baseDir, f)).find((p) => existsSync(p)) ?? null : null // e2e.html: a run from before the one board
  const files = scenarios.flatMap((s) => s.shots.map((x) => x.file))
  return {
    runId: res.runId, appName: res.appName, baseUrl: res.baseUrl, startedAt: res.startedAt, finishedAt: res.finishedAt, harness: res.harness,
    identity: { start: res.identityStart?.tag, end: res.identityEnd?.tag, moved: !!res.buildMoved, assets: res.identityStart?.assets ?? {} },
    baseline, baselinePage, diffed: !!delta, scenarios, findings, fixed, coverage: delta?.coverage ?? { added: [], retired: [] },
    shots: { total: files.length, missing: files.filter((f) => !existsSync(join(runDir, "shots", f))).length },
  }
}

export type Blocking = { id: string; title: string; why: string; href: string }
/** Ready when a run drove something, no scenario failed, errored or was blocked, and no blocker finding is unresolved. */
export function readinessOf(m: RunModel): { ready: boolean; blocking: Blocking[]; majors: number } {
  const blocking: Blocking[] = [
    ...m.scenarios.filter((s) => s.verdict === "fail" || s.verdict === "error" || s.verdict === "blocked").map((s) => ({ id: s.id, title: s.title, why: s.verdict, href: `#sc-${s.id}` })),
    ...m.findings.filter((f) => f.tier === "blocker" && f.status !== "fixed").map((f) => ({ id: f.id, title: f.title, why: `blocker, ${f.status}`, href: `#f-${f.id}` })),
  ]
  return { ready: m.scenarios.length > 0 && !blocking.length, blocking, majors: m.findings.filter((f) => f.tier === "major" && f.status !== "fixed").length }
}

const scriptJson = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c")
const read = (p: string) => readFileSync(join(HERE, p), "utf8")
const e = escapeHtml
const time = (iso: string) => (iso ?? "").slice(0, 16).replace("T", " ")

export function buildDogfood(src: string, opts: DogfoodOptions): string {
  // `mode: session` is the same template for a run people drive by hand (dogfood/Session.ts)
  if (isSessionSource(src)) return buildSession(src, opts)
  if (opts.plain) throw new DogfoodError("a dogfood run board has no plain page; the board is the run's one report (mode: session has one)")
  const doc = parseDogfood(src)
  const base = dirname(resolve(opts.sourcePath ?? opts.out))
  const runDir = resolve(base, doc.run)
  if (!existsSync(runDir)) throw new DogfoodError(`run: ${doc.run} is not a directory beside the source`)
  const m = loadRun(runDir, doc.dogfood ? resolve(base, doc.dogfood) : undefined)
  const r = readinessOf(m)
  const outDir = dirname(resolve(opts.out))
  const shotSrc = (f: string) => relative(outDir, join(runDir, "shots", f)).split("\\").join("/")
  const baseHref = m.baselinePage ? relative(outDir, m.baselinePage).split("\\").join("/") : null
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile, lang: doc.frontmatter.lang })
  const theme = opts.public && t.source.startsWith("/") ? { ...t, source: basename(t.source) } : t
  const title = doc.title.replace(/[*_`]/g, "")
  const pins = pinsMarkup(pinsOn(doc.frontmatter))

  const answer = r.ready
    ? `<section id="answer" class="ready"><b>Ready</b>: ${m.scenarios.length} scenarios drove without a failure and no blocker is open${r.majors ? `; ${r.majors} major finding${r.majors > 1 ? "s" : ""} still open` : ""}.</section>`
    : `<section id="answer" class="blocked"><b>Not ready</b>: ${m.scenarios.length ? r.blocking.map((b) => `<a href="${e(b.href)}">${e(b.title)}</a> (${e(b.why)})`).join(", ") : "the run drove no scenario"}.</section>`
  const caveats = [
    m.identity.moved ? `The build moved during the run (${e(m.identity.start ?? "?")} → ${e(m.identity.end ?? "?")}); each shot carries the build it was taken on.` : "",
    "Console coverage is post-injection only: anything logged before the shim ran is not seen.",
    m.diffed ? "" : "No diff: DiffRuns has not run on this run, so every finding reads new.",
    m.diffed && !m.baseline ? "No baseline yet: every finding reads new against nothing." : "",
    m.shots.missing ? `${m.shots.missing} of ${m.shots.total} shots are missing from shots/: those images will not load.` : "",
    ...m.scenarios.filter((s) => s.viewport && !s.viewport.exact).map((s) => `${e(s.id)}: viewport asked ${s.viewport!.requested.w}x${s.viewport!.requested.h}, got ${s.viewport!.achieved ? `${s.viewport!.achieved.w}x${s.viewport!.achieved.h}` : "unknown"}.`),
  ].filter(Boolean)
  const identity = `<section id="identity"><dl>
<div><dt>run</dt><dd><code>${e(m.runId)}</code></dd></div>
<div><dt>build</dt><dd><code>${e(m.identity.start ?? "not captured")}</code>${m.identity.moved ? ` → <code>${e(m.identity.end ?? "?")}</code>` : ""}</dd></div>
<div><dt>baseline</dt><dd>${m.baseline ? (baseHref ? `<a class="baseline" href="${e(baseHref)}"><code>${e(m.baseline)}</code></a>` : `<code>${e(m.baseline)}</code>`) : m.diffed ? "none yet" : "no diff"}</dd></div>
<div><dt>screenshots</dt><dd>${m.shots.total} shot${m.shots.total === 1 ? "" : "s"} linked from shots/</dd></div>
<div><dt>app</dt><dd>${e(m.appName)} · <code>${e(m.baseUrl)}</code></dd></div>
<div><dt>when</dt><dd>${e(time(m.startedAt))} to ${e(time(m.finishedAt))} UTC</dd></div>
<div><dt>harness</dt><dd>${e(m.harness)}</dd></div>
</dl>${caveats.length ? `<ul class="caveats">${caveats.map((c) => `<li>${c}</li>`).join("")}</ul>` : ""}</section>`

  const count = <T,>(xs: T[], f: (x: T) => boolean) => xs.filter(f).length
  const N = m.scenarios.length || 1, open = m.findings
  const tally = tallyHtml([
    { n: count(m.scenarios, (s) => s.verdict === "pass"), label: "passed", pct: Math.round(100 * count(m.scenarios, (s) => s.verdict === "pass") / N) },
    { n: count(m.scenarios, (s) => s.verdict === "partial"), label: "partial (passed with a finding)" },
    { n: count(m.scenarios, (s) => s.verdict === "fail" || s.verdict === "error"), label: "failed or errored" },
    { n: count(m.scenarios, (s) => s.verdict === "blocked"), label: "blocked" },
    ...TIERS.map((k) => ({ n: count(open, (f) => f.tier === k), label: `${k}${k === "blocker" ? "s" : ""} open` })),
    { n: count(open, (f) => f.status === "new"), label: "new since the baseline" },
    { n: count(open, (f) => f.status === "regressed"), label: "regressed" },
    { n: m.fixed.length, label: "fixed since the baseline" },
  ])

  const facets = (k: "verdict" | "area" | "driver") => {
    const vals = [...new Set(m.scenarios.map((s) => (k === "verdict" ? s.verdict : s[k]) || "none"))].sort((a, b) => (k === "verdict" ? VERDICTS.indexOf(a as Verdict) - VERDICTS.indexOf(b as Verdict) : a.localeCompare(b)))
    return `<span class="facet"><b>${k === "verdict" ? "status" : k}</b>${vals.map((v) => `<button type="button" class="chip${k === "verdict" ? ` v-${e(v)}` : ""}" data-filter="${k}" data-v="${e(v)}">${e(v)} <span class="n">${m.scenarios.filter((s) => ((k === "verdict" ? s.verdict : s[k]) || "none") === v).length}</span></button>`).join("")}</span>`
  }
  const findingsOf = (id: string) => m.findings.filter((f) => f.scenarioId === id)
  const rows = [...m.scenarios].sort((a, b) => VERDICTS.indexOf(a.verdict) - VERDICTS.indexOf(b.verdict)).map((s) => `<tr id="sc-${e(s.id)}" data-sc="${e(s.id)}" data-verdict="${s.verdict}" data-area="${e(s.area || "none")}" data-driver="${e(s.driver || "none")}">
<td><span class="chip v-${s.verdict}">${s.verdict}</span></td><td><b>${e(s.title)}</b><br><code class="sid">${e(s.id)}</code>${s.anchor ? `<div class="anchor dim">${e(s.anchor)}</div>` : ""}<details><summary>${s.assertions.filter((a) => a.pass).length}/${s.assertions.length} assertions${s.stepError ? ", step error" : ""}</summary>
${s.stepError ? `<p class="err">step ${s.stepError.index} <code>${e(s.stepError.op)}</code>: ${e(s.stepError.message)}</p>` : ""}<ul class="asserts">${s.assertions.map((a) => `<li class="${a.pass ? "ok" : "bad"}"><code>${e(a.kind)}${a.selector ? ` ${e(a.selector)}` : ""}</code>: ${e(a.actual ?? a.error ?? "")}${a.pass ? "" : ` <span class="dim">(expected ${e(a.expected ?? "")})</span>`}</li>`).join("")}</ul>${s.note ? `<p>${e(s.note)}</p>` : ""}</details></td>
<td>${e(s.area)}</td><td>${e(s.driver || "")}</td><td class="num">${(s.elapsedMs / 1000).toFixed(1)}s</td><td class="num">${findingsOf(s.id).map((f) => `<a href="#f-${e(f.id)}" class="chip t-${f.tier}">${f.tier}</a>`).join(" ")}</td></tr>`).join("\n")

  const figure = (s: Shot) => `<figure class="shot"><div class="fig" data-zoom data-zoom-html aria-label="zoom ${e(s.label)}"><img src="${e(shotSrc(s.file))}" alt="${e(s.label)}"${s.width ? ` width="${s.width}" height="${s.height}"` : ""}></div><figcaption>${e(s.label)}${s.width ? ` · ${s.width}x${s.height}` : ""}${s.kind === "selector" && s.selector ? ` · <code>${e(s.selector)}</code>` : ""}${s.buildTag ? ` · <code>${e(s.buildTag)}</code>` : ""}</figcaption></figure>`
  const card = (f: FindingCard) => `<article class="finding" id="f-${e(f.id)}" data-id="${e(f.id)}" data-tier="${f.tier}" data-status="${f.status}">
<div class="ftop"><span class="chip t-${f.tier}">${f.tier}</span><span class="chip s-${f.status}">${f.status}</span><span class="driver chip">${e(f.driver || "no lane")}</span><a class="sc" href="#sc-${e(f.scenarioId)}"><code>${e(f.scenarioId)}</code></a></div>
<h3>${e(f.title)}</h3>
<p class="mech">${e(f.mechanism)}</p>
<pre class="evidence"><b>measured</b>${e(f.evidence)}</pre>
${f.anchor ? `<p class="anchor">source: <code>${e(f.anchor)}</code></p>` : ""}${f.shots.length ? `<div class="shots">${f.shots.map(figure).join("")}</div>` : ""}
<div class="picks decision" role="group" aria-label="triage">${PICKS.map((p) => `<button type="button" class="pick" data-pick="${p.id}" title="${e(p.effect)}">${p.label}</button>`).join("")}</div>
<textarea data-note="${e(f.id)}" data-md rows="1" placeholder="A note on this finding…"></textarea>
<p class="seen dim">first seen <code>${e(f.firstSeen)}</code> · last seen <code>${e(f.lastSeen)}</code> · <code>${e(f.id)}</code></p>
</article>`
  const order = (xs: FindingCard[]) => [...xs].sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier) || (a.status === "regressed" ? -1 : 0) - (b.status === "regressed" ? -1 : 0))
  const col = (id: string, head: string, xs: FindingCard[], empty: string) => `<section class="col" id="${id}"><h2>${head} <span class="dim">${xs.length}</span></h2>${xs.length ? order(xs).map(card).join("\n") : `<p class="empty dim">${empty}</p>`}</section>`
  const works = m.scenarios.filter((s) => s.verdict === "pass" && !findingsOf(s.id).length)

  // the triage is DiffRuns' delta.json, never recomputed here
  const tItem = (f: FindingCard) => `<li><a href="#f-${e(f.id)}"><span class="chip t-${f.tier}">${f.tier}</span> ${e(f.title)}</a> <code class="dim">${e(f.id)}</code></li>`
  const tGroup = (id: string, head: string, items: string[], empty: string) => `<section class="tgroup" id="${id}"><h3>${head} <span class="dim">${items.length}</span></h3>${items.length ? `<ul>${items.join("")}</ul>` : `<p class="empty dim">${empty}</p>`}</section>`
  const covItems = [...m.coverage.added.map((id) => `<li>added <code>${e(id)}</code></li>`), ...m.coverage.retired.map((id) => `<li>retired <code>${e(id)}</code></li>`)]
  const triage = `<section id="triage"><h2>Since the baseline</h2>${!m.diffed
    ? `<p class="empty dim">No diff: DiffRuns has not run on this run, so nothing reads as a change yet.</p>`
    : `<p>${m.baseline ? `Compared against run ${baseHref ? `<a href="${e(baseHref)}"><code>${e(m.baseline)}</code></a>` : `<code>${e(m.baseline)}</code>`}, by DiffRuns.` : "No baseline yet: this is the first recorded run, so everything reads as new rather than as a change."}</p>
<div class="tgroups">
${tGroup("triage-regressed", "Regressed", m.findings.filter((f) => f.status === "regressed").map(tItem), "Nothing came back.")}
${tGroup("triage-new", "New", m.findings.filter((f) => f.status === "new").map(tItem), "Nothing new.")}
${tGroup("triage-fixed", "Fixed since the baseline", m.fixed.map((f) => `<li><span class="chip t-${e(f.tier)}">${e(f.tier || "?")}</span> ${e(f.title)} <code class="dim">${e(f.id)}</code></li>`), "Nothing fixed against the baseline.")}
${tGroup("triage-coverage", "Coverage delta", covItems, "No scenario added or retired.")}
</div><p class="dim">Still open from before: ${m.findings.filter((f) => f.status === "open").length}.</p>`}</section>`

  // the baseline call, with a lean computed from the release answer
  const lean = r.ready ? "promote" : "keep"
  const decisions = `<section id="decisions"><h2>Your calls</h2><p class="dim">Each finding's pick sits on its card. The run's own call is here.</p>
<article class="dec decision" id="decide-baseline" data-decision="baseline"><h3>Promote run <code>${e(m.runId)}</code> as the baseline?</h3>
<p class="ctx">Current baseline: ${m.baseline ? `<code>${e(m.baseline)}</code>` : "none yet"}. This run is ${r.ready ? "ready" : "not ready"}, with ${m.findings.filter((f) => f.status === "new").length} new and ${m.findings.filter((f) => f.status === "regressed").length} regressed finding(s).</p>
<div class="opts" role="group" aria-label="baseline">${RUN_PICKS.map((p) => `<button type="button" class="pick${p.id === lean ? " lean" : ""}" data-run-pick="${p.id}" title="${e(p.effect)}">${p.id === lean ? "★ " : ""}${p.label}</button>`).join("")}</div>
<p class="why-lean dim">★ computed lean: the run is ${r.ready ? "ready" : "not ready"}.</p>
</article></section>`

  const record = m.scenarios.filter((s) => s.shots.length)
  const recordHtml = `<section id="shot-record"><h2>Screenshot record <span class="dim">${m.shots.total}</span></h2>${record.length ? record.map((s) => `<div class="rec" id="rec-${e(s.id)}" data-rec="${e(s.id)}"><h3><a href="#sc-${e(s.id)}">${e(s.title)}</a> <span class="chip v-${s.verdict}">${s.verdict}</span></h3>${s.expectation ? `<p class="dim">${e(s.expectation)}</p>` : ""}<div class="shots">${s.shots.map(figure).join("")}</div></div>`).join("\n") : `<p class="empty dim">No screenshots captured.</p>`}</section>`

  const dogfoodDir = doc.dogfood ? resolve(base, doc.dogfood) : resolve(runDir, "..", "..")
  const model = {
    title, runId: m.runId, findings: m.findings.map((f) => ({ id: f.id, title: f.title, tier: f.tier, kind: f.kind, status: f.status, driver: f.driver, scenarioId: f.scenarioId })), picks: PICKS.map((p) => ({ id: p.id, label: p.label })),
    run: { baseline: m.baseline, dir: opts.public ? "<dogfood>" : dogfoodDir, picks: RUN_PICKS.map((p) => ({ id: p.id, label: p.label })) },
  }
  const css = [read("../shared/tokens.css"), read("../shared/spec.css"), TALLY_CSS, VIEWER_CSS, pins.css, read("dogfood.css")].join("\n")
  const nb = (f: string) => read(f).replaceAll("</script", "\\x3C/script")
  return `<!doctype html>
<html lang="${langOf(doc.frontmatter.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${chantierMeta(src)}
<title>${e(title)}</title>
<!-- template: dogfood · theme: ${e(theme.source)} · source: ${e(opts.source)} · run: ${e(m.runId)} -->
${iconLink(resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)}
<style>
${theme.css}
${MOTION_CSS}
${css}
</style>
</head>
<body class="dogfood" data-lang="${langOf(doc.frontmatter.lang)}">
<nav class="bar"><a class="name" href="#top" data-top>${e(title)}</a><span class="sp"></span><span id="saved"></span>${pins.button}<button class="btn" id="reset" type="button">reset</button><button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">copy my answers</button></nav>
<main id="top">
<header><div class="kicker">Dogfooding · ${e(m.appName)}</div><h1>${inline(doc.title)}</h1>${doc.intro ? `<div class="prose">${render(doc.intro)}</div>` : ""}</header>
${answer}
${identity}
<section id="tally"><h2>Tally</h2>${tally}</section>
${triage}
<section id="matrix"><h2>Scenario matrix <span class="dim">${m.scenarios.length}</span></h2><div class="filters">${facets("verdict")}${facets("area")}${facets("driver")}<button type="button" class="btn" id="clearFilters">all</button></div>
<div class="tablewrap"><table><thead><tr><th>status</th><th>scenario</th><th>area</th><th>driver</th><th>time</th><th>findings</th></tr></thead><tbody>
${rows}
</tbody></table></div></section>
<div class="cols">
${col("functional", "Functional findings", m.findings.filter((f) => f.kind !== "design"), "No functional finding this run.")}
${col("design", "Design critique", m.findings.filter((f) => f.kind === "design"), "No design finding this run.")}
</div>
<section id="works"><h2>What already works <span class="dim">${works.length}</span></h2>${works.length ? `<ul>${works.map((s) => `<li><a href="#sc-${e(s.id)}">${e(s.title)}</a> <code class="dim">${e(s.id)}</code>${s.expectation ? `<span class="dim">: ${e(s.expectation)}</span>` : ""}</li>`).join("")}</ul>` : `<p class="empty dim">Nothing passed cleanly in this run.</p>`}</section>
${decisions}
${recordHtml}
<h2 id="anything-else">Anything else</h2>
<textarea id="comment" data-md rows="3" placeholder="General comments on this run…"></textarea>
<p class="src">Source: <code>${e(opts.source)}</code> · run: <code>${e(doc.run)}</code> · theme: ${e(theme.source)}</p>
</main>
<div class="toast" id="toast"></div>
${viewerHtml()}
${pins.body}
${ERRS_HTML}
<script>${ERRS_SCRIPT}window.BRAINSTORM_KEY=${scriptJson(`brainstorm:${basename(opts.out)}`)};window.DOGFOOD_MODEL=${scriptJson(model)};${opts.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}</script>
${MDCLIENT_TAG}<script>
${SHARED_JS}
${pins.js}
</script>
<script>
${nb("dogfood.js")}
</script>
<script>
${VIEWER_SCRIPT}
</script>
</body>
</html>
`
}

export const isDogfoodSource = (src: string) => /^---\n[\s\S]*?^template:\s*dogfood\s*$[\s\S]*?\n---/m.test(src)

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const at = (f: string) => { const n = argv.indexOf(f); return n >= 0 ? argv[n + 1] : undefined }
  const src = argv.find((a, n) => !a.startsWith("--") && !["--out", "--theme", "--icon"].includes(argv[n - 1]!))
  if (!src) { console.error("usage: bun dogfood/Dogfood.ts <source.md> [--out <html>]"); process.exit(64) }
  const out = resolve(at("--out") ?? src.replace(/\.md$/, ".html"))
  try {
    mkdirSync(dirname(out), { recursive: true })
    writeBoardFile(out, buildDogfood(readFileSync(src, "utf8"), { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined }), previewFlags(argv))
    console.log(out)
  } catch (err) {
    console.error(err instanceof DogfoodError || err instanceof BoardError ? `Board: ${err.message}` : err)
    process.exit(1)
  }
}
