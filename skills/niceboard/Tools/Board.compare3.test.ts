// A compare of three options: `middle` is a third card, never
// combined with `between`, and every output (board, plain page) carries all three.
import { describe, expect, test } from "bun:test"
import { parseBlock, parseBoard, toMarkdown } from "./Board.ts"
import { toBoardDoc } from "./shared/board-doc.ts"

const side = (t: string) => `  title: "${t}"\n  who: "who ${t}"\n  items:\n    - "item ${t}"\n`
const yaml = (extra = "") => `left:\n${side("A")}middle:\n${side("B")}right:\n${side("C")}${extra}`

describe("board-compare with three cards", () => {
  test("middle parses as a full side", () => {
    const seg = parseBlock("compare", yaml(), 1)
    expect(seg.kind).toBe("compare")
    if (seg.kind !== "compare") return
    expect(seg.value.middle).toEqual({ title: "B", who: "who B", items: ["item B"] })
  })

  test("middle with between is refused", () => {
    expect(() => parseBlock("compare", yaml('between: "vs"\n'), 1)).toThrow(/exclude each other/)
  })

  test("two cards still parse without middle", () => {
    const seg = parseBlock("compare", `left:\n${side("A")}right:\n${side("C")}between: "vs"\n`, 1)
    if (seg.kind !== "compare") throw new Error("not a compare")
    expect(seg.value.middle).toBeUndefined()
  })

  test("the plain page carries the three cards in order", () => {
    const md = toMarkdown(parseBoard("---\n---\n# T\n\n## Z\n\n```board-compare\n" + yaml() + "```\n"))
    const [a, b, c] = ["**A**", "**B**", "**C**"].map((x) => md.indexOf(x))
    expect(a).toBeGreaterThan(-1)
    expect(b).toBeGreaterThan(a)
    expect(c).toBeGreaterThan(b)
  })

  test("board.json titles the figure with the same three names as the figcaption", () => {
    const b = parseBoard("---\n---\n# T\n\n## Z\n\n```board-compare\n" + yaml() + "```\n")
    const doc = toBoardDoc(b, { source: "t.md", html: "t.html", keys: new Map(), anchors: new Map() })
    const titles = JSON.stringify(doc).match(/"kind":"compare","title":"([^"]*)"/)
    expect(titles?.[1]).toBe("A · B · C")
  })
})
