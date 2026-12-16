import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { MD_CLIENT_JS } from "./MdClient.ts"

// The gate runs the suite with `bun test --parallel=4`. A worker there never settled the top-level await this module
// used to carry, so the export stayed uninitialised and any page with a reply box threw
// "Cannot access 'MD_CLIENT_JS' before initialization". Run this file with --parallel=4 to see it.
describe("MD_CLIENT_JS", () => {
  test("is a real bundle at import, in a parallel worker as in a serial run", () => {
    expect(typeof MD_CLIENT_JS).toBe("string")
    expect(MD_CLIENT_JS.length).toBeGreaterThan(500)
    expect(MD_CLIENT_JS.trimStart().startsWith("(")).toBe(true)
  })

  test("is safe to inline in a script element and carries no cwd-relative path comment", () => {
    expect(MD_CLIENT_JS).not.toContain("</script")
    expect(MD_CLIENT_JS).not.toMatch(/^[ \t]*\/\/ [^\n]*\.(ts|js)$/m)
  })

  test("is the same bytes whichever directory the process runs from", async () => {
    const run = (cwd: string) => Bun.spawnSync(["bun", "-e", `import { MD_CLIENT_JS } from ${JSON.stringify(import.meta.dir + "/MdClient.ts")}; process.stdout.write(MD_CLIENT_JS)`], { cwd, stdout: "pipe", stderr: "pipe" }).stdout.toString()
    expect(run("/")).toBe(MD_CLIENT_JS)
    expect(run(import.meta.dir)).toBe(MD_CLIENT_JS)
  })
})

// Import MdClient.ts in a fresh process and report how it went: the bundle length on success, the error on failure.
const importIn = (modulePath: string, env: Record<string, string | undefined> = process.env) => {
  const r = Bun.spawnSync([process.execPath, "-e", `import(${JSON.stringify(modulePath)}).then(m => process.stdout.write(String(m.MD_CLIENT_JS.length)), e => { process.stdout.write("ERR " + e.message); process.exit(3) })`], { env, stdout: "pipe", stderr: "pipe", stdin: "ignore", timeout: 120_000 })
  return { code: r.exitCode, out: r.stdout.toString() }
}

// A scratch tree shaped like Tools/: render/MdClient.ts beside a shared/mdclient.ts we control.
const scratch = (source: string, patch: (s: string) => string = s => s): { dir: string; module: string } => {
  const dir = mkdtempSync(join(tmpdir(), "mdclient-"))
  mkdirSync(join(dir, "render")); mkdirSync(join(dir, "shared"))
  writeFileSync(join(dir, "render", "MdClient.ts"), patch(readFileSync(join(import.meta.dir, "MdClient.ts"), "utf8")))
  writeFileSync(join(dir, "shared", "mdclient.ts"), source)
  return { dir, module: join(dir, "render", "MdClient.ts") }
}

describe("MdClient build process", () => {
  test("bundles with a PATH that has no bun on it: the build runs the current executable", () => {
    const r = importIn(join(import.meta.dir, "MdClient.ts"), { HOME: process.env.HOME, PATH: "/nonexistent" })
    expect(r.out).not.toStartWith("ERR")
    expect(r.code).toBe(0)
    expect(Number(r.out)).toBeGreaterThan(500)
  })

  test("throws at import when the build exits 0 but the bundle is empty", () => {
    const s = scratch("// broken on purpose: nothing to bundle\n")
    try {
      const r = importIn(s.module)
      expect(r.code).toBe(3)
      expect(r.out).toContain("empty bundle")
    } finally { rmSync(s.dir, { recursive: true, force: true }) }
  })

  test("throws at import when the build outlives its timeout, never hangs", () => {
    const s = scratch("(globalThis as any).NB = { mdPreview: (s: string) => s }\n", src => src.replace(/BUILD_TIMEOUT_MS = [\d_]+/, "BUILD_TIMEOUT_MS = 1"))
    try {
      const r = importIn(s.module)
      expect(r.code).toBe(3)
      expect(r.out).toContain("timed out")
    } finally { rmSync(s.dir, { recursive: true, force: true }) }
  })

  test("the build gets no stdin and a timeout", () => {
    const src = readFileSync(join(import.meta.dir, "MdClient.ts"), "utf8")
    expect(src).toMatch(/stdio: \["ignore"/)
    expect(src).toMatch(/timeout: BUILD_TIMEOUT_MS/)
  })
})

// The the agent UI server builds and runs under Node (adapter-node), and it imports this module through Live.ts.
describe("MdClient under Node", () => {
  test("imports and bundles where there is no Bun global", () => {
    const node = Bun.which("node")
    if (!node) return
    const r = Bun.spawnSync([node, "-e", `import(${JSON.stringify(join(import.meta.dir, "MdClient.ts"))}).then(m => process.stdout.write(String(m.MD_CLIENT_JS.length)), e => { process.stdout.write("ERR " + e.message); process.exit(3) })`], { stdout: "pipe", stderr: "pipe", stdin: "ignore", timeout: 120_000 })
    expect(r.stdout.toString()).not.toStartWith("ERR")
    expect(Number(r.stdout.toString())).toBeGreaterThan(500)
  })
})
