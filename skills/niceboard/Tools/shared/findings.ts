/**
 * shared/findings.ts: a `board-findings` item, read the same way on every board that carries findings.
 *
 * the agent's findings on code: the PR board's under their lines in the diff (pr/PR.ts), the CodeExplain board's under
 * their lines in the CodeMap (codeexplain/parse.ts). One item is a mapping of `severity` (critical, high, medium, low,
 * nit), `file`, `line`, `side` (new by default, or old), `status` (verified by default, or plausible), `title`, `body`
 * (markdown) and an optional `revised` (what changed after the reader's reply), plus an optional `id` (f<n> by default).
 * Where a finding lands is each board's own check: a changed file's side on the PR board, the file at the sha on the
 * CodeExplain board. The card, its row in a list and its line in the export are shared/findings.js.
 */

export const SEVERITIES = ["critical", "high", "medium", "low", "nit"] as const
export type Severity = (typeof SEVERITIES)[number]
export type Finding = { id: string; severity: Severity; file: string; line: number; side: "new" | "old"; status: "verified" | "plausible"; title: string; body: string; revised?: string }
/** Every field a finding may carry. */
export const FINDING_FIELDS = ["id", "severity", "file", "line", "side", "status", "title", "body", "revised"] as const

const str = (v: unknown, field: string, fail: (why: string) => never): string => {
  if (typeof v === "string" && v.trim()) return v.trim()
  if (typeof v === "number") return String(v)
  fail(`"${field}" must be a non-empty string`)
}
function oneOf<T extends string>(v: unknown, allowed: readonly T[], field: string, fail: (why: string) => never, dflt?: T): T {
  if (v === undefined && dflt) return dflt
  if (typeof v === "string" && (allowed as readonly string[]).includes(v)) return v as T
  fail(`"${field}" must be one of ${allowed.join(", ")}`)
}

/**
 * Item `k` (0-based) of a `board-findings` list; `n` is how many came before it, for the default id. `fail` throws
 * with the board's own prefix (the block and its line), so every board words a bad finding alike.
 */
export function parseFinding(raw: unknown, k: number, n: number, fail: (why: string) => never): Finding {
  const o = (raw ?? {}) as Record<string, unknown>
  const line = Number(o.line)
  if (!Number.isInteger(line) || line < 1) fail(`item ${k + 1}: "line" must be a positive integer`)
  return {
    id: o.id ? str(o.id, "id", fail) : `f${n + 1}`,
    severity: oneOf(o.severity, SEVERITIES, `item ${k + 1}.severity`, fail),
    file: str(o.file, `item ${k + 1}.file`, fail),
    line,
    side: oneOf(o.side, ["new", "old"] as const, `item ${k + 1}.side`, fail, "new"),
    status: oneOf(o.status, ["verified", "plausible"] as const, `item ${k + 1}.status`, fail, "verified"),
    title: str(o.title, `item ${k + 1}.title`, fail),
    body: o.body === undefined ? "" : str(o.body, `item ${k + 1}.body`, fail),
    ...(o.revised ? { revised: str(o.revised, `item ${k + 1}.revised`, fail) } : {}),
  }
}
