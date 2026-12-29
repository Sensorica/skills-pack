// The drawer chat opens taller: four rows and about 6rem, still resizable up to 40vh.
import { expect, test } from "bun:test"
import { inject } from "./Live.ts"

const BOARD = '<!doctype html><html><head></head><body><div class="zone"><div class="dec" data-d="1"><h3>1. Who?</h3><label><input type="radio" name="d1" value="A">A</label></div></div><script>window.BRAINSTORM_KEY="brainstorm:x.html"</script></body></html>'
test("the chat box opens four rows tall, at least 6rem, resizable to 40vh", () => {
  const out = inject(BOARD, "/d/x.html", "1")
  expect(out).toMatch(/<textarea rows="4" placeholder="General comments for the agent/)
  const css = /liveChat textarea\{([^}]*)\}/.exec(out)![1]!
  expect(css).toContain("min-height:6rem")
  expect(css).toContain("resize:vertical")
  expect(css).toContain("max-height:40vh")
})
