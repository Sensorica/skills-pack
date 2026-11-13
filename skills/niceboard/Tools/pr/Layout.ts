#!/usr/bin/env bun
/**
 * pr/Layout.ts: move a flat forge folder into one folder per PR.
 *
 *   bun pr/Layout.ts migrate <forge dir> [--dry-run] [--no-rebuild]
 *
 * A flat folder holds every PR's files side by side (pr320.md, pr320.html, pr320.pr.json, pr320.code/,
 * pr320.hl/, pr320.answers.md, pr320-review-body.md ...). Each PR's files move to `<forge>/pr<N>/` under
 * the same names, so every path a board holds stays valid. Every other board (a queue, a triage page)
 * moves with its own files to `<forge>/queues/`. A `pr<N>.code` that git knows as a worktree moves with
 * `git worktree move`, never a plain mv, so git keeps tracking it. Then each PR board is rebuilt, so its
 * stack links point at the new folders. Running it twice moves nothing the second time.
 */
import { existsSync, mkdirSync, readdirSync, realpathSync, renameSync, statSync } from "node:fs"
import { join, resolve } from "node:path"

const real = (p: string) => { try { return realpathSync(p) } catch { return resolve(p) } }

export type Move = { from: string; to: string; worktree: boolean }

/** The PR a top-level entry belongs to: `pr320.md`, `pr320.code`, `pr320-review-body.md`; null for anything else. */
export function prOf(name: string): number | null {
  // the review body is the one dashed name a PR writes; a board named pr320-321-stack is about several PRs
  const m = name.match(/^pr(\d+)(?:\.|-review-body\.|$)/)
  return m ? Number(m[1]) : null
}

/** The moves that turn dir into one folder per PR plus queues/, computed without touching anything. */
export function plan(dir: string, worktrees: Set<string>): Move[] {
  const entries = readdirSync(dir).filter((e) => !e.startsWith("."))
  const moves: Move[] = []
  // a non-PR board, by its page: it takes every file sharing its stem with it (x.md, x.html, x.files/, x.answers.md ...)
  const others = entries.filter((e) => prOf(e) === null && e.endsWith(".html") && !e.endsWith(".plain.html") && statSync(join(dir, e)).isFile()).map((e) => e.slice(0, -5))
  for (const e of entries) {
    const p = join(dir, e)
    const n = prOf(e)
    if (n !== null) {
      if (e === `pr${n}` && statSync(p).isDirectory()) continue
      moves.push({ from: p, to: join(dir, `pr${n}`, e), worktree: worktrees.has(real(p)) })
      continue
    }
    const owner = others.filter((s) => e === s || e.startsWith(`${s}.`)).sort((a, b) => b.length - a.length)[0]
    if (owner) moves.push({ from: p, to: join(dir, "queues", e), worktree: worktrees.has(real(p)) })
  }
  return moves
}

/** The worktrees git knows in the repository that holds dir, as absolute paths. */
function worktreesOf(dir: string): Set<string> {
  const r = Bun.spawnSync(["git", "worktree", "list", "--porcelain"], { cwd: dir })
  if (r.exitCode !== 0) return new Set()
  return new Set(r.stdout.toString().split("\n").filter((l) => l.startsWith("worktree ")).map((l) => real(l.slice(9))))
}

export function apply(dir: string, moves: Move[]): void {
  for (const m of moves) {
    mkdirSync(join(m.to, ".."), { recursive: true })
    if (existsSync(m.to)) throw new Error(`${m.to} already exists; nothing after it was moved`)
    if (m.worktree) {
      const r = Bun.spawnSync(["git", "worktree", "move", m.from, m.to], { cwd: dir })
      if (r.exitCode !== 0) throw new Error(`git worktree move ${m.from}: ${r.stderr.toString().trim()}`)
    } else renameSync(m.from, m.to)
  }
}

if (import.meta.main) {
  const [cmd, d, ...rest] = process.argv.slice(2)
  if (cmd !== "migrate" || !d) { console.error("usage: bun pr/Layout.ts migrate <forge dir> [--dry-run] [--no-rebuild]"); process.exit(2) }
  const dir = resolve(d)
  const moves = plan(dir, worktreesOf(dir))
  for (const m of moves) console.log(`${m.worktree ? "worktree " : ""}${m.from.slice(dir.length + 1)} → ${m.to.slice(dir.length + 1)}`)
  if (rest.includes("--dry-run")) { console.log(`${moves.length} moves planned, none made`); process.exit(0) }
  apply(dir, moves)
  console.log(`${moves.length} moved`)
  if (rest.includes("--no-rebuild")) process.exit(0)
  const board = join(import.meta.dir, "..", "Board.ts")
  for (const n of [...new Set(moves.map((m) => prOf(m.to.split("/").at(-1)!)).filter((x): x is number => x !== null))].sort((a, b) => a - b)) {
    const src = join(dir, `pr${n}`, `pr${n}.md`)
    if (!existsSync(src)) continue
    const r = Bun.spawnSync(["bun", board, src, "--out", join(dir, `pr${n}`, `pr${n}.html`)], { cwd: dir })
    console.log(r.exitCode === 0 ? `rebuilt pr${n}/pr${n}.html` : `rebuild of pr${n} failed: ${r.stderr.toString().trim().split("\n").at(-1)}`)
  }
}
