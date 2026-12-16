# Board

Explain a codebase on a CodeExplain niceboard: one model of the code at a sha, read through navigable C4 maps, DeepWiki pages and CodeMap traces that lead into each other.

## Every explanation is this board

Every `/CodeExplain` answer is a CodeExplain niceboard, never a terminal-only answer: a file, a function, a concept in the code, a framework as this repository uses it, a whole codebase.
the user, 2026-11-23 01:45: « Fais systématiquement un niceboard quand je demande un /CodeExplain, je ne savais pas que c'était prêt! »
The terminal gets one line: the served board's address, clickable.

Bad
: 2026-11-23 01:40, a client repository's `.gitattributes` explained in the terminal, and the user did not know the board existed.

Correct
: A board even for one file: a single component with its `code:`, its page, and one trace through the lines that matter, served live.

`Workflows/Code.md`, `Workflows/Concept.md` and `Workflows/Framework.md` say how a page or a trace is written on this board for each kind of question; none of them is a terminal output any more.

## Why the build is strict

Two failures of generated code explanations shape this template.
DeepWiki-style wikis are known to write confident pages about code that does not exist (community threads on OpenWrt, Scala and Julia), so every citation is resolved at the sha and a dangling one stops the build: a page cannot claim what the commit does not hold.
Generated architecture diagrams are known to be hand-waved, so the components are declared in the source, each with `code:` anchors that are checked the same way, and the maps are drawn from them; only the prose is written, never the skeleton.

## Done looks like

- **One source, one sha.** The source sits in the explained repo at `.local/explain/<topic>-explain-<date>.md`, with `template: codeexplain` and `sha:` (the commit explained) in its frontmatter, plus `concepts:` (a YAML list, what the explanation is about) and, when the code has a CodeDocs book, `book:`. `repo:` points at another repository relative to the source when the source does not live in it.
- **The structure is the architecture template's blocks.** `board-components` (each with `code:` anchors, `path:line` or `path:a-b`) and `board-relations` describe the code once; the maps are drawn from them. Decisions and interfaces are refused: settling a design is the architecture board's job.
- **One page per subsystem**, in `board-pages`: `id`, `title`, `purpose` (one line shown at the top of the page: what the page is for), `parent` (the id of the page it nests under, for a subsystem inside another), `covers` (the component ids whose box opens it, one page per box), `concepts`, `book` (the CodeDocs chapter on the same subsystem, a path in the repository such as `book/src/trackers.md`, or an http(s) address), and `body` in markdown. Every claim about the code cites a `path:line` or `path:a-b` code span, and diagrams are Mermaid blocks in the body.
  A `book:` path is checked at the sha like a citation: a chapter the commit lacks warns and the page names no chapter, so a book link is never a dead one.
- **Pages show the code they explain.** A citation alone on its own line in a body (a paragraph that is only `` `src/de/mod.rs:324-327` ``) renders as a snippet: those lines at the sha, highlighted in the file's language, under a header that opens the CodeMap there; a citation inside a sentence stays a link.
  Every page that explains code carries at least one snippet, on the lines its argument turns on.
  A snippet over 40 lines fails the build, naming the page and the citation: cite the narrower range, and leave the walk through a long span to a trace.
  The frontmatter's `book:` is every page's chapter unless the page names its own.
- **Each behaviour as a trace**, in `board-traces`: `id`, `title`, `question`, `guide` (a paragraph saying why the steps are grouped as they are, shown folded under the question), `concepts`, and `steps`, each `at: path:a-b` with a `note`, optionally the `component` it belongs to (else the first component whose code is in that file), its `concepts`, and nested `steps`. `checks` are predict-then-reveal questions (`q`, `options`, `answer` as an index, `why`, `after:` the step number they are asked after).
- **Concepts are declared where they are true.** The frontmatter names what the board as a whole is about; a page, a trace and a step name what each is about. A component is about its page's concepts and those of the steps that lead back to it.
  Every concept opens a panel beside the page: where it is on this board, the citations of the parts that name it, the other explain boards on this machine that name it, and its Knowledge Archive note.
  Two names are one concept when they read the same once case, accents and separators are set aside; nothing else is matched, so a concept the archive spells differently needs an `aliases:` entry on its note, never a guess here.
- **The build writes the concept index**, `<source>.concepts.json` beside the source: the repository, the sha, and every concept with the components, pages, traces, steps and `path:line` citations that name it. These are the declared edges the technical graph's first build reads (`.local/pai-design/pai-tech-graph-architecture-design-2026-10-15.md` in the demo repository). It is derived: rebuilt on every build, never edited by hand.
- **A stale explanation says so.** The page states how far its sha is from the head of the repository's default branch when it was built (`origin/HEAD`, else origin's `main` or `master`, else a local one, else the checked-out branch): how many commits behind, and which of the cited files that branch changed since the two parted.
  It reads local refs only, never the network, so a build offline or in a clone with no remote still completes; when no head resolves, the page shows no such line.
  The sha pill turns to the warning colour when a cited file changed.
- **Findings, when the explanation judges the code**, in `board-findings`, with exactly the PR board's fields (`niceboard/Format.md` § The PR template): `severity` (`critical`, `high`, `medium`, `low`, `nit`), `file`, `line`, `side`, `status` (`verified` default, or `plausible`), `title`, `body` (markdown) and optional `revised` (what changed after the reader's reply), plus an optional `id` (`f1`, `f2` in source order by default).
  The board reads one commit, so `side` is `new` (the default); `side: old` is refused until a source can name a base (#1029 item 3).
  An unknown field, a severity outside the five or a file outside the repository stops the parse.
- **Everything resolves or nothing builds.** The build reads every cited file with `git show <sha>:<path>`, so the board shows that commit whatever the working tree holds, and it stops on a component, page or step naming a component the model lacks, a file the commit lacks, or a line past its end.
  A finding is checked as a citation of its line: a file the sha lacks or a line past its end fails the build with the same message, naming `board-findings <id>`, and its file is on the board.
  Citations in the introduction and in a section's prose are links too, so they are checked the same way.
  A code span only reads as a citation when its path holds a folder or ends in a file extension, so `localhost:8080` stays code.
- **Built and looked at.** `bun ../../niceboard/Tools/Board.ts <source.md>` builds `<source>.board.html` beside it; serve it live (`niceboard/Workflows/Live.md`) and look at it in a real browser before handing it over.
- **What comes back is answered.** The export leads with the checks the reader missed, which drive the next round (rewrite the step they were about, add a step, or add a check).
  What the reader did on each finding follows, under `## On the agent's findings`, one line each as on the PR board (``- f1 (high, `src/store.ts:5`) title: keep``, `dismiss`, or `reply. <the reader's words>`): a kept finding stands, a dismissed one is dropped or argued in a reply, and a reply is answered by rewriting the finding and setting `revised`.
  A line the reader asked to explain comes back as a send: answer it in a `board-threads` block (`on: l:<path>#R<line>`) and rebuild, so the answer sits under that line.
  A question on a component, asked from the 💬 Thread row of its section or panel, comes back the same way and is answered with `on: c:<component id>`.
- **When an explanation should outlive its board**, CodeDocs turns it into book pages (`CodeDocs/Workflows/MdBook.md`). The board is pinned to a sha and exists to make code understood; the book is versioned with the repo and is what gets consulted.

## The page

| Zone | Built from | What the reader does |
|---|---|---|
| Map | `board-components`, `board-relations`, through `niceboard/Tools/architecture/maps.ts` and `maps.js` | walks Context, Containers and Components in place (▸ or double-click opens a level, the breadcrumb or Backspace goes up); a box opens its component and its page beside the map |
| Pages | `board-pages` | reads a subsystem; ⊙ rings its boxes on the map; a citation opens the CodeMap on its lines |
| Components | `board-components` | the section the panel shows: what a component does, its concepts, its code, its page, what it talks to |
| Concepts | every `concepts:` of the source, the other explain boards (`niceboard/Tools/Catalogue.ts` localDirs, the same walk as the catalogue), the Knowledge Archive | opens from any concept on the board: where it is here, its citations, the other boards naming it, its archive note |
| CodeMap | `board-traces`, the files read at the sha | picks a trace, reads why its steps are grouped so, walks its steps (`j` and `k`), each a card under its lines with ⊙ back to its box and its concepts; answers each check before seeing the answer; clicks or drags line numbers to ask "explain this" or discuss; right-clicks a step, a trace, a page or a concept for "Ask the agent about this", which names the part (a step by its lines and its trace) |
| Findings | `board-findings`, through `niceboard/Tools/shared/findings.ts` and `findings.js` | reads each finding as the PR board's card under its line in the CodeMap, a badge of the worst severity on its file in the tree, and a list above the traces (worst first, each opening its card); keeps, dismisses or replies, and a dismissed finding folds to its title |
| Anything else | | a general comment |

## Built from

Surface: the spec frame (`shared/spec.css`, `shared/panel.js`) with two views, Explore and CodeMap.
Reused: the architecture template's maps (`architecture/maps.ts`, `maps.js`, `maps.css`, lifted for this board), the shared editor's tree and gutter (`shared/editor.js`, as the PR and interfaces boards use it), threads (`shared/threads.js`), the highlighter (`shared/highlight.ts`), the Live contract, and the PR board's findings (`shared/findings.ts` reads the block, `shared/findings.js` and `shared/findings.css` draw the card, the badge, the list row and the export line, and hold the reader's state against each finding's identity).
New: the model (`niceboard/Tools/codeexplain/parse.ts`), citations resolved at a sha, trace steps as cards under their lines, predict-then-reveal checks, and the concepts (`niceboard/Tools/codeexplain/concepts.ts`: the index, the lookup of other explain boards through the Catalogue's walk, the archive match).

## Privacy

A board explains private code as readily as public code, so it stays local and is never published. Built with `--public`, it looks up no other board and no archive note, and links no local file. What should reach readers goes out through CodeDocs' book, under that skill's own publishing rules.
