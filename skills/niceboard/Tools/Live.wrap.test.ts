// A long drawer message reaches the watching session whole.
// The watcher cuts one very long notification line, so the tail wraps any MORE line past MORE_WIDTH characters at word
// boundaries into `MORE ↪ <rest>` continuation lines; joining each continuation to the line before it, as is, gives the line back.
import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as Live from "./Live.ts"

const { answerLines, drain, event } = Live
// read through the namespace so the file loads, and fails on its claims, before MORE_WIDTH exists
const MORE_WIDTH: number = (Live as { MORE_WIDTH?: number }).MORE_WIDTH ?? 300

const CONT = "MORE ↪ "
/** The watcher cuts each stdout line at 500 UTF-16 units, before escaping, and trims trailing whitespace (review of #909, measured). */
const WATCHER_CUT = 500
const fits = (lines: string[]) => { for (const l of lines) expect(l.length).toBeLessThanOrEqual(WATCHER_CUT) }
const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

/** The message lines back from the tail's MORE lines: a `MORE ↪ ` line continues the line before it. */
function unwrap(lines: string[]): string[] {
  const out: string[] = []
  for (const l of lines.filter((x) => x.startsWith("MORE "))) {
    if (l.startsWith(CONT)) out[out.length - 1] += l.slice(CONT.length)
    else out.push(l.slice("MORE ".length))
  }
  return out
}

const withDir = (f: (dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "livewrap-"))
  try { f(dir) } finally { rmSync(dir, { recursive: true, force: true }) }
}

/** About 2000 characters on one line, words of several lengths, accents included, like a long drawer message. */
function longLine(n = 2000): string {
  const words = ["nixos-holochain", "visualisation", "et", "management", "du", "réseau", "pair-à-pair", "council", "Kanban", "d’accord"]
  const out: string[] = []
  for (let i = 0; out.join(" ").length < n; i += 1) out.push(`${words[i % words.length]}${i}`)
  return out.join(" ").slice(0, n)
}

describe("a long MORE line is wrapped, never cut", () => {
  test("a 2000-char single-line CHAT comes out complete across continuation lines", () => withDir((dir) => {
    const text = longLine()
    expect(text.length).toBe(2000)
    event(dir, { kind: "CHAT", board: "x.html", text })
    const out = drain(dir)
    // the header still counts the message's lines, not the printed ones
    expect(out[0]).toMatch(/^CHAT \d\d:\d\d:\d\d x\.html 1 lines$/)
    const more = out.slice(1)
    expect(more.length).toBeGreaterThan(1)
    expect(more[0]!.startsWith("MORE ") && !more[0]!.startsWith(CONT)).toBe(true)
    for (const l of more.slice(1)) expect(l.startsWith(CONT)).toBe(true)
    for (const l of more) expect(l.length).toBeLessThanOrEqual(MORE_WIDTH + CONT.length)
    fits(out)
    expect(unwrap(more)).toEqual([text])
    // at word boundaries: every continuation opens with the space it was broken before, and no piece ends with one
    for (const l of more.slice(1)) expect(l.startsWith(`${CONT} `)).toBe(true)
    for (const l of more) expect(l.endsWith(" ")).toBe(false)
  }))

  test("a multi-line SEND keeps its short lines unchanged and wraps only the long one", () => withDir((dir) => {
    const long = longLine(700)
    const text = ["## the user's answers: t", "", long, "- **2.** short"].join("\n")
    event(dir, { kind: "SEND", board: "x.html", text })
    const out = drain(dir)
    expect(out[0]).toMatch(/^SEND .* x\.html 4 lines$/)
    expect(out.slice(1, 3)).toEqual(["MORE ## the user's answers: t", "MORE "])
    expect(out.at(-1)).toBe("MORE - **2.** short")
    // the 700-char line is printed in three pieces at least, the first a plain MORE line, the rest continuations
    expect(out.length).toBeGreaterThanOrEqual(1 + 3 + 3)
    expect(out.slice(4, -1).every((l) => l.startsWith(CONT))).toBe(true)
    expect(unwrap(out.slice(1))).toEqual(text.split("\n"))
  }))

  test("a word longer than the width is split inside it, and still joins back", () => withDir((dir) => {
    const text = `start ${"x".repeat(MORE_WIDTH * 2 + 17)} end`
    event(dir, { kind: "CHAT", board: "x.html", text })
    const more = drain(dir).slice(1)
    for (const l of more) expect(l.length).toBeLessThanOrEqual(MORE_WIDTH + CONT.length)
    fits(more)
    expect(unwrap(more)).toEqual([text])
  }))

  test("an emoji line is budgeted in UTF-16 units: 350 x U+1F70D (700 units) fits the watcher, no surrogate split", () => withDir((dir) => {
    const text = "🜍".repeat(350)
    expect(text.length).toBe(700)
    event(dir, { kind: "CHAT", board: "x.html", text })
    const more = drain(dir).slice(1)
    expect(more.length).toBeGreaterThanOrEqual(3)
    fits(more)
    for (const l of more) expect(l).not.toMatch(loneSurrogate)
    expect(unwrap(more)).toEqual([text])
  }))

  test("an odd unit budget never splits a surrogate pair: one BMP letter then astral characters", () => withDir((dir) => {
    const text = `a${"🜍".repeat(400)}`
    event(dir, { kind: "CHAT", board: "x.html", text })
    const more = drain(dir).slice(1)
    fits(more)
    for (const l of more) expect(l).not.toMatch(loneSurrogate)
    expect(unwrap(more)).toEqual([text])
  }))

  test("a run of spaces at the break: the piece never ends in whitespace, so the watcher's trim loses nothing", () => withDir((dir) => {
    // the review's repro: the break falls inside the double space
    const text = `${"a".repeat(250)} ${"b".repeat(40)}  ${"c".repeat(100)}`
    event(dir, { kind: "CHAT", board: "x.html", text })
    const more = drain(dir).slice(1)
    expect(more.length).toBe(2)
    for (const l of more) expect(l).not.toMatch(/\s$/)
    // what arrives after the trim is what was printed
    expect(unwrap(more.map((l) => l.replace(/\s+$/, "")))).toEqual([text])
    // and a wider run, three spaces and a tab, the same
    const wide = `${"a".repeat(295)} \t  ${"d".repeat(50)}`
    event(dir, { kind: "CHAT", board: "x.html", text: wide })
    const w = drain(dir).slice(1)
    for (const l of w) expect(l).not.toMatch(/\s$/)
    expect(unwrap(w.map((l) => l.replace(/\s+$/, "")))).toEqual([wide])
  }))

  test("a line exactly at the width stays one line", () => withDir((dir) => {
    const text = "a".repeat(MORE_WIDTH)
    event(dir, { kind: "CHAT", board: "x.html", text })
    expect(drain(dir).slice(1)).toEqual([`MORE ${text}`])
  }))

  test("an answer in the reader's own words, long, is wrapped the same way", () => {
    const other = longLine(900)
    const out = answerLines("16:42:57", "x.html", { id: "q1", picks: ["a"], other })
    expect(out[0]).toBe("ANSWER 16:42:57 x.html q1 2 lines")
    expect(out[1]).toBe("MORE picked: a")
    expect(out.length).toBeGreaterThan(3)
    expect(unwrap(out.slice(1))).toEqual(["picked: a", `other: ${other}`])
  })
})
