#!/usr/bin/env bun
/**
 * shared/reactions.ts: the drawer's reactions, as a protocol kept open.
 *
 * The set is data: `shared/reactions.json`, one entry per reaction (emoji, label, meaning in French and English, the
 * listening session's duty, whether a reply is owed). This module only reads it, on every call, so an edit there reaches
 * the drawer on the next page load with no code change. Its readers: Live.ts (the drawer's buttons, one per entry in the file's order, and meanings, the check
 * on what the page sends, the REACT tail line), the reply gate a session may run at the end of its turn (which reactions owe a reply, read from the
 * same file), and the two doc tables, in Format.md § Reactions: the protocol and in Workflows/Live.md beside the tail events, which
 * `bun shared/reactions.ts --docs` rewrites and shared/reactions.test.ts checks.
 *
 * NB_REACTIONS_FILE names another file, for tests.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

export type Reaction = {
  /** what the reader clicks */
  emoji: string
  /** the word shown beside it and printed on the tail line */
  label: string
  /** what it says, for the reader: shown on hover and focus, and in the accessible label */
  meaning: { fr: string; en: string }
  /** what the listening session must do when it reads the REACT line */
  duty: string
  /** a reply or an action is owed: BoardReplyGate holds the turn until there is one */
  owed: boolean
}

export const REACTIONS_FILE = join(import.meta.dir, "reactions.json")

/** The set, read from the file now; an entry missing an emoji or a label is left out rather than breaking the drawer.
 * A file that cannot be read, does not parse or is not a list gives no reactions, as BoardReplyGate's `owedEmojis` falls
 * back: the drawer is built while a board is served, and a typo in the file must not take the drawer down with it. */
export function reactions(file = process.env.NB_REACTIONS_FILE || REACTIONS_FILE): Reaction[] {
  try { return readReactions(file) } catch (e) {
    console.error(`reactions: ${(e as Error).message}; the drawer shows no reactions until the file is fixed`)
    return []
  }
}

/** The set, read strictly: throws on a file that cannot be read, does not parse or is not a list (the docs rewrite uses it). */
export function readReactions(file = process.env.NB_REACTIONS_FILE || REACTIONS_FILE): Reaction[] {
  const raw = JSON.parse(readFileSync(file, "utf8"))
  if (!Array.isArray(raw)) throw new Error(`${file}: the reactions are a JSON list`)
  return raw
    .filter((r) => r && typeof r.emoji === "string" && r.emoji && typeof r.label === "string" && r.label)
    .map((r) => ({
      emoji: r.emoji,
      label: r.label,
      meaning: { fr: String(r.meaning?.fr ?? ""), en: String(r.meaning?.en ?? "") },
      duty: String(r.duty ?? ""),
      owed: r.owed === true,
    }))
}

/** The reaction for an emoji, or undefined when it is not one of the set. */
export function reactionOf(emoji: unknown, set = reactions()): Reaction | undefined {
  return set.find((r) => r.emoji === emoji)
}

/** A message's opening words for the tail and the reply gate: its first line with text, markdown markers and quotes dropped, at most 60 characters. */
export function excerptOf(text: unknown): string {
  const first = String(text ?? "").split("\n").map((l) => l.replace(/^\s*(?:>\s?)+/, "").replace(/^\s*[-*]\s+/, "").replace(/[*`_]/g, "").trim()).find(Boolean) ?? ""
  const one = first.replace(/\s+/g, " ").replace(/"/g, "'")
  return one.length > 60 ? one.slice(0, 59).replace(/\s+\S*$/, "") + "…" : one
}

/** The protocol as a markdown table, the form both doc blocks carry. */
export function protocolTable(set = reactions()): string {
  return [
    "| Reaction | Label | Meaning | What the listening session does | Reply owed |",
    "|---|---|---|---|---|",
    ...set.map((r) => `| ${r.emoji} | ${r.label} | ${r.meaning.en} (« ${r.meaning.fr} ») | ${r.duty} | ${r.owed ? "yes" : "no"} |`),
  ].join("\n")
}

const START = "<!-- reactions:start (generated from Tools/shared/reactions.json by `bun Tools/shared/reactions.ts --docs`) -->"
const END = "<!-- reactions:end -->"
export const DOCS = [join(import.meta.dir, "..", "..", "Format.md"), join(import.meta.dir, "..", "..", "Workflows", "Live.md")]

/** A doc with its generated block replaced by the current table; null when it has no block. */
export function withTable(doc: string, set = reactions()): string | null {
  const a = doc.indexOf(START), b = doc.indexOf(END)
  if (a < 0 || b < a) return null
  return doc.slice(0, a + START.length) + "\n" + protocolTable(set) + "\n" + doc.slice(b)
}
export const DOC_MARKERS = { START, END }

if (import.meta.main) {
  if (process.argv[2] !== "--docs") { console.log("usage: bun shared/reactions.ts --docs   rewrite the reactions table in Format.md and Workflows/Live.md"); process.exit(1) }
  for (const f of DOCS) {
    const now = readFileSync(f, "utf8"), next = withTable(now, readReactions())
    if (next === null) { console.error(`${f}: no reactions block`); process.exit(1) }
    if (next !== now) { writeFileSync(f, next); console.log(`rewrote ${f}`) } else console.log(`${f} already current`)
  }
}
