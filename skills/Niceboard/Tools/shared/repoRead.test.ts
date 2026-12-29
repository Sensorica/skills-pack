/**
 * The one guarded read (pm#104, pm#115): every way out of the repository is refused, and each refusal has a
 * test, so loosening any check turns this file red.
 */
import { describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readRepoFile, repoPath } from "./repoRead.ts"

class E extends Error {}
// a repository and, beside it, a sibling whose name starts with the repository's own
const base = mkdtempSync(join(tmpdir(), "rr-"))
const root = join(base, "repo"), evil = join(base, "repo-evil")
mkdirSync(join(root, ".local"), { recursive: true })
mkdirSync(evil, { recursive: true })
execFileSync("git", ["init", "-q", root])
writeFileSync(join(root, "a.md"), "inside")
writeFileSync(join(root, "a.ts"), "code")
writeFileSync(join(evil, "x.md"), "outside")
symlinkSync(join(evil, "x.md"), join(root, "sib.md"))
const opts = { sourcePath: join(root, ".local", "s.md") }

describe("readRepoFile", () => {
  test("reads a repo-relative .md", () => {
    expect(readRepoFile("k", "a.md", opts, E)!.text).toBe("inside")
  })

  test("refuses a file that is not .md, even inside the repository", () => {
    expect(() => readRepoFile("k", "a.ts", opts, E)).toThrow(/k: a.ts must be a repo-relative .md path/)
  })

  test("refuses a symlink into a sibling directory whose name starts with the repository's", () => {
    expect(() => readRepoFile("k", "sib.md", opts, E)).toThrow(/resolves outside the repository/)
  })

  test("refuses .. and absolute paths, and reads nothing on a public build", () => {
    expect(() => readRepoFile("k", "../repo-evil/x.md", opts, E)).toThrow(/no \.\./)
    expect(() => readRepoFile("k", join(evil, "x.md"), opts, E)).toThrow(/no \.\./)
    expect(readRepoFile("k", "a.md", { ...opts, public: true }, E)).toBeNull()
  })
})

describe("repoPath, the guard the annexe shares", () => {
  test("any file type when no extension is asked, and the same refusals", () => {
    expect(repoPath(root, "a.ts")).toHaveProperty("file")
    expect(repoPath(root, "sib.md")).toEqual({ why: "resolves outside the repository" })
    expect(repoPath(root, "missing.ts")).toHaveProperty("why")
  })
})
