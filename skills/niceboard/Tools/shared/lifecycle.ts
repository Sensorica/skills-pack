/**
 * shared/lifecycle.ts: where a development-lifecycle board sits, and the way to the next stage (pm#68,
 * the user 2026-10-26 04:39). The frontmatter names the board's stage and its siblings, flat, one line each:
 *
 *   lifecycle: architecture
 *   lifecycle-requirements: .local/requirements/x-requirements.md      a repo-relative .md source
 *   lifecycle-interfaces: http://127.0.0.1:4396/x-interfaces.html      or a loopback URL (a #fragment kept)
 *
 * A .md sibling is a link once its board is built beside it (the .html of the same name); a URL is a link
 * as given. The page shows the stages as a breadcrumb and one primary button: Next: <stage>. The browser
 * half is lifecycle.js.
 *
 * This file is the only place that knows the stages, their order and their words (pm#84, pm#98, pm#100):
 * every template draws the bar from here, so no template spells a stage's label itself.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { execFileSync } from "node:child_process"
import { escapeHtml } from "../render/RenderMarkdown.ts"

/** The stages in order: an id (the frontmatter's word) and what the page says, in English and in French. */
export const STAGE_LABELS = [
  { id: "brainstorm", en: "Brainstorm", fr: "Remue-méninges" },
  { id: "requirements", en: "Requirements", fr: "Exigences" },
  // the prototype stage keeps its id; its board is the design board (`template: design`, the user 2026-11-29), so the bar says Design
  { id: "prototype", en: "Design", fr: "Design" },
  { id: "architecture", en: "Architecture", fr: "Architecture" },
  { id: "interfaces", en: "Interfaces", fr: "Interfaces" },
  { id: "project-management", en: "Project Management", fr: "Gestion de projet" },
  { id: "implementation", en: "Implementation", fr: "Implémentation" },
  { id: "proofs", en: "Proofs", fr: "Preuves" },
  { id: "deployments", en: "Deployments", fr: "Déploiements" },
  { id: "batch", en: "Batch", fr: "Lot" },
  { id: "review", en: "Review", fr: "Revue" },
] as const
export type Stage = (typeof STAGE_LABELS)[number]["id"]
/** Every flow and its stages in order (interface I4, 2026-10-27). A board declares `flow:`; without one it is on the V,
 * the development lifecycle. The batch review flow is the first other one: a release batch, the review of
 * each PR in it, then the same Proofs and Deployments the V ends on. */
export const FLOWS = {
  v: ["brainstorm", "requirements", "prototype", "architecture", "interfaces", "project-management", "implementation", "proofs", "deployments"],
  "batch-review": ["batch", "review", "proofs", "deployments"],
} as const satisfies Record<string, readonly Stage[]>
export type Flow = keyof typeof FLOWS
export const FLOW_NAMES = Object.keys(FLOWS) as Flow[]
/** Stages a flow may skip: the bar draws one only when the board is on it or names it (`lifecycle-prototype`). */
export const OPTIONAL_STAGES: readonly Stage[] = ["prototype"]
/** The V's stages that every board draws, as this file exported them before flows existed. */
export const STAGES: Stage[] = FLOWS.v.filter((s) => !OPTIONAL_STAGES.includes(s))
const ALL_STAGES = STAGE_LABELS.map((s) => s.id) as Stage[]
export type Lang = "en" | "fr"
/** `live`: the sibling's address on the server of its own folder, for a page served on http (a relative link
 * out of this folder 404s when each folder is served on its own); `href` stays the link that opens from disk. */
type Step = { name: Stage; label: string; href: string | null; live?: string }
/** `warnings`: what the build should say out loud, each also printed on stderr as `lifecycle: <warning>`. */
export type Lifecycle = { flow: Flow; stage: Stage; lang: Lang; stages: (Step & { current: boolean })[]; next: Step | null; warnings: string[] }

/** Old words still read for one release: "issues" is now "project-management" (pm#98), "tests" is now "proofs" (pm#110),
 * and "implementation-plan" is the implementation board's first step, not a stage of its own (pm#116). Remove after the next release. */
const ALIASES: Record<string, Stage> = { issues: "project-management", tests: "proofs", "implementation-plan": "implementation" }

export class LifecycleError extends Error {}

const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//

function gitRoot(dir: string): string | null {
  try { return execFileSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() } catch { return null }
}

/**
 * The checkouts a repo-relative path may live in, nearest first: the one holding `dir`, then, from a linked worktree,
 * the main checkout. `.local/` is per checkout, so a board built in a worktree finds the boards kept in the main one.
 */
export function checkoutRoots(dir: string): string[] {
  const top = gitRoot(dir)
  if (!top) return []
  const git = (...args: string[]) => { try { return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() } catch { return "" } }
  // only a linked worktree has its own git dir apart from the common one; a repo with a separate git dir does not
  const own = git("rev-parse", "--git-dir"), common = git("rev-parse", "--git-common-dir")
  if (!own || !common || resolve(dir, own) === resolve(dir, common)) return [top]
  // the main worktree is git's first entry, unless the repository is bare and has none
  const first = git("worktree", "list", "--porcelain").split("\n\n")[0] ?? ""
  const main = /^worktree (.+)$/m.exec(first)?.[1]
  return main && !/^bare$/m.test(first) && resolve(main) !== resolve(top) ? [top, main] : [top]
}

export const labelOf = (id: Stage, lang: Lang = "en"): string => STAGE_LABELS.find((s) => s.id === id)![lang]

const stageOf = (v: string | undefined): Stage | null => {
  const raw = v?.trim().toLowerCase()
  if (!raw) return null
  const stage = (ALIASES[raw] ?? raw) as Stage
  return (ALL_STAGES as readonly string[]).includes(stage) ? stage : null
}

/** The frontmatter key naming a stage's board: its own name, or the old one when only that is given. */
function keyOf(fm: Record<string, string>, name: Stage): string {
  const old = Object.keys(ALIASES).find((k) => ALIASES[k] === name)
  return fm[`lifecycle-${name}`] !== undefined || !old || fm[`lifecycle-${old}`] === undefined ? `lifecycle-${name}` : `lifecycle-${old}`
}

/** The board built from a .md source: its .board.html when there is one (a brainstorm's .html is its plain page), else its .html. */
export function boardOf(md: string): string | null {
  const base = md.replace(/\.md$/, "")
  for (const page of [`${base}.board.html`, `${base}.html`]) if (existsSync(page)) return page
  return null
}

type Served = { port: number; dir: string; alive: boolean }
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM" } }

/** Every folder of the repo a Live server recorded itself in (`.live/server.json`, Live.ts serve): the repo root, and .local four levels down. */
function servedIn(root: string): Served[] {
  const out: Served[] = []
  const look = (dir: string, depth: number) => {
    try {
      const s = JSON.parse(readFileSync(join(dir, ".live", "server.json"), "utf8"))
      if (typeof s.port === "number") out.push({ port: s.port, dir, alive: typeof s.pid === "number" && alive(s.pid) })
    } catch {}
    if (depth) for (const e of (() => { try { return readdirSync(dir, { withFileTypes: true }) } catch { return [] } })()) if (e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules") look(join(dir, e.name), depth - 1)
  }
  look(root, 0)
  look(join(root, ".local"), 4)
  return out
}

/** A file's address on the live server of the deepest served folder holding it, or null when none is running. */
export function liveUrlOf(file: string, root: string): string | null {
  const s = servedIn(root).filter((x) => x.alive && (file + sep).startsWith(x.dir + sep)).sort((a, b) => b.dir.length - a.dir.length)[0]
  return s ? `http://127.0.0.1:${s.port}/${relative(s.dir, file).split(sep).map(encodeURIComponent).join("/")}` : null
}

/** The .md source behind a loopback URL, through the folder the server on that port recorded; null when no record names the port. */
function sourceOfUrl(url: string, root: string): string | null {
  const u = new URL(url)
  const port = Number(u.port || 80)
  for (const s of servedIn(root).filter((x) => x.port === port).sort((a, b) => Number(b.alive) - Number(a.alive))) {
    const md = join(s.dir, decodeURIComponent(u.pathname)).replace(/(\.board)?\.html$/, ".md")
    if (md.endsWith(".md") && existsSync(md)) return md
  }
  return null
}

/** Where a sibling value points: the absolute .md source, or null when nothing on disk is behind it. */
function sourceOf(v: string, root: string): string | null {
  if (LOOPBACK.test(v)) return sourceOfUrl(v, root)
  if (isAbsolute(v) || v.split("/").includes("..") || !v.endsWith(".md")) return null
  const md = join(root, v)
  return existsSync(md) ? md : null
}

export function lifecycleOf(fm: Record<string, string>, opts: { sourcePath?: string; out: string }): Lifecycle | null {
  const raw = fm.lifecycle?.trim().toLowerCase()
  if (!raw) return null
  const stage = stageOf(raw)
  if (!stage) throw new LifecycleError(`lifecycle must be one of ${STAGES.join(", ")} (got ${raw})`)
  const flow = (fm.flow?.trim().toLowerCase() || "v") as Flow
  if (!FLOW_NAMES.includes(flow)) throw new LifecycleError(`flow must be one of ${FLOW_NAMES.join(", ")} (got ${fm.flow})`)
  const full: readonly Stage[] = FLOWS[flow]
  if (!full.includes(stage)) throw new LifecycleError(`lifecycle: ${stage} is not a stage of the ${flow} flow (${full.join(", ")})`)
  // an optional stage is drawn when the board is on it or names it; otherwise the bar is what it always was
  const order = full.filter((s) => !OPTIONAL_STAGES.includes(s) || s === stage || fm[keyOf(fm, s)]?.trim())
  const lang: Lang = fm.lang?.trim().toLowerCase().startsWith("fr") ? "fr" : "en"
  // an old key and its new name together would be two answers to one question: refused, never guessed
  for (const [old, now] of Object.entries(ALIASES)) if (fm[`lifecycle-${old}`] && fm[`lifecycle-${now}`]) throw new LifecycleError(`lifecycle-${old} is the old name of lifecycle-${now}: keep one`)
  const roots = opts.sourcePath ? checkoutRoots(dirname(resolve(opts.sourcePath))) : []
  const warnings: string[] = []
  const linkOf = (name: Stage): { href: string | null; live?: string } => {
    const key = keyOf(fm, name)
    const v = fm[key]?.trim()
    if (!v) return { href: null }
    if (LOOPBACK.test(v)) return { href: v }
    if (isAbsolute(v) || v.split("/").includes("..") || !v.endsWith(".md")) throw new LifecycleError(`${key}: ${v} must be a repo-relative .md or a loopback URL`)
    const root = roots.find((r) => boardOf(join(r, v)))
    if (!root) return { href: null }
    const html = boardOf(join(root, v))!
    let rel = relative(dirname(resolve(opts.out)), html)
    // a relative path whose first segment holds a colon would read as a scheme (javascript:…): anchor it
    if (/^[^/]*:/.test(rel)) rel = `./${rel}`
    // out of this folder, the relative link opens from disk but not from a server of this folder alone
    const live = rel.startsWith("../") ? liveUrlOf(html, root) : null
    // siblings served from different folders: with no live address the relative link 404s on http
    if (rel.startsWith("../") && !live) warnings.push(`${key}: ${v} is outside this board's folder and no live server holds ${relative(root, dirname(html))}, so the link only opens from disk. Give ${key} its loopback URL, or start that folder's server and rebuild.`)
    return live ? { href: rel, live } : { href: rel }
  }
  const i = order.indexOf(stage)
  const stages = order.map((name, k) => ({ name, label: labelOf(name, lang), ...(k === i ? { href: null } : linkOf(name)), current: k === i }))
  const n = stages[i + 1]
  for (const w of warnings) console.warn(`lifecycle: ${w}`)
  return { flow, stage, lang, stages, next: n ? { name: n.name, label: n.label, href: n.href, ...(n.live ? { live: n.live } : {}) } : null, warnings }
}

/** A source's frontmatter as flat `key: value` lines, which is all the lifecycle keys are. */
export function frontmatterOf(text: string): Record<string, string> {
  const fm: Record<string, string> = {}
  for (const line of /^---\n([\s\S]*?)\n---/.exec(text)?.[1].split("\n") ?? []) {
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (m) fm[m[1]!] = m[2]!.trim()
  }
  return fm
}

/** The source with one frontmatter key set: the line replaced where it is, else added after the last lifecycle line. */
function setKey(text: string, key: string, value: string): string {
  const m = /^---\n([\s\S]*?)\n---/.exec(text)!
  const lines = m[1]!.split("\n")
  const at = lines.findIndex((l) => l.startsWith(`${key}:`))
  if (at >= 0) lines[at] = `${key}: ${value}`
  else lines.splice(lines.reduce((last, l, k) => (/^lifecycle(-[a-z-]+)?:/.test(l) ? k : last), lines.length - 1) + 1, 0, `${key}: ${value}`)
  return `---\n${lines.join("\n")}\n---` + text.slice(m[0].length)
}

export type Synced = { file: string; key: string; from: string | null; to: string }

/**
 * Every sibling this board names, made to name it back (#227). Each sibling's source is read (the .md, or the
 * source behind a loopback URL through the folder its server recorded); when its key for this board's stage is
 * absent or resolves to another source, that one line is rewritten, in the form this board names the sibling by
 * (a repo-relative .md, or this board's own loopback URL), and the stages this board knows and the sibling does
 * not are added the same way. What cannot be made true fails, naming the sibling and the key: a sibling whose
 * own stage is not the key's, or a URL form while this board's folder is not served. A sibling with no source
 * yet (the next stage, not started) is skipped; one behind a URL no record explains is a note.
 */
export function syncSiblings(fm: Record<string, string>, opts: { sourcePath: string; out: string }): { synced: Synced[]; notes: string[] } {
  const synced: Synced[] = [], notes: string[] = []
  const stage = stageOf(fm.lifecycle)
  const root = gitRoot(dirname(resolve(opts.sourcePath)))
  if (!stage || !root) return { synced, notes }
  const self = resolve(opts.sourcePath)
  const flow = (fm.flow?.trim().toLowerCase() || "v") as Flow
  const named = ((FLOWS[flow] ?? FLOWS.v) as readonly Stage[]).filter((t) => t !== stage && fm[keyOf(fm, t)]?.trim()).map((t) => ({ t, v: fm[keyOf(fm, t)]!.trim() }))
  for (const { t, v } of named) {
    const src = sourceOf(v, root)
    if (!src) {
      if (LOOPBACK.test(v)) notes.push(`lifecycle-${t}: ${v} not checked: no Live server under ${root} recorded port ${new URL(v).port || 80}`)
      continue
    }
    const rel = relative(root, src)
    // a crumb out of this folder only opens over http through the sibling's own server: say so when there is none
    const page = LOOPBACK.test(v) ? null : boardOf(src)
    const here = liveUrlOf(resolve(opts.out), root)
    if (page && relative(dirname(resolve(opts.out)), page).startsWith("../") && here && !liveUrlOf(page, root)) notes.push(`lifecycle-${t}: ${relative(root, page)} is outside this board's folder and no Live server serves its folder, so from ${here} its crumb 404s: serve ${relative(root, dirname(page))} (bun Live.ts serve <folder>) and rebuild`)
    const read = readFileSync(src, "utf8")
    let text = read
    const sfm = frontmatterOf(text)
    const theirs = stageOf(sfm.lifecycle)
    if (theirs !== t) throw new LifecycleError(`lifecycle-${t} names ${rel}, ${theirs ? `whose stage is ${theirs}` : "which has no lifecycle key"}: fix lifecycle-${t} here or lifecycle: in ${rel}`)
    const back = (u: string) => {
      if (!LOOPBACK.test(u)) return relative(root, self)
      const url = liveUrlOf(resolve(opts.out), root)
      if (!url) throw new LifecycleError(`${rel}: lifecycle-${stage} must name this board by a loopback URL, the form lifecycle-${t} uses here, and no Live server serves ${relative(root, dirname(resolve(opts.out))) || "."}: serve it (bun Live.ts serve <folder>) and rebuild, or name ${t} by its .md`)
      return url
    }
    const want: { key: string; value: string; is: (w: string) => boolean; force: boolean }[] = [
      { key: keyOf(sfm, stage), value: "", is: (w) => sourceOf(w, root) === self, force: true },
      ...named.filter((o) => o.t !== t).map((o) => ({ key: keyOf(sfm, o.t), value: o.v, is: (w: string) => w === o.v || (sourceOf(w, root) ?? 0) === sourceOf(o.v, root), force: false })),
    ]
    for (const w of want) {
      const has = sfm[w.key]?.trim() || null
      if (has && w.is(has)) continue
      if (has && !w.force) { notes.push(`${rel}: ${w.key} is ${has}, this board names ${w.value}: left as it is`); continue }
      const value = w.force ? back(v) : w.value
      text = setKey(text, w.key, value)
      synced.push({ file: src, key: w.key, from: has, to: value })
    }
    if (synced.some((s) => s.file === src)) {
      // another writer between the read and the write would lose its change: refuse rather than overwrite it
      if (readFileSync(src, "utf8") !== read) throw new LifecycleError(`${rel} changed while this build was syncing it: rebuild`)
      writeFileSync(src, text)
    }
  }
  return { synced, notes }
}

export function lifecycleHtml(lc: Lifecycle): string {
  const fr = lc.lang === "fr"
  const crumbs = lc.stages.map((s) => (s.current ? `<span class="stage current" aria-current="step" data-stage="${s.name}">${escapeHtml(s.label)}</span>` : s.href ? `<a class="stage" href="${escapeHtml(s.href)}"${s.live ? ` data-live="${escapeHtml(s.live)}"` : ""} data-stage="${s.name}">${escapeHtml(s.label)}</a>` : `<span class="stage" data-stage="${s.name}">${escapeHtml(s.label)}</span>`)).join(`<span class="sep">›</span>`)
  const word = fr ? "Suivant" : "Next"
  const next = lc.next ? `<button type="button" class="btn primary" id="nextStage" data-next="${lc.next.name}" data-label="${escapeHtml(lc.next.label)}" data-word="${word}"${lc.next.href ? ` data-href="${escapeHtml(lc.next.href)}"` : ""}${lc.next.live ? ` data-live="${escapeHtml(lc.next.live)}"` : ""} title="${escapeHtml(lc.next.href ? (fr ? `ouvrir le tableau ${lc.next.label}` : `open the ${lc.next.label} board`) : fr ? `demander à la session de commencer le tableau ${lc.next.label} à partir de ce que celui-ci a tranché` : `ask the watching session to start the ${lc.next.label} board from what this one settled`)}">${word}${fr ? " : " : ": "}${escapeHtml(lc.next.label)} →</button>` : ""
  return `<nav class="lifecycle" data-flow="${lc.flow}" aria-label="${lc.flow === "v" ? (fr ? "cycle de développement" : "development lifecycle") : fr ? "revue par lot" : "batch review"}">${crumbs}${next}</nav>`
}
