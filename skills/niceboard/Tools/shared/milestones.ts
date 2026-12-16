/**
 * shared/milestones.ts: the milestones a board's panel may pick from, so a milestone field is a deterministic list
 * and never free text. Every template panel with a milestone field uses it with its runtime twin
 * shared/milestone.js: the issues board and the implementation board built on it.
 *
 * The options are the repository's milestones as the build read them from GitHub (open first, then closed), plus
 * each title a `board-milestones` row renames to, marked as coming from that row. When GitHub was not read and no
 * cache holds them, `known` is false and the options are the titles the source names, marked as not read: the page
 * says so, and nothing is refused that the build could not check.
 */
export type MilestoneOption = { title: string; state: "open" | "closed" | "planned" | "unread"; from?: string }
export type MilestoneChoices = { known: boolean; options: MilestoneOption[] }

export function milestoneChoices(read: { title: string; state: string }[] | null, renames: { id: string; title?: string }[], named: (string | null | undefined)[]): MilestoneChoices {
  const options: MilestoneOption[] = []
  const has = (t: string) => options.some((o) => o.title === t)
  if (read) {
    for (const st of ["open", "closed"] as const) for (const m of read) if (m.state === st && !has(m.title)) options.push({ title: m.title, state: st })
  } else for (const t of named) if (t && !has(t)) options.push({ title: t, state: "unread" })
  for (const r of renames) if (r.title && !has(r.title)) options.push({ title: r.title, state: "planned", from: r.id })
  return { known: !!read, options }
}
