// A markdown image must load without a scroll. It was `loading="lazy"` with no width or height inside an inline-block
// span: a lazy image outside the viewport has no box, the span shrank to the image's border (2px) and the picture was
// never asked for. Measured in a real Chrome: an image 2700px down stayed `complete: false`, natural size 0x0, box 2x2.
// Headless Chrome does not defer a lazy image the way a window does, so the guard here is the markup: a board's
// pictures have no size to reserve, so none of them may be lazy.
import { describe, expect, test } from "bun:test"
import { buildBoard, parseBoard } from "./Board.ts"
import { inline } from "./render/RenderMarkdown.ts"

const build = (src: string) => buildBoard(parseBoard(src), { out: "/tmp/imgload.html", source: "b.md", noDiagrams: true, noSketch: true })

describe("a markdown image is loaded, never lazy", () => {
  test("the picture in a board's text, in a table cell and under a link is eager", () => {
    const html = build("# T\n\n## Z\n\nText ![a](shot.png) here.\n\n| a | b |\n|---|---|\n| ![cell](shot.png) | x |\n\n[![linked](shot.png)](https://example.test/p)\n")
    const imgs = [...html.matchAll(/<img src="shot\.png"[^>]*>/g)].map((m) => m[0])
    expect(imgs.length).toBe(3)
    for (const i of imgs) expect(i, i).toContain('loading="eager"')
    expect(html).not.toContain('loading="lazy"')
  })

  test("the inline renderer used by every page says the same", () => {
    expect(inline("![a](shot.png)")).toContain('loading="eager"')
    expect(inline("![a](shot.png)")).not.toContain("lazy")
  })
})
