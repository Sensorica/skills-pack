// Dictation in a pack that ships Niceboard without the Transcribe tools (SkillsPartage exports Niceboard on its own): the module
// still loads, the local engine is untouched, and Scribe answers why it cannot run instead of breaking the live server's import.
import { afterAll, expect, test } from "bun:test"
import { cpSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const root = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "nb-standalone-"))
afterAll(() => rmSync(root, { recursive: true, force: true }))

test("without the Transcribe folder beside Niceboard, transcribe.ts loads and Scribe says what is missing", async () => {
  const tools = join(root, "skills", "Niceboard", "Tools")
  for (const f of ["transcribe.ts", "attach.ts", "claudeHome.ts"]) cpSync(join(import.meta.dir, f), join(tools, f))
  const script = `const m = await import(${JSON.stringify(join(tools, "transcribe.ts"))})
const p = m.probe("small", "scribe")
const r = await m.transcribe(new Uint8Array([1, 2, 3]), { lang: "fr", model: "small", engine: "scribe" })
console.log(JSON.stringify({ ok: p.ok, reason: p.reason, local: "local" in p.engines, r }))`
  const proc = Bun.spawnSync([process.execPath, "-e", script], { env: { ...process.env, ELEVENLABS_API_KEY: "test-key", NICEBOARD_SCRIBE_ENV_FILES: "" }, cwd: root })
  const err = proc.stderr.toString()
  expect(err).not.toContain("Cannot find module")
  expect(proc.exitCode).toBe(0)
  const out = JSON.parse(proc.stdout.toString().trim().split("\n").at(-1)!)
  expect(out.ok).toBe(false)
  expect(out.reason).toContain("ElevenLabs Scribe needs the Transcribe tools")
  expect(out.local).toBe(true)
  expect(out.r.ok).toBe(false)
  expect(out.r.error).toContain("ElevenLabs Scribe needs the Transcribe tools")
})
