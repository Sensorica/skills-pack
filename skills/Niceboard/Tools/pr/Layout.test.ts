import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { apply, plan, prOf } from "./Layout.ts"

const flat = () => {
  const d = mkdtempSync(join(tmpdir(), "forge-"))
  for (const f of ["pr320.md", "pr320.html", "pr320.pr.json", "pr320.answers.md", "pr320-review-body.md", "pr7.md", "pr7.html", "queue-2026-10-25.md", "queue-2026-10-25.html", "queue-2026-10-25.answers.md", "notes.txt", "..replies.jsonl"]) writeFileSync(join(d, f), "x")
  for (const dd of ["pr320.hl", "pr320.code", "queue-2026-10-25.files", ".live"]) { mkdirSync(join(d, dd)); writeFileSync(join(d, dd, "a.html"), "x") }
  return d
}

describe("pr/Layout", () => {
  test("prOf names a PR's files and nothing else", () => {
    expect(prOf("pr320.md")).toBe(320)
    expect(prOf("pr320-review-body.md")).toBe(320)
    expect(prOf("pr320")).toBe(320)
    expect(prOf("pr320x.md")).toBeNull()
    expect(prOf("ro-pr-triage.md")).toBeNull()
    expect(prOf("pr320-321-stack.html")).toBeNull()
  })

  test("every PR file goes to its folder, every other board with its files to queues/, the rest stays", () => {
    const d = flat()
    apply(d, plan(d, new Set()))
    expect(readdirSync(join(d, "pr320")).sort()).toEqual(["pr320-review-body.md", "pr320.answers.md", "pr320.code", "pr320.hl", "pr320.html", "pr320.md", "pr320.pr.json"])
    expect(readdirSync(join(d, "pr7")).sort()).toEqual(["pr7.html", "pr7.md"])
    expect(readdirSync(join(d, "queues")).sort()).toEqual(["queue-2026-10-25.answers.md", "queue-2026-10-25.files", "queue-2026-10-25.html", "queue-2026-10-25.md"])
    expect(readdirSync(d).sort()).toEqual(["..replies.jsonl", ".live", "notes.txt", "pr320", "pr7", "queues"])
  })

  test("a second run plans nothing", () => {
    const d = flat()
    apply(d, plan(d, new Set()))
    expect(plan(d, new Set())).toEqual([])
  })

  test("a code folder git knows as a worktree is marked to move through git", () => {
    const d = flat()
    const moves = plan(d, new Set([join(d, "pr320.code")]))
    expect(moves.filter((m) => m.worktree).map((m) => m.to)).toEqual([join(d, "pr320", "pr320.code")])
    expect(existsSync(join(d, "pr320.code"))).toBe(true)
  })
})
