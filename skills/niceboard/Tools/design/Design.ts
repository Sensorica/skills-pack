/**
 * design/Design.ts: the design template (`template: design`, the user 2026-11-29 19:27), the board a design is worked
 * out on with the user, and the board of the V's prototype stage (shown as « Design » on the lifecycle bar).
 *
 * It is the default board (Board.ts) with three rules on top, applied to the parsed board before it is drawn:
 *
 * - five required sections, in order, recognised by the opening words of their `##` heading, in French or English
 *   (the `SECTIONS` table below): Today, The design, The slices, What awaits you, Already settled;
 *   every other section is free and sits anywhere;
 * - every card carries its stable number, `n:`, never two cards under one, and never an open card under a number
 *   the settled section lists by hand;
 * - the settled section is derived: the board's answers (`<page>.answers-log.md`, each Send with its time, else
 *   `<page>.answers.md`) settle the cards they answer with a pick; a settled card leaves the open set and is listed
 *   under the hand-written entries, with the reader's words, the local time and its number.
 *
 * Only the two answers files are read; never a replies file, never the drawer secret.
 */
import { existsSync, readFileSync, statSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import type { Board, Decision, Segment, Zone } from "../Board.ts"
import { inline } from "../render/RenderMarkdown.ts"
import { frontmatterOf } from "../shared/lifecycle.ts"

export class DesignError extends Error {}

export const isDesignSource = (text: string): boolean => /^template:\s*"?design"?\s*$/m.test(/^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "")

export type Role = "today" | "design" | "slices" | "waiting" | "settled"
/** The required sections in order, with the opening words that name each, French first. */
export const SECTIONS: { role: Role; fr: string; en: string }[] = [
  { role: "today", fr: "Aujourd’hui", en: "Today" },
  { role: "design", fr: "Le design", en: "The design" },
  { role: "slices", fr: "Les tranches", en: "The slices" },
  { role: "waiting", fr: "Ce qui t’attend", en: "What awaits you" },
  { role: "settled", fr: "Déjà tranché", en: "Already settled" },
]

const norm = (s: string) => s.normalize("NFC").replace(/[*_`]/g, "").replace(/[’‘]/g, "'").trim().toLowerCase()

/** Which required section a `##` heading opens: its opening words, then the end or anything but a letter or digit. */
export function sectionRole(title: string): Role | null {
  const t = norm(title)
  for (const s of SECTIONS) for (const w of [s.fr, s.en].map(norm)) if (t.startsWith(w) && !/^[\p{L}\p{N}]/u.test(t.slice(w.length))) return s.role
  return null
}

/** One answered card as the export names it: its question (the number the export put before it dropped, since the source's `n:` is the number) and the user's words. */
export type Answer = { q: string; pick: string; note?: string; at?: string }

/** One Send's text (the export `brainstormAnswers` writes): its card lines, outside every `###` part. */
export function parseAnswers(text: string, at?: string): Answer[] {
  const out: Answer[] = []
  // "reply": a `### My reply to` part, which the card lines follow and end; "other": any later part, never cards
  let part: "" | "reply" | "other" = ""
  let last: Answer | null = null
  let inNote = false
  for (const line of text.split("\n")) {
    if (/^###\s/.test(line)) { part = /^### My reply to /.test(line) ? "reply" : "other"; last = null; continue }
    if (/^##\s/.test(line)) { part = ""; last = null; continue }
    const m = /^- \*\*(.+?)\*\* (.*)$/.exec(line)
    if (m && part !== "other") {
      part = ""
      // the export writes the number the reader saw before the question (twice on a card with an old-style numbered title): dropped
      const q = m[1]!.trim().replace(/^(\d+\.\s+)+/, "")
      last = { q, pick: m[2]!.trim(), ...(at ? { at } : {}) }
      out.push(last)
      inNote = false
      continue
    }
    if (part) continue
    const note = /^ {2}- Note \(refines or overrides the pick\):\s?(.*)$/.exec(line)
    if (note && last) { last.note = note[1]!.trim(); inNote = true; continue }
    if (inNote && last && /^ {4}\S/.test(line)) { last.note = `${last.note}\n${line.trim()}`.trim(); continue }
    if (!/^ {2}/.test(line)) { last = null; inNote = false }
  }
  return out
}

/** Every answer the board received, oldest first: the log's Sends with their time, else the answers file at its mtime. */
export function readAnswers(page: string): Answer[] {
  const stem = basename(page).replace(/\.(plain\.)?html$|\.md$/, "")
  const log = join(dirname(page), `${stem}.answers-log.md`), last = join(dirname(page), `${stem}.answers.md`)
  if (existsSync(log)) {
    const parts = readFileSync(log, "utf8").split(/^<!-- sent (\S+) -->$/m)
    const out: Answer[] = []
    for (let i = 1; i < parts.length; i += 2) out.push(...parseAnswers(parts[i + 1] ?? "", parts[i]))
    return out
  }
  if (existsSync(last)) return parseAnswers(readFileSync(last, "utf8"), statSync(last).mtime.toISOString())
  return []
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }
/** Text as the page shows it: tags stripped, entities decoded, white space folded (the reader's `flat`). */
const plain = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => e[0] === "#" ? String.fromCodePoint(e[1]!.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e.toLowerCase()] ?? m)
const key = (q: string) => q.normalize("NFC").replace(/\u200B/g, "").replace(/\s+/g, " ").replace(/^(\d+\.\s+)+/, "").trim()
/** The question a card's answers name: the plain text of its heading (inline(q)), or `q` as written when a `title` takes the heading (data-q), as BoardRuntime's decQ and Live.ts cards() read it. */
const cardKey = (d: Decision) => key(d.title ? d.q : plain(inline(d.q)))

/** A time in the user's local time, America/Toronto, in the board's language. */
export function localTime(iso: string, lang: "fr" | "en"): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat(lang === "fr" ? "fr-CA" : "en-GB", { timeZone: "America/Toronto", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]))
  return lang === "fr" ? `le ${parts.day} ${parts.month} à ${parts.hour}:${parts.minute}` : `${parts.day} ${parts.month} at ${parts.hour}:${parts.minute}`
}

/** The numbers the hand-written entries of the settled section name: `- **N. …**` or `- **N.**`. */
const handNumbers = (z: Zone): Set<number> =>
  new Set(z.segments.flatMap((s) => (s.kind === "markdown" ? [...s.text.matchAll(/^\s*[-*] \*\*(\d+)\./gm)].map((m) => Number(m[1])) : [])))

/** The parsed board, checked and with the settled section derived, ready for the default board's drawing. */
export function designBoard(b: Board, opts: { out: string; answers?: Answer[] }): Board {
  const fr = (b.lang ?? "").startsWith("fr")
  const lang = fr ? "fr" : "en"
  const name = (r: Role) => `« ${SECTIONS.find((s) => s.role === r)![lang]} »`
  // the five sections, once each and in order
  const at = new Map<Role, number>()
  b.zones.forEach((z, i) => {
    const r = sectionRole(z.title)
    if (!r) return
    if (at.has(r)) throw new DesignError(`design: the section ${name(r)} is given twice (« ${b.zones[at.get(r)!]!.title} » and « ${z.title} »)`)
    at.set(r, i)
  })
  for (const s of SECTIONS) if (!at.has(s.role)) throw new DesignError(`design: the required section ${name(s.role)} is missing; a design board has five, in this order: ${SECTIONS.map((x) => `« ${x[lang]} »`).join(", ")}`)
  for (let k = 1; k < SECTIONS.length; k++) {
    const a = SECTIONS[k - 1]!.role, c = SECTIONS[k]!.role
    if (at.get(c)! < at.get(a)!) throw new DesignError(`design: the section ${name(a)} must come before ${name(c)}; the order is ${SECTIONS.map((x) => `« ${x[lang]} »`).join(", ")}`)
  }
  // the lifecycle: a design board is the board of the prototype stage
  const fm = { ...(b.frontmatter ?? {}) }
  const stage = fm.lifecycle?.trim().toLowerCase()
  if (stage && stage !== "prototype") throw new DesignError(`design: a design board is the board of the prototype stage (shown as Design): lifecycle: prototype, or no lifecycle key (got ${stage})`)
  fm.lifecycle = "prototype"
  // the cards: every one numbered
  const cards = [...b.intro, ...b.zones.flatMap((z) => z.segments)].flatMap((s) => (s.kind === "decisions" ? s.items : []))
  const bare = cards.find((d) => d.n === undefined)
  if (bare) throw new DesignError(`design: card « ${bare.q} » has no n:: on a design board every card carries its stable number, fixed when the card is created`)
  // which cards the answers settle: a pick, the last answer to a question winning
  const answered = new Map<string, Answer>()
  for (const a of opts.answers ?? readAnswers(opts.out)) if (a.pick && a.pick !== "(no pick)") answered.set(key(a.q), a)
  else answered.delete(key(a.q))
  const settledZone = b.zones[at.get("settled")!]!
  const hand = handNumbers(settledZone)
  const settled: { d: Decision; a: Answer }[] = []
  for (const d of cards) {
    const a = answered.get(cardKey(d))
    if (a) settled.push({ d, a })
    else if (hand.has(d.n!)) throw new DesignError(`design: card ${d.n} (« ${d.q} ») takes a number ${name("settled")} already lists; a number is never reused: give it ${Math.max(...cards.map((c) => c.n!), ...hand) + 1}`)
  }
  const gone = new Set(settled.map((s) => s.d))
  const open = (segs: Segment[]): Segment[] => segs.flatMap((s): Segment[] => {
    if (s.kind !== "decisions") return [s]
    const items = s.items.filter((d) => !gone.has(d))
    return items.length ? [{ ...s, items }] : []
  })
  const q = (t: string) => (fr ? `« ${t} »` : `"${t}"`)
  const lines = settled.filter((s) => !hand.has(s.d.n!)).sort((x, y) => x.d.n! - y.d.n!).map(({ d, a }) =>
    `- **${d.n}. ${d.q}** ${q(a.pick)}${a.at ? ` (${localTime(a.at, lang)})` : ""}${a.note ? `, ${fr ? "avec ta note" : "with your note"} ${q(a.note.replace(/\n/g, " "))}` : ""}`)
  const derived: Segment[] = lines.length ? [{ kind: "markdown", text: lines.join("\n\n") }] : []
  const zones = b.zones.map((z, i) => {
    const segs = open(z.segments)
    if (i !== at.get("settled")) return { ...z, segments: segs }
    const all = [...segs, ...derived]
    return { ...z, segments: all.length || z.lede ? all : [{ kind: "markdown", text: fr ? "Rien n’est encore tranché." : "Nothing is settled yet." } as Segment] }
  })
  // a design board is read and answered, never brainstormed on: the reading surface (demo#668)
  return { ...b, frontmatter: fm, intro: open(b.intro), zones, surface: "reading" }
}

/** The frontmatter a design source's lifecycle sync reads: its own, on the prototype stage. */
export const designFrontmatter = (text: string): Record<string, string> => ({ ...frontmatterOf(text), lifecycle: "prototype" })
