import { describe, expect, test } from "bun:test"
import { markLeads } from "./Interfaces.ts"

describe("intro paragraphs that open on bold text", () => {
  test("a paragraph opening on bold text is marked as a lead", () => {
    expect(markLeads("<p><strong>Le partage selon H1.</strong> Hermes tient le look.</p>")).toBe('<p class="lead"><strong>Le partage selon H1.</strong> Hermes tient le look.</p>')
  })
  test("a bold word in mid-sentence leaves its paragraph untouched", () => {
    const html = "<p>Each test is <strong>red</strong> first.</p>"
    expect(markLeads(html)).toBe(html)
  })
})
