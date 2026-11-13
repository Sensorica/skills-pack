// A markdown box (shared/mdlive.js) is a contenteditable, not a textarea: a board's one-letter shortcuts must treat it
// as typing, or writing "b", "g", "q", "t" or "m" in it switches the board's tab (review of #376, 2026-11-09).
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { buildIssues } from "../issues/Issues.ts"

const FM = "---\ntemplate: issues\nrepo: acme/widgets\nboard: 3\nparent: 10\n---\n# T\n\nIntro.\n"
const SRC = `${FM}\n\`\`\`board-epics\n- id: E1\n  title: First\n\`\`\`\n\n\`\`\`board-issues\n- id: A1\n  title: Issue A1\n  epic: E1\n  kind: feature\n  size: S\n  depends_on: []\n  body: |\n    Body.\n\`\`\`\n`

describe("typing in a markdown box is typing", () => {
  test("on an issues board, g typed in the comment's live box leaves the Graph hidden", async () => {
    const html = buildIssues(SRC, { out: join(tmpdir(), "guard.html"), source: "guard.md", noDiagrams: true })
    const { Window } = await import("happy-dom")
    const w = new Window({ url: "http://localhost/guard.html?ephemeral" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
    for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
    const box = w.document.querySelector(".mdlive[contenteditable]")
    expect(box).toBeTruthy()
    box.focus()
    expect(w.document.activeElement).toBe(box)
    box.dispatchEvent(new w.KeyboardEvent("keydown", { key: "g", bubbles: true }))
    expect(w.document.getElementById("graph").hidden).toBe(true)
  }, 60_000)
  test("every runtime with one-letter shortcuts counts a contenteditable as typing", () => {
    for (const f of ["issues/issues.js", "architecture/architecture.js", "requirements/requirements.js", "codeexplain/codeexplain.js"]) {
      const js = readFileSync(join(import.meta.dir, "..", f), "utf8")
      const guard = /var (?:ae = [^\n]*?, )?typing = [^\n]+/.exec(js)?.[0] ?? ""
      expect(guard, f).toContain("isContentEditable")
    }
  })
})
