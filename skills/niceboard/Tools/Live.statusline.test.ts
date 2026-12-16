import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { statuslineOf } from "./Live.ts"

// The contract between the terminal status line and the Live drawer (#740): the script writes what the harness sent, the drawer reads it back.
const SCRIPT = join(realpathSync(import.meta.dir), "..", "..", "..", "..", "claude", "statusline-command.sh")

function render(payload: object, root: string, columns = "120", cwd?: string) {
  const r = Bun.spawnSync(["bash", SCRIPT], { stdin: new TextEncoder().encode(JSON.stringify(payload)), env: { ...process.env, AGENT_RUNTIME_ROOT: root, COLUMNS: columns }, cwd, stdout: "pipe", stderr: "pipe" })
  return r.stdout.toString()
}

describe("the status line keeps its figures for the drawer", () => {
  test("S1 a render writes the payload's context and limits, and the drawer reads the same", () => {
    const root = mkdtempSync(join(tmpdir(), "sl-root-")), dir = join(root, "runtime", "state", "statusline")
    const out = render({ session_id: "abc-123", model: { display_name: "Opus" }, context_window: { used_percentage: 42.5, context_window_size: 1000000, current_usage: { input_tokens: 10, cache_read_input_tokens: 400000, cache_creation_input_tokens: 25000 } }, rate_limits: { seven_day: { used_percentage: 71, resets_at: 1764633600 } } }, root)
    expect(out.length).toBeGreaterThan(0)
    const got = statuslineOf("abc-123", dir)!
    expect(got.context).toEqual({ used: 425010, window: 1000000, pct: 43 })
    expect(got.usage.weekly).toEqual({ pct: 71, resets: new Date(1764633600 * 1000).toISOString() })
    expect(got.usage.fiveHour).toBeUndefined()
    expect(readdirSync(dir)).toEqual(["abc-123.json"])
    rmSync(root, { recursive: true, force: true })
  }, 30000)

  test("S2 a payload without figures writes nulls, and an id that is not a plain name writes nothing", () => {
    const root = mkdtempSync(join(tmpdir(), "sl-root-")), dir = join(root, "runtime", "state", "statusline")
    render({ session_id: "bare-1", model: { display_name: "Opus" } }, root)
    expect(statuslineOf("bare-1", dir)!.usage.weekly).toBeUndefined()
    expect(statuslineOf("bare-1", dir)!.context).toBeUndefined()
    render({ session_id: "../escape", model: { display_name: "Opus" } }, root)
    expect(existsSync(join(root, "runtime", "state", "escape.json"))).toBe(false)
    expect(readdirSync(dir)).toEqual(["bare-1.json"])
    rmSync(root, { recursive: true, force: true })
  }, 30000)
})

// Two lines saved: MEMORY and the commit age / change counts are gone, and repo | branch rides the first line.
const plain = (out: string) => out.replace(/\x1b\[[0-9;]*m/g, "")
const git = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd })

const LONG_RUN = "SoushUI on Herdr, the niceboard of the whole week", LONG_REPO = "soushai-long-repo-name-x", LONG_BRANCH = "fix/statusline-two-lines-and-more"

function fixture(withRun: boolean, long = false) {
  const root = mkdtempSync(join(tmpdir(), "sl-root-")), repo = join(root, long ? LONG_REPO : "proj")
  mkdirSync(repo)
  git(repo, "init", "-q", "-b", long ? LONG_BRANCH : "main"); git(repo, "commit", "-q", "--allow-empty", "-m", "i")
  writeFileSync(join(repo, "dirty.txt"), "x")
  mkdirSync(join(root, "runtime", "state"), { recursive: true })
  if (withRun) writeFileSync(join(root, "runtime", "state", "work.json"), JSON.stringify({ sessions: { a: { sessionUUID: "sid-1", phase: "climbing", progress: "0/7", sessionName: withRun && long ? LONG_RUN : "The run" } } }))
  const payload = { session_id: "sid-1", model: { display_name: "Opus" }, workspace: { current_dir: repo }, rate_limits: { seven_day: { used_percentage: 24, resets_at: 1764633600 } } }
  return { root, repo, payload }
}

describe("the status line is two lines shorter", () => {
  for (const columns of ["120", "70", "54", "34"]) {
    test(`S3 (${columns} cols) with a run, repo and branch end the run line and no git or MEMORY line remains`, () => {
      const { root, repo, payload } = fixture(true)
      const lines = plain(render(payload, root, columns, repo)).split("\n")
      const run = lines.filter((l) => l.startsWith("⚙"))
      expect(run).toHaveLength(1)
      expect(run[0]).toMatch(/proj.*main$/)
      expect(lines.some((l) => l.startsWith("◈") || l.includes("MEMORY") || l.startsWith("◎"))).toBe(false)
      expect(lines.some((l) => /\bnow\b|\*\d|\+\d/.test(l) && l.startsWith("⚙"))).toBe(false)
      rmSync(root, { recursive: true, force: true })
    }, 30000)

    test(`S4 (${columns} cols) without a run, repo and branch keep a line of their own, with no age and no counts`, () => {
      const { root, repo, payload } = fixture(false)
      const lines = plain(render(payload, root, columns, repo)).split("\n")
      const gitLine = lines.filter((l) => l.startsWith("◈"))
      expect(gitLine).toHaveLength(1)
      expect(gitLine[0]).toMatch(/proj.*main/)
      expect(gitLine[0]).not.toMatch(/\bnow\b|\*\d|\+\d|✓/)
      expect(lines.some((l) => l.includes("MEMORY") || l.startsWith("⚙") || l.startsWith("◎"))).toBe(false)
      rmSync(root, { recursive: true, force: true })
    }, 30000)
  }

  // The first line (and the repo line) must never exceed the terminal width, in any mode.
  for (const columns of [120, 70, 54, 34]) {
    test(`S5 (${columns} cols) with a long run name, repo and branch, the run line is never wider than the terminal`, () => {
      const { root, repo, payload } = fixture(true, true)
      const lines = plain(render(payload, root, String(columns), repo)).split("\n")
      const run = lines.filter((l) => l.startsWith("⚙"))
      expect(run).toHaveLength(1)
      expect(run[0].length).toBeLessThanOrEqual(columns)
      expect(run[0]).toContain("climbing")
      expect(run[0]).toContain("0/7")
      rmSync(root, { recursive: true, force: true })
    }, 30000)

    test(`S6 (${columns} cols) with a long repo and branch and no run, the repo line is never wider than the terminal`, () => {
      const { root, repo, payload } = fixture(false, true)
      const lines = plain(render(payload, root, String(columns), repo)).split("\n")
      const gitLine = lines.filter((l) => l.startsWith("◈"))
      expect(gitLine).toHaveLength(1)
      expect(gitLine[0].length).toBeLessThanOrEqual(columns)
      rmSync(root, { recursive: true, force: true })
    }, 30000)
  }
})
