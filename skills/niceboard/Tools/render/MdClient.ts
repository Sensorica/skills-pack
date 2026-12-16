/**
 * MD_CLIENT_JS: shared/mdclient.ts bundled into one classic script, for a page whose reader's text is previewed at runtime
 * (the Source / Preview tab of a `board-reply`). Bundled when this module loads, from the same source files the build renders
 * with, so the preview in the page and the one in a fenced block cannot drift: there is one module, not two.
 *
 * Minified, because it carries the CommonMark and GFM parser (micromark, through shared/mdgfm.ts): 103 KB in the page, 32 KB
 * gzipped (the hand-rolled renderer alone was 21 KB). NODE_ENV is production so micromark's own build is taken, not its
 * development one, which logs through the `debug` package and reads localStorage.
 */
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

// Synchronous on purpose: a worker under `bun test --parallel` never settles a top-level await, so an awaited
// export stayed uninitialised there. Under Bun the build runs the executable running us (process.execPath), never a `bun`
// looked up on PATH, gets no stdin and a deadline, and a failed, timed-out or contentless build throws at import.
// Minified, with NODE_ENV defined as production: without the define micromark's development build logs through `debug` and reads localStorage.
const BUILD_TIMEOUT_MS = 60_000
// Node too: the the agent UI server (adapter-node) imports this through Live.ts, and its build crawls every server module
// under Node, where neither `Bun` nor `import.meta.dir` exists ("Bun is not defined" failed every UI deploy from
// 2026-11-26 to 2026-12-09). Under Node the bundler is the `bun` on PATH, the only bun there is to run.
const BUN = process.versions.bun ? process.execPath : "bun"
const HERE = dirname(fileURLToPath(import.meta.url))
// Bundled into the UI server by Vite, this file sits in a chunk with no shared/ beside it: the source is then found
// through the skills root the UI service declares (SKILLS_ROOT, else PAI_DIR/skills, else .notes/skills).
const SOURCE = [
  join(HERE, "../shared/mdclient.ts"),
  ...(process.env.SKILLS_ROOT ? [join(process.env.SKILLS_ROOT, "niceboard/Tools/shared/mdclient.ts")] : []),
  join(process.env.PAI_DIR ?? join(homedir(), ".claude"), "skills/niceboard/Tools/shared/mdclient.ts"),
].find((p) => existsSync(p))
if (!SOURCE) throw new Error("MdClient: shared/mdclient.ts not found beside this module nor under the skills root")
const built = spawnSync(BUN, ["build", SOURCE, "--target=browser", "--format=iife", "--minify", "--define", 'process.env.NODE_ENV="production"'], { stdio: ["ignore", "pipe", "pipe"], timeout: BUILD_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 })
if (built.error && (built.error as NodeJS.ErrnoException).code === "ETIMEDOUT" || built.signal) throw new Error(`MdClient: bundling shared/mdclient.ts timed out after ${BUILD_TIMEOUT_MS} ms`)
if (built.error) throw new Error("MdClient: could not run the bundler (" + BUN + "): " + built.error.message)
if (built.status !== 0) throw new Error("MdClient: shared/mdclient.ts did not bundle: " + built.stderr.toString())
const bundle = built.stdout.toString()
// bun wraps even an empty module in an iife, so "empty" means the bundle does not install the preview it exists for.
if (!bundle.trim() || !bundle.includes("mdPreview")) throw new Error("MdClient: shared/mdclient.ts built an empty bundle (no mdPreview in the output)")

/**
 * The bundle, safe to inline in a <script> element. Unminified output carries `// <path>.ts` comments relative to the
 * process cwd; they are stripped so the inlined page is the same whichever directory the build runs from.
 */
export const MD_CLIENT_JS: string = bundle
  .replace(/^[ \t]*\/\/ [^\n]*\.(ts|js)$/gm, "")
  .replaceAll("</script", "\\x3C/script")
