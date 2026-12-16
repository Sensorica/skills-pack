/**
 * shared/writeboard.ts: the one function every writer of a compiled board calls. A page written with a bare `writeFileSync` skips the
 * link-preview step and its PR and issue links show only the browser's title tooltip; that is how the release board
 * lost its cards. Route the write through `writeBoardFile` and the cards come with it, for whatever the page links to.
 *
 *   writeBoardFile(file, html, previewFlags(argv))     a template's own CLI, a rebuild, a session page
 *   writeBoardFile(file, html, { ...flags, runtime: true })
 *                                                       a page that is not a niceboard and has no card runtime of its
 *                                                       own (session board, plain reading page): the runtime rides in
 *                                                       with the data, and only when there is a card to show
 *
 * a file not included in this pack fails when a writer under `skills/*` writes board HTML any other way.
 */
import { writeFileSync } from "node:fs"
import { LINKPREVIEW_HTML, withLinkPreviews, type GatherOptions } from "./linkpreview.ts"
import { PLACE_HTML } from "./place.ts"

export type BoardWriteOptions = GatherOptions & {
  /** the page has no `ERRS_HTML` block: give it the card runtime when (and only when) it carries card data */
  runtime?: boolean
}

/** `--no-gh` and `--public`, read from a CLI's argv the way Board.ts reads them. */
export function previewFlags(argv: readonly string[]): { noGh: boolean; public: boolean } {
  return { noGh: argv.includes("--no-gh"), public: argv.includes("--public") }
}

const DATA_TAG = '<script type="application/json" id="nb-link-previews">'

/** The page with its cards embedded; unchanged when no link has one. */
export function withBoardPreviews(html: string, o: BoardWriteOptions = {}): string {
  const { runtime, ...gather } = o
  const out = withLinkPreviews(html, gather)
  if (!runtime || out === html || out.includes('id="nblp-css"')) return out
  const at = out.lastIndexOf(DATA_TAG)
  const rt = `${PLACE_HTML}\n${LINKPREVIEW_HTML}\n`
  return at < 0 ? out : out.slice(0, at) + rt + out.slice(at)
}

/** Write a compiled board: the page with its PR, issue and merge request cards. */
export function writeBoardFile(file: string, html: string, o: BoardWriteOptions = {}): void {
  writeFileSync(file, withBoardPreviews(html, o))
}
