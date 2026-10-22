# Run

A brainstorm is finished for this round when the user has a board in their browser that holds everything the round produced, and every question that needs them is a decision card, not a sentence buried in prose.

## What done looks like

- **Grounded before drawn.** What is already on record was gathered first (the project's docs, its issues, open PRs and branches, any notes the user keeps) and the board's findings cite what they rest on. A brainstorm that rediscovers a decision already made wastes the user's time.
- **One source.** `.local/brainstorms/<slug>-brainstorm-<YYYY-MM-DD>.md` in the repo the brainstorm is about. A longer prose design, when there is one, stays its own `.md` and the board links it. Keep `.local/` out of git.
- **Visual where the shape matters.** An `erDiagram` whenever the brainstorm names entities, a flowchart or sequence for how things move, a state diagram for a lifecycle, each with a `%% caption:`. Findings are stickies, comparisons are a `board-compare`, counts are a `board-tally`, and the open calls are a `board-decisions` written to `Format.md` § Writing a decision card: context, every option's concrete effect, the lean and its consequence (none on a board for the user's own writing), so each card is answerable without the design doc. A `board-sketch` closes the board, seeded with the pieces in play.
- **Built and looked at.** Both outputs built (Niceboard's Build workflow), the board opened in a real browser with `?ephemeral`, and looked at: diagrams rendered (no source fallback), zoom opens, the wall mounts, the error strip is empty.
- **Columns balanced, every width.** No zone towers over the zones beside it: three or more decision cards take a row of their own at build time, and the runtime gives a row of its own to any zone more than 1.6 times as tall as its next tallest neighbour. Look at the board at desktop width and at phone width (about 390px). When a zone still towers, split it or mark it `{wide}` in the source.
- **Every diagram read, not just rendered.** Open each figure and read its labels: none overlapping, none clipped. A diagram that fails is fixed in its source (shorter labels, fewer crossing edges, a split into two figures) before the board is handed over.
- **Sourced and linked.** The hero links the document the board is about, and a `## Links {wide}` zone near the top gathers every issue, PR, commit and file the board names, each linked again where it is used.
- **A primer before the subject.** When the subject leans on concepts the reader may not hold (Valueflows economic events under a resource-flow design, for instance), the first zone explains them, with their own diagram, before any zone uses them.
- **One shape per zone.** Before handing the board over, every zone follows the same pattern (lede, then the same blocks in the same order), and a fact appears in one zone only.
- **Handed over live.** The board's folder is served and watched through Niceboard's Live workflow (`niceboard/Workflows/Live.md`): `serve` in the background and the tail watched for this board. The reply gives the live URL from `url`, never the `file://` path, since the two origins keep separate answers, then the decisions waiting on the user by number, and stops. When the server cannot run, hand over the `file://` link and the answers come back by paste.

## When the board is for the user's own writing

Sometimes the board exists so the user can write their own comments on someone else's document. Then the board holds facts and questions, never conclusions:

- Each zone follows one section of the source document: a `Context` sticky (kind `model`) with the facts they need, a `Questions` sticky (kind `risk`) with what the section leaves open, and the "+ add a sticky" tile for their comment. Say in the zone's lede what the two kinds stand for.
- Decision cards carry no `lean` and no `lean_why`; their options are the readings of the question, each with its consequence.
- The hero says the calls are the user's, and "copy my answers" exports their stickies zone by zone, ready to paste back into the source.

## When two designs describe one thing

A design document and the code that implements it drift. The board makes the drift visible:

- Every zone opens with a `board-compare` of the two sides, titled with each source and linked to it.
- One synthesis diagram puts both models on one page and tags every entity, attribute and relation with where it comes from (`spec`, `PR`, `db`), so a gap is an element carrying one tag only.
- Facts are checked against the code at a named commit, never against the PR description.
- The gaps are the ones that matter to the design document. Implementation details the design does not speak to belong to the PR's own review, not to the board.

## When answers come back

They arrive as a send from the live board (also on disk as `<board>.answers.md`), or the user pastes the "copy my answers" markdown, or answers in prose. Each send is folded the same way as a paste, the board is rebuilt to the same path so the live page reloads itself, and one `say` line on the board tells the user what was taken from it (`niceboard/Workflows/Live.md` § Folding a send). The answers carry only what the user changed: picks, notes, stickies they added, what they sketched, and their closing comment. Fold it into the source: a decided card leaves `board-decisions` and becomes a fact (a sticky of kind `works`, or a line in the zone), an added sticky joins its zone, a sketch becomes stickies or a diagram, the closing comment becomes the next round's stickies and cards, new questions become new cards. Rebuild. The board's history is the source's own history, never a second file.

**A note on a card binds.** "Note (refines or overrides the pick)" is the user's correction of the option text: when it narrows the pick, the narrowed version is the decision; when it contradicts the pick, the note wins. Carry the note into the fact you write, verbatim where you can, and never apply the bare option as if the note were commentary.

## Gotchas

- **Checking a diagram's layout.** To judge one diagram's layout, extract its block and render it alone with `mmdc -i d.mmd -o d.png -b '#161e1e' -s 2`, the engine the board uses, then look at the PNG. To look at a whole board in a browser, serve its folder on loopback and stop the server afterwards.
- **Links in a sticky title or a decision question leak.** The sketch wall's library names its items after sticky titles and decision questions with only `*`, `_` and backticks stripped, so a markdown link there shows up raw. Put the link in the body or the context, or in a compare title, which never reaches the library.
- **Numbers on a tally are counted, not typed.** Count them with a tool against the source.
- Check a build with `?ephemeral`. Without it every click lands in the user's own browser storage and shows up as their answer.
- A probe that must save (persistence across reload) is a board **built** to its own `--out` filename. A copied or renamed `.html` keeps the key it was built with and opens on the user's state.
