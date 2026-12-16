// A board-sketch `scene:` opens a real Excalidraw file inside the board: the compiler inlines it, never fetches it.
import { describe, expect, test } from "bun:test"
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BoardError, buildBoard, parseBoard } from "./Board.ts"

const dir = mkdtempSync(join(tmpdir(), "board-scene-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#000}")
mkdirSync(join(dir, "sub"))
const scene = {
  type: "excalidraw", version: 2,
  elements: [
    { id: "room", type: "rectangle", x: 340, y: 120, width: 200, height: 90 },
    { id: "label", type: "text", x: 360, y: 150, width: 80, height: 25, text: "Salon", originalText: "Salon" },
    { id: "gone", type: "rectangle", x: 0, y: 0, width: 5, height: 5, isDeleted: true },
  ],
  appState: { viewBackgroundColor: "#faf6ec" },
  files: { f1: { id: "f1", mimeType: "image/png", dataURL: "data:image/png;base64,AAAA" } },
}
writeFileSync(join(dir, "plan.excalidraw"), JSON.stringify(scene))
writeFileSync(join(dir, "sub", "plan.excalidraw"), JSON.stringify(scene))
writeFileSync(join(dir, "broken.excalidraw"), "{ not json")
writeFileSync(join(dir, "noelements.excalidraw"), JSON.stringify({ type: "excalidraw" }))

const board = (yaml: string) => parseBoard("# T\n\n## Z\n\n```board-sketch\n" + yaml + "```\n")
const build = (yaml: string, base = dir) =>
  buildBoard(board(yaml), { out: join(dir, "o.html"), source: "b.md", sourcePath: join(base, "b.md"), themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
const decode = (html: string) => JSON.parse(Buffer.from(/data-scene="([^"]+)"/.exec(html)![1]!, "base64").toString("utf8"))

describe("board-sketch scene", () => {
  test("the box carries the file's live elements, files and background, inlined", () => {
    const html = build("scene: plan.excalidraw\n")
    const s = decode(html)
    expect(s.elements.map((e: any) => e.id)).toEqual(["room", "label"])
    expect(s.elements[0]).toMatchObject({ x: 340, y: 120, width: 200, height: 90 })
    expect(s.files.f1.mimeType).toBe("image/png")
    expect(s.background).toBe("#faf6ec")
    expect(html).not.toContain("plan.excalidraw")
  })

  test("the path is relative to the board's source, not to the current directory", () => {
    expect(() => build("scene: plan.excalidraw\n", join(dir, "sub"))).not.toThrow()
    expect(() => build("scene: sub/plan.excalidraw\n")).not.toThrow()
  })

  test("a scene wins over a seed: the box carries data-scene and no data-seed", () => {
    const html = build("scene: plan.excalidraw\nseed:\n  - text: x\n")
    expect(html).toContain("data-scene=")
    expect(html).not.toContain("data-seed=")
  })

  test("without a scene the box is unchanged", () => {
    const html = build("seed:\n  - text: x\n")
    expect(html).toContain("data-seed=")
    expect(html).not.toContain("data-scene=")
  })

  test("a missing file is a build error naming the path", () => {
    expect(() => build("scene: nope.excalidraw\n")).toThrow(BoardError)
    expect(() => build("scene: nope.excalidraw\n")).toThrow(/nope\.excalidraw/)
  })

  test("an invalid file is a build error naming the path", () => {
    expect(() => build("scene: broken.excalidraw\n")).toThrow(/broken\.excalidraw.*not valid JSON/)
    expect(() => build("scene: noelements.excalidraw\n")).toThrow(/noelements\.excalidraw.*no "elements" list/)
  })

  test("a scene is a plain path, never a URL or an empty value", () => {
    expect(() => board("scene: \"https://x.test/a.excalidraw\"\n")).toThrow(/scene must be a path/)
    expect(() => board("scene: \"\"\n")).toThrow(/scene/)
  })
})
