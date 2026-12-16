import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { Window } from "happy-dom"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildMeeting, partLayout } from "./Meeting.ts"
import { MeetingError, clockOf, parseMeeting, recordingParts, takeSpans } from "./parse.ts"

// A meeting recorded in three parts, in the shape of the 17 November Lab journal: each chip names its part.
const dir = mkdtempSync(join(tmpdir(), "meeting-parts-"))
const files = ["p1.m4a", "p2.m4a", "p3.m4a"].map((f) => join(dir, f))
for (const f of files) writeFileSync(f, "")

const journal = (recording: string, body = "") => `---
template: meeting
lang: fr
${recording}
---

# Team meeting journal

**Date:** Tuesday 17 November 2026 (in three parts)

**Attendees:** Ana, Ben.

## TL;DR

Three topics.

## Updates

**The standalone module.** It owns its state. [P1 3 to 6m, 8 to 10m]

**The open course.** A course open to all. [P2 34 to 36m]

**The contribution table.** A file next to the license. [P3 5]

**Two moments.** Picked up later. [P1 12, P3 2]
${body}
## Decisions

- **LICENSE.md stays static.** The table goes elsewhere. [P3 6 to 8m]

## Actions

- **Ana:** create the table file. [P3 9]
`

const LIST = `recording:
  - path: "${files[0]}"
    start: "15:09"
    length: 55
  - path: "${files[1]}"
    start: "16:06"
    length: 53
  - path: "${files[2]}"
    label: "Part 3"
    start: "17:00"
    length: 18`

describe("minute chips that name their part", () => {
  test("a prefix names the part and holds until the next one", () => {
    expect(takeSpans("x [P2 34 à 36]").spans).toEqual([[34, 36, 2]])
    expect(takeSpans("x [P1 12, P3 5]").spans).toEqual([[12, 12, 1], [5, 5, 3]])
    expect(takeSpans("x [P1 3 à 6, 8 à 10]").spans).toEqual([[3, 6, 1], [8, 10, 1]])
    expect(takeSpans("x [P2 34 to 36m]").spans).toEqual([[34, 36, 2]])
  })
  test("a chip with no part reads as before, two numbers and no third", () => {
    const { spans } = takeSpans("x [62 to 67m]")
    expect(spans).toEqual([[62, 67]])
    expect(spans[0]!.length).toBe(2)
  })
  test("a part prefix needs its space, so a stray `P112` is not read as a chip", () => {
    expect(takeSpans("x [P112]").spans).toEqual([])
  })
})

describe("recording: as a list", () => {
  test("items with path, label, start and length", () => {
    const parts = recordingParts(LIST)
    expect(parts.map((p) => [p.n, p.label, p.start, p.length])).toEqual([[1, "P1", 909, 55], [2, "P2", 966, 53], [3, "Part 3", 1020, 18]])
  })
  test("bare paths, at the top level or indented", () => {
    expect(recordingParts(`recording:\n  - recordings/a.m4a\n  - "recordings/b c.m4a"`).map((p) => p.path)).toEqual(["recordings/a.m4a", "recordings/b c.m4a"])
    expect(recordingParts(`recording:\n- a.m4a\n- b.m4a\nkicker: x`).map((p) => p.path)).toEqual(["a.m4a", "b.m4a"])
  })
  test("a single recording: string is not a list of parts", () => {
    expect(recordingParts(`recording: recordings/a.m4a`)).toEqual([])
    expect(parseMeeting(`---\ntemplate: meeting\nrecording: recordings/a.m4a\n---\n\n# T\n`).parts).toEqual([])
  })
  test("clock times", () => {
    expect([clockOf("16:06"), clockOf("16h06"), clockOf("16 h 06"), clockOf("25:00"), clockOf("4 pm")]).toEqual([966, 966, 966, null, null])
  })
  test("a bad item fails with what to write", () => {
    expect(() => recordingParts(`recording:\n  - path: a.m4a\n    start: soon`)).toThrow(/start `soon` is not a clock time/)
    expect(() => recordingParts(`recording:\n  - path: a.m4a\n    speaker: Tibi`)).toThrow(/not one of path, label, start, length/)
    expect(() => recordingParts(`recording:\n  - label: P1`)).toThrow(/item 1 has no path/)
  })
})

describe("parseMeeting on a meeting in parts", () => {
  test("parts and chips are read together", () => {
    const m = parseMeeting(journal(LIST))
    expect(m.parts.length).toBe(3)
    expect(m.frontmatter.recording).toBe("")
    const entry = m.sections.find((s) => s.kind === "prose")!.blocks.find((b) => b.type === "entry" && b.lead === "Two moments")!
    expect(entry.type !== "sub" && entry.spans).toEqual([[12, 12, 1], [2, 2, 3]])
    expect(m.actions[0]!.spans).toEqual([[9, 9, 3]])
  })
  test("a chip without its part fails the build on a journal in parts", () => {
    const src = journal(LIST, "\n**No part.** A bare reference. [34]\n")
    expect(() => parseMeeting(src)).toThrow(MeetingError)
    expect(() => parseMeeting(src)).toThrow(/"No part" \[34\] does not say which recording: this meeting is in 3 parts, so write it \[P1 34\]/)
  })
  test("a chip naming a part the journal does not list fails the build", () => {
    expect(() => parseMeeting(journal(LIST, "\n**Too far.** Part four. [P4 1]\n"))).toThrow(/names part 4, but `recording:` lists 3/)
  })
  test("a chip naming a part on a journal with one recording fails the build", () => {
    expect(() => parseMeeting(journal(`recording: ${files[0]}`))).toThrow(/declares no parts: write `recording:` as a list/)
  })
})

describe("the timeline of a meeting in parts", () => {
  const out = join(dir, "board.html")
  test("by clock: each part at its start, the gap between recordings shown", () => {
    const lay = partLayout(parseMeeting(journal(LIST)))
    expect(lay.map((x) => [x.at, x.length])).toEqual([[0, 55], [57, 53], [111, 18]])
    const html = buildMeeting(journal(LIST), { out, source: "j.md" })
    const total = 111 + 18
    const left = (min: number) => `left:${((min / total) * 100).toFixed(2)}%`
    // P2 34 sits 57 + 34 minutes into the meeting, P3 5 at 111 + 5
    expect(html).toContain(`<a class="seg tone-0" href="#updates--2" style="${left(57 + 34)}`)
    expect(html).toContain(`<a class="seg tone-0" href="#updates--3" style="${left(111 + 5)}`)
    expect(html).toContain(`<span class="seg gap" style="${left(55)};width:${((2 / total) * 100).toFixed(2)}%" title="entre deux enregistrements, 16:04–16:06"`)
    expect(html).toContain(`<div class="mparts"><span style="left:0.00%`)
    expect(html).toContain(">Part 3 · 17:00</span>")
  })
  test("by clock: a length: that runs past the next part's start is clamped to the gap", () => {
    const over = LIST.replace("length: 55", "length: 70")
    const lay = partLayout(parseMeeting(journal(over)))
    expect(lay.map((x) => [x.at, x.length])).toEqual([[0, 57], [57, 53], [111, 18]])
    expect(buildMeeting(journal(over), { out, source: "j.md" })).not.toContain('title="entre deux enregistrements, 16:04')
  })
  test("without clock times: end to end, lengths from length: or from the last chip", () => {
    const src = journal(`recording:\n  - ${files[0]}\n  - path: ${files[1]}\n    length: 40\n  - ${files[2]}`)
    const lay = partLayout(parseMeeting(src))
    // P1's last chip is P1 12 (ends at minute 13), P2 has length 40, P3's last chip is P3 9
    expect(lay.map((x) => [x.at, x.length])).toEqual([[0, 13], [13, 40], [53, 10]])
    expect(buildMeeting(src, { out, source: "j.md" })).not.toContain('class="seg gap"')
  })
  test("each part keeps its own minutes on the ticks", () => {
    const html = buildMeeting(journal(LIST), { out, source: "j.md" })
    const ticks = /<div class="ticks">([\s\S]*?)<\/div>/.exec(html)![1]!
    expect([...ticks.matchAll(/>(\d+m)</g)].map((x) => x[1])).toEqual(["0m", "30m", "0m", "30m", "0m"])
  })
})

describe("the player of a meeting in parts", () => {
  const out = join(dir, "board.html")
  test("one audio element, a button per part, chips that name their part", () => {
    const html = buildMeeting(journal(LIST), { out, source: "j.md" })
    expect(html).toContain('<audio id="recp" controls preload="metadata" data-p="1" src="p1.m4a"></audio>')
    expect(html).toContain('<button type="button" class="rec-part" data-p="3" data-src="p3.m4a">Part 3</button>')
    expect(html).toContain('<button class="chip" type="button" data-t="34" data-p="2">P2 34–36m</button>')
    expect(html).toContain('data-span="P1 12-P1 12,P3 2-P3 2"')
    expect(html).toMatch(/<body(?: data-lang="\w+")? class="meeting has-rec">/)
    expect(html).toContain("window.MEETING_PARTS_L=")
    expect(html).not.toContain('id="rec"')
  })
  test("a part whose file is not on this machine is shown, disabled", () => {
    const src = journal(LIST.replace(files[1]!, join(dir, "absent.m4a")))
    const html = buildMeeting(src, { out, source: "j.md" })
    expect(html).toContain(`<button type="button" class="rec-part" data-p="2" disabled title="Cet enregistrement n'est pas sur cette machine">P2</button>`)
  })
  test("no file on this machine: no player, the timeline stays", () => {
    const src = journal(files.reduce((s, f, i) => s.replace(f, join(dir, `gone${i}.m4a`)), LIST))
    const html = buildMeeting(src, { out, source: "j.md" })
    expect(html).not.toContain('id="recp"')
    expect(html).toContain('<div class="mparts">')
  })
  test("a public build carries no recording and no path", () => {
    const html = buildMeeting(journal(LIST), { out, source: "j.md", public: true })
    expect(html).not.toContain('id="recp"')
    expect(html).not.toContain("data-src")
    expect(html).not.toContain(".m4a")
    expect(html).not.toContain(dir)
    expect(html).toContain('<div class="mparts">')
  })
  test("a journal with one recording carries nothing of the parts", () => {
    const html = buildMeeting(journal(`recording: ${files[0]}`).replace(/\[P\d+ /g, "[").replace(/, P\d+ /g, ", "), { out, source: "j.md" })
    expect(html).toContain('<audio id="rec" controls preload="metadata" src="p1.m4a"></audio>')
    for (const s of ["recp", "rec-part", "mparts", "MEETING_PARTS_L", "data-p=", ".rec-parts{"]) expect(html).not.toContain(s)
  })
})

describe("the runtime of a meeting in parts, in a DOM", () => {
  const GLOBALS = ["window", "document", "location", "localStorage", "navigator", "history", "addEventListener", "setTimeout", "clearTimeout", "Event"]
  function open(src: string) {
    const out = join(dir, "dom.html")
    const html = buildMeeting(src, { out, source: "dom.md" })
    const w = new Window({ url: "http://localhost/dom.html" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    w.BRAINSTORM_KEY = "brainstorm:dom.html"
    w.MEETING_TITLE = "T"
    w.MEETING_L = JSON.parse(/window\.MEETING_L=(\{.*?\});/.exec(html)![1]!)
    w.MEETING_PARTS_L = JSON.parse(/window\.MEETING_PARTS_L=(\{.*?\});/.exec(html)![1]!)
    w.HTMLElement.prototype.scrollIntoView = () => {}
    w.HTMLMediaElement.prototype.play = () => Promise.resolve()
    w.HTMLMediaElement.prototype.load = () => {}
    const run = (code: string) => new Function(...GLOBALS, code)(...GLOBALS.map((k) => (k === "window" ? w : k === "addEventListener" ? w.addEventListener.bind(w) : w[k])))
    const shared = [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((x) => x[1]!).filter((c) => /NB\.pinKeys|window\.NB\s*=|NB_PINS_OFF/.test(c) && !c.includes("MEETING_L"))
    for (const code of shared) run(code)
    run(readFileSync(join(import.meta.dir, "meeting.js"), "utf8"))
    run(readFileSync(join(import.meta.dir, "meeting.parts.js"), "utf8"))
    return w
  }
  test("a chip in another part loads that part's file and names the moment in the address", () => {
    const w = open(journal(LIST))
    const audio = w.document.getElementById("recp")
    expect(audio.dataset.p).toBe("1")
    w.document.querySelector('.chip[data-p="2"]').click()
    expect(audio.dataset.p).toBe("2")
    expect(audio.getAttribute("src")).toBe("p2.m4a")
    expect(w.location.hash).toBe("#t=p2:2040")
    expect(w.document.querySelector('.rec-part[data-p="2"]').classList.contains("on")).toBe(true)
    expect(w.document.querySelector('.rec-part[data-p="1"]').classList.contains("on")).toBe(false)
  })
  test("two quick chips in different parts: the second file seeks to the second chip, not the first", () => {
    const w = open(journal(LIST))
    const audio = w.document.getElementById("recp")
    const seeks: number[] = []
    Object.defineProperty(audio, "currentTime", { configurable: true, get: () => seeks[seeks.length - 1] ?? 0, set: (v: number) => void seeks.push(v) })
    w.document.querySelector('.chip[data-p="2"]').click()
    w.document.querySelector('.chip[data-p="3"]').click()
    expect(audio.getAttribute("src")).toBe("p3.m4a")
    audio.dispatchEvent(new w.Event("loadedmetadata"))
    audio.dispatchEvent(new w.Event("loadedmetadata"))
    // one seek, to P3 5: the first chip's wait was dropped, and a wait runs once
    expect(seeks).toEqual([5 * 60])
  })
  test("the export names each chip's part as the journal does", () => {
    const w = open(journal(LIST))
    w.document.querySelector('[data-kind="decision"] [data-react="agree"]').click()
    const ta = w.document.querySelector('textarea.note[data-id="updates--4"]')
    ta.value = "to review"
    ta.dispatchEvent(new w.Event("input"))
    const a = w.brainstormAnswers()
    expect(a).toContain("- **LICENSE.md stays static** [P3 6-8]: d'accord")
    expect(a).toContain("- **Two moments: Picked up later.** [P1 12, P3 2]: to review")
  })
})
