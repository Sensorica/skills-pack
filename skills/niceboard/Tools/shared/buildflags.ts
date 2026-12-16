// shared/buildflags.ts: the flags a board was built with, recorded in its page.
// A page is rebuilt later from its source (a newer Niceboard, a lifecycle sync, the Herdr boards list); a rebuild that
// forgets --public or --no-drawer changes what the page is, and a public page can start leaking paths. The flags that
// change the page's content ride in its head, as one comment, in one fixed order, written without the leading dashes
// (a comment may not hold `--`). A page built with none carries no comment, so it is byte-for-byte what it was.
// The Herdr kit reads this line with its own copy of the list (soushui/herdr/kit/core/boards.ts, flagsOf): change both.

/** The flags that decide what a page holds, in the order they are recorded. */
export const BUILD_FLAGS = ["--public", "--no-diagrams", "--no-sketch", "--no-drawer"] as const

/** The page with the flags of `argv` that shape it named in its head; unchanged when it has none or no head. */
export function withBuildFlags(html: string, argv: readonly string[]): string {
  const used = BUILD_FLAGS.filter((f) => argv.includes(f))
  if (!used.length || !html.includes("</head>") || html.includes("<!-- built-with: ")) return html // a page already stamped keeps its line
  return html.replace("</head>", `<!-- built-with: ${used.map((f) => f.slice(2)).join(" ")} -->\n</head>`)
}

/** The flags a page records, in the recorded order; any word that is not one of ours is ignored. */
export function buildFlagsOf(html: string): string[] {
  const named = /<!-- built-with: ([a-z -]*) -->/.exec(html)?.[1]?.split(" ") ?? []
  return BUILD_FLAGS.filter((f) => named.includes(f.slice(2)))
}
