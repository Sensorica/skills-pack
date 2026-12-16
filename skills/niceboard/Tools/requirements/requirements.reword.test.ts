// A rewording that a newer build folded no longer draws over the source, and suggest and reword are two named
// gestures: a suggestion keeps the statement, a rewording replaces it whole.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runPage } from "../shared/pintest.ts"
import { buildRequirements } from "./Requirements.ts"

const out = join(tmpdir(), "reword.html"), url = "http://localhost/reword.html", KEY = "brainstorm:reword.html:v1"
const SRC = readFileSync(join(import.meta.dir, "fixtures/sample.md"), "utf8")
const page = (src = SRC) => buildRequirements(src, { out, source: "req.md" })
const seeded = (state: unknown) => (w: any) => w.localStorage.setItem(KEY, JSON.stringify(state))
const OLD = "Only the author or a steward changes an object"
const reworded = (taken: boolean) => ({
  status: { P2: "reworded" },
  threads: { "r:P2": { entries: [{ id: "e1", text: OLD, intent: "reword", action: 1, at: "2026-11-10T10:00:00Z" }] } },
  taken: taken ? { "t:r:P2:e1": OLD } : {},
})

describe("a folded rewording gives the row back to the source (U25)", () => {
  test("once taken, the rewording neither strikes the source nor shows the reader's old words, and the reworded pick goes", async () => {
    const w = await runPage(page(), url, seeded(reworded(true)))
    const tr = w.document.querySelector('tr[data-id="P2"]')
    expect(tr.classList.contains("rewritten")).toBe(false)
    expect(tr.querySelector(".reword").hidden).toBe(true)
    expect(tr.querySelector(".stmt").textContent).toContain("Only the author changes an object")
    expect(w.__reqState().status.P2).toBeUndefined()
    // nothing the reader wrote is lost: the entry stays in the thread
    expect(w.__reqState().threads["r:P2"].entries[0].text).toBe(OLD)
    // and the export no longer reports a rewording the source already carries
    expect(w.brainstormAnswers()).not.toContain("reworded as")
  })
  test("a rewording not yet folded still shows as a proposal over the statement", async () => {
    const w = await runPage(page(), url, seeded(reworded(false)))
    const tr = w.document.querySelector('tr[data-id="P2"]')
    expect(tr.classList.contains("rewritten")).toBe(true)
    expect(tr.querySelector(".reword").textContent).toBe(OLD)
    expect(w.brainstormAnswers()).toContain("reworded as: " + OLD)
  })
  test("a status pick equal to the source's status is no pick", async () => {
    const w = await runPage(page(), url, seeded({ status: { P2: "accepted" } }))
    expect(w.__reqState().status.P2).toBeUndefined()
  })
})

describe("suggest and reword are two named gestures (U25)", () => {
  test("the buttons say whether the statement is kept or replaced, in the board's language", () => {
    // the words live in the shared dictionary (shared/chrome.json); the runtime asks for them by key
    expect(readFileSync(join(import.meta.dir, "requirements.js"), "utf8")).toContain('L("req.act.discuss")')
    const words = JSON.parse(readFileSync(join(import.meta.dir, "../shared/chrome.json"), "utf8")) as Record<string, Record<string, string>>
    expect(words.en!["req.act.discuss"]).toContain("Suggest or discuss (keeps the statement)")
    expect(words.en!["req.act.reword"]).toContain("Replace the whole statement with these words")
    expect(words.fr!["req.act.discuss"]).toContain("Suggérer ou discuter (garde l'énoncé)")
    expect(words.fr!["req.act.reword"]).toContain("Remplacer tout l'énoncé par ces mots")
  })
})
