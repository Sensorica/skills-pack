// board.json: the declarative form of a board, drawn from the same tree as board.html (demo#828, #829; J1 to J4).
// The contract is one Effect Schema value (Schema and synchronous decoding only, no fibers): the TypeScript types and
// the exported JSON Schema (board.schema.json) both come out of it, never the other way round (J2).
// toBoardDoc lives in board-doc.ts, which takes only types from here, so a Board.ts build never loads effect.
import { writeFileSync } from "node:fs"
import { JSONSchema, ParseResult, Schema } from "effect"
import { SCHEMA_ID } from "./board-doc.ts"

export { SCHEMA_ID, toBoardDoc, type BuiltAt } from "./board-doc.ts"

const Id = Schema.String.pipe(Schema.minLength(1))
/** The fragment board.html carries for this element, so a placeholder opens the page at it (B3). */
const Anchor = Schema.String.pipe(Schema.pattern(/^[A-Za-z][\w:.-]*$/))

const Option = Schema.Struct({ pick: Schema.String, effect: Schema.String })

export const DecisionBlock = Schema.Struct({
  type: Schema.Literal("decision"),
  id: Id, // the element key board.html carries (data-nk): one pick on both targets
  anchor: Anchor,
  q: Schema.String,
  context: Schema.String,
  options: Schema.Array(Option).pipe(Schema.minItems(1)),
  lean: Schema.optional(Schema.Int),
  tick: Schema.optional(Schema.Boolean),
})

export const ReplyBlock = Schema.Struct({
  type: Schema.Literal("reply"),
  id: Id,
  anchor: Anchor,
  to: Schema.String,
  hint: Schema.optional(Schema.String),
})

/** CommonMark only; a reader renders it with raw HTML off (J3). */
export const MarkdownBlock = Schema.Struct({ type: Schema.Literal("markdown"), id: Id, text: Schema.String })

/** Not native yet: shown by name, a click opens board.html at `anchor` (B3). */
export const PlaceholderBlock = Schema.Struct({
  type: Schema.Literal("placeholder"),
  id: Id,
  anchor: Anchor,
  kind: Schema.Literal("mermaid", "stickies", "compare", "tally", "idea", "sketch", "index", "curriculum"),
  title: Schema.String,
})

export const Block = Schema.Union(DecisionBlock, ReplyBlock, MarkdownBlock, PlaceholderBlock)

export const Zone = Schema.Struct({ id: Id, anchor: Anchor, title: Schema.String, blocks: Schema.Array(Block) })

export const BoardDoc = Schema.Struct({
  schema: Schema.Literal(SCHEMA_ID),
  source: Schema.String, // the .md, repo-relative
  html: Schema.String, // the board.html beside this file, by basename
  title: Schema.String,
  lang: Schema.Literal("fr", "en"),
  template: Schema.String,
  intro: Schema.Array(Block),
  zones: Schema.Array(Zone),
})

export type DecisionBlock = typeof DecisionBlock.Type
export type ReplyBlock = typeof ReplyBlock.Type
export type MarkdownBlock = typeof MarkdownBlock.Type
export type PlaceholderBlock = typeof PlaceholderBlock.Type
export type Block = typeof Block.Type
export type Zone = typeof Zone.Type
export type BoardDoc = typeof BoardDoc.Type
export type PlaceholderKind = PlaceholderBlock["kind"]

/** The exported JSON Schema; board.schema.json is this, serialised, and never written by hand (J2). */
export const boardJsonSchema = JSONSchema.make(BoardDoc)

/** Either a BoardDoc or the reason it is not one; an unknown block type is a Left, never a skip (J3). */
export const decodeBoardDoc = Schema.decodeUnknownEither(BoardDoc)

/** The reason a document is no board, as one line a reader can show in place of the board: each fault with its path, the first few. */
export const boardDocRefusal = (e: ParseResult.ParseError): string => {
  const faults = ParseResult.ArrayFormatter.formatErrorSync(e).map((i) => `${i.path.length ? i.path.join(".") : "(document)"}: ${i.message}`)
  return faults.slice(0, 5).join("; ") + (faults.length > 5 ? `; and ${faults.length - 5} more` : "")
}

// Text out: `bun board-json.ts schema [file]` prints the JSON Schema, or writes it to `file`; board.schema.json is this output and nothing else.
if (import.meta.main) {
  const [cmd, file] = process.argv.slice(2)
  if (cmd !== "schema") {
    console.error("usage: bun board-json.ts schema [file]   (prints the board.json JSON Schema; with a file, writes it there)")
    process.exit(64)
  }
  const text = JSON.stringify(boardJsonSchema, null, 2) + "\n"
  if (file) writeFileSync(file, text) // writeboard-ok: writes the JSON Schema, not board HTML
  else process.stdout.write(text)
}
