// A decision card's note is written in a live markdown box, so a snippet in a fenced block is natural there. The export used to flatten every note to one line, which folded a fence into
// "``` js const a = 1 ```" and lost it. A note that holds a fence now leaves with its lines kept; a note without one is flattened as before.
// Copy my answers (the page) and the server copy (Live.ts exportState) must agree, and both must say the note is the same note.
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PLACE_JS } from "./shared/place.ts"
import { buildBoard, parseBoard } from "./Board.ts"
import { exportState } from "./Live.ts"

const SRC = "# Brain\n\n## Decide\n\n```board-decisions\n- q: Which?\n  context: Why it matters.\n  options:\n    - pick: a\n      effect: does a\n    - pick: b\n      effect: does b\n```\n"
const dir = mkdtempSync(join(tmpdir(), "notefence-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
const html = buildBoard(parseBoard(SRC), { out: join(dir, "x.html"), source: "x.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
const KEY = "brainstorm:x.html:v1"
const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]

const FENCE = "```js\nconst a = 1\n  indented()\n```"
function answers(note: string) {
  const state = { savedAt: "2026-11-20T23:57:00.000Z", dec: { "1": { pick: "a", note } } }
  const w = new Window({ url: "http://localhost/x.html" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  w.localStorage.setItem(KEY, JSON.stringify(state))
  w.BRAINSTORM_KEY = "brainstorm:x.html"
  new Function(...GLOBALS, PLACE_JS + "\n" + runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
  return { page: w.brainstormAnswers() as string, server: exportState(html, { at: "now", state } as any) }
}
/** the note's lines of an export, the bullet's own indent taken off */
const noteLines = (out: string) => out.slice(out.indexOf("Note (refines or overrides the pick):")).split("\n").slice(0, 8)

describe("a decision note that holds a fenced block", () => {
  for (const side of ["page", "server"] as const) {
    test(`${side}: the fence keeps its three backticks, its tag and its lines, content unchanged`, () => {
      const out = answers("why?\n\n" + FENCE + "\n\nthanks")[side]
      const un = out.replace(/\n {4}/g, "\n")
      expect(un).toContain("\n" + FENCE + "\n")
      expect(out).toContain("Note (refines or overrides the pick): why?")
      expect(out).not.toMatch(/``` js|` ``/)
    })
    test(`${side}: a note that begins with the fence leaves it on a line of its own, under the bullet`, () => {
      const out = answers(FENCE)[side]
      expect(noteLines(out).slice(0, 4)).toEqual(["Note (refines or overrides the pick):", "    ```js", "    const a = 1", "      indented()"])
    })
    test(`${side}: a note with no fence is flattened to one line, as it always was`, () => {
      expect(answers("one  \n\n two\tthree")[side]).toContain("Note (refines or overrides the pick): one two three")
    })
  }
})
