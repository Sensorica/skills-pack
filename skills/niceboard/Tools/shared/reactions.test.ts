// shared/reactions.json is the drawer's reaction protocol: the agreed set, each entry complete, and the two doc tables generated from it.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { DOCS, protocolTable, reactions, withTable } from "./reactions.ts"

describe("the reaction protocol", () => {
  test("the set the user agreed on 2026-11-15, ✅ Go first since 2026-11-23, only 👍 owing nothing", () => {
    const set = reactions()
    expect(set.map((r) => `${r.emoji} ${r.label}`)).toEqual(["✅ Go", "👍 Vu", "✋ Stop", "❓ Pas clair", "🔁 Pas ça"])
    expect(set.filter((r) => !r.owed).map((r) => r.emoji)).toEqual(["👍"])
  })
  test("every entry carries a label, a meaning in French and English, and a duty for the session", () => {
    const raw = JSON.parse(readFileSync(new URL("./reactions.json", import.meta.url), "utf8"))
    for (const r of raw) {
      expect(typeof r.emoji).toBe("string")
      expect(r.label.length).toBeGreaterThan(0)
      expect(r.meaning.fr.length).toBeGreaterThan(0)
      expect(r.meaning.en.length).toBeGreaterThan(0)
      expect(r.duty.length).toBeGreaterThan(0)
      expect(typeof r.owed).toBe("boolean")
    }
  })
  test("Format.md and Workflows/Live.md carry the table generated from the file (run `bun Tools/shared/reactions.ts --docs`)", () => {
    for (const f of DOCS) {
      const doc = readFileSync(f, "utf8")
      expect(withTable(doc)).toBe(doc)
      expect(doc).toContain(protocolTable())
    }
  })
})
