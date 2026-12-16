// A rebuild must never patch the page under an open pin or anything-else popup (2026-11-30 23:32). The hold is the popup
// alone: typing in a note or the tray still takes patches (Live.test.ts P1, Q2), focus still holds a reload behind the ready
// bar (B1b), and the behaviour itself is Live.test.ts P6. Run: bun test ./Live.patchbusy.test.ts
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"

const src = readFileSync(new URL("./Live.ts", import.meta.url), "utf8")
const fn = (name: string) => src.slice(src.indexOf(`function ${name}(`), src.indexOf("\nfunction ", src.indexOf(`function ${name}(`) + 1))

test("the version poll does not gate patches on busy(): a patch keeps typed text and focus, so typing does not hold it", () => {
  const poll = src.slice(src.indexOf('setInterval(function(){fetch("/live/version'))
  const start = poll.slice(0, poll.indexOf("patchTo()") + 9)
  expect(start).toContain("if(n&&n!==V&&!due&&!patching){if(E||!base)due=true;else patchTo()")
})

test("a patch is checked with the popup hold, and only a build that cannot be patched becomes due", () => {
  expect(fn("patchTo")).toContain("if(swap(t,popOpen())===false)due=true")
})

test("under the hold, swap returns before it changes anything in the page", () => {
  const s = fn("swap")
  const held = [...s.matchAll(/if\(hold\)return null;/g)].map((m) => m.index!)
  expect(held).toHaveLength(3)
  // the PR template's own swap, the in-place stylesheet swap, and the zone plan: each is preceded by its hold
  expect(held[0]!).toBeLessThan(s.indexOf("window.brainstormSwap(b,a)"))
  expect(held[1]!).toBeLessThan(s.indexOf("sw.forEach("))
  expect(held[2]!).toBeLessThan(s.indexOf("plan.forEach("))
})

test("popOpen() counts an open pin or any popup, and busy() still counts it", () => {
  expect(fn("popOpen")).toContain('.pinpop.on,.anypop.on')
  expect(fn("busy")).toContain("popOpen()")
})
