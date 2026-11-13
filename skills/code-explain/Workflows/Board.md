# Board

Explain a codebase on a CodeExplain niceboard: one model of the code at a sha, read through navigable C4 maps, DeepWiki pages and CodeMap traces that lead into each other.

## When this board, and when the terminal

The surface is chosen by the explanation, never by default (`niceboard/Workflows/NewNiceboard.md` § surface). An explanation that spans more than one level of structure, from a system down to its containers or from one component across to another, gets this board. A one-function or one-file answer stays in the terminal (`Workflows/Code.md`), with its `path:line` citations.

## Done looks like

- **One source, one sha.** The source sits in the explained repo at `.local/explain/<topic>-explain-<date>.md`, with `template: codeexplain` and `sha:` (the commit explained) in its frontmatter, plus `concepts:` (a YAML list, what the explanation is about) and, when the code has a CodeDocs book, `book:`. `repo:` points at another repository relative to the source when the source does not live in it.
- **The structure is the architecture template's blocks.** `board-components` (each with `code:` anchors, `path:line` or `path:a-b`) and `board-relations` describe the code once; the maps are drawn from them. Decisions and interfaces are refused: settling a design is the architecture board's job.
- **One page per subsystem**, in `board-pages`: `id`, `title`, `covers` (the component ids whose box opens it, one page per box), `concepts`, `book` (the chapter on the same subsystem), and `body` in markdown. Every claim about the code cites a `path:line` or `path:a-b` code span, and diagrams are Mermaid blocks in the body.
- **Each behaviour as a trace**, in `board-traces`: `id`, `title`, `question`, and `steps`, each `at: path:a-b` with a `note`, optionally the `component` it belongs to (else the first component whose code is in that file), and nested `steps`. `checks` are predict-then-reveal questions (`q`, `options`, `answer` as an index, `why`, `after:` the step number they are asked after).
- **Everything resolves or nothing builds.** The build reads every cited file with `git show <sha>:<path>`, so the board shows that commit whatever the working tree holds, and it stops on a component, page or step naming a component the model lacks, a file the commit lacks, or a line past its end. Citations in the introduction and in a section's prose are links too, so they are checked the same way. A code span only reads as a citation when its path holds a folder or ends in a file extension, so `localhost:8080` stays code.
- **Built and looked at.** `bun ../../niceboard/Tools/Board.ts <source.md>` builds `<source>.board.html` beside it; serve it live (`niceboard/Workflows/Live.md`) and look at it in a real browser before handing it over.
- **What comes back is answered.** The export leads with the checks the reader missed, which drive the next round (rewrite the step they were about, add a step, or add a check). A line the reader asked to explain comes back as a send: answer it in a `board-threads` block (`on: l:<path>#R<line>`) and rebuild, so the answer sits under that line.
- **When an explanation should outlive its board**, CodeDocs turns it into book pages (`CodeDocs/Workflows/MdBook.md`). The board is pinned to a sha and exists to make code understood; the book is versioned with the repo and is what gets consulted.

## The page

| Zone | Built from | What the reader does |
|---|---|---|
| Map | `board-components`, `board-relations`, through `niceboard/Tools/architecture/maps.ts` and `maps.js` | walks Context, Containers and Components in place (▸ or double-click opens a level, the breadcrumb or Backspace goes up); a box opens its component and its page beside the map |
| Pages | `board-pages` | reads a subsystem; ⊙ rings its boxes on the map; a citation opens the CodeMap on its lines |
| Components | `board-components` | the section the panel shows: what a component does, its code, its page, what it talks to |
| CodeMap | `board-traces`, the files read at the sha | picks a trace, walks its steps (`j` and `k`), each a card under its lines with ⊙ back to its box; answers each check before seeing the answer; clicks or drags line numbers to ask "explain this" or discuss |
| Anything else | | a general comment |

## Built from

Surface: the spec frame (`shared/spec.css`, `shared/panel.js`) with two views, Explore and CodeMap. Reused: the architecture template's maps (`architecture/maps.ts`, `maps.js`, `maps.css`, lifted for this board), the shared editor's tree and gutter (`shared/editor.js`, as the PR and interfaces boards use it), threads (`shared/threads.js`), the highlighter (`shared/highlight.ts`), the Live contract. New: the model (`niceboard/Tools/codeexplain/parse.ts`), citations resolved at a sha, trace steps as cards under their lines, and predict-then-reveal checks.

## Privacy

A board explains private code as readily as public code, so it stays local and is never published. What should reach readers goes out through CodeDocs' book, under that skill's own publishing rules.
