import { describe, expect, test } from "bun:test"
import { foldCurriculum } from "./fold"

const DATE = "2026-11-14"
const AUTHOR = "Ada"

// A board source shaped like the real one: prose, another fence, then the block with tracks, levels, modules, series.
const SOURCE = `---
title: Cursus
---

# Cursus

Some prose that must survive untouched.

\`\`\`board-idea
I4: not a module, this fence is another block
\`\`\`

\`\`\`board-curriculum
tracks:
  - id: I
    name: "Travailler avec l'IA"
levels:
  - n: 1
    name: "Fondations"
modules:
  # a comment inside the block
  - id: I1
    track: I
    level: 1
    name: "Comprendre l'outil"
    requires: []
    summary: "Ce qu'est un modèle."
    note: "L'Oracle propose une couche minimale."
    status: sketch
    origin: "Oracle"
  - id: I4
    track: I
    level: 2
    name: "Spécifier avant de générer"
    requires: [I1]
    summary: "Écrire le plan d'abord."
    status: sketch
    origin: "Oracle"
  - id: I12
    track: I
    level: 3
    name: "Évaluer un agent"
    requires: [I4]
    summary: "Un test unique ne dit rien."
    note: >-
      Optionnel, lourd
      pour une cohorte.
    status: proposed
  - id: F1
    track: I
    level: 1
    name: "Paradigmes"
    requires: []
    summary: "Les styles comparés."
series:
  - id: S0
    name: "Travailler avec l'IA"
    modules: [I1, I4]
\`\`\`

After the block.
`

const answers = (...lines: string[]) => `### Ideas\n- something\n\n### Modules\n${lines.join("\n")}\n\n### General comments\nnone\n`

function block(src: string): any {
  const m = src.match(/```board-curriculum\n([\s\S]*?)\n```/)
  if (!m) throw new Error("no block")
  return Bun.YAML.parse(m[1]!)
}
const mod = (src: string, id: string) => block(src).modules.find((m: any) => m.id === id)

function changedLines(a: string, b: string): number[] {
  const x = a.split("\n"), y = b.split("\n")
  const out: number[] = []
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) out.push(i)
  return out
}

describe("foldCurriculum: verdicts", () => {
  test("Garder sets agreed, Retirer sets dropped, Retravailler keeps the status", () => {
    const r = foldCurriculum(SOURCE, answers(
      "- I1 (Comprendre l'outil): Garder",
      "- I4 (Spécifier avant de générer): Retirer",
      "- I12 (Évaluer un agent): Retravailler",
    ), { date: DATE, author: AUTHOR })
    expect(mod(r.source, "I1").status).toBe("agreed")
    expect(mod(r.source, "I4").status).toBe("dropped")
    expect(mod(r.source, "I12").status).toBe("proposed")
    expect(r.folded.map((f) => f.id)).toEqual(["I1", "I4", "I12"])
    expect(r.missing).toEqual([])
    expect(r.rejected).toEqual([])
  })

  test("the en words of the block's en locale fold the same way", () => {
    const r = foldCurriculum(SOURCE, answers("- I1 (x): Keep", "- I4 (x): Drop", "- I12 (x): Rework: tighten"), { date: DATE, author: AUTHOR })
    expect(mod(r.source, "I1").status).toBe("agreed")
    expect(mod(r.source, "I4").status).toBe("dropped")
    expect(mod(r.source, "I12").status).toBe("proposed")
    expect(mod(r.source, "I12").note).toContain("Ada : tighten")
  })

  test("a module with no status line gets one for Garder, and stays without one for Retravailler", () => {
    const keep = foldCurriculum(SOURCE, answers("- F1 (Paradigmes): Garder"), { date: DATE, author: AUTHOR })
    expect(mod(keep.source, "F1").status).toBe("agreed")
    const rework = foldCurriculum(SOURCE, answers("- F1 (Paradigmes): Retravailler: plus court"), { date: DATE, author: AUTHOR })
    expect(mod(rework.source, "F1").status).toBeUndefined()
    expect(mod(rework.source, "F1").note).toBe("Ada : plus court")
  })
})

describe("foldCurriculum: notes", () => {
  test("a note is appended after the existing one, separated by a blank line", () => {
    const r = foldCurriculum(SOURCE, answers("- I1 (Comprendre l'outil): Retravailler: ajouter « l'injection »"), { date: DATE, author: AUTHOR })
    expect(mod(r.source, "I1").note).toBe("L'Oracle propose une couche minimale.\n\nAda : ajouter « l'injection »")
  })

  test("a module without a note gets one, placed before its status line", () => {
    const r = foldCurriculum(SOURCE, answers("- I4 (Spécifier avant de générer): Garder: très bien"), { date: DATE, author: AUTHOR })
    const m = mod(r.source, "I4")
    expect(m.note).toBe("Ada : très bien")
    expect(m.status).toBe("agreed")
    const lines = r.source.split("\n")
    const noteAt = lines.findIndex((l) => l.startsWith("    note: ") && l.includes("très bien"))
    expect(lines[noteAt + 1]).toBe("    status: agreed")
  })

  test("a multi-line note (continuation indented two spaces) joins with newlines, and quotes survive", () => {
    const r = foldCurriculum(SOURCE, answers(
      '- I4 (Spécifier avant de générer): Retravailler: première ligne "citée"',
      "  deuxième ligne \\ avec barre",
      "  ",
      "  après une ligne vide",
    ), { date: DATE, author: AUTHOR })
    expect(mod(r.source, "I4").note).toBe('Ada : première ligne "citée"\ndeuxième ligne \\ avec barre\n\naprès une ligne vide')
    expect(r.rejected).toEqual([])
  })

  test("a folded block scalar note is replaced by one quoted line holding old and new text", () => {
    const r = foldCurriculum(SOURCE, answers("- I12 (Évaluer un agent): Retravailler: à garder optionnel"), { date: DATE, author: AUTHOR })
    expect(mod(r.source, "I12").note).toBe("Optionnel, lourd pour une cohorte.\n\nAda : à garder optionnel")
  })

  test("a note-only line (sans verdict / no verdict) appends the note and keeps the status", () => {
    const r = foldCurriculum(SOURCE, answers("- I1 (Comprendre l'outil): sans verdict: à revoir", "- I4 (x): no verdict: later"), { date: DATE, author: AUTHOR })
    expect(mod(r.source, "I1").status).toBe("sketch")
    expect(mod(r.source, "I1").note).toEndWith("Ada : à revoir")
    expect(mod(r.source, "I4").note).toBe("Ada : later")
    expect(r.folded.map((f) => f.verdict)).toEqual([null, null])
  })

  test("folding the same export twice changes nothing the second time (idempotent)", () => {
    const text = answers(
      "- I1 (Comprendre l'outil): Garder: oui",
      "- I4 (Spécifier avant de générer): Retravailler: deux\n  lignes",
      "- I12 (Évaluer un agent): sans verdict: n",
    )
    const once = foldCurriculum(SOURCE, text, { date: DATE, author: AUTHOR })
    const twice = foldCurriculum(once.source, text, { date: DATE, author: AUTHOR })
    expect(twice.source).toBe(once.source)
    expect(twice.folded.map((f) => f.noted)).toEqual([false, false, false])
  })

  test("the same note on another date, or a different note, is still appended", () => {
    const once = foldCurriculum(SOURCE, answers("- I1 (x): Retravailler: oui"), { date: DATE, author: AUTHOR })
    const later = foldCurriculum(once.source, answers("- I1 (x): Retravailler: oui"), { date: "2026-11-15", author: AUTHOR })
    expect(mod(later.source, "I1").note).toEndWith("Ada : oui\n\nAda : oui")
    const other = foldCurriculum(once.source, answers("- I1 (x): Retravailler: oui encore"), { date: DATE, author: AUTHOR })
    expect(mod(other.source, "I1").note).toEndWith("Ada : oui\n\nAda : oui encore")
  })

  test("the default date is today in America/Toronto", () => {
    const r = foldCurriculum(SOURCE, answers("- I4 (x): Retravailler: n"), { author: AUTHOR })
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(new Date())
    expect(mod(r.source, "I4").note).toBe(`Ada (${today}) : n`)
  })
})

describe("foldCurriculum: surgical edit", () => {
  test("only the folded modules' status and note lines change; every other line is identical", () => {
    const r = foldCurriculum(SOURCE, answers("- I1 (Comprendre l'outil): Garder: oui"), { date: DATE, author: AUTHOR })
    const a = SOURCE.split("\n"), b = r.source.split("\n")
    expect(b.length).toBe(a.length)
    const changed = changedLines(SOURCE, r.source).map((i) => a[i]!.trim().split(":")[0])
    expect(changed.sort()).toEqual(["note", "status"])
  })

  test("an inserted line shifts the rest without altering it", () => {
    const r = foldCurriculum(SOURCE, answers("- I4 (x): Retravailler: n"), { date: DATE, author: AUTHOR })
    const b = r.source.split("\n")
    const at = b.findIndex((l) => l === '    note: "Ada : n"')
    expect(at).toBeGreaterThan(0)
    expect([...b.slice(0, at), ...b.slice(at + 1)].join("\n")).toBe(SOURCE)
  })
})

describe("foldCurriculum: scope and reports", () => {
  test("a track or series id is missing, never folded; an unknown id is missing", () => {
    const r = foldCurriculum(SOURCE, answers("- I (Travailler avec l'IA): Garder", "- S0 (x): Retirer", "- Z9 (x): Garder"), { date: DATE, author: AUTHOR })
    expect(r.missing.map((m) => m.id)).toEqual(["I", "S0", "Z9"])
    expect(r.folded).toEqual([])
    expect(r.source).toBe(SOURCE)
  })

  test("malformed lines are rejected with a reason and change nothing", () => {
    const r = foldCurriculum(SOURCE, answers("- I1 Garder", "- I1 (Comprendre l'outil): Peut-être", "texte libre"), { date: DATE, author: AUTHOR })
    expect(r.rejected.length).toBe(3)
    for (const x of r.rejected) expect(x.reason.length).toBeGreaterThan(0)
    expect(r.source).toBe(SOURCE)
  })

  test("a second answer for the same id is rejected and the first one stands", () => {
    const r = foldCurriculum(SOURCE, answers("- I1 (x): Garder", "- I1 (x): Retirer"), { date: DATE, author: AUTHOR })
    expect(mod(r.source, "I1").status).toBe("agreed")
    expect(r.rejected.map((x) => x.line)).toEqual(["- I1 (x): Retirer"])
  })

  test("the section ends at an empty line followed by something that is not an answer", () => {
    const text = "### Modules\n- I1 (x): Garder\n\n- Already received: 2\n- I4 (x): Retirer\n"
    const r = foldCurriculum(SOURCE, text, { date: DATE, author: AUTHOR })
    expect(r.folded.map((f) => f.id)).toEqual(["I1"])
    expect(mod(r.source, "I4").status).toBe("sketch")
  })

  test("a note containing '): Retirer' does not move the split", () => {
    const r = foldCurriculum(SOURCE, answers("- I1 (Comprendre l'outil): Garder: voir (I4): Retirer plus tard"), { date: DATE, author: AUTHOR })
    expect(mod(r.source, "I1").status).toBe("agreed")
    expect(mod(r.source, "I1").note).toEndWith("Ada : voir (I4): Retirer plus tard")
  })

  test("answers without a Modules section fold nothing and say why", () => {
    const r = foldCurriculum(SOURCE, "### Ideas\n- a\n", { date: DATE, author: AUTHOR })
    expect(r.source).toBe(SOURCE)
    expect(r.folded).toEqual([])
    expect(r.rejected).toEqual([{ line: "", reason: "no ### Modules section in the answers" }])
  })

  test("a source without a board-curriculum block says so for every answer", () => {
    const src = "# nothing here\n"
    const r = foldCurriculum(src, answers("- I1 (x): Garder"), { date: DATE, author: AUTHOR })
    expect(r.source).toBe(src)
    expect(r.missing).toEqual([])
    expect(r.rejected.map((x) => x.reason)).toEqual(["no board-curriculum block in the source"])
  })
})

describe("foldCurriculum: a full board source", () => {
  // The shape of a real curriculum board, built here so no file outside the test is read: prose, other fences,
  // tracks, levels, modules with quoted notes, proofs, requires and see lists, series, then more prose.
  const mods = Array.from({ length: 12 }, (_, i) => {
    const id = `M${i + 1}`, prev = i ? `[M${i}]` : "[]"
    return `  - id: ${id}\n    track: ${i % 2 ? "A" : "B"}\n    level: ${1 + (i % 3)}\n    name: "Module ${i + 1}"\n    requires: ${prev}\n${i % 4 === 0 ? `    see: [M${i + 2}]\n` : ""}    summary: "Résumé : « ${i} »."\n${i % 3 === 0 ? `    note: "Note de l'auteur ${i}."\n` : ""}${i % 5 === 0 ? `    proof: "Une preuve."\n` : ""}    status: ${i % 4 === 3 ? "proposed" : "sketch"}\n    origin: "Oracle"\n`
  }).join("")
  const src = `---\ntitle: Cursus\n---\n\n# Cursus\n\n\`\`\`board-idea\nM1: not a module\n\`\`\`\n\n\`\`\`board-curriculum\ntracks:\n  - id: A\n    name: "Alpha"\n  - id: B\n    name: "Beta"\nlevels:\n  - n: 1\n    name: "Fondations"\nmodules:\n${mods}series:\n  - id: S0\n    name: "Série"\n    modules: [M1, M2, M3]\n\`\`\`\n\n## Notes\n\nfin\n`
  test("folding three modules keeps the module count and changes only their lines", () => {
    const before = block(src).modules.length
    const r = foldCurriculum(src, answers("- M1 (x): Garder: oui", "- M2 (x): Retravailler: plus d'exemples\n  sur deux lignes", "- M3 (x): Retirer"), { date: DATE, author: AUTHOR })
    expect(r.rejected).toEqual([])
    expect(r.missing).toEqual([])
    expect(block(r.source).modules.length).toBe(before)
    expect(mod(r.source, "M1").status).toBe("agreed")
    expect(mod(r.source, "M1").note).toBe("Note de l'auteur 0.\n\nAda : oui")
    expect(mod(r.source, "M3").status).toBe("dropped")
    expect(mod(r.source, "M2").note).toBe("Ada : plus d'exemples\nsur deux lignes")
    expect(r.source.split("\n").length - src.split("\n").length).toBe(1) // M2 had no note: one line inserted
    expect(block(r.source).series).toEqual(block(src).series)
    expect(r.source.slice(0, r.source.indexOf("```board-curriculum"))).toBe(src.slice(0, src.indexOf("```board-curriculum")))
    expect(foldCurriculum(r.source, answers("- M1 (x): Garder: oui"), { date: DATE, author: AUTHOR }).source).toBe(r.source)
  })
})

// Shapes of YAML the first version did not vary, found in review.
describe("foldCurriculum: every module shape the block parser accepts", () => {
  const wrap = (mods: string, pre = "modules:\n") => "# T\n\n```board-curriculum\ntracks:\n  - id: F\n    name: X\n" + pre + mods + "series:\n  - id: S1\n    name: n\n```\n\ntail\n"
  const A = (...s: string[]) => "### Modules\n" + s.join("\n") + "\n"

  test("a block list at the key's indent stays with its key; the result parses", () => {
    const src = wrap("  - id: A1\n    name: a\n    requires:\n    - B1\n    - B2\n")
    const r = foldCurriculum(src, A("- A1 (a): Garder: ok"), { date: DATE, author: AUTHOR })
    const m = mod(r.source, "A1")
    expect(m.requires).toEqual(["B1", "B2"])
    expect(m.status).toBe("agreed")
    expect(m.note).toBe("Ada : ok")
  })

  test("an empty line inside a multi-line note (trailing spaces stripped) keeps the rest and the later answers", () => {
    const src = wrap("  - id: A1\n    name: a\n  - id: A2\n    name: b\n  - id: A3\n    name: c\n")
    const r = foldCurriculum(src, "### Modules\n- A1 (a): Retravailler: para1\n\n  para2\n- A2 (b): Garder\n- A3 (c): Retirer\n\n### General comments\nnone\n", { date: DATE, author: AUTHOR })
    expect(mod(r.source, "A1").note).toBe("Ada : para1\n\npara2")
    expect(mod(r.source, "A2").status).toBe("agreed")
    expect(mod(r.source, "A3").status).toBe("dropped")
  })

  test("a module written in flow style is rejected with the reason, never reported missing", () => {
    for (const src of [wrap("  - {id: A1, track: F, level: 1, name: One, status: sketch}\n"), wrap("", "modules: [{id: A1, track: F, level: 1, name: One}]\n")]) {
      const r = foldCurriculum(src, A("- A1 (One): Garder: ok"), { date: DATE, author: AUTHOR })
      expect(r.source).toBe(src)
      expect(r.missing).toEqual([])
      expect(r.rejected.map((x) => x.reason).join()).toContain("flow style")
    }
  })

  test("a CRLF source keeps CRLF on every line", () => {
    const src = wrap("  - id: A1\n    name: a\n    status: sketch\n").replace(/\n/g, "\r\n")
    const r = foldCurriculum(src, A("- A1 (a): Retravailler: ok", "- A1 (a): Garder"), { date: DATE, author: AUTHOR })
    expect(r.source.replace(/\r\n/g, "")).not.toContain("\n")
    expect(r.source).toContain('    note: "Ada : ok"\r\n')
  })

  test("a non-string existing note is kept and appended to", () => {
    const r = foldCurriculum(wrap("  - id: A1\n    name: a\n    note: 2026\n    status: sketch\n"), A("- A1 (a): Retravailler: new"), { date: DATE, author: AUTHOR })
    expect(mod(r.source, "A1").note).toBe("2026\n\nAda : new")
  })

  test("a trailing comment on a replaced status line survives", () => {
    const r = foldCurriculum(wrap("  - id: A1\n    name: a\n    status: sketch # TODO later\n"), A("- A1 (a): Garder"), { date: DATE, author: AUTHOR })
    expect(r.source).toContain("    status: agreed # TODO later\n")
  })

  test("verdict words are read whatever their case, and trailing spaces do not reject a line", () => {
    const r = foldCurriculum(wrap("  - id: A1\n    name: a\n  - id: A2\n    name: b\n"), A("- A1 (a): garder   ", "- A2 (b): RETIRER"), { date: DATE, author: AUTHOR })
    expect(r.rejected).toEqual([])
    expect(mod(r.source, "A1").status).toBe("agreed")
    expect(mod(r.source, "A2").status).toBe("dropped")
  })

  test("universal: a fold either parses to the same data plus the intended change, or changes nothing and says why", () => {
    const shapes = [
      "  - id: A1\n    name: a\n    requires:\n    - B1\n",
      "  - id: A1\n    name: a\n    requires:\n      - B1\n    see: [B2]\n",
      "  - id: A1\n    name: a\n    proof:\n      note: inner\n      status: inner\n",
      "  - id: A1\n    name: a\n    note: |\n      x\n    # comment about status\n    status: sketch\n",
      "  - id: A1\n    name: a\n    note: |+\n      x\n\n    status: sketch\n",
      "  - id: \"A1\"\n    name: a\n    status: sketch\n",
      "  - name: a\n    id: A1\n    status: sketch\n",
      "  - id: A1\n    name: a\n    note: 'it''s fine'\n    status: sketch\n",
      "  - {id: A1, name: a}\n",
    ]
    for (const s of shapes) {
      const src = wrap(s)
      const before = block(src).modules[0]
      const r = foldCurriculum(src, A("- A1 (a): Garder: ok"), { date: DATE, author: AUTHOR })
      if (r.source === src) { expect(r.rejected.length).toBeGreaterThan(0); continue }
      const after = block(r.source).modules[0]
      const { status: _s, note: _n, ...restBefore } = before
      const { status: s2, note: n2, ...restAfter } = after
      expect(restAfter).toEqual(restBefore)
      expect(s2).toBe("agreed")
      expect(String(n2)).toEndWith("Ada : ok")
    }
  })
})

describe("foldCurriculum: leftovers of the review probes", () => {
  const real = "```board-curriculum\nmodules:\n  - id: A1\n    name: real\n    status: sketch\n```\n"
  test("an example board-curriculum fence inside a longer fence is not the block", () => {
    const src = "````md\n```board-curriculum\nmodules:\n  - id: A1\n    name: ex\n```\n````\n\n" + real
    const r = foldCurriculum(src, "### Modules\n- A1 (a): Garder\n", { date: DATE, author: AUTHOR })
    expect(r.source.slice(0, src.indexOf("\n\n"))).toBe(src.slice(0, src.indexOf("\n\n")))
    expect(r.source).toEndWith("    name: real\n    status: agreed\n```\n")
  })
  test("a note holding U+2028, U+2029 or a lone CR is folded, not rejected", () => {
    for (const c of [" ", " ", "\r"]) {
      const r = foldCurriculum(real, `### Modules\n- A1 (a): Retravailler: a${c}b\n`, { date: DATE, author: AUTHOR })
      expect(r.rejected).toEqual([])
      expect(mod(r.source, "A1").note).toBe(`Ada : a${c}b`)
    }
  })
})

// Second review: line endings, reasons, silences.
describe("foldCurriculum: line endings, reasons, silences", () => {
  const mk = (e1: string, e2: string) => "intro" + e1 + e1 + "```board-curriculum" + e2 + "tracks:" + e2 + "  - id: F" + e2 + "    name: X" + e2 + "modules:" + e2 + "  - id: A1" + e2 + "    name: a" + e2 + "    status: sketch" + e2 + "```" + e1 + "tail" + e1
  test("every line keeps its own ending; new lines take the ending of the line they follow", () => {
    for (const [e1, e2] of [["\n", "\r\n"], ["\r\n", "\n"], ["\n", "\n"], ["\r\n", "\r\n"]]) {
      const src = mk(e1!, e2!)
      const r = foldCurriculum(src, "### Modules\n- A1 (a): Garder: ok\n", { date: DATE, author: AUTHOR })
      expect(r.rejected).toEqual([])
      expect(r.source).toBe(src.replace(`    status: sketch${e2}`, `    note: "Ada : ok"${e2}    status: agreed${e2}`))
    }
  })
  test("a file without a final newline and a lone CR in prose come back as they were", () => {
    const src = "a\rb\n```board-curriculum\r\nmodules:\r\n  - id: A1\r\n    name: a\r\n```"
    const r = foldCurriculum(src, "### Modules\n- A1 (a): Garder\n", { date: DATE, author: AUTHOR })
    expect(r.source).toBe("a\rb\n```board-curriculum\r\nmodules:\r\n  - id: A1\r\n    name: a\r\n    status: agreed\r\n```")
  })
  const W = (mods: string) => "```board-curriculum\ntracks:\n  - id: F\n    name: X\nmodules:\n" + mods + "series:\n  - id: S1\n    name: n\n```\n"
  const reason = (src: string, ans: string) => { const r = foldCurriculum(src, "### Modules\n" + ans + "\n", { date: DATE, author: AUTHOR }); expect(r.source).toBe(src); return r.rejected.map((x) => x.reason).join(" | ") }
  test("a merge key, a quoted key, an anchored or aliased status or note is refused under its real name", () => {
    expect(reason(W("  - <<: {status: proposed}\n    id: A1\n    name: a\n"), "- A1 (a): Retravailler: x")).toContain("merge key")
    expect(reason(W("  - id: A1\n    name: a\n    \"status\": proposed\n"), "- A1 (a): Garder")).toContain("quoted key")
    expect(reason(W("  - id: A1\n    name: a\n    note: &n hello\n  - id: A2\n    name: b\n    note: *n\n"), "- A1 (a): Retravailler: add")).toContain("anchor or alias")
    expect(reason(W("  - id: A1\n    name: a\n    note: &n hello\n  - id: A2\n    name: b\n    note: *n\n"), "- A2 (b): Retravailler: add")).toContain("anchor or alias")
    // the key may carry a space before its colon, as the field reader allows (fold.ts:127)
    expect(reason(W("  - id: A1\n    name: a\n    note : &n hello\n  - id: A2\n    name: b\n    note : *n\n"), "- A2 (b): Retravailler: add")).toContain("anchor or alias")
    // an anchor or alias may also sit on the line after an empty key
    expect(reason(W("  - id: A1\n    name: a\n    note: &n hello\n  - id: A2\n    name: b\n    note:\n      *n\n"), "- A2 (b): Retravailler: add")).toContain("anchor or alias")
    expect(reason(W("  - id: A1\n    name: a\n    status:\n      &s sketch\n  - id: A2\n    name: b\n    status: *s\n"), "- A1 (a): Garder: ok")).toContain("anchor or alias")
    // with blank or comment-only lines between the key and the alias, and a comment after the key
    for (const gap of ["note:\n\n      *n", "note: # c\n      *n", "note:\n      # c\n      *n"])
      expect(reason(W(`  - id: A1\n    name: a\n    note: &n hello\n  - id: A2\n    name: b\n    ${gap}\n`), "- A2 (b): Retravailler: add")).toContain("anchor or alias")
  })
  test("a second board-curriculum block is named as ignored", () => {
    const src = W("  - id: A1\n    name: a\n") + "\n" + W("  - id: B1\n    name: b\n")
    const r = foldCurriculum(src, "### Modules\n- A1 (a): Garder\n", { date: DATE, author: AUTHOR })
    expect(r.folded.map((f) => f.id)).toEqual(["A1"])
    expect(r.rejected.map((x) => x.reason)).toEqual(["a second board-curriculum block in the source is ignored; fold edits the first"])
  })
  test("an answer stranded after free text past the section's end is reported, not dropped", () => {
    const r = foldCurriculum(W("  - id: A1\n    name: a\n  - id: A2\n    name: b\n"), "### Modules\n- A1 (a): Retravailler: x\n\nfree text no heading\n- A2 (b): Garder\n", { date: DATE, author: AUTHOR })
    expect(r.folded.map((f) => f.id)).toEqual(["A1"])
    expect(r.rejected).toEqual([{ line: "- A2 (b): Garder", reason: "an answer after the end of the ### Modules section (free text came first); not read" }])
  })
})

describe("foldCurriculum: the returned string, not only the line list", () => {
  const parses = (src: string) => Bun.YAML.parse(src.split("```board-curriculum\n")[1]!.split("\n```")[0]!) as any
  test("a source with no final newline and an unclosed fence gets a line of its own, never one glued to the last", () => {
    const s = "```board-curriculum\nmodules:\n  - id: A1\n    name: a"
    for (const ans of ["- A1 (a): Garder", "- A1 (a): Retravailler: x", "- A1 (a): Garder: x"]) {
      const r = foldCurriculum(s, `### Modules\n${ans}\n`, { date: DATE, author: AUTHOR })
      if (r.source === s) { expect(r.rejected.length).toBeGreaterThan(0); continue }
      const m = parses(r.source).modules[0]
      expect(m.name).toBe("a")
      if (ans.includes("Garder")) expect(m.status).toBe("agreed")
      if (ans.includes(": x")) expect(m.note).toBe("Ada : x")
    }
  })
  test("a quoted key on another field does not stop the fold; on status or note it still does", () => {
    const W = (f: string) => "```board-curriculum\nmodules:\n  - id: A1\n    name: a\n" + f + "```\n"
    const ok = foldCurriculum(W("    \"origin\": Oracle\n    status: sketch\n"), "### Modules\n- A1 (a): Garder\n", { date: DATE, author: AUTHOR })
    expect(ok.rejected).toEqual([])
    expect(ok.source).toContain("    status: agreed\n")
    const no = foldCurriculum(W("    \"status\": sketch\n"), "### Modules\n- A1 (a): Garder\n", { date: DATE, author: AUTHOR })
    expect(no.rejected.map((x) => x.reason).join()).toContain("quoted key")
  })
  test("a key written with a space before its colon is read as that field", () => {
    const s = "```board-curriculum\nmodules:\n  - id: A1\n    name: a\n    status : sketch\n```\n"
    const r = foldCurriculum(s, "### Modules\n- A1 (a): Garder\n", { date: DATE, author: AUTHOR })
    expect(r.rejected).toEqual([])
    expect(r.source).toContain("    status: agreed\n")
    expect(r.source).not.toContain("status : sketch")
  })
  test("without an author the note is signed by no one's name", () => {
    const r = foldCurriculum(SOURCE, answers("- I4 (x): Retravailler: n"), { date: DATE })
    expect(mod(r.source, "I4").note).toBe("Reader : n")
  })
})
