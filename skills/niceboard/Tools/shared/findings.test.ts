// shared/findings: the one reading of a finding and the one card, row, badge and export line every board draws (#1029)
import { describe, expect, test } from "bun:test"
import { parseFinding } from "./findings.ts"
const FD = require("./findings.js")

const fail = (why: string): never => { throw new Error(why) }
const text = (html: string) => html.replace(/<[^>]+>/g, "")

describe("parseFinding", () => {
  test("defaults as the PR board always had them: f<n>, the new side, verified", () => {
    expect(parseFinding({ severity: "low", file: "a/b.ts", line: 3, title: "t" }, 0, 4, fail)).toEqual({ id: "f5", severity: "low", file: "a/b.ts", line: 3, side: "new", status: "verified", title: "t", body: "" })
  })
  test("keeps an id, the old side, plausible and revised", () => {
    const f = parseFinding({ id: "x", severity: "nit", file: "a.ts", line: 1, side: "old", status: "plausible", title: "t", body: "b", revised: "r" }, 0, 0, fail)
    expect([f.id, f.side, f.status, f.body, f.revised]).toEqual(["x", "old", "plausible", "b", "r"])
  })
  test("words a bad item the same for every board", () => {
    expect(() => parseFinding({ severity: "huge", file: "a.ts", line: 1, title: "t" }, 1, 1, fail)).toThrow('"item 2.severity" must be one of critical, high, medium, low, nit')
    expect(() => parseFinding({ severity: "low", file: "a.ts", line: -1, title: "t" }, 0, 0, fail)).toThrow('item 1: "line" must be a positive integer')
    expect(() => parseFinding({ severity: "low", file: "a.ts", line: 1 }, 0, 0, fail)).toThrow('"item 1.title" must be a non-empty string')
  })
})

describe("NB.findings", () => {
  const f = { id: "f1", severity: "high", file: "src/a.ts", line: 7, side: "new", status: "verified", title: "<code>x</code> leaks", body: "<p>why</p>" }
  test("the card: severity, title, status, body, keep, dismiss, reply; a dismissed one folds", () => {
    const h = FD.card(f, { react: "dismiss" })
    expect(h).toStartWith('<div class="ann high dismissed" id="ann-f1" data-f="f1"><div class="ann-h"><span class="badge high">high</span><b><code>x</code> leaks</b><span class="who">the agent · verified</span></div><div class="body"><p>why</p></div>')
    expect(h).toContain('data-react="agree">✓ keep</button><button type="button" class="chip on" data-react="dismiss">✕ dismiss</button><button type="button" class="chip" data-reply>💬 reply</button>')
  })
  test("a board's own slots replace the defaults", () => {
    const h = FD.card(f, {}, { sev: "low", pick: "<i>pick</i>", body: "", edit: "<e/>", state: "<s/>", tail: "<t/>" })
    expect(h).toBe('<div class="ann low" id="ann-f1" data-f="f1"><div class="ann-h"><i>pick</i><b><code>x</code> leaks</b><span class="who">the agent · verified</span></div><div class="acts-row"><button type="button" class="chip" data-react="agree">✓ keep</button><e/><button type="button" class="chip" data-react="dismiss">✕ dismiss</button><button type="button" class="chip" data-reply>💬 reply</button><s/></div><t/></div>')
  })
  test("the badge is the worst severity with the count; the export line names what the reader did", () => {
    expect(FD.badge([{ severity: "nit" }, { severity: "medium" }])).toBe('<span class="badge medium" title="2 finding(s)">2</span>')
    expect(FD.badge([])).toBe("")
    expect(FD.line(f, "high", { react: "agree" }, "", text)).toBe("- f1 (high, `src/a.ts:7`) x leaks: keep")
    expect(FD.line(f, "high", {}, "why not", text)).toBe("- f1 (high, `src/a.ts:7`) x leaks: reply. why not")
  })
  test("state follows a finding renumbered by a new round", () => {
    const st: any = { findings: { f1: { react: "agree" } }, findingIds: {}, orphans: {}, taken: {} }
    FD.stamp(st, [f], text)
    const next = [{ ...f, id: "f2" }, { ...f, id: "f1", title: "another" }]
    expect(FD.reconcile(st, next, text)).toBe(true)
    expect(st.findings.f2).toEqual({ react: "agree" })
    expect(st.findings.f1).toBeUndefined()
  })
})
