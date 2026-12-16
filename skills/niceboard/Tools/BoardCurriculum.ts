/**
 * board-curriculum: a course curriculum planned on the board. One column per track, a compact card per module,
 * a drawer for the module's content and for the reader's verdict and note on it (Format.md § The curriculum block).
 *
 * Like board-index, the block's CSS and script ride only on a board that has one, so every other board stays byte
 * for byte what it was. Unlike board-index it keeps state and takes comment pins, and the runtime it sits beside
 * holds both privately; `curriculumRuntime` opens exactly four seams in a copy of that runtime, on such a board only.
 */
import { escapeHtml, inline, render } from "./render/RenderMarkdown.ts"

export const CUR_STATUSES = ["sketch", "proposed", "agreed", "dropped"] as const
export type CurStatus = (typeof CUR_STATUSES)[number]
export type CurTrack = { id: string; name: string; color?: string }
export type CurLevel = { n: number; name: string; summary?: string }
export type CurModule = {
  id: string; track: string; level: number; name: string
  summary?: string; requires: string[]; see: string[]; proof?: string; note?: string; status: CurStatus; origin?: string
}
export type CurSeries = { id: string; name: string; audience?: string; modules: string[] }
export type Curriculum = { line: number; tracks: CurTrack[]; levels: CurLevel[]; modules: CurModule[]; series: CurSeries[] }

/**
 * Track colours, assigned in track order. Each reads as text (4.5:1) on the pages a theme is likely to give,
 * the light set on near-white and the dark set on near-black; Board.curriculum.test.ts measures both.
 */
export const CUR_PALETTE = {
  light: ["#0b6b63", "#3b4cb8", "#a02c6d", "#8a5300", "#2f6b1f", "#b0302a", "#6a3fa3", "#0c5f99"],
  dark: ["#5fd1c4", "#9fabff", "#f08cc0", "#f0b855", "#8fd67a", "#ff8f86", "#c8a8f7", "#7cbcf2"],
} as const

const ID = /^[A-Za-z0-9_.-]+$/

// ── Parsing ───────────────────────────────────────────────────────────────────────────────────

/** `bad(why)` throws the build error of the block; `why` already starts with the field. */
export function parseCurriculum(data: unknown, line: number, bad: (why: string) => never): Curriculum {
  const top = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : bad("the block must be a mapping with tracks and modules")
  const text = (v: unknown, field: string): string => {
    if (typeof v === "string" && v.trim()) return v.trim()
    if (typeof v === "number") return String(v)
    return bad(`${field}: must be a non-empty string`)
  }
  const optional = (v: unknown, field: string): string | undefined => (v === undefined || v === null || v === "" ? undefined : typeof v === "string" ? v.trim() || undefined : text(v, field))
  const items = (v: unknown, field: string, required: boolean): unknown[] => {
    if (v === undefined && !required) return []
    if (Array.isArray(v) && v.length) return v
    return bad(`${field}: must be a non-empty YAML list`)
  }
  const map = (v: unknown, field: string): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : bad(`${field}: must be a mapping`))
  const idOf = (v: unknown, field: string): string => {
    const id = text(v, field)
    if (!ID.test(id)) return bad(`${field}: an id is letters, digits, "_", "." and "-" (got "${id}")`)
    // ids key the reader's saved verdicts in a plain object, where these names already mean something
    return id === "__proto__" || id in Object.prototype ? bad(`${field}: "${id}" is reserved by JavaScript, pick another id`) : id
  }
  // a misspelt key (requirs, serie) would otherwise drop its data while the build stays green
  const only = (o: Record<string, unknown>, at: string, allowed: readonly string[]) => {
    for (const k of Object.keys(o)) if (!allowed.includes(k)) bad(`${at}: unknown key "${k}" (known: ${allowed.join(", ")})`)
  }
  only(top, "the block", ["tracks", "levels", "modules", "series"])

  const tracks: CurTrack[] = []
  items(top.tracks, "tracks", true).forEach((raw, i) => {
    const o = map(raw, `tracks[${i + 1}]`)
    const id = idOf(o.id, `tracks[${i + 1}].id`)
    if (tracks.some((t) => t.id === id)) bad(`tracks[${i + 1}].id: duplicate track id "${id}"`)
    only(o, `tracks[${id}]`, ["id", "name", "color"])
    const t: CurTrack = { id, name: text(o.name, `tracks[${id}].name`) }
    const color = optional(o.color, `tracks[${id}].color`)
    // the colour goes into a style attribute: a hex colour is all it may be
    if (color !== undefined) {
      if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color)) bad(`tracks[${id}].color: a colour is #rgb or #rrggbb (got "${color}")`)
      t.color = color
    }
    tracks.push(t)
  })

  const levels: CurLevel[] = []
  items(top.levels, "levels", false).forEach((raw, i) => {
    const o = map(raw, `levels[${i + 1}]`)
    const n = Number(o.n)
    if (!Number.isInteger(n) || n < 1) bad(`levels[${i + 1}].n: must be a positive whole number`)
    if (levels.some((l) => l.n === n)) bad(`levels[${i + 1}].n: duplicate level ${n}`)
    only(o, `levels[${n}]`, ["n", "name", "summary"])
    const l: CurLevel = { n, name: text(o.name, `levels[${n}].name`) }
    const summary = optional(o.summary, `levels[${n}].summary`)
    if (summary !== undefined) l.summary = summary
    levels.push(l)
  })

  const modules: CurModule[] = []
  const rawLists: { id: string; requires: unknown; see: unknown }[] = []
  items(top.modules, "modules", true).forEach((raw, i) => {
    const o = map(raw, `modules[${i + 1}]`)
    const id = idOf(o.id, `modules[${i + 1}].id`)
    if (modules.some((m) => m.id === id)) bad(`modules[${i + 1}].id: duplicate module id "${id}"`)
    const at = `modules[${id}]`
    only(o, at, ["id", "track", "level", "name", "requires", "see", "summary", "proof", "note", "status", "origin"])
    const name = text(o.name, `${at}.name`)
    const track = text(o.track, `${at}.track`)
    if (!tracks.some((t) => t.id === track)) bad(`${at}.track: unknown track "${track}" (tracks: ${tracks.map((t) => t.id).join(", ")})`)
    const level = typeof o.level === "number" || (typeof o.level === "string" && o.level.trim()) ? Number(o.level) : NaN
    if (!Number.isInteger(level) || level < 1) bad(`${at}.level: must be a positive whole number`)
    const status = (o.status === undefined ? "sketch" : String(o.status)) as CurStatus
    if (!CUR_STATUSES.includes(status)) bad(`${at}.status: "${status}" is not one of ${CUR_STATUSES.join(", ")}`)
    const m: CurModule = { id, track, level, name, requires: [], see: [], status }
    for (const k of ["summary", "proof", "note", "origin"] as const) {
      const v = optional(o[k], `${at}.${k}`)
      if (v !== undefined) m[k] = v
    }
    modules.push(m)
    rawLists.push({ id, requires: o.requires, see: o.see })
  })

  // references are read once every id is known, so a module may name one declared after it
  const known = new Set(modules.map((m) => m.id))
  const refs = (v: unknown, field: string): string[] => {
    if (v === undefined || v === null) return []
    if (!Array.isArray(v)) return bad(`${field}: must be a list of module ids`)
    return v.map((x) => {
      const id = text(x, field)
      return known.has(id) ? id : bad(`${field}: unknown module "${id}"`)
    })
  }
  for (const r of rawLists) {
    const m = modules.find((x) => x.id === r.id)!
    m.requires = refs(r.requires, `modules[${r.id}].requires`)
    m.see = refs(r.see, `modules[${r.id}].see`)
    if (m.requires.includes(m.id)) bad(`modules[${m.id}].requires: a module cannot require itself`)
    if (m.see.includes(m.id)) bad(`modules[${m.id}].see: a module cannot see itself`)
  }

  // a cycle in the prerequisites has no first module: say which ones chase each other
  const by = new Map(modules.map((m) => [m.id, m]))
  const done = new Set<string>()
  const walk = (id: string, stack: string[]): void => {
    if (done.has(id)) return
    const at = stack.indexOf(id)
    if (at >= 0) bad(`modules[${stack[at]}].requires: cycle ${[...stack.slice(at), id].join(" -> ")}`)
    for (const next of by.get(id)!.requires) walk(next, [...stack, id])
    done.add(id)
  }
  for (const m of modules) walk(m.id, [])

  const series: CurSeries[] = []
  items(top.series, "series", false).forEach((raw, i) => {
    const o = map(raw, `series[${i + 1}]`)
    const id = idOf(o.id, `series[${i + 1}].id`)
    if (series.some((s) => s.id === id)) bad(`series[${i + 1}].id: duplicate series id "${id}"`)
    // the series chips use "none" for no series selected
    if (id === "none") bad(`series[${i + 1}].id: "none" is reserved for the chip that selects no series`)
    only(o, `series[${id}]`, ["id", "name", "audience", "modules"])
    const s: CurSeries = { id, name: text(o.name, `series[${id}].name`), modules: [] }
    const audience = optional(o.audience, `series[${id}].audience`)
    if (audience !== undefined) s.audience = audience
    for (const x of items(o.modules, `series[${id}].modules`, true)) {
      const mid = text(x, `series[${id}].modules`)
      if (!known.has(mid)) bad(`series[${id}].modules: unknown module "${mid}"`)
      if (s.modules.includes(mid)) bad(`series[${id}].modules: "${mid}" is listed twice`)
      s.modules.push(mid)
    }
    series.push(s)
  })

  return { line, tracks, levels, modules, series }
}

/** What each module opens onto: the modules that require it, in source order. Computed, never written. */
export function opensOf(c: Curriculum): Record<string, string[]> {
  return Object.fromEntries(c.modules.map((m) => [m.id, c.modules.filter((x) => x.requires.includes(m.id)).map((x) => x.id)]))
}

// ── Words ─────────────────────────────────────────────────────────────────────────────────────

const WORDS = {
  fr: {
    map: "Carte des modules", level: "Niveau", all: "Tous", series: "Série", none: "Aucune", status: "Statut", close: "Fermer",
    requires: "S'appuie sur", opens: "Ouvre vers", see: "Voir aussi", proof: "Preuve", note: "Note de l'auteur", origin: "Origine", track: "Piste",
    before: "avant", after: "après", session: "séance", verdict: "Votre verdict", keep: "Garder", rework: "Retravailler", drop: "Retirer", removed: "retiré du tableau",
    yourNote: "Votre note", placeholder: "Pourquoi, quoi changer, ce qui manque…", seriesList: "Séries", noVerdict: "sans verdict",
    mine: "Vous avez un verdict ou une note sur ce module", levelWord: "Niveau", member: "séances", dropHint: "Cliquer à nouveau pour effacer",
    status_: { sketch: "esquisse", proposed: "proposé", agreed: "retenu", dropped: "abandonné" },
    statusPl: { sketch: "esquisses", proposed: "proposés", agreed: "retenus", dropped: "abandonnés" },
  },
  en: {
    map: "Module map", level: "Level", all: "All", series: "Series", none: "None", status: "Status", close: "Close",
    requires: "Builds on", opens: "Opens onto", see: "See also", proof: "Proof", note: "Author's note", origin: "Origin", track: "Track",
    before: "before", after: "after", session: "session", verdict: "Your verdict", keep: "Keep", rework: "Rework", drop: "Drop", removed: "removed from the board",
    yourNote: "Your note", placeholder: "Why, what to change, what is missing…", seriesList: "Series", noVerdict: "no verdict",
    mine: "You have a verdict or a note on this module", levelWord: "Level", member: "sessions", dropHint: "Click again to clear",
    status_: { sketch: "sketch", proposed: "proposed", agreed: "agreed", dropped: "dropped" },
    statusPl: { sketch: "sketches", proposed: "proposed", agreed: "agreed", dropped: "dropped" },
  },
} as const
type Words = (typeof WORDS)["fr"] | (typeof WORDS)["en"]

// ── HTML ──────────────────────────────────────────────────────────────────────────────────────

/** A summary is markdown: a line renders inline, several lines render as paragraphs and lists. */
const md = (s: string) => (s.includes("\n") ? render(s) : inline(s))

export type CurriculumContext = { fr: boolean; nk: (kind: string, id: string, content: unknown) => string }

export function curriculumHtml(c: Curriculum, ctx: CurriculumContext): string {
  const W: Words = ctx.fr ? WORDS.fr : WORDS.en
  const opens = opensOf(c)
  const mod = new Map(c.modules.map((m) => [m.id, m]))
  const track = new Map(c.tracks.map((t, i) => [t.id, { t, i }]))
  const colour = (id: string) => { const e = track.get(id)!; return e.t.color ?? `var(--cur-t${(e.i % CUR_PALETTE.light.length) + 1})` }
  const levelName = new Map(c.levels.map((l) => [l.n, l.name]))
  const seriesOf = (id: string) => c.series.flatMap((s) => (s.modules.includes(id) ? [{ s, n: s.modules.indexOf(id) + 1 }] : []))

  const data = {
    labels: {
      before: W.before, after: W.after, session: W.session, keep: W.keep, rework: W.rework, drop: W.drop, noVerdict: W.noVerdict, removed: W.removed, mine: W.mine, level: W.levelWord,
      status: W.status_,
    },
    tracks: c.tracks.map((t) => ({ id: t.id, name: t.name })),
    levels: c.levels.map((l) => ({ n: l.n, name: l.name })),
    modules: c.modules.map((m) => ({ id: m.id, name: m.name, level: m.level, track: m.track, status: m.status, requires: m.requires, opens: opens[m.id], series: seriesOf(m.id).map((x) => ({ id: x.s.id, n: x.n })) })),
    series: c.series.map((s) => ({ id: s.id, name: s.name, modules: s.modules })),
  }

  const chip = (v: string, label: string, on: boolean, title?: string) => `<button type="button" class="cur-chip${on ? " on" : ""}" data-v="${escapeHtml(v)}" aria-pressed="${on}"${title ? ` title="${escapeHtml(title)}"` : ""}>${escapeHtml(label)}</button>`
  const facet = (f: string, label: string, chips: string) => `<div class="cur-facet" data-f="${f}" role="group" aria-label="${escapeHtml(label)}"><b>${escapeHtml(label)}</b>${chips}</div>`
  const levelsPresent = [...new Set(c.modules.map((m) => m.level))].sort((a, b) => a - b)
  const statusesPresent = CUR_STATUSES.filter((s) => c.modules.some((m) => m.status === s))
  const filters = [
    facet("level", W.level, chip("all", W.all, true) + levelsPresent.map((n) => chip(String(n), String(n), false, levelName.get(n))).join("")),
    c.series.length ? facet("series", W.series, chip("none", W.none, true) + c.series.map((s) => chip(s.id, s.name, false, s.audience)).join("")) : "",
    statusesPresent.length > 1 ? facet("status", W.status, chip("all", W.all, true) + statusesPresent.map((s) => chip(s, W.statusPl[s], false)).join("")) : "",
  ].join("")

  const legend = c.levels.length
    ? `<dl class="cur-levels" aria-label="${escapeHtml(W.level)}">${c.levels.map((l) => `<div><dt><span class="cur-lv">N${l.n}</span> ${escapeHtml(l.name)}</dt>${l.summary ? `<dd>${inline(l.summary)}</dd>` : ""}</div>`).join("")}</dl>`
    : ""

  const card = (m: CurModule) => {
    const badge = m.status === "sketch" ? "" : `<span class="cur-badge">${escapeHtml(W.status_[m.status])}</span>`
    return `<button type="button" class="cur-card" data-cm="${m.id}" data-level="${m.level}" data-status="${m.status}" aria-pressed="false"${ctx.nk("module", m.id, m)}><span class="cur-top"><span class="cur-id">${escapeHtml(m.id)}</span> ${badge ? badge + " " : ""}<span class="cur-dot" hidden></span> <span class="cur-lv" title="${escapeHtml(`${W.levelWord} ${m.level}${levelName.has(m.level) ? ` : ${levelName.get(m.level)}` : ""}`)}">N${m.level}</span></span> <span class="cur-name">${escapeHtml(m.name)}</span> <span class="cur-rel"></span></button>`
  }

  const cols = c.tracks.map((t) => `<section class="cur-col" data-track="${t.id}" style="--tc:${colour(t.id)}"><h3 class="cur-th"><span class="cur-tid">${escapeHtml(t.id)}</span><span>${escapeHtml(t.name)}</span></h3><div class="cur-list">${c.modules.filter((m) => m.track === t.id).map(card).join("")}</div></section>`).join("")

  const goto = (id: string) => `<li><button type="button" class="cur-goto" data-goto="${id}"><span class="cur-id" style="--tc:${colour(mod.get(id)!.track)}">${escapeHtml(id)}</span> ${escapeHtml(mod.get(id)!.name)}</button></li>`
  const rel = (label: string, ids: string[]) => (ids.length ? `<div class="cur-relblock"><h4>${escapeHtml(label)}</h4><ul>${ids.map(goto).join("")}</ul></div>` : "")
  // `see` shows both ways: what this module points at, and what points at it
  const seeBack = (id: string) => c.modules.filter((x) => x.see.includes(id)).map((x) => x.id)
  const docs = c.modules.map((m) => {
    const sess = seriesOf(m.id)
    const see = [...new Set([...m.see, ...seeBack(m.id)])]
    return `<div class="cur-doc" data-for="${m.id}" hidden>`
      + (m.summary ? `<div class="cur-sum">${md(m.summary)}</div>` : "")
      + (m.proof ? `<div class="cur-proof"><h4>${escapeHtml(W.proof)}</h4><div>${md(m.proof)}</div></div>` : "")
      + rel(W.requires, m.requires) + rel(W.opens, opens[m.id]!) + rel(W.see, see)
      + (sess.length ? `<div class="cur-relblock"><h4>${escapeHtml(W.seriesList)}</h4><ul class="cur-sess">${sess.map((x) => `<li>${escapeHtml(x.s.name)} · ${escapeHtml(W.session)} ${x.n}</li>`).join("")}</ul></div>` : "")
      + (m.note ? `<aside class="cur-margin"><h4>${escapeHtml(W.note)}</h4><div>${md(m.note)}</div></aside>` : "")
      + `<dl class="cur-meta"><div><dt>${escapeHtml(W.track)}</dt><dd>${escapeHtml(c.tracks.find((t) => t.id === m.track)!.name)}</dd></div>${m.origin ? `<div><dt>${escapeHtml(W.origin)}</dt><dd>${escapeHtml(m.origin)}</dd></div>` : ""}</dl>`
      + `</div>`
  }).join("")

  const seriesCols = c.series.length
    ? `<div class="cur-series"><h3>${escapeHtml(W.seriesList)}</h3><div class="cur-series-grid">${c.series.map((s) => `<section class="cur-series-col">${s.audience ? `<p class="cur-eyebrow">${escapeHtml(s.audience)}</p>` : ""}<h4>${escapeHtml(s.name)}</h4><ol>${s.modules.map((id) => `<li><button type="button" class="cur-goto" data-goto="${id}"><span class="cur-id" style="--tc:${colour(mod.get(id)!.track)}">${escapeHtml(id)}</span> ${escapeHtml(mod.get(id)!.name)}</button></li>`).join("")}</ol></section>`).join("")}</div></div>`
    : ""

  const verdicts = (["keep", "rework", "drop"] as const).map((k) => `<button type="button" class="btn cur-v" data-verdict="${k}" aria-pressed="false">${escapeHtml(W[k])}</button>`).join("")
  const drawer = `<aside class="cur-drawer" role="region" aria-label="${escapeHtml(W.map)}" aria-hidden="true" tabindex="-1"><div class="cur-dhead"><h3 class="cur-title"></h3><button type="button" class="btn cur-close">${escapeHtml(W.close)}</button></div><div class="cur-chips"></div><div class="cur-body"></div><div class="cur-mine"><h4>${escapeHtml(W.verdict)}</h4><div class="cur-verdicts" role="group" aria-label="${escapeHtml(W.verdict)}">${verdicts}</div><p class="cur-hint">${escapeHtml(W.dropHint)}</p><label class="cur-notelabel"><span>${escapeHtml(W.yourNote)}</span><textarea class="cur-note" rows="3" placeholder="${escapeHtml(W.placeholder)}"></textarea></label></div></aside>`

  return `<div class="cur" data-cur="${escapeHtml(JSON.stringify(data))}">${legend}<div class="cur-filters">${filters}</div><div class="cur-map" role="group" aria-label="${escapeHtml(W.map)}">${cols}</div>${seriesCols}<div class="cur-docs" hidden>${docs}</div>${drawer}</div>`
}

// ── The runtime seams ─────────────────────────────────────────────────────────────────────────

/**
 * BoardRuntime.js keeps the board's state, its saving and its comment pins in one closure, and a block that
 * stores a reader's verdicts and takes pins needs a hand in each. The file stays as it is, so that a board with no
 * curriculum is unchanged byte for byte; a board with one gets a copy of it with these four additions:
 * the state and `save` handed to `window.NB.board`, module cards pickable, anchored by their id, and found again by it.
 */
export const CUR_SEAMS: { find: string; put: string }[] = [
  {
    find: "  var P = window.NB.pins.create({",
    put: "  window.NB.board = { st: st, save: save, flat: flat };\n  var P = window.NB.pins.create({",
  },
  {
    find: 'var PIN_SEL = ".sticky:not(.add), .dec, " + PART_SEL',
    put: 'var PIN_SEL = ".sticky:not(.add), .dec, .cur-card, " + PART_SEL',
  },
  {
    find: 'else if (el.dataset.d) a.key = "d:" + el.dataset.d;',
    put: 'else if (el.dataset.d) a.key = "d:" + el.dataset.d;\n    else if (el.dataset.cm) a.key = "m:" + el.dataset.cm;',
  },
  {
    find: "if (t === \"d\") return $('.dec[data-d=\"' + k + '\"]');",
    put: "if (t === \"d\") return $('.dec[data-d=\"' + k + '\"]');\n      if (t === \"m\") return $('.cur-card[data-cm=\"' + k + '\"]');",
  },
]

/** The runtime with the curriculum's seams; a runtime that no longer holds one of them stops the build, naming it. */
export function curriculumRuntime(runtime: string): string {
  return CUR_SEAMS.reduce((out, s) => {
    if (out.split(s.find).length - 1 !== 1) throw new Error(`BoardRuntime.js has moved: board-curriculum needs this line exactly once and cannot find it: ${s.find}`)
    return out.replace(s.find, () => s.put)
  }, runtime)
}

// ── What the reader said, as the server writes it ─────────────────────────────────────────

type CurData = { modules: { id: string; name: string }[]; labels: Record<string, string> }
type CurRec = { v?: string; n?: string }

/**
 * The `### Modules` lines for a reader's saved verdicts, exactly as BoardCurriculum.js writes them: one line per module
 * touched, in source order, then one per verdict on a module the board no longer has, so nothing the reader said is lost when a
 * module is renamed or removed. Live.ts uses this to recover the answers from the server copy.
 */
export function curriculumAnswerLines(data: CurData, stored: unknown): string[] {
  const L = data.labels, out: string[] = []
  // stored state comes from a browser: anything but a plain object holds no verdicts, and an entry must be one too
  const cur: Record<string, CurRec> = stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, CurRec>) : {}
  const rec = (id: string): CurRec => { const r = cur[id]; return r && typeof r === "object" ? r : {} }
  const line = (id: string, name: string, r: CurRec) => {
    const n = r.n ? String(r.n).replace(/\s+$/, "") : ""
    if (!r.v && !n.trim()) return
    out.push(`- ${id} (${name}): ${(r.v ? L[r.v] + (n.trim() ? ": " + n : "") : L.noVerdict + ": " + n).replace(/\n/g, "\n  ")}`)
  }
  const known = new Set(data.modules.map((m) => m.id))
  for (const m of data.modules) line(m.id, m.name, rec(m.id))
  // an orphan id that is not an id (a heading, a line break) is never written into the export
  for (const id of Object.keys(cur)) if (!known.has(id) && ID.test(id)) line(id, L.removed ?? "removed", rec(id))
  return out
}

/** The data the page carries in its data-cur attribute, or null on a board without the block. */
export function curriculumDataOf(html: string): CurData | null {
  const m = html.match(/<div class="cur" data-cur="([^"]*)"/)
  if (!m) return null
  const raw = m[1]!.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
  try { return JSON.parse(raw) as CurData } catch { return null }
}
