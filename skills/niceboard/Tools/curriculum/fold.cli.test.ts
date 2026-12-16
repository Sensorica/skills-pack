import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { chmodSync, lstatSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

// The command that folds a board's sent answers into its source: what a session runs on a Send.
const TOOL = join(import.meta.dir, "fold.ts")
const SRC = "# T\n\n```board-curriculum\nmodules:\n  - id: A1\n    name: a\n    status: sketch\n  - id: A2\n    name: b\n```\n"
const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), "fold-cli-"))
  const src = join(dir, "board.md"), ans = join(dir, "answers.md")
  writeFileSync(src, SRC)
  return { dir, src, ans }
}
const run = (args: string[], opts: { cwd: string; input?: string; env?: Record<string, string> }) =>
  spawnSync("bun", [TOOL, ...args], { cwd: opts.cwd, input: opts.input, encoding: "utf8", env: { ...process.env, ...opts.env } })

describe("fold.ts as a command", () => {
  test("it folds answers from a file into the source, says what it did, and exits 0", () => {
    const { dir, src, ans } = setup()
    writeFileSync(ans, "### Modules\n- A1 (a): Garder: oui\n")
    const r = run([src, "--answers", ans, "--author", "Ada", "--date", "2026-11-14"], { cwd: dir })
    expect(r.status).toBe(0)
    expect(r.stdout).toContain("folded A1")
    expect(readFileSync(src, "utf8")).toContain("    status: agreed\n")
    expect(readFileSync(src, "utf8")).toContain('note: "Ada : oui"')
  })
  test("answers can come on stdin, as a Send is piped", () => {
    const { dir, src } = setup()
    const r = run([src, "--author", "Ada", "--date", "2026-11-14"], { cwd: dir, input: "### Modules\n- A2 (b): Retirer\n" })
    expect(r.status).toBe(0)
    expect(readFileSync(src, "utf8")).toContain("    status: dropped\n")
  })
  test("--dry-run writes nothing and shows the change", () => {
    const { dir, src, ans } = setup()
    writeFileSync(ans, "### Modules\n- A1 (a): Garder\n")
    const r = run([src, "--answers", ans, "--author", "Ada", "--dry-run"], { cwd: dir })
    expect(r.status).toBe(0)
    expect(readFileSync(src, "utf8")).toBe(SRC)
    expect(r.stdout).toContain("+    status: agreed")
  })
  test("a missing or rejected answer is reported and exits 1; the source keeps what did fold", () => {
    const { dir, src, ans } = setup()
    writeFileSync(ans, "### Modules\n- A1 (a): Garder\n- Z9 (z): Garder\n- nonsense\n")
    const r = run([src, "--answers", ans, "--author", "Ada"], { cwd: dir })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain("missing Z9")
    expect(r.stdout).toContain("rejected")
    expect(readFileSync(src, "utf8")).toContain("    status: agreed\n")
  })
  test("without --author it signs with git's user.name, and refuses when there is none", () => {
    const { dir, src, ans } = setup()
    writeFileSync(ans, "### Modules\n- A1 (a): Retravailler: x\n")
    const home = mkdtempSync(join(tmpdir(), "fold-cli-home-"))
    const none = run([src, "--answers", ans, "--date", "2026-11-14"], { cwd: dir, env: { HOME: home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } })
    expect(none.status).toBe(2)
    expect(none.stderr).toContain("--author")
    expect(readFileSync(src, "utf8")).toBe(SRC)
    writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Grace\n")
    const named = run([src, "--answers", ans, "--date", "2026-11-14"], { cwd: dir, env: { HOME: home, GIT_CONFIG_GLOBAL: join(home, ".gitconfig"), GIT_CONFIG_NOSYSTEM: "1" } })
    expect(named.status).toBe(0)
    expect(readFileSync(src, "utf8")).toContain('note: "Grace : x"')
  })
})

describe("fold.ts as a command: what the review of the command found", () => {
  const ok = "### Modules\n- A1 (a): Garder\n"
  test("the source is replaced by a rename, keeps its mode, and a symlink to it survives", () => {
    const { dir, src, ans } = setup()
    writeFileSync(ans, ok)
    chmodSync(src, 0o640)
    const link = join(dir, "link.md"); symlinkSync(src, link)
    const r = run([link, "--answers", ans, "--author", "Ada"], { cwd: dir })
    expect(r.status).toBe(0)
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(readFileSync(src, "utf8")).toContain("    status: agreed\n")
    expect(statSync(src).mode & 0o777).toBe(0o640)
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([])
  })
  test("nothing changed means no write at all", () => {
    const { dir, src, ans } = setup()
    writeFileSync(ans, "### Modules\n- Z9 (z): Garder\n")
    const before = statSync(src).mtimeMs
    run([src, "--answers", ans, "--author", "Ada"], { cwd: dir })
    expect(statSync(src).mtimeMs).toBe(before)
  })
  test("a missing source, a directory, or a missing answers file is one line and exit 2", () => {
    const { dir, src, ans } = setup()
    writeFileSync(ans, ok)
    for (const args of [[join(dir, "nope.md"), "--answers", ans], [dir, "--answers", ans], [src, "--answers", join(dir, "nope.txt")]]) {
      const r = run([...args, "--author", "Ada"], { cwd: dir })
      expect(r.status).toBe(2)
      expect(r.stderr.trim().split("\n").length).toBe(1)
      expect(r.stderr).not.toContain("    at ")
    }
  })
  test("a flag with no value is a usage error, never a fall-through to stdin or a name", () => {
    const { dir, src, ans } = setup()
    writeFileSync(ans, ok)
    expect(run([src, "--author", "Ada", "--answers"], { cwd: dir, input: ok }).status).toBe(2)
    expect(run([src, "--answers", ans, "--author", "--dry-run"], { cwd: dir }).status).toBe(2)
    expect(run([src, "--answers", ans, "--author", "   "], { cwd: dir }).status).toBe(2)
    expect(readFileSync(src, "utf8")).toBe(SRC)
  })
  test("--date must be a real YYYY-MM-DD", () => {
    const { dir, src, ans } = setup()
    writeFileSync(ans, "### Modules\n- A1 (a): Retravailler: x\n")
    for (const d of ["14/11/2026", "2026-13-01", "2026-02-30", "demain"]) expect(run([src, "--answers", ans, "--author", "Ada", "--date", d], { cwd: dir }).status).toBe(2)
    expect(readFileSync(src, "utf8")).toBe(SRC)
  })
  test("-- ends the flags, so a source whose name starts with -- can be folded", () => {
    const { dir, ans } = setup()
    const odd = join(dir, "--x.md"); writeFileSync(odd, SRC); writeFileSync(ans, ok)
    const r = run(["--answers", ans, "--author", "Ada", "--", "--x.md"], { cwd: dir })
    expect(r.status).toBe(0)
    expect(readFileSync(odd, "utf8")).toContain("    status: agreed\n")
  })
  test("the last line says what was written, including on exit 1", () => {
    const { dir, src, ans } = setup()
    writeFileSync(ans, "### Modules\n- A1 (a): Garder\n- Z9 (z): Garder\n")
    const r = run([src, "--answers", ans, "--author", "Ada"], { cwd: dir })
    expect(r.status).toBe(1)
    expect(r.stdout.trim().split("\n").pop()).toBe(`written: 1 of 2 answers folded into ${src}`)
    const { dir: d2, src: s2, ans: a2 } = setup()
    writeFileSync(a2, "### Modules\n- Z9 (z): Garder\n")
    expect(run([s2, "--answers", a2, "--author", "Ada"], { cwd: d2 }).stdout.trim().split("\n").pop()).toBe("nothing written: 0 of 1 answers folded")
  })
  test("an ignored second block is a warning: every answer folded still exits 0", () => {
    const { dir, src, ans } = setup()
    writeFileSync(src, SRC + "\n```board-curriculum\nmodules:\n  - id: B1\n    name: b\n```\n")
    writeFileSync(ans, ok)
    const r = run([src, "--answers", ans, "--author", "Ada"], { cwd: dir })
    expect(r.status).toBe(0)
    expect(r.stdout).toContain("warning: a second board-curriculum block")
  })
})

describe("fold.ts as a command: answers it cannot read are a failure, not a warning", () => {
  test("an answers file with no ### Modules section exits 1 and writes nothing", () => {
    const { dir, src, ans } = setup()
    writeFileSync(ans, "- A1 (a): Garder\n")
    const r = run([src, "--answers", ans, "--author", "Ada"], { cwd: dir })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain("rejected: no ### Modules section")
    expect(readFileSync(src, "utf8")).toBe(SRC)
  })
  test("empty answers on stdin exit 1", () => {
    const { dir, src } = setup()
    expect(run([src, "--author", "Ada"], { cwd: dir, input: "" }).status).toBe(1)
  })
})
