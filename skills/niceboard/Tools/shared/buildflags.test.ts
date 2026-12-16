// shared/buildflags.ts: a compiled board records the flags it was built with, so a rebuild of the page (the Herdr boards
// list rebuilds a board a newer Niceboard left behind) comes out the same way instead of losing --public or --no-drawer.
import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildFlagsOf, withBuildFlags } from "./buildflags.ts"

const page = "<!doctype html><html><head><title>T</title></head><body>x</body></html>"

test("a page built with flags names them in its head; a page built with none is left as it was", () => {
  expect(withBuildFlags(page, ["--public", "--no-drawer", "--no-gh", "--out", "x.html"])).toContain("<!-- built-with: public no-drawer -->\n</head>")
  expect(withBuildFlags(page, ["--no-gh", "--out", "x.html"])).toBe(page)
  expect(withBuildFlags("no head here", ["--public"])).toBe("no head here")
  const once = withBuildFlags(page, ["--public"])
  expect(withBuildFlags(once, ["--public"])).toBe(once) // stamping a stamped page changes nothing
})

test("what is recorded is what is read back, in the order recorded, and nothing else", () => {
  const html = withBuildFlags(page, ["--no-sketch", "--public"])
  expect(buildFlagsOf(html)).toEqual(["--public", "--no-sketch"]) // always in the one order, whatever the command line had
  expect(buildFlagsOf(page)).toEqual([])
  expect(buildFlagsOf("<!-- built-with: public rm no-diagrams -->")).toEqual(["--public", "--no-diagrams"])
})

test("the compiler writes the line for the flags it was given, whichever the template", () => {
  const dir = mkdtempSync(join(tmpdir(), "buildflags-"))
  const src = join(dir, "b.md")
  writeFileSync(src, "# T\n\n## Z\n\nText.\n")
  const build = (...flags: string[]) => {
    const out = join(dir, `o${flags.length}.html`)
    const run = Bun.spawnSync(["bun", join(import.meta.dir, "..", "Board.ts"), src, "--out", out, "--no-gh", "--no-sync", "--no-diagrams", "--no-sketch", ...flags], { stdout: "pipe", stderr: "pipe" })
    expect(run.exitCode).toBe(0)
    return readFileSync(out, "utf8")
  }
  expect(buildFlagsOf(build("--public", "--no-drawer"))).toEqual(["--public", "--no-diagrams", "--no-sketch", "--no-drawer"])
  expect(buildFlagsOf(build())).toEqual(["--no-diagrams", "--no-sketch"])
})
