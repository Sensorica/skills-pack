/**
 * release/Derive.ts: derive the JSON of a release board (`template: release`) from GitHub.
 *
 *   bun Derive.ts <path/to/slug.release.yaml> [--out <slug.json>] [--check] [--force]
 *                 [--from <snapshot.json>] [--record <dir>] [--meetings <base-url>] [--now <iso>] [--json]
 *
 * Reads the release file (the team's notes: which repo and milestone, the plan, the rules and calls),
 * reads GitHub through `gh` (read-only: nothing is posted, labelled or closed), and writes the
 * `ReleaseBoard` JSON that `release/Release.ts` renders. Any project gets a release board this way,
 * with or without a design system; the parts a file does not name (a desktop wrapper, workstreams,
 * maintainers, a heavy-test workflow, a plan) are left off the board, never an error.
 *
 *   --out <file>      where the JSON goes; default `<slug>.json` beside the release file
 *   --check           parse the release file and stop (names the field a bad edit broke)
 *   --force           write even when nothing changed, and re-derive a release whose milestone is closed
 *   --from <file>     derive from a recorded snapshot instead of GitHub
 *   --record <dir>    also write what GitHub said as `<dir>/<slug>.snapshot.json` (a test fixture)
 *   --meetings <url>  a meetings page base the file does not name (repeatable); the file's own `meetings:` key is the way
 *   --now <iso>       the instant of the derivation, for a reproducible run; default now
 *   --json            print the outcome as JSON
 *
 * A board whose content did not change, its derivation instant aside (the notes stamp is content: it moves when the notes file is committed), is left as it is on disk, so
 * `git diff` says whether anything moved. A board whose milestone was already closed when it was last
 * written is final and skipped. Format.md, § The release template, paragraph "Deriving the JSON", is the reference.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { ConfigError, parseConfig } from './derive/config.ts'
import { content, derive } from './derive/derive.ts'
import { fetchSnapshot } from './derive/gh.ts'
import { notesEdit } from './derive/notes.ts'
import type { Snapshot } from './derive/snapshot.ts'
import type { ReleaseBoard } from './derive/types.ts'

const VALUED = new Set(['--out', '--from', '--record', '--meetings', '--now'])

export type Outcome = { slug: string; result: 'written' | 'unchanged' | 'final' | 'checked'; milestone?: 'open' | 'closed'; out?: string }

/** The release file's path from the root of the repository it sits in, which is what the board's footer names. */
function shownPath(file: string): string {
  const r = Bun.spawnSync(['git', '-C', dirname(file), 'rev-parse', '--show-toplevel'], { stdout: 'pipe', stderr: 'ignore' })
  const top = r.exitCode === 0 ? r.stdout.toString().trim() : ''
  return top ? relative(top, file) : basename(file)
}

export async function main(argv: string[]): Promise<Outcome> {
  const flag = (n: string) => argv.includes(n)
  const values = (n: string) => argv.flatMap((a, i) => (a === n && argv[i + 1] ? [argv[i + 1]!] : []))
  argv.forEach((a, i) => {
    if (VALUED.has(a) && (argv[i + 1] === undefined || argv[i + 1]!.startsWith('--'))) throw new ConfigError(`${a} needs a value`)
  })
  const files = argv.filter((a, i) => !a.startsWith('--') && !VALUED.has(argv[i - 1] ?? ''))
  if (files.length !== 1) throw new ConfigError('usage: bun Derive.ts <slug.release.yaml> [--out <slug.json>] [--check] [--force] [--from <snapshot.json>] [--record <dir>] [--meetings <url>] [--now <iso>] [--json]')
  const file = resolve(files[0]!)
  if (!existsSync(file)) throw new ConfigError(`${files[0]}: no such release file`)

  const config = parseConfig(readFileSync(file, 'utf8'), shownPath(file))
  for (const m of values('--meetings')) config.meetings.push(m.replace(/\/+$/, ''))
  if (flag('--check')) return { slug: config.slug, result: 'checked' }

  const out = resolve(values('--out')[0] ?? join(dirname(file), `${config.slug}.json`))
  const from = values('--from')[0]
  let before: ReleaseBoard | null = null
  if (existsSync(out)) {
    try {
      before = JSON.parse(readFileSync(out, 'utf8'))
    } catch (e) {
      throw new ConfigError(`${out}: exists and is not valid JSON (${(e as Error).message}); give --out a release board or a new path`)
    }
    if (!before || typeof before !== 'object' || typeof before.milestone !== 'object' || before.milestone === null) throw new ConfigError(`${out}: exists and is not a release board (no milestone); give --out a release board or a new path`)
  }
  if (before?.milestone.state === 'closed' && !flag('--force') && !from) return { slug: config.slug, result: 'final', milestone: 'closed', out }

  const nowArg = values('--now')[0]
  const now = nowArg ? new Date(nowArg) : new Date()
  if (Number.isNaN(now.getTime())) throw new ConfigError(`--now ${nowArg}: not an ISO date, such as 2026-11-16T15:00:00Z`)
  const snapshot: Snapshot = from ? JSON.parse(readFileSync(resolve(from), 'utf8')) : await fetchSnapshot(config)
  const record = values('--record')[0]
  if (record) {
    mkdirSync(resolve(record), { recursive: true })
    writeFileSync(join(resolve(record), `${config.slug}.snapshot.json`), JSON.stringify(snapshot, null, 2) + '\n')
  }
  const board = derive(snapshot, config, now, notesEdit(file, config.maintainers))
  const same = before !== null && content(before) === content(board)
  if (!same || flag('--force')) {
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, JSON.stringify(board, null, 2) + '\n')
  }
  return { slug: config.slug, result: same && !flag('--force') ? 'unchanged' : 'written', milestone: board.milestone.state === 'closed' ? 'closed' : 'open', out }
}

if (import.meta.main) {
  try {
    const argv = process.argv.slice(2)
    const o = await main(argv)
    if (argv.includes('--json')) console.log(JSON.stringify(o, null, 2))
    else console.log(o.result === 'checked' ? `${o.slug}: ok` : `${o.slug}: ${o.result} (milestone ${o.milestone}) ${o.out}`)
  } catch (e) {
    console.error((e as Error).message)
    process.exit(e instanceof ConfigError ? 2 : 1)
  }
}
