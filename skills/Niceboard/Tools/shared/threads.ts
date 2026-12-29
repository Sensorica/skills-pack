/**
 * shared/threads.ts: the answers a board's threads show, read from a `board-threads` block.
 *
 * Each item answers one entry of one thread: `on` names the thread's anchor (the template decides
 * what anchors exist, `r:P1` for a requirement, `q:Q1` for a question), `to` opens the words of the
 * entry it answers (an answer shows only under that entry, never under another), `text` is the
 * answer in markdown, and `revised` is an agreed wording the template may apply. The browser half
 * is threads.js.
 *
 * Two rules come from the PR board's defects (pm#40): an answer's id is derived from its words, so
 * reordering or inserting answers never hides the wrong one or brings back a cleared one; and an
 * answer on an anchor the board does not have fails the build, instead of building and never showing.
 */
import { createHash } from "node:crypto"
import { render } from "../render/RenderMarkdown.ts"

export type ThreadAnswer = { id: string; to: string; html: string; revised?: string }
export type ThreadAnswers = Record<string, ThreadAnswer[]>

export class ThreadsError extends Error {}

const FIELDS = ["on", "to", "text", "revised"]

function fail(line: number, why: string): never {
  throw new ThreadsError(`board-threads at line ${line}: ${why}`)
}

/** The answers of a parsed `board-threads` list, grouped by anchor, each anchor checked against `known`. */
export function parseThreadAnswers(data: unknown, line: number, known: Set<string>): ThreadAnswers {
  if (!Array.isArray(data) || !data.length) fail(line, "the block must be a non-empty YAML list")
  const out: ThreadAnswers = {}
  data.forEach((raw, i) => {
    const at = `item ${i + 1}`
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail(line, `${at} must be a mapping`)
    const o = raw as Record<string, unknown>
    const unknown = Object.keys(o).filter((k) => !FIELDS.includes(k))
    if (unknown.length) fail(line, `${at}: unknown field ${unknown.map((k) => `\`${k}\``).join(", ")} (fields: ${FIELDS.join(", ")})`)
    const text = (k: string) => (o[k] === undefined || o[k] === null ? "" : String(o[k]).trim())
    const on = text("on"), to = text("to"), body = text("text"), revised = text("revised")
    if (!on) fail(line, `${at}: on is required`)
    if (!known.has(on)) fail(line, `${at}: ${on} is not on this board`)
    if (!to) fail(line, `${at}: to is required`)
    if (!body) fail(line, `${at}: text is required`)
    const id = "a" + createHash("sha256").update(`${on}\n${to}\n${body}`).digest("hex").slice(0, 10)
    ;(out[on] ??= []).push({ id, to, html: render(body), ...(revised ? { revised } : {}) })
  })
  return out
}
