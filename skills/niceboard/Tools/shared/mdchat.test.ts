import { expect, test } from "bun:test"
import { endQuotes, keepInPage, messageId, prepareChat } from "./mdchat.ts"

test("a quote stored HTML-escaped starts with a real >, at the start of a line only", () => {
  expect(prepareChat("&gt; 2) The Keep mine bar\n\nsee a &gt; b")).toBe("> 2) The Keep mine bar\n\nsee a &gt; b")
  expect(prepareChat("&gt;&gt; nested")).toBe(">> nested")
})
test("the doubled form is its quote alone; a conversation link on its own line is kept when no quote follows it", () => {
  const doubled = "[2) The Keep mine bar…](/f.html#liveMsgs)\n\n> 2) The Keep mine bar should only appear\n\nanswer"
  expect(prepareChat(doubled)).toBe("> 2) The Keep mine bar should only appear\n\nanswer")
  expect(prepareChat("[the list](/f.html#liveMsgs)\n\nno quote here")).toBe("[the list](/f.html#liveMsgs)\n\nno quote here")
  expect(prepareChat("[a \\] b](/f.html#liveMsgs)\n> q")).toBe("> q")
})
test("a message's id comes from its time, and a link to an anchor carries no target", () => {
  expect(messageId("2026-11-19T21:29:00.000Z")).toBe("liveMsg-20261119212900000")
  expect(keepInPage('<a href="#liveMsg-1" target="_blank" rel="noopener noreferrer">x</a><a href="https://e.com" target="_blank" rel="noopener noreferrer">y</a>')).toBe('<a href="#liveMsg-1">x</a><a href="https://e.com" target="_blank" rel="noopener noreferrer">y</a>')
})
test("a fenced code block is left as written, whatever it holds", () => {
  const code = "```\n&gt; inside\n[x](/f.html#liveMsgs)\n> q\n```"
  expect(prepareChat(code)).toBe(code)
  expect(prepareChat(code + "\n&gt; out")).toBe(code + "\n> out")
  expect(prepareChat("````\n```\n&gt; still inside\n````\n&gt; out")).toBe("````\n```\n&gt; still inside\n````\n> out")
})

// #1210, the user 2026-12-07 22:33: « > test » then a line under it, and the line was swallowed into the quote (markdown's lazy
// continuation). In a chat, a new line after a quote ends the quote.
test("a line typed right after a quote is not swallowed into it", () => {
  expect(prepareChat("> a\nb")).toBe("> a\n\nb")
  expect(prepareChat("> a\n> b\nc")).toBe("> a\n> b\n\nc")
  expect(prepareChat("> a\n\nb")).toBe("> a\n\nb")
  expect(prepareChat("```\n> a\nb\n```")).toBe("```\n> a\nb\n```")
})

// #1238: the live box and the Preview read the same rule, on the text as typed, and say where a blank line was added.
test("endQuotes adds the blank line after a quote and reports where, leaving fences and finished quotes alone", () => {
  expect(endQuotes("> a\nb")).toEqual({ text: "> a\n\nb", inserted: [4] })
  expect(endQuotes("> a\n> b\nc\n> d\ne").text).toBe("> a\n> b\n\nc\n> d\n\ne")
  for (const t of ["> a\n\nb", "> a\n> b", "> a", "```\n> a\nb\n```", "a\nb"]) expect(endQuotes(t)).toEqual({ text: t, inserted: [] })
})
test("a tilde fence and a fence indented up to three spaces are code too: no blank line inside, for the box, Preview and drawer", () => {
  for (const t of ["~~~\n> a\nb\n~~~", "  ```\n> a\nb\n  ```", "~~~~\n```\n> a\nb\n~~~~", "```\n~~~\n> a\nb\n```"]) {
    expect(endQuotes(t)).toEqual({ text: t, inserted: [] })
    expect(prepareChat(t)).toBe(t)
  }
  // the fence closes on its own character only, and the text after it is read again
  expect(endQuotes("~~~\nx\n~~~\n> a\nb").text).toBe("~~~\nx\n~~~\n> a\n\nb")
  expect(prepareChat("~~~\nx\n~~~\n> a\nb")).toBe("~~~\nx\n~~~\n> a\n\nb")
})
test("a backtick run whose info string holds a backtick is not a fence: the line after a quote below it still leaves the quote", () => {
  expect(endQuotes("```a`b\n> a\nb").text).toBe("```a`b\n> a\n\nb")
  expect(prepareChat("```a`b\n> a\nb")).toBe("```a`b\n> a\n\nb")
  // a tilde fence may hold a backtick in its info string, and is still code
  expect(endQuotes("~~~ a`b\n> a\nb\n~~~")).toEqual({ text: "~~~ a`b\n> a\nb\n~~~", inserted: [] })
})
