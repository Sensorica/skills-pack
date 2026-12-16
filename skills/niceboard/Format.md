# Board source format

A board source is ordinary markdown. Three rules give it structure:

- `# Title` is the hero title (`*word*` gets the highlighter). Paragraphs before the first `##` are the hero text, and a `board-idea` block there becomes the callout beside it.
- Every `## Heading` opens a zone. `## Heading {wide}` spans the whole board width. The zone's first paragraph is its lede.
- Fenced `board-*` blocks hold YAML for what markdown cannot say. Everything else renders through the renderer's `render()` (`Tools/render/RenderMarkdown.ts`): tables, code (highlighted at build time by Pygments, in the token classes of `Tools/shared/tokens.css` that every page carries; the shallow rules in `RenderMarkdown.ts` colour a block only when `pygmentize` is missing or the language unknown; a fence of four backticks holds fences of three), lists (nested by indentation, 2 to 4 spaces or a tab per level), links, and a `> quote` becomes a hand-written margin note.

A malformed block fails the build with `board-<name> at line N: <field>: <why>`, so a typo never ships as a silently missing card. The same goes for an unquoted value holding ` #` followed by a digit (`PR #10`, `on #9`): YAML reads it as a comment and cuts the value, so the build refuses it and names the line; quote the value. Measured 2026-10-12: three existing boards carried a title or a question cut this way, unnoticed.

## Frontmatter

`chantier: <slug>` says which Orient chantier the board belongs to, the field that comes after the links in that chantier's `plan.md`.
The slug follows Orient's own rule: lowercase letters and digits with single hyphens between them, and never `chantiers`, the name of Orient's registry page (`Tools/chantier.ts`, held to the app's `contrat.ts` and `chantiers.ts` by a file not included in this pack).
A slug that breaks the rule fails the compile, with a message naming where it came from and the rule, and nothing is written.
Every template carries it the same way: the compiled page has `<meta name="niceboard:chantier" content="<slug>">` in its head, `Board.ts` makes the board's `.manifest.json` say `"chantier": "<slug>"` once the page is written (creating the file for a template that keeps no stamps, and taking the key out when the board no longer names one), and a file not included in this pack gives each niceboard that names one a `chantier` field (in `scan --json` and to every caller of `scan`), with `chantier:<slug>` filtering its search, so boards group by chantier without anyone reading a plan.
`--chantier <slug>` on `Board.ts` names it for any template whose source does not, checked the same way; a source and a flag naming two different chantiers are refused.

Where the field comes from, per template:

| Template | Where `chantier` comes from |
|---|---|
| brainstorm and facts (`Board.ts`), meeting, requirements, architecture, interfaces, issues, batch, proofs and deployments, prototype, dogfood, codeexplain | the source's frontmatter, or `--chantier` on `Board.ts` |
| implementation | its source's frontmatter (it passes to the issues board it builds on), or `--chantier` on `Board.ts`, which sets it on the page the child build wrote |
| PR (`template: pr`, forge and local branch boards) | the source's frontmatter, else the board's data file: `bun pr/Gather.ts <number> --chantier <slug>` (or `--branch … --chantier <slug>`) writes it into `<board>.pr.json`, and every later gather of that board keeps it, so a re-gather never drops it |

a file not included in this pack compiles every template with and without the field, and drives the manifest, `--chantier` and the refusals through `Board.ts`, `pr/Gather.ts` and `implementation/Implementation.ts`.

The frontmatter is optional and the brainstorm compiler reads four keys from it, `chantier` above and the three below. `surface: reading` makes the board a reading page (`shared/reading.css`, demo#668): the project's sans font, no handwriting, dotted paper or tilted notes, the classic diagram look; it is for a text read top to bottom, such as Transcribe's talk notes, and a board without it keeps the brainstorm surface. `drawer: off` turns the live Claude drawer off for this board (no tab, no drawer, no chat; Send, its receipt and the listener dot stay, and replies arrive as dismissable toasts). Anything else, and the default, leaves the drawer on. `--no-drawer` on the build does the same without touching the source. With the drawer on, its header carries a search of the conversation (Ctrl+F or `/` with the focus in the drawer, a count like `3 / 12`, Enter and Shift+Enter between the matches, Escape to close, case and accents loose); it is a shared module, `Tools/shared/chatsearch.js`, drawn into the page by the live server and described in `Workflows/Live.md` § The Claude drawer. Nothing of it is in the board source. The same header's tab keeps a new message new until it was seen (the drawer open, the tab visible, the window focused, the message in view, for a second): a `new` pill, a `New messages` divider and a jump to the first one, in the page's language (`lang: fr` says `nouveau` and `Nouveaux messages`); described in `Workflows/Live.md` § The Claude drawer, with `Tools/shared/seen.js`. `lang: fr` (any language tag) is the page's language: it sets `<html lang>`, and the words the runtime writes on the page, such as the "new" badges, follow it ("nouveau" in French, English otherwise).

## Blocks

| Block | YAML | Renders |
|---|---|---|
| `board-idea` | `headline` (multi-line ok), `detail` | the tilted callout in the hero |
| `board-stickies` | list of `title`, `body`, `so`, `kind` (`fact`, `risk`, `habit`, `works`, `model`, `gotcha`, `idea`) | read-only sticky notes (the reader comments on one with a pin, they do not edit it), colour by kind, grouped by kind in the order fact, works, model, habit, idea, gotcha, risk, legend when kinds mix, and a "+ add a sticky" tile for the reader's own, each removable with ×. A `body` written as a YAML `|` block is markdown: paragraphs and `-` or `1.` lists render, nested by indentation (2 to 4 spaces or a tab per level); a one-line body renders bold, italics, code and links |
| `board-decisions` | list of `q`, `context`, `options` (2+, each `pick` and `effect`), `lean` (option index) with `lean_why`; optional `picked` (the option index the user chose, once folded into the source) and `answer` (markdown: their words, or the decision as recorded), see Decided cards below; optional `image` (https or a path relative to the page) and `link` (http or https) | a card answerable on its own: the picture across its top when `image` is set, the question linked when `link` is, the context, every option with what it changes, ★ and the reason on the lean, a note field, a "decided" stamp; clicking the picked option again clears the pick; a card with `picked` or `answer` folds into a one-line archive at the foot of its group |
| `board-compare` | `left` and `right`, each `title`, `who`, `items`; optional `middle` (a third card, same fields), optional `between` (not with `middle`), optional `caption` | two hand-bordered cards with "vs", or three cards side by side when `middle` is set, as a framed figure that opens in the diagram viewer |
| `board-tally` | list of `n`, `label`, `pct` (0 to 100) | big numbers with bars |
| `board-reply` | `to` (required), `lang`, `hint`; no `text`, `seed` or `draft`: the build refuses them | The box where the user writes a message themselves, in their own words (a comment on a ticket, a review reply), on a facts page or any board that needs one. **It renders the same with the live Claude drawer on (the default) or off** (demo#561, superseding the 2026-11-15 rule that the chat took its place): with the drawer on, the box and the drawer's chat share the right-hand column, the chat stacked under the box when both are open (`Board.css` § Two drawers), except in a short window, where the open chat takes the whole column (§ Narrow and short windows), and its `hint` stays in the box, so the chat keeps its own placeholder. The same holds for `drawer: off`, `--no-drawer` and a `--public` page; the plain page is unchanged. The box sits in a side drawer on the right that narrows the board beside it (full width on a phone), opened by the bar button "your reply", the stub left in its zone, or key `r`, and open on a first visit, then as they left it; resizable from its left edge (drag, arrow keys, double-click to reset), the width kept per board; body font, a word count; the Markdown takes shape where it is typed, with no second pane (every CommonMark and GFM construct is styled where it stands, the markers stay visible and dimmed; `shared/mdlive.js`, #109, read by the parser of `shared/mdgfm.ts`, § Complete Markdown in every box); their text is kept as typed, in the board's stored state, so a reload brings it back, and leads the export under `### My reply to <to>`. Enter and Shift+Enter are a new line; Ctrl+Enter (Cmd+Enter) is the board's Send when it is served live (`window.liveSend`, `Live.ts`), one press one send; on a page opened from disk it says it is not served live. A Send that carried the reply leaves the text in the box: once the server keeps it as sent, the board marks the box as sent at that time (`window.brainstormReplyTaken`, `replySent` in its state), and the next Send names the reply `- Already received: my reply to <to>, unchanged since HH:MM` instead of carrying it again, until the reader changes it (shift-click copy my answers has it whole); what left stays under the stub, and text typed since leaves with the next Send. The build refuses an unquoted `#` (see above). When the session corrects what they wrote, `Live.ts correct` puts the corrected text into this box, their text one undo away, and a box opens on the latest corrected version, a text the last Send carried staying delivered once corrected (`Workflows/Live.md`). Each box carries two tabs, **Source** (the box above, the default, unchanged) and **Preview** (its current text drawn read-only by the board's markdown renderer, links clickable, raw HTML held to the allowlist of a markdown block's preview: no script, handler or style reaches the page), with the tablist semantics, keys and 44px tabs of a fenced markdown block's toggle (`shared/mdpreview.js`), and the caret back where it was on returning to Source; the renderer is the CommonMark and GFM parser of `shared/mdgfm.ts` plus the `<details>` pass and allowlist of `render/MarkdownPreview.ts`, bundled for the page as `shared/mdclient.ts` (`render/MdClient.ts`), so the box, its Preview, the drawer and a sent reply cannot draw one text differently. Several replies on one page get one tab each in the drawer, named after their `to`, the box in front taking the drawer's full height and the tab left in front kept with the board; a page with one reply has no tabs. Served live, each Send shows its exact text under the stub of the box it came from, "sent HH:MM", a `Title:` first line in a copy block of its own (`Workflows/Live.md`). **Images and files**: paste from the clipboard or drop a file onto the box and it is attached, as a thumbnail row under the box with a "copy image" button on each (writes `image/png` to the clipboard, a download link where the browser cannot) and a remove ×; the words and the keys are untouched, and a paste with no file pastes text; served live the file is uploaded beside the board (`Tools/attach.ts`), on a page opened from disk it is kept in the board's stored state as a data URL (`replyAtt`, a field of its own beside `reply`), refused out loud above 1 MB a file or 2 MB a box; a Send names each attachment as a marker line under the reply, so the tail gives the session its absolute path, and a Send that carried them takes them out of the box (`window.brainstormReplyTaken`, by marker, so an image added since the Send stays), the sent stub keeping the thumbnails with their copy buttons; the text stays in the box as sent, so a Send with only a new image goes out with the image and without the old words being sent as new (`(text not yet sent) or an attachment`, the one rule the Send, the sent record and copy my answers share). The module is shared, see § Files pasted or dropped in a text box. **A long text pasted into the box** (12 lines or 1500 characters, the user, 2026-11-21) is embedded the same way, as a card "Pasted text · N lines" with a preview and a remove ×, and the Send carries its marker line, not the text; Ctrl+Shift+V pastes inline (§ Pasted text). |
| `board-index` | `items` (list of `title`, optional `link` (http(s) or a path relative to the page), `meta`, `tags` (a mapping of facet to value), `text` (searched, never shown whole)); optional `placeholder`, `facets` (which tag keys get chips, in order; default every key), `cap` (items shown before "show more", default 60) | a list the reader searches and narrows: every typed word must match title, meta, tags or text, accents and case ignored, a snippet shows where a word matched in the text; chips per facet, OR inside a facet and AND across facets, each counting what it would show; nothing is stored or exported, a search is a view and not an answer. Its CSS and script are inlined only on a board that has one, so other boards are unchanged byte for byte. The catalogue board is its first user (a file not included in this pack) |
| `board-curriculum` | `tracks` (list of `id`, `name`, optional hex `color`), `modules` (list of `id`, `track`, `level`, `name`; optional `summary` (markdown), `requires` (prerequisites), `see` (see-also, not prerequisites), `proof`, `note`, `status` (`sketch` default, `proposed`, `agreed`, `dropped`), `origin`); optional `levels` (`n`, `name`, `summary`) and `series` (`id`, `name`, `audience`, `modules` in session order) | a course curriculum as a map, one column per track, a button card per module, a drawer for its content and the reader's verdict; see § The curriculum block. Its CSS and script are inlined only on a board that has one, so other boards are unchanged byte for byte |
| `board-sketch` | `height`, `hint`, `scene` (path of an Excalidraw file, relative to this source), `seed` (list of `text`, `shape`, `link`, `color`), `library` (list of `name`, `text`, `shape`, `color`) | an Excalidraw canvas, seeded with shapes, text and links, its library pre-filled, with a "⤢ full page" button (Esc leaves) |

**A sketch wall opens a real Excalidraw file**.
`scene: plan.excalidraw` names a `.excalidraw` file, relative to the board's source `.md`.
The build reads it and inlines its live elements, its `files` and its background colour into the wall, so the page stays offline; a missing or invalid file fails the build and names the path.
Every element keeps the position it was drawn at (nothing is laid out on a grid, unlike `seed`), and a `scene` wins over a `seed` on the same wall.
The scene loads when the wall holds no drawing, and the wall keeps a short signature of the source (scene or seed) it was loaded from in its stored state.
When the source changes and the user has not touched the wall (no new or retyped text, no new shape, nothing removed or moved), the wall reloads from the new source and records the new baseline and signature; a state saved before signatures existed counts as changed.
When the reader has edited the wall, their saved drawing in the browser wins: the wall shows a notice that the board's version changed, with a button that loads it after a confirmation (their drawing is then replaced).
The Reset in the top bar also gets the file's current version back, but it empties every pick, note and sketch on the board.
The canvas is always light, on a dark board too.
Excalidraw's dark theme is not a palette: it draws the whole scene through the canvas filter `invert(93%) hue-rotate(180deg)`, so every fill flips to a muddy dark tone, and `theme: "light"` is the one supported way to keep the author's fills.
The wall is a warm off-white sheet (`#faf6ec`, or the scene's own background) with grid mode on so shapes snap; the grid cell is the scene's `appState.gridSize` when the file sets one, else 20.
Labels in a generated scene are best set in Nunito (`fontFamily: 6`), which the page embeds beside Excalifont and Assistant: a plain sans stays legible at 14 px where the handwriting font does not.
In Excalidraw 0.18 a desktop selection draws corner handles and the rotation handle only; the sides stretch by dragging an edge of the selected shape, which only works when the click selects the shape and not a loose text lying on it, so a scene should bind each label to its shape (`containerId` and `boundElements`) wherever the label fits.
`?sketchtest=<label>` on the page exposes the wall's handle as `window.__sketch` and publishes the scene's elements in `#sketchtest`, selecting the shape whose `customData.demeure` (or text) is `<label>`; add `&zoom` to frame it. It is a test aid for a real-browser check and does nothing otherwise.
The reader's edits are detected as for a seed: the scene's own text and shapes are the baseline, so only what they changed or added goes out in the export.

**Strings between stickies**.
A sticky may carry `links:`, a list of `{ to: <the exact title of another sticky on the board>, rel: <relation> }`, declared on the sticky that speaks.
The relations are `précise`, `appuie`, `contredit`, `limite`, `répond à` and `conclut`, written as declared on a French board and translated otherwise.
The build fails, naming the sticky, when `to` names no sticky or the sticky itself, or when `rel` is not one of those.
Every block of stickies that a string touches gets a second view, the corkboard, behind a cards / corkboard switch above its legend and cards; the cards stay the default, and the view picked is remembered in the browser.
Each block has its own corkboard, never one for the whole page: a string to a sticky of another block ends on an anchor at the edge of this one, naming that zone and that sticky, and a click on the anchor shows the sticky in its own zone.
The layout is computed at build time (`Tools/cork.ts`): notes in source order on a grid at a fixed size, strings routed only through the gutters between rows and columns, so the same source gives the same corkboard and no string passes under a note (`cork.test.ts` proves both on 400 random boards).
A note under the pointer or the focus lights its strings above the others and fades the rest; a click keeps them lit and opens the note in the viewer, below.
A click or Enter on a note opens the sticky whole in the board's one viewer: the card as written (title, kind colour, body, `so`) with the strings in and out listed under it, each with its relation and the other sticky.
Esc, the close button or a click beside the card close it and the focus goes back to the note; a drag opens nothing, and an anchor still leads to its sticky's card.
A viewer figure opts into the click-beside rule with `data-zoom-outside`; a diagram does not, so its background click is unchanged.
The computed layout is a starting point.
A note dragged on the corkboard drops into a slot of the grid, swapping with the note there, so the strings still run only through the gutters; Alt+arrow moves a focused note one slot.
Pulling from a note's pin to another note draws a string by hand, with its relation picked from a small menu; a string drawn by hand is dashed, and a click or Enter on it relabels or deletes it (Delete too), while the source's strings stay as written.
Moved notes and drawn strings live in the browser and go out with **copy my answers** and Send, under "Strings I drew on the corkboard" as `- on "<title>": links: [{ to: "<title>", rel: "<relation>" }]`, each title and the relation a JSON string, and "Notes I moved on the corkboard".
`foldStrings(source, answers)` in `Tools/cork.ts` puts the drawn strings into the source's `links:` (a block list, or a flow list on one line or several, after a body of any number of paragraphs), and the next build draws them as its own; a drawn string the source now has is drawn once, solid, and no longer sent.
It returns the new source with `folded`, `missing` (a title the source does not hold, at either end) and `rejected` (a line the build would refuse: an unknown relation or a sticky tied to itself), and a line it reports leaves the source untouched, so a fold never turns a board that builds into one that does not.
**reset** on a corkboard asks once in the button itself, then puts its notes back and drops its drawn strings.
The geometry lives in one plain script, `Tools/cork-route.js`, run by the build and carried by the page, so the page lays the corkboard out with the same algorithm as the build.
A board with no links carries none of this: its page is byte for byte what it was before.

**Split a long sticky into several**.
A sticky holds one idea in a few lines, so the compiler warns on stderr, with the source line, the title and the length, for any `board-stickies` item whose `body` plus `so` runs past 500 characters (`STICKY_LIMIT`, just above the 95th percentile, 476, of the 663 stickies in the 28 boards under `.local/` on 2026-11-10 03:37, `.attic/` excluded; the median is 219).
The build still succeeds; `--allow-long-stickies` silences the warning for a board that really needs the long note.

The "+ add a sticky" tile is a small dashed control in the theme's dim colour at full opacity, so its text keeps AA contrast »).
A sticky the reader adds starts as an `idea` and carries a row of small dots to recolour it with any of the seven kinds, never a free colour; the kind is kept in the board's saved state and leads the sticky in "copy my answers" and Send as `(risk) text` (nothing is written for an `idea`).

## The curriculum block

`board-curriculum` plans a course on the board and keeps the plan open to iteration: the author writes tracks, modules and series, the reader gives each module a verdict and a note, and the export folds back into the source (template row: `Templates.md` § Curriculum).
Put it in a `{wide}` zone; a board takes one.

**The map.**
One column per track, with a coloured top border.
A track takes its hue, in order, from a fixed palette of eight that is defined for the light and the dark theme and measured at 4.5:1 as text on both; a track may give its own hex `color`, which then has to pass AA on the page's own background by itself.
Each module is a button card: its `id` in mono in the track colour, its name, an `N<level>` badge, and a badge for any status other than `sketch` (a `proposed` card is dashed and marked with a star, a `dropped` one is struck through and dimmed).
Above the map, chips filter by Niveau (the levels present) and by Statut (the statuses present, shown when there are two or more); Niveau and Statut hide the other cards.
The Série chips highlight a series: its members read `<series> · séance N` and the others dim.
Selecting a module dims the unrelated ones, marks its prerequisites `· avant` and what it opens `· après`; a `see` link never dims or marks.
Below the map, one column per series: the audience as an eyebrow, the name, the modules in session order.

**The drawer.**
A click opens it with the module's summary (markdown), its Preuve, `S'appuie sur` (`requires`), `Ouvre vers` (computed from the others' `requires`, never written), `Voir aussi` (`see`, both ways), its series, the author's `note` as a margin note, track and `origin`.
From 900px up it docks right at 400px and the page takes `padding-right` of the same width, so the map reflows into fewer columns and is never covered; below 900px it is a bottom sheet of at most 55vh and the page gains the same room below its last column, and the sheet ends with room for the floating Claude tab.
At every width the drawer scrolls as one, the module's content first and the verdict and note at its foot, and opening it moves focus into it.
Fermer, Escape, or a second click on the same module closes it; another module swaps the content in place.
Motion applies only when the reader has not asked for less.

**What the reader says.**
At the foot of the drawer: a verdict (Garder, Retravailler, Retirer; a second click clears it) and a note (Enter is a new line, nothing submits).
Both live in the board's own saved state under `cur.<id>` (`{ v, n }`), so reset, the server copy and the stale-tab guard treat them as they treat every other answer; a card carries a dot once the reader has either.
They go out in copy my answers and Send under `### Modules`, before the general comments, one line per touched module in source order: `- I4 (Spécifier avant de générer): Retravailler: <note>`, a verdict alone as `- I4 (name): Garder`, a note alone as `- I4 (name): sans verdict: <note>` (English board: Keep, Rework, Drop, `no verdict`).
A verdict on a module the board no longer has (renamed or removed) still goes out, as `- OLD (retiré du tableau): Garder` (English: `removed from the board`), so nothing said is lost.
The server copy counts module verdicts as answers, so it seeds a browser that lost them, a newer browser copy pushes them to it, and `Live.ts export` writes the same `### Modules` lines from it (`curriculumAnswerLines` in `Tools/BoardCurriculum.ts`).
`curriculum/fold.ts` folds those lines back into the source.
Comment pins work on a card, anchored `m:<id>`; the drawer's content is not pickable, since the drawer is fixed to the window and pins are placed on the page.
Cards carry the build's "new since last build" badges like any element.

**What the build refuses.**
`board-curriculum at line N: <field>: <why>` for a duplicate module id, an unknown track, an unknown id in `requires`, `see` or a series, a module requiring itself, a cycle in `requires` (named: `I1 -> I2 -> I1`), a missing `name`, `track` or `level`, an id with anything but letters, digits, `_`, `.` and `-`, a bad status, a colour that is not `#rgb` or `#rrggbb`, an unknown key at the top or in any entry (`requirs`, `serie`, named with the keys it knows), an id JavaScript already uses (`__proto__`, `constructor`, `toString`), a series id `none` (the chip that selects no series), and a second block on the same board.

**How it sits beside the runtime.**
The block's CSS (`Tools/BoardCurriculum.css`) and script (`Tools/BoardCurriculum.js`) ride only on a board that has one.
It also needs the runtime's state and its pins, which `BoardRuntime.js` keeps in one closure; rather than touch the file every board inlines, `curriculumRuntime()` in `Tools/BoardCurriculum.ts` makes four exact-match additions to a copy of it on a curriculum board (`CUR_SEAMS`), and the build stops, naming the line, if the runtime moves under one.
`Tools/Board.curriculum.test.ts` holds the SHA-256 of two boards with no curriculum, as built on main, so a change that leaks into them fails there.

## Layout

Zones share a row and grow to fill it. A zone alone between two wide ones takes the whole row, so its stickies spread into as many columns as the width allows instead of one narrow strip; a zone with four or more stickies grows twice as fast as its neighbour. `{wide}` still forces a row of its own.

## Links to the board itself

A link in the board's content that names the board itself, by its served address or a relative path, with a hash (`[voir la section](http://127.0.0.1:4390/<board>.html#z2)`, any query), scrolls in place once the board is served, when its anchor names an element on the page: the click opens a closed `<details>` around that element first and opens no new tab.
Otherwise the link opens as before, so a hash the page reads as a route (`#t=<seconds>`, `#map-<id>/<level>`) still reaches it, and a link to any other page or origin keeps its own behaviour.
The drawer follows the same rule for my replies (`Workflows/Live.md` § A link to the board itself moves within it).

## Links to local files

Every file a board names opens in the browser. At build time the compiler resolves local links itself, since the renderer refuses `file:` URLs:

- A markdown link to a `file:` URL or a relative path becomes a link relative to the page.
- A link to a markdown file leads to its rendered page: the `.html` beside it when one exists, else a page rendered into `<source>.files/` next to the board, with the file's frontmatter shown as a table.
- A code span naming a file that exists becomes a link too. It is looked up from the source's folder, the source's repository root, then the agent's config folder, so a skill path resolves; a bare name without a slash (`Board.ts`) or a path that resolves nowhere stays plain code. A code span reading `path:line` or `path:a-b` that names a file of the repository at the board's commit opens in the IDE at those lines (§ Code references open in the IDE); one that names no file there (`localhost:8080`) stays code. A code span naming a whole file of the repository at that commit (`src/devtools/release.php`) opens it in the IDE too, once the instance is built; until then, and for a folder or a file outside the commit, it keeps its plain link.

A board meant to be published is built with `--public`: no local link is resolved and no `.files/` folder is written, since a code span naming a file outside the repository would otherwise copy that file into the folder beside the board. Pages rendered into `.files/` name their source relative to the board, never by an absolute path.

## Writing a decision card

A card is answered on the board, so it carries everything the answer needs; the user should never open the design doc to understand it. The parser refuses a card missing any of these.

- **`context`**: what is being decided and what it touches, in one or two sentences. Name the files, repos or numbers it is about.
- **Each option's `effect`**: what concretely changes if the reader picks it, stated as an outcome ("every release build stops and asks"), never a restatement of the label.
- **`lean_why`**: the consequence of my lean, why I would take it. A card without a lean is allowed and then needs none.
- **Every actor is named.** When a question, an option or a reason says who acts, it names them, the user or Claude (or Sam, an agent), never "I", "me" or "you": a pick is read out of the conversation it was written in, and a bare pronoun then points at either side.

```yaml
- q: Require a review before merge?
  context: "Today any maintainer can merge their own PR. The repository settings decide whether a review is required."
  options:
    - pick: Yes, one review
      effect: "Every PR waits for one approval before it can merge."
    - pick: Keep merging freely
      effect: "A PR merges as soon as CI is green, so a mistake reaches the main branch unreviewed."
  lean: 0
  lean_why: "A second pair of eyes is cheap on a small team, and the setting is reversible."
```

A card about a thing with a face (a game, a product, a screen) carries its picture and its page: `image: cover.img/1145360.jpg` and `link: https://store.steampowered.com/app/1145360/`. Prefer a relative path to a file downloaded beside the board, so the board still opens offline; an https image works but loads from the network. Any other scheme fails the build.

`shape` is `rectangle` (default), `ellipse`, `diamond` or `text`. A `link` is http(s), `file:`, `mailto:` or relative; any other scheme is refused.

## Decided cards

**Decided cards fold** (`picked`, `answer`; the user, 2026-12-03 03:05: « On devrait fold toutes les cartes de décisions dans tout les /Niceboard une fois tranchées. »).
A `board-decisions` card is decided once its source item carries `picked` (an option index, 0 to the last option), `answer` (markdown: their words, or the decision as recorded), or both, with the same meaning as on a `board-questions` item (§ Settled questions).
Neither field is required with the other: `picked` alone records the option, `answer` alone records a decision no option fits, and a card with neither is open.
A `picked` that is not an option index fails the build naming the block, the line of the `picked` and the range.
A decided card has no radio, note or send button left.
It folds into an archive at the foot of its `board-decisions` group (`Decided <n>`, `Tranchées <n>` on a `lang: fr` board), open by default so its lines show, and each card inside is collapsed to one line: its number and question, the option chosen, a decided stamp (`✓ decided`).
It unfolds to its card with the picked option marked among the options, the answer under it, and the image and fields it carried; a comment pinned on it stays.
Its `editable` fields read as plain values there, with their Copy button and link: a decided card takes no edit, so it shows no box that nothing would keep (#1083).
Nothing decided is removed, and the open cards keep their look and their place above the archive.
A decided card never leaves in copy my answers or Send, even when the browser still holds a pick or a note made before it was decided, and it is never listed under "Left open".
The plain reference page ends its entry with `Decided: <option>.` and the answer.
The same fold applies to the other cards a reader can decide: `board-adrs` (§ The architecture template) and the settled questions of the requirements, issues and implementation templates (§ Settled questions).

## Decision cards with fields and a check box

A card can be a record to work through rather than a question to answer, such as an entry to copy into a form and tick once it is filed.

Four optional fields on a `board-decisions` item, and a card without them renders exactly as before:

- `fields`: a list of labelled rows, each `label`, `value`, and optionally `copy: true` (a Copy button right before the value puts exactly the value on the clipboard, through the page's one copy script), `link` (http or https: the value is an anchor), `long: true` (the value in monospace, wrapped) and `editable: true` (see below).
  Values are text, never markup.
- `editable: true` on a field: the value is a text box the reader changes on the page before Send.
  The box starts at the source's value; Enter and Shift+Enter write a new line, Ctrl+Enter is the board's Send.
  What the reader types is kept at once in the board's state in `localStorage` (under the card, by the row's label), and only while it differs from the source's value, so typing the original back clears the edit.
  The row's Copy button copies what the box holds now, a `link` stays beside the box as an `open` anchor, and the slash picker leaves the box alone (`data-noslash`).
  The card is marked `edited` and the row `changed`; a card with an edit counts as answered, so it is never listed under `Left open`.
  A row with `value: ""` and a `placeholder` starts as an empty box showing the placeholder; an empty value is allowed on editable rows only.
  Two editable rows of one card may not share a label, because an edit goes out under its row's label.
  The export carries each edit on its own line under the card's pick and note, in the order of the card's rows, the value a JSON string so a multi-line value stays on one line: `  - Edit <label>: "<value>"`.
  A card with edits and no pick is exported as `- **<q>** (no pick)` followed by its `Edit` lines.
  Nothing in the compiler knows what the edit means: the program that reads the answers applies it (`client work/Workflows/HeuresBoard.md` § Editing a card does).
- `tick: true`: the card is a check box and has one option, the one the box picks, or two: the second is a second box beside the first, the alternative (« Pas à déposer » beside « Déposé »).
  Ticking one clears the other, a second click clears the pick, and ticking the second opens the card's note, so the reason is exported with the pick.
  Ticking picks it, unticking clears it (the existing pick, clear and export are the option's), the card dims when ticked, and the Send button counts the ticked cards next to its label.
  A tick card hides its effect line, and its note box until its second box is ticked, and a block made only of tick cards is one column wide.
- `title`: what the card's heading says instead of `q`; `q` stays the key the export carries, so a program reading the answers can match it.
- `stamp`: the word on a decided card (default `decided`), such as `Filed, to send`.

A card may also carry `n:`, its stable number, a whole number from 1: the card shows it and is anchored by it (`#nb-d<n>`) instead of its place on the page, so removing or answering another card never renumbers it.
A board gives `n:` on every card or on none, and two cards under one number fail the build; a design board requires it (§ The design template).

The export of a ticked card is the usual line, keyed by `q` and not by the title shown: `- **<q>** <pick>` (a card with a `title` has no number, because the title is not what the export names; a card without one keeps `- **N. <q>**`). The card carries `image` as any card does.

## Images in the text

`![alt](src)` in any text of a board, a table cell included, is a picture on the page.
Every picture loads with the page (`loading="eager"`): a board has no width or height to reserve for it, and a lazy picture far down the page has no box until it is asked for, so it stayed a 2px frame (measured on a picture 2700px down; `Tools/Board.imageload.test.ts` guards the markup).
Click it, or focus it and press Enter or Space, and it opens in the same full-screen viewer a diagram does: at its own size, fitted to the screen, wheel to zoom, drag to pan, `1:1` for every pixel, the alt text as its caption, Esc to close.
Put a picture in a table to line screens up: `| ![Home](shots/home.jpg) | ![Inbox](shots/inbox.jpg) |`. A cell never holds a picture wider than 22rem; the viewer shows it whole.

It accepts what a decision card's `image` accepts, and nothing else: both go through one rule, `imageRefusal` in `render/RenderMarkdown.ts`, so a card's `image` fails the build for the same reasons (`image: ../x.png` and `image: /abs/x.png` fail; they used to pass).

- **https**, or a **relative path that stays inside the board's folder**: `shots/home.jpg`, `./shots/home.jpg`, `shots/a(1).png`. Only the path is judged: a `?query` or a `#fragment` may hold anything. The picture sits beside the board, so the board still opens offline; an https picture loads from the network.
- Refused, whatever the spelling or the percent-encoding: any other scheme (`http:`, `data:`, `javascript:`, `file:`, `blob:`, `mailto:`), a protocol-relative `//host/x.png`, an absolute `/path`, a backslash, a quote or a bracket, and a `..` that climbs out of the folder (`../x.png`, `a/../../x.png`).
- A refused picture is not dropped. Its alt text stays on the page with a dashed underline, and its title says why: `image refused: a path that leaves the board's folder`. A board never shows a hole where a picture was asked for.
- `![alt](src "a title")` sets the picture's title. The alt text is plain text: `![**Home** screen](a.png)` keeps its asterisks, and nothing inside a finished picture is read again as a link or as emphasis.

The source is left as written. A link to another page is rebased when the board is built elsewhere (§ Links to local files); a picture is not, because rebasing would take it out of the folder it must stay in. So a board built with `--out` into another folder cannot find its pictures, and the build says so on stderr (`Board: 3 pictures in b.md use a path relative to its folder, and the page is written to ...: they will not load there`): build beside the source, or put the pictures beside the page.
`[![alt](shots/a.jpg)](https://example.test/page)` is a link around a picture: the link takes the click and the Enter key, and the picture takes no button role or tab stop of its own.
A screen reader hears `zoom image: <alt>`.

- **Embed the picture, never only name it**.
  A screenshot or capture a board refers to is embedded as `![alt](file.png)` where it is discussed (a step body, a card, a zone), never only named by its file name.
  It is fitted to its container, never wider than the panel, card or cell that holds it, its ratio kept, and it zooms in the shared viewer on a click.
  That holds on every template, the issues and implementation panels and the drawer included, because the rules are `VIEWER_CSS` and the arming is `VIEWER_SCRIPT` in `Tools/render/DiagramViewer.ts`, which also arms a picture drawn after load; `Tools/render/images.templates.test.ts` sweeps every template for it.

## Markdown blocks have a Preview

A fenced block whose language is `markdown` or `md` (any case) carries a **Source / Preview** toggle.
It exists for the body a board hands over to be pasted somewhere else, a PR description on a forge, which they want to read rendered as well as copy raw.
Any other language is a plain code block, with no toggle.

- **Source is the default**, and it is the block it always was: the Copy button copies the raw text.
  Preview shows the same text rendered, and the Copy button belongs to the source view.
- **Real tabs.** The toggle is a `tablist` of two buttons (`role="tab"`, `aria-selected`, `aria-controls`), each tied to a `tabpanel` through `aria-labelledby`.
  Left and Right (or Up and Down) move between the tabs and select, Home and End jump, Enter and Space press the focused tab, and only the selected tab is in the Tab order.
  The tabs are 44px tall, the selected one is marked by a thick underline as well as by colour, and focus has a visible 3px outline.
  The preview panel itself takes focus, so a keyboard reader can scroll it.
- **Written at build time, offline.** The preview is rendered when the board is built, by `render()` of `render/RenderMarkdown.ts` (the renderer every board uses, which already refuses `javascript:` links) plus `render/MarkdownPreview.ts`; the runtime in `shared/mdpreview.js` only decides which of the two panels shows.
  Nothing is fetched.
  An image in the source shows in Preview as a link to it, labelled with its alt text or its address, never as a picture: the preview sits in the page even while Source shows, so a picture there would be fetched by every reader.
  A markdown fence inside a markdown block stays source in the preview, with no second toggle, and mermaid is not run inside a preview.
  The renderer's pure part is `shared/mdcore.ts`, which `render()` and the page's own bundle (`shared/mdclient.ts`) both use: the Preview tab of a `board-reply` box draws its runtime text with it (§ `board-reply` above).
- **Drawn the way forges draw it**: `<details>` and `<summary>` (an `open` attribute is kept, nesting works), task lists (`- [ ]`, `- [x]` as disabled checkboxes), blockquotes holding any markdown, inline code, bold and italic, tables, and a bare http(s) address as a link.
  Every link in the preview opens in a new tab with `rel="noopener noreferrer"`.
- **Raw HTML is held to an allowlist.** Only these tags come back from the text as tags: `details`, `summary`, `b`, `strong`, `em`, `code`, `br`, `ul`, `ol`, `li`, `blockquote`, `input` (type `checkbox`, `disabled`, optionally `checked`), and `a` with a plain `href` that is `http` or `https`.
  A tag takes no other attribute: an `onclick`, an `onerror`, a `style` or a `class` leaves the whole tag as visible text, so a `<script>`, `<img onerror=...>`, `<iframe>` or `<style>` in the block never reaches the page as markup.
  Tags are rebuilt from the shape that matched, never copied, they are balanced, and anything left open is closed before the preview ends, so an unclosed `<b>` cannot bleed into the board.
  Text and code in a fence or a code span are never touched.
- **Both themes.** Every colour in `shared/mdpreview.css` is one of the page's own variables, so a project theme and a light or dark switch carry over; a test fails if a literal colour appears there.
- **Where it works.** On a board (`Board.ts`) and on the plain page (`page()`, so a captured page gets it too): each inlines the style and the runtime (`MDB_SCRIPT`, beside the copy script) only when it holds a markdown block, so a board without one is byte for byte what it was.
  A template that does not ship the script (the meeting and PR pages, and the rest, whose Copy buttons come from their own scripts or are inert) draws the block as the plain source: the tab bar and the preview stay `hidden` until the script runs, so no dead button is ever offered.
  A block a Live patch draws after load is revealed as well.
- **Not drawn** (they stay as the renderer writes them): strikethrough, footnotes, emoji shortcodes, and issue or merge references (`!11273`, `#12`), which stay text rather than links.

## Compares are figures

A `board-compare` is drawn as a figure: framed like a diagram, numbered `C1`, `C2` in a sequence of its own, captioned by `caption:` or else "left vs right" with the block's `between`, and a click opens it in the same full-page viewer as the diagrams, to zoom and pan. Comments work on its two cards and the "vs" between them (or on its three cards) on the board and inside the viewer, where a card picked on the zoomed copy pins the board's card. The numbers are their own sequence because a comment on a diagram part is anchored by its diagram's number, so a compare taking a number would move every later diagram's comments. A comment left on a compare card before it became a figure finds its card again by its words.
A compare never leaves its zone: its tracks are `minmax(0, 1fr)`, its cards break long tokens, and it goes to one column when its own zone is narrower than 44rem, whatever the window is.
A `between` of more than eight characters is a connector, not a headline: `vsmid long`, small, wrapping inside its own column.
Three options to compare take a `middle` card between `left` and `right`: three equal columns with no "vs", the middle card in the idea colour (the client work, Sensorica and Nondominium themes give it their own accent), the default caption `left · middle · right`, and one column in a window under 60rem or a zone under 54rem, where two cards keep their columns down to 44rem.
The build refuses `middle` together with `between`, since a third option is a card and not a connector.
`Tools/Board.compare.test.ts` measures a compare beside another zone with a long `between` in headless Chrome at 500, 1000 and 1600 px, in light and dark, and fails when any part of a zone's content leaves the zone; it skips where Chrome is missing.

A `board-tally` stays as it is: big numbers with short labels, already read at a glance, so zooming adds nothing.

## Mermaid

Every ` ```mermaid ` block renders hand-drawn (`look: handDrawn`, unless the source sets its own `look`), in a light and a dark variant that follow the board's own background. Each one is a framed, numbered figure:

- **Caption** it with a first line `%% caption: Overview: entities and relations`; without one, the caption is the diagram type.
- **Zoom**: click or Enter opens the shared viewer, `Tools/render/DiagramViewer.ts`, the same one every rendered page uses (wheel or +/− to zoom, drag or arrows to pan, fit, 1:1, Esc). Double-click does nothing and a drag never selects text. The open figure's number and caption show at the top left of the viewer, the same words as under it on the board, and fit zoom keeps the figure below them; a compare shows its own, and a figure without a caption shows none.
- **Copy**: every figure has "⧉ copy mermaid", which puts the block's source on the clipboard without its frontmatter config (the theme and layout belong to this board), ready to paste into a pad or another page.
- **Export as an image**: next to it, every figure has "⬇ SVG", "⬇ PNG" and "⧉ copy image", so a diagram can be shared on Discord or in markdown as an image file.
  "⬇ SVG" downloads the figure's SVG as a standalone file: the namespace, an explicit width and height from the viewBox, the page's background colour, the board's cluster and edge-label colours and the fonts it uses inlined, so it opens correctly on its own.
  "⬇ PNG" draws the same SVG at 2x on a canvas, on the same background, and downloads it.
  "⧉ copy image" puts that PNG on the clipboard as `image/png`, through `NB.attachments.copyImage`.
  The export follows the theme in front, light or dark, and works offline from `file://` and served; nothing is fetched and no library is added.
  The file is named after the `%% caption:` line, slugified (`Overview: entities and relations` becomes `overview-entities-and-relations`), else `<board>-diagram-<n>`.
  One shared script does it, `Tools/shared/figexport.js` (`NB.figexport`), and every template that draws a figure through `diagram()` inlines it with the page helpers.
- **Flowcharts** (`flowchart`, `graph`) also get "✎ edit as sketch", which converts them to editable Excalidraw elements. ER, sequence and state diagrams stay Mermaid: the converter does not handle them.
- **Wide models**: an `erDiagram` with more than about six entities reads better with `direction LR`, and a second, attribute-free overview before the detailed one.
- **Labels never collide**: the default layout (dagre) puts relation labels at edge midpoints, so two crossing edges print their labels on top of each other. The compiler therefore sets `layout: elk` on every flowchart, state and ER diagram that does not choose its own `layout`; ELK reserves room for each label (measured 2026-10-08 on the note lifecycle state diagram, which dagre stacked into an unreadable block). Sequence diagrams keep their own layout.
- **Text stays readable**: on the page a figure fits its zone's width but never shrinks below three quarters of its natural size; a wider diagram scrolls sideways and the zoom viewer shows it whole. Keep edge labels short anyway (a few words); a long explanation belongs in the zone's text, not on an arrow.
- **A diagram that must look professional** (a board shared as a source) sets `look: classic`, since the hand-drawn look reads as a draft. Its own colours come only under the next point's condition.
- **Fonts mmdc can measure.** mmdc lays labels out in the headless browser's fonts, and it cannot measure Inter: a label came out clipped. Set `fontFamily: "Noto Sans, sans-serif"` at the top level of the config whenever the board's own font is Inter.
- **Subgraphs and edge labels take the board's colours.** Mermaid's own subgraph colours (`#ffffde` on `#aaaa33` in light, `#474949` in dark) and its dark edge-label plate (`#585858`) fall under AA on a board's page, so `Board.css` draws every subgraph as a dashed frame in `--dim` with a transparent fill and its title in `--ink`, and every edge label in `--ink` on `--bg`, in the board's figure and in the zoom viewer alike. A `style` line on a subgraph still wins, since Mermaid writes it inline with `!important`; a palette's `clusterBkg`, `clusterBorder` and `edgeLabelBackground` do not.
- **Subgraphs side by side stack.** A `direction LR` diagram whose subgraphs were meant as columns rendered them one above the other. Split the columns into separate diagrams.
- **A block with its own palette** (`theme: base` plus `themeVariables`) replaces both builds: mmdc renders it byte-identical under `default` and `dark`, so the diagram no longer follows the reader's theme. Left to the defaults, the double build already handles light and dark. Use a palette of its own only when the board is shown in one theme; a custom dark palette then needs three settings the page's CSS cannot supply, because the SVG carries its own colours and text metrics. ER attribute rows take `rowOdd` and `rowEven`, or they render light with light text. Fonts take a top-level `fontFamily` in the config, not only in `themeVariables`: the labels are measured with it, and a CSS override after the fact clips them. Edge labels take `edgeLabelBackground` wherever the page does not set them itself; a board sets them (the point on subgraphs and edge labels above).

```yaml
---
config:
  layout: elk
  look: classic
  fontFamily: "Noto Sans, sans-serif"
  theme: base
  themeVariables:
    primaryColor: "#183a37"
    primaryBorderColor: "#4fb3a8"
    primaryTextColor: "#e6ecea"
    lineColor: "#9aa8a5"
    fontFamily: "Noto Sans, sans-serif"
    background: "#161e1e"
    rowOdd: "#1c2424"
    rowEven: "#222c2c"
    edgeLabelBackground: "#161e1e"
---
%% caption: The pad's model
erDiagram
```

## The library

The library opens docked beside the canvas, two items per row, each label cut to about 34 characters in large type so it reads in its cell. It always holds the brainstorm kit (idea, risk and fact stickies, question, decision, actor, note), then one item per sticky and per decision on the board, then the `library` items of the `board-sketch` block. Items the user adds themselves persist in their browser.

## Comments on any part of the board

**comment on…** in the bar, or the `c` key outside a text field, turns picking on (every bar button with a shortcut shows its key on the button: `c` here, `Esc` while picking, `r` on your reply); the next click on a sticky, a card, a figure, a compare card, a tally, a paragraph, a list item or a zone heading opens a box for a comment on it. Inside a diagram, a node, an entity, an edge label, an actor or a message can be picked on its own, not only the whole figure. The same works in the full-page diagram viewer: its own **comment on…** beside the zoom buttons, or `c`, picks a part of the zoomed copy, and the pin is the one the board's figure carries, so it shows on both, follows pan and zoom in the viewer, and exports the same. A drag that pans is never a pick; the first Esc ends picking or closes the comment box, the next one closes the viewer. In the viewer a pick is read from what was pressed, not from where the click lands, because the viewer holds the pointer to pan and the browser then delivers the click to the viewer itself (fixed 2026-10-22, when no comment could be left on a full-screen diagram). A press on the viewer's empty space comments on the whole figure. Saved (the save button, Ctrl+Enter, or Ctrl+click anywhere in the box; Cmd on a Mac), it becomes a numbered pin on that element; clicking the pin edits or deletes it, Esc cancels picking. A pin is anchored by what identifies its element across rebuilds when there is such a thing (a sticky's key, a card's number, a figure's number, a diagram part's figure and words), else by its place in its zone, and it keeps a few words of the element so the export says what it was about. It is the offline port of the anchored pins in DesignSystem's Review pack: no backend, the browser keeps it.

The comment box moves: drag it by its header, the line that says what it is on, with a mouse, a pen or a finger, and it stays inside the window. The next box opens where they put the last one, for the rest of the tab's session, even across a reload; a double-click on the header puts it back beside the part. Nothing drags from the text or the buttons, and Esc, save and Ctrl+Enter work as before, over the board and over the full-page diagram viewer.

## Narrow and short windows

A board stays usable in a narrow or short window, a phone or a 2x desktop scale such as the user's « mode vision » (`Xft.dpi: 192`, a viewport near 794x395; the user, 2026-12-08: « Il faudrait s'assurer que les navbar des Niceboards soient bien responsive », then « Le reply panel et live modes sont pas responsive en mode vision »).
Under 60rem of width the bar wraps instead of scrolling: its section links fold behind a **sections** button (`#navToggle`, `aria-expanded`) placed after the title, the `kbd` hints go, and a click on a section link closes the fold (`BoardRuntime.js`, delegated on the bar so links `Live.ts` swaps in still close it).
Every rule is scoped by `.bar:has(#navToggle)`, so a template whose bar has no toggle keeps its own bar.
Under 60rem the reply drawer spans the window and keeps its bottom-left corner free for the Claude pill, whose `kbd` hint goes.
Under 40rem of height the drawer tightens (head, tabs, title, hint and the Source and Preview tabs, that last rule living in `shared/mdpreview.css` so a board without a markdown block carries none of it), the reply box keeps at least 7rem, and an open chat takes the whole column instead of the two splitting it; closing the chat shows the reply again.

## Popups stay in the window

Every popup a board opens (the comment box, the context menu, the new-marks list, the symbol popups of the PR board, the `/` skills list) is placed by one module, `Tools/shared/place.js` (inlined as `window.NB.place`, read by `shared/place.ts`, riding in `ERRS_HTML` like the context menu), so no template keeps its own clamp.
The whole box is inside the viewport, 8px from each edge: below its anchor, flipped above when there is no room, flipped to end at the anchor's right edge when there is none to the right, then clamped.
A box taller than the viewport takes a max-height and scrolls inside itself; one wider takes the viewport's width.
It is placed again when the window is resized or scrolled, and when what is typed in it makes it grow.
A new popup calls `NB.place.apply(el, anchorRect | {x, y}, opts)` and `NB.place.track(el, anchorFn)`; `NB.place.clamp(el, x, y)` is for a box dragged by hand.

## Dialogs: never the browser's own

A board never calls `alert()`, `confirm()` or `prompt()`: they freeze the page and the extension automation that drives it, and ignore the theme ! On fait notre propre modales et confirm dialog pour ne pas bloquer. »).
`Tools/shared/dialog.js` (inlined as `window.NB.dialog` through `ERRS_HTML`, like the context menu) is the replacement.
`NB.dialog.confirm({ message, title, confirmLabel, cancelLabel, danger })` returns a promise of `true` or `false`; `NB.dialog.alert({ message, title, okLabel })` returns a promise that settles when it is dismissed.
Focus is trapped inside, Escape cancels, Enter confirms, the focus goes back to the control that opened it, and calls made while one is open queue.
Use `danger: true` for a destructive confirm such as Clear all.
`Board.nativedialogs.test.ts` fails on a native call in any runtime source or compiled page.

## The context menu

Every niceboard carries one menu, `Tools/shared/contextmenu.js` (inlined as `window.NB.contextmenu`) and `shared/contextmenu.css`, read by `shared/contextmenu.ts`. No template inlines it itself: it rides in `ERRS_HTML` (`Tools/render/ErrorBanner.ts`), the one block every template already emits ahead of its own scripts, so a new template has the menu the day it has the error banner.

**Opening and closing.** A right-click opens it at the pointer; the ContextMenu key or Shift+F10 opens it on the focused element. Escape closes it and gives focus back to where it was; a click outside, a scroll, a resize or the window losing focus close it too. Arrow keys move through the items (wrapping), Home and End jump, Enter and Space run one; while it is open every key is the menu's, so the page's shortcuts (`c`, `n`, `r`) wait. It is turned back inside the viewport when it would overflow an edge, sits above every page layer (z-index 430, over the Live drawer's 410 and its skills list's 420), and is drawn in the board's own tokens (`--panel`, `--ink`, `--line`, `--accent`, `--dim`), so it follows the project theme in light and dark.

**The browser's menu stays reachable**: Shift+right-click, and any right-click in an input, a textarea, a select, an editable element, the Excalidraw sketch wall, an element marked `data-native-menu`, or a widget that prevented the event itself. The menu says so in its last line.

**Its actions are the board's own features**, never a second implementation:

| Item | What it does | Shown when |
|---|---|---|
| Comment here | opens the shared pin box on that part (`NB.pins.active.commentOn`), or what the template names as the part's comment (the PR board's line comment, a finding's reply) | the part takes a comment |
| Quote (« Citer » on a French board) | adds the selected words to the drawer's draft as a markdown blockquote (`> ` on each line, the lines kept), then an empty line with the caret on it; nothing is sent | a text selection inside one of Claude's messages in the drawer (a part marked `data-cm-quote`) |
| Ask Claude about this | opens the Live drawer and adds the words quoted, their lines kept, to its draft, then an empty line with the caret on it; a board part goes in as a reference chip, the same one a drag gives (see § Parts of the board in the chat), plus the quoted lines, with no "About" line; a message in the drawer (Claude's or their own) never becomes a chip: it goes in as one blockquote ending in a link to that message by its id (`> … [↩ Claude 21:29](#liveMsg-<digits of its time>)`), with no "About" line; any other part on a page without the chips gets `About <ref, the part's source, or this part> (<link>):` then the quote | the board is served live with its drawer |
| Copy link to this | the page's address with the part's anchor: its own id, else its section's (frame ids such as `#view` never count), or what the template names | the part has an anchor |
| Copy text | the part's words; a code line's code | always |

With a text selection on the part, every item applies to it: the comment box starts with the selection quoted, Claude is asked about the passage, Copy text copies the selection.

**One way into the drawer.** Quote, Ask and the drawer's own **Reply…** (« Répondre… ») button go through one writer, `NB.contextmenu.quoteInDrawer` and the Ask text beside it: the drawer opens, the text is added after what is already in the draft with an empty line between, the caret lands on the empty line below, the draft is kept, and the box grows to show it (up to its 40vh cap).
Nothing is sent: the chat's keys stay Enter to send, Shift+Enter for a new line.
A part names its source with `data-cm-source`, which Ask uses in place of a link outside the drawer's messages; anything marked `data-cm-skip` inside a selection (a message's "Claude · time" line and its Reply… button) is left out of what is quoted.
A quoted selection (Quote or Ask) is the rendered text, so its markdown markers (`**`, backticks, an earlier `> `) are gone, with one line per line and per block kept; Reply… quotes the message's markdown source, markers included.
Quote and Reply… are capped at 4000 characters, Ask at 1500.
A selection holding nothing but skipped parts (the header line alone) has nothing to quote: no chip, and no Quote in the menu.
The drawer's frame ids (`#liveSay`, `#liveMsgs`, `#liveChat`) are never an anchor.
A message sent with a quote is drawn with the quote as a blockquote, in their bubble and in mine, and the CHAT event carries it verbatim as markdown on its `MORE` lines.

**The selection chip.** Selecting text inside a `data-cm-quote` part shows a small bar under the end of the selection carrying the actions registered with `chip: true` that apply there (Quote, then Ask Claude about the selection).
It is the menu's own actions from the same registry, not a second implementation; it never takes focus, so the selection and Ctrl+C stay theirs, and it goes when the selection collapses, on Escape, a scroll, a resize, or when the menu opens.
`NB.contextmenu.chip()` shows it for the current selection and returns its action ids, for tests.

**A template adds its own** through the registry, after the menu is inlined: `NB.contextmenu.context(fn)` lets `fn(ctx)` say what the part is (`ctx.el`, `ctx.anchor`, `ctx.text`, `ctx.textLabel`, `ctx.ref`, `ctx.comment`), and `NB.contextmenu.register({ id, section, when, label, run })` adds an item in the `here`, `board` or `copy` section (`items(ctx)` instead of `label` and `run` draws one radio item per entry). An id registered again replaces the first. `NB.contextmenu.items(target)` lists what the menu would show, for a template's tests.

| Board | Its own items |
|---|---|
| PR (`pr/contextmenu.js`) | on a code line, changed file or repo file: **Copy path:line**, **Open on GitHub (or Gitea) at this line** (the base sha for an old line), Comment here opening the gutter's own line comment, the link `#f=path:line` or `#r=path:line`; a selection over several lines makes them a range. On a finding: **Keep for the review** and **Drop from the review** (its own ✓ keep and ✕ dismiss chips, `Undo …` once on), Comment here opening its reply |
| Brainstorm (`BoardRuntime.js`) | on a decision card: one item per option, **Pick: …** or **Unpick: …**, through the card's own radio |
| Every other template | the four items above, as far as the board has them (no pins on the batch and proofs boards, so no Comment here there) |

`shared/contextmenu.test.ts` drives the module alone and reads the items on a built brainstorm, PR, meeting, proofs and batch board.

## Reactions: the protocol

the user, 2026-11-15 23:15: « Je veux pouvoir faire une reaction 👍 dans le chat »; 23:16: « on doit les formaliser »; 23:18: « gardons ce systeme ouvert pour ajuster les reactions et ce à quoi elles sont liées au besoins ».

Each of Claude's messages in the drawer carries the reactions next to its Reply… button: every reaction of the set as its own one-click button, in the order of `reactions.json` (✅ Go first, so the file's first entry is the default), with no `+` menu, each with its label and meaning on hover and focus and in its accessible label.
A reaction once given shows on the message as a chip, and a second click on it takes it back.
It is kept in the board's conversation history (`<board>.replies.jsonl`, `kind: "react"`, the entry with the latest signed time for a message and an emoji deciding), so it comes back on reload and follows the board's round like the messages do.
It never sends a chat message.
It reaches the listening session as one tail line, `REACT <time> <board> <emoji> <label> on <message time> "<excerpt>"`, or `UNREACT …` when it is taken back, where the excerpt is the message's first line of text, at most 60 characters.

**A reaction is signed, because a ✅ Go is a permission.**
✅ Go means "execute what the message proposed, and record it as the reader's decision", so whatever can write a reaction can grant a permission (demo#503, review of #490).
The drawer signs each reaction with the drawer secret only the user's browser can use (it reaches the page through `Live.ts serve`), as it signs their chat lines and answers.
The signature (`signReact` in `Tools/shared/drawer-secret.ts`) covers the folder, the board, the reaction's own time, its author, the time of the message it is on, a digest of that message (`msgDigest`: its time, clock time, author and words), the emoji, and whether it is given or taken back.
Every reader recomputes the digest from the message in the file, so a message rewritten after the reaction no longer verifies, and two messages under the same time leave the reaction on neither.
The line also carries `label`, `toTime` and `excerpt` for a human reading the file, but they are not signed and no reader trusts them: BoardReplyGate takes the label from the protocol and the time and excerpt from the verified message.
For a message and an emoji, the reaction in force is the one with the latest signed time, never the last line of the file, and a signature that appears twice counts only at its first place, so appending again a reaction they took back revives nothing.
The server hands the page only the reactions that verify this way (`/live/replies`), the page orders them by signed time, and `/live/react` refuses a request without the secret.
**Known limit:** deleting a signed take-back from the replies file revives the reaction it withdrew, because a signature proves who wrote a line and not that no line was removed (tracked in https://github.com/owner/repo/issues/542).

The reactions are a protocol: each one says something precise, and each one tells the session what to do.
A reply gate run at the end of a turn (BoardReplyGate, where the setup has one) holds the turn on a reaction that owes a reply exactly as it holds it on an unanswered message, and lets a reaction that owes none pass.
It holds the turn the same way on a Send and on an answer to a question card, so any update the user makes on a board is owed a reply there; a Send is counted through the `folder` and `sig` its `SEND` event carries.

<!-- reactions:start (generated from Tools/shared/reactions.json by `bun Tools/shared/reactions.ts --docs`) -->
| Reaction | Label | Meaning | What the listening session does | Reply owed |
|---|---|---|---|---|
| ✅ | Go | approves what the message proposes (« j'approuve ce que le message propose ») | Execute what the message proposed, and record it as the reader's decision, quoting the message's time and excerpt. | yes |
| 👍 | Vu | read, nothing to do (« lu, rien à faire ») | No reply needed. | no |
| ✋ | Stop | pause what it announces (« mets en pause ce qu'il annonce ») | Stop what the message announced, and say on the board what was stopped. | yes |
| ❓ | Pas clair | re-explain, shorter (« réexplique, plus court ») | Answer that message again, shorter, on the board. | yes |
| 🔁 | Pas ça | not what I want, redo (« pas ce que je veux, refais ») | Retract it, and ask in one line on the board what is wrong. | yes |
<!-- reactions:end -->

**Changing the set is one edit.** The set lives in `Tools/shared/reactions.json`, one entry per reaction: `emoji`, `label`, `meaning` (`fr` and `en`), `duty` (what the session does), `owed` (whether a reply or an action is owed).
To add, remove or relabel a reaction, edit that entry and nothing else: the drawer reads the file each time it serves a page, the server checks what the page sends against it, the tail line takes its label from it, and BoardReplyGate reads which reactions are owed from it at every Stop.
Then run `bun Tools/shared/reactions.ts --docs`, which rewrites the two tables generated from it (here and in `Workflows/Live.md`); `Tools/shared/reactions.test.ts` fails until they match.
A reaction already given keeps its entry in the history, and one whose emoji leaves the set stops showing.

## Hover cards on PR, issue and milestone links

Every board built through `Board.ts` or `Implementation.ts` shows a card when the pointer rests on a link to a pull request, a merge request or an issue, or when the keyboard reaches one, in the manner of Quartz's link previews, and when the pointer rests on a link to a GitHub milestone.
The card gives the state (Open, Draft, Merged, Closed, with "not planned" for an issue closed that way), the kind, number and repository, the title, the author, then the whole description, drawn through the board's own markdown renderer and its allowlist, in a box of its own that scrolls (a wheel or trackpad over it scrolls the box, never the page).
The data carries the markdown of the body as `b` (at most 20,000 characters, cut at a paragraph), and a page with a card carries the markdown renderer (`<script id="mdclient">`) even when it has no reply box; the plain excerpt `x` (six blocks, about 600 characters) remains for a page without the renderer.
The Claude disclosure quote a drafted body opens with is stripped, continuation lines included; the same words further down the body are the author's text and stay.
HTML comments and pictures are stripped too (a card never fetches an image on hover), except inside a fenced block, which is left exactly as written.
A fenced block is what the board renderer fences, and only that: three or more backticks at column 0, closed by a line of at least as many; a `~~~` block or an indented backtick line is prose to the renderer, so its pictures are stripped like any other.

**Milestone cards.** A milestone gets the same card, same shell, same cache and the same `--no-gh` and `--public` behaviour, with its own facts: the state (Open or Closed), `Milestone #<n>` and the repository, the title, the due date (`Due 2026-11-23`, the date GitHub holds, no time zone applied; absent when the milestone has none), a progress bar of closed over all issues with the counts in words (`3 open · 12 closed · 80%`, or `No issues` and no bar for an empty milestone), then the description as markdown in the scrolling box, drawn like a PR's.
The bar carries `role="progressbar"` with its value and a label, so a screen reader hears `12 of 15 issues closed`.
The data is one `gh api repos/<owner>/<repo>/milestones/<n>` call per milestone, not GraphQL; the card carries the milestone's `due`, `o` (open) and `c` (closed) beside the usual fields, and the cache keeps it under `m<n>` so a milestone and a PR of the same number never collide.
A milestone's counts move without its date, so a stale one (10 minutes while open, 24 hours once closed) is fetched whole, never revalidated by `updatedAt`.
On a `--public` board the REST answer does not say whether the repository is private, so the build asks once (`isPrivate`, through GraphQL) when the cache does not know, and keeps the answer.
The release board's header milestone link is such an anchor, so it gets its card with no change to the template.

**Which links.** Any `<a href>` on the finished page whose address is `github.com/<owner>/<repo>/pull/<n>` or `/issues/<n>` (one card for both, since GitHub shares the number), `github.com/<owner>/<repo>/milestone/<n>` (a card of its own; the milestone list, `/milestones/<n>` and a search filter by milestone are not milestone links), or a GitLab `…/-/merge_requests/<n>` or `…/-/issues/<n>` on a host whose name holds `gitlab` and for which `glab` is already configured (a host in its `config.yml`, or `$GITLAB_HOST`); any other host gets no card and no call.
Boards written by other tools (the issues, proofs, dogfood and prototype writers) carry no card data yet.
Whatever wrote the link (a markdown link in a source, a template's PR chip, a Live reply) gets the card when the page carries data for it; a link with no data shows nothing.

**Links in the drawer.** A forge link that reaches a live page later, in a message sent with `Live.ts say` or in a chat message of the user's, gets the same card (demo#751: « l'infobulle des PRs ne marche plus dans le drawer »).
The message is written first; then `say`, or the server for a chat message, starts `bun Live.ts cards <url>...` detached, which reads those links through `gh` and `glab`, read-only, into the same cache, each call given up after 8 seconds.
The page asks `GET /live/cards?f=<page>` for the cards its messages still miss, on each poll for five polls after the thread changed, and hands them to `NB.linkPreview.add`; `/live/cards` reads the cache only and never asks a forge.
A link the forge cannot read gets no card, and its message has already arrived; under `NODE_ENV=test` or `NICEBOARD_NO_PREVIEWS=1` no reader starts at all.
`NB.linkPreview.cards()` reads `#nb-link-previews` again whenever its text changed and keeps every card added later, so a card that arrives after the first hover is seen without a reload.

**Offline.** The cards are read at compile time and embedded in the page as `<script type="application/json" id="nb-link-previews">`, so an opened board asks nothing of the network.
The CLI reads them after the page is built (`withLinkPreviews` in `Tools/shared/linkpreview.ts`): one `gh api graphql` question per GitHub repository for its PRs and issues, one `gh api repos/<owner>/<repo>/milestones/<n>` call per GitHub milestone, one `glab api` call per GitLab item.
They are cached in `$NICEBOARD_PREVIEW_CACHE`, else `$XDG_CACHE_HOME/niceboard/link-previews/`, else `~/.cache/niceboard/link-previews/`, one JSON file per repository.
An item younger than its TTL (10 minutes while open or draft, 24 hours once merged or closed) is not asked for; an older GitHub item is asked its `updatedAt` only, and its body is fetched again only when that moved.
`--no-gh` asks no forge and embeds nothing; so do `NICEBOARD_NO_PREVIEWS=1` and `NODE_ENV=test` (which `bun test` sets), so a test never calls a forge or writes the real cache.
A forge that cannot be reached, a missing `gh` or `glab`, or a number that does not exist warns on stderr (`Board: link previews: …`) and never fails the build; the stale cache is used when there is one.
A `--public` board carries only the cards of repositories the forge reports as public.
A board built without `--public` embeds the whole of private issue and PR bodies, so passing that board on shares that text.

**On the page.** `Tools/shared/linkpreview.js` (as `window.NB.linkPreview`) and `shared/linkpreview.css` ride in `ERRS_HTML` after `NB.place`, like the context menu, so every template has them.
Hover opens the card after 350 ms; it stays while the pointer is on the link or the card and closes 220 ms after it leaves both; a 10px bridge on the card's top and bottom edge makes the gap to the link part of the card, so the pointer can cross into it to scroll.
Focus from the keyboard opens it at once and sets `aria-describedby` on the link; Tab from the link enters the description (a focusable region the arrow and page keys scroll) and Shift+Tab goes back; Escape closes it and leaves the focus on the link; a press anywhere else closes it.
A link inside a description is a plain link: it opens no second card.
It is placed by `NB.place` below the link's first line, flipped above it when there is no room, so it never covers the link, and placed again on scroll and resize.
Every forge string is set as text, never as markup.
It is drawn in the board's tokens; its badge and secondary text mix their colour toward `--ink`, and `Board.linkpreview.test.ts` holds every text of the card to 4.5:1 in every theme of `themes/` and the default palette.

## Parts of the board in the chat

On a board served with the live drawer, any part can be dragged into the drawer's chat, by `Tools/shared/chatref.js` (`window.NB.chatref`), which `Live.ts` inlines with the drawer and installs.
The parts that carry a reference are the stickies, the decision cards, the sections, the figures (diagrams and compares), the rows of a markdown table, and on a PR board each diff line and the file header.
The build gives each an id to land on: `nb-s<n>` for a sticky, `nb-d<n>` for a card, `nb-f<n>` for a diagram, `nb-fc<n>` for a compare, `nb-t<table>r<row>` for a table row, while a section keeps `z<n>`.
A small grip follows the pointer onto the part under it, at its top left, and the drag starts from the grip, never from the part, so selecting the part's text, its context menu, its pins and the diagram zoom behave as before.
The drop lands on the drawer (its field or anywhere in it) or on the Claude tab, which opens the drawer as the drag reaches it.
A reference is `{ kind, label, board, anchor }`, the format shared with SoushUI: `kind` is `sticky`, `card`, `section`, `row`, `diagram` or `prline`; `label` is the part's visible title cut to about 60 characters; `board` is the board's served path; `anchor` is the part's id, or `path:line` for a PR line (the path alone for a file header).
The PR board's router reads a changed file's bare `#path:line` or `#path` as `#f=path:line`, so a PR line's link lands on the line.
A line dragged from a file the PR did not change (a repo tab) sends the same bare `#path:line`, which the router leaves alone, so that link does not land; open such a line with `#r=path:line` instead.
In the field it shows as a chip beside the files, its label visible and an × to remove it; the same part twice is one chip.
On send each chip becomes one markdown link line `[label](board#anchor)`, the lines first in the order the chips were added, then a blank line and the typed words, then the files' marker lines; no event field is added.
Anywhere else (an editor, another app) the drag drops the same link line as text.
**Ask Claude about this** goes through the same chip: the part as a chip, the field keeping the quoted words it adds.
`shared/chatref.test.ts` reads the references on a built board and a PR diff, and drives the drag, the drop, the chip and the send.

## Markdown that takes shape where it is typed

`shared/mdlive.js` (inlined with `shared/page.js`, as `window.NB.mdLive`) gives any text box live Markdown with no second pane. `NB.mdLive.attach(textarea, { className })` puts a `contenteditable="plaintext-only"` box in the textarea's place; the textarea stays the value store: its `value` is the source they typed, every edit fires `input` on it, a value set on it redraws the box, and its keydown listeners hear the keys pressed in the box, so the code around it keeps working unchanged and every export carries the source verbatim. `NB.mdLive.html(text)` is the styler on its own: every character kept, its text the source exactly. Enter and Shift+Enter write a newline; Ctrl+Enter is left to the page. The box wears the class it is given, never the textarea's, so the page still finds its textarea by class. The look is `shared/mdlive.css`, from theme tokens only. **It is the one markdown box of every board**: a template marks each textarea a reader writes markdown in with `data-md` (its value, when it has one, is the box's extra class), and `NB.mdLive.auto()`, which runs as the shared runtime loads, attaches the box to every `textarea[data-md]`, on the page and whenever a panel, a popover or a thread draws one later. The styles come with it: the compiler sets `NB_MDLIVE_CSS` in the shared runtime and `auto` adds them once as `<style id="mdlive-css">`, so no template includes them itself. Marked today: the issues and implementation panel's Text box, every thread's input, the comment pin popover and its tray, every "Anything else" box, and the per-item notes of the brainstorm (decision notes), proofs, architecture, batch and dogfood boards. The facts page's reply box attaches itself as before. The drawer chat has it too (demo#642). Not yet: the PR board's own editors. A textarea that is not markdown (a clipboard helper, a field of a form) stays plain by not carrying `data-md`. Where `contenteditable="plaintext-only"` is not supported (Firefox before 136), `attach` returns `null` and the textarea stays as it was, so nothing can paste rich text into the source. A label of the textarea (`for=` or wrapping it) names the box through `aria-labelledby`, unless the textarea already has `aria-label` or `aria-labelledby`, and a click on its text puts the caret in the box; a link or a control inside the label keeps its own click. A pasted `\r\n` or `\r` becomes `\n`, which is what a textarea keeps, so the caret lands right after the paste. The attached textarea's `selectionStart`, `selectionEnd` and `setSelectionRange` speak for the box the reader sees, not for the hidden textarea's stale caret, so any code that reads or moves a caret through the textarea reaches the right one. **The `/` skill completion is `shared/slash.js`** (`NB.slash.install`, inlined in the live drawer's script), the one picker of every textarea on the page: the drawer chat and each comment, note, reply and "anything else" box. A pick writes `/<Name>` and one space, puts the caret right after that space through the textarea's selection API, and fires `input` (demo#563, the user, 2026-11-19: the caret stayed where it was in the popups while the drawer put it after the command).


### Complete Markdown in every box

Every box mounted on `shared/mdlive.js` reads CommonMark and GitHub Flavored Markdown with a real parser, never line patterns.
The parser is micromark through `mdast-util-from-markdown` with the GFM extensions, in `shared/mdgfm.ts`, and one parse serves every surface: `sourceHtml` draws the box itself, `renderGfm` draws its Preview, a drawer message and a sent reply.
It was chosen over markdown-it and marked because it is the one that passes the whole CommonMark and GFM specs and gives the exact source offset of every construct, which is what the live box needs to style a marker where it was typed; marked does not pass the spec, and markdown-it's inline tokens carry no offsets.
What it reads: ATX and setext headings, paragraphs and hard breaks (two spaces or a backslash), emphasis by the spec's rules (an underscore inside a word is no emphasis), inline code of any backtick run, fenced code with backticks or tildes and indented code, a fence's language coloured by the shallow rules of `shared/highlightshallow.ts`, blockquotes holding any block and their lazy lines, lists to any depth with CommonMark indentation and an ordered list's start number, task lists, tables with their alignments, strikethrough, autolink literals (`https://`, `www.`), reference links and their definitions, and footnotes.
Raw HTML is never passed through: it is written as text, then the allowlist of `render/MarkdownPreview.ts` restores what it permits (`<details>`, `<summary>`, `<b>` and the rest of its list); every link goes through `hrefSafe` and every picture through `imageRefusal` (`shared/mdcore.ts`).
In the live box every character stays where it was typed and the box's text is the source exactly; table pipes and the delimiter row, a task's box, `~~` and fence lines are markers, dimmed.
The bundle (`MDCLIENT_TAG` of `Board.ts`, `render/MdClient.ts`) ships once on every page that draws a `data-md` box: 103 KB minified, 32 KB gzipped, with no network, storage or eval; a page without it falls back to the line patterns of `shared/mdlive.js`.
The build's own document renderer (`render/RenderMarkdown.ts`, `shared/mdcore.ts`) is unchanged: it draws a board's source, not a reader's text.

**Dead keys and IMEs.** On a French keyboard the backtick is a dead key; a composition (a dead key, an IME) is never redrawn while it is open.
On an empty last line the caret sits before the box's end `<br>`, never after it: Chrome composes at a caret after it by replacing the `<br>`, drops the composition without a `compositionend`, keeps the composed character as plain text and types the commit again, which stored every fence typed on a new line as a backtick, a space and two backticks (`shared/mdlive.deadkey.test.ts`, and `shared/mdlive.ime.test.ts` in a real Chrome with `NB_CHROME_IME=1`).
Export and Send carry the textarea's value, which is the text as typed, byte for byte: nothing above rewrites it.
An input outside any composition ends a composition the browser dropped, so the box never stops repainting.
## Comments pinned on any part of a board

A shared feature that any template can opt into. The brainstorm's comments above are this module; the architecture board is its second user. `Tools/shared/pins.js` (inlined after `shared/page.js` as `window.NB.pins`), `shared/pins.css` and `shared/pins.ts` (the markup and the assets) own the behaviour; a template owns only what is pickable and how it is keyed.

**The module owns**: picking (the bar's **comment on…** and the `c` key, which stays out of a text field and of any mode the template names in `keyBlocked`; a pan of the zoom viewer never counts as a pick), the numbered pins and their layer, the box (dragged by its header, remembering where it was put for the session, a double-click putting it back; save, delete, close; Ctrl+Enter or Cmd+Enter saves; a pin leaves with the board's Send, the user having dropped its own send on 2026-10-30), the draft kept on every keystroke and given back after a reload, picking and pinning the parts of a figure in the zoom viewer through their twin in the board's own figure (on every template that mounts the viewer: `NB.pinKeys` keys each zoomable figure as a block, wherever it sits, and a node under it as `<figure key>@<hash of its mermaid source id and its name>` (the id is the `<Id>` of `flowchart-<Id>-<n>`, the counter dropped, so two nodes with one label stay two and a swap, a removal or an added twin never moves a pin onto another; an arrow label's id is the `data-id` of the `.label` inside it (`L_A_X_0`); a part with no source id at all is keyed by its name, with `.<n>` after it from the second part of the same name), so the light and dark copies share it and an edge, or a node whose words leave the figure's text unchanged, added before it in a later build leaves the pin where it was (the figure's own key hashes its text, so new words move every pin of that figure to the tray) (an index would have moved it onto another node, and a renamed node sends its pin to the tray), the architecture board keying its own figures the same way; a click it cannot key ends picking with a message, never silently; the user, 2026-11-10 05:00: « Je ne peux pas commenter le diagramme en full page »), the tray of comments whose place changed (editable, deletable, **take into account**), the taken marks and the effects the live layer reports, `P.escape(e)` (picking first, then the box), which the template calls from its own Esc handler because what else Esc closes is the page's order, and the export lines (`P.exportLines`, `P.items`, `P.line`). The box carries the `pinpop` class, which `Live.ts` `busy()` reads, so a reload never eats a comment being typed. A pin's number is written in white or in the page's `--bg`, whichever contrasts more with the pin's fill (`--accent`, or `--ok` once taken), chosen on start and again when the OS scheme or the root's `data-theme` or class changes, so it passes WCAG AA in every theme (white on a dark theme's light accent measured 2.5:1).

**The template declares**, in `NB.pins.create({ ... })`:

| Hook | Meaning |
|---|---|
| `state`, `save`, `key` | the state object (the module keeps `pins`, `taken` and `draft` in it), how to persist it, the storage key |
| `pickable(target)` | the element a click at `target` comments on, or `null` |
| `anchorOf(el)` | the anchor stored with a pin: `{ z, key }` (`key` identifies the element across rebuilds, its prefix is the template's own), with `zk` and `i` as a place-in-zone fallback |
| `element(pin)` | the element the pin is on now, or `null`; sets `pin.moved` when it can only find the pin's place by its words |
| `whereOf(el)` | `{ zone, label }`: the words stored with the pin, shown in the box and in the export |
| `wordsOf(pin, el)` | optional: the words for the export line, when the stored ones must not be replaced by the page's |
| `keyBlocked(event)` | optional: true to keep the `c` key out of a mode of the template's own (the brainstorm's lightbox and full-screen sketch) |
| `away(el)` | optional: true when the element is only out of sight (another tab, a level not shown), so its pin is hidden, not lost |
| `partSel`, `htmlParts` | optional selectors of a figure's parts, for the zoom viewer; through `NB.pinKeys`, `partSel` defaults to the mermaid parts the brainstorm picks |
| `extra` | optional: `{ count(), rows(tray, refresh), handOver() }`, what else the tray holds (the brainstorm's cards whose question changed) |
| `onTaken` | optional: the template redraws its own taken marks |

A template emits `pinButtonHtml()` in its bar, `pinsLayerHtml()` and `pinPopHtml()` in its body, inlines `PINS_CSS` and `PINS_JS`, calls `P.start()` once its page is built, and answers the live layer's contract with `P.items()`, `P.setEffects(map)` and `P.exportLines(all)`. The pins' layer passes under the page's sticky bar when the page scrolls: `z-index: var(--pins-z, 4)`, under the spec and meeting bars (5); a template whose bar sits higher sets `--pins-z` under it, as the brainstorm does (48, under its bar at 50 and above the "new" badges).

**The stored shape does not change**: `st.pins` is `[{ id, a, where, label, text, moved? }]`, `st.taken` holds `"p:<id>": text`, `st.draft` is `{ a, pin, where, label, text }`. The brainstorm's anchors keep their prefixes (`k:` sticky, `a:` added sticky, `d:` card, `f:` figure, `n:` diagram part) and the place-in-zone index `i`, which counts only the elements pickable before diagram parts were and never the reader's own stickies, so pins stored in a browser keep resolving. The export keeps `### Comments I pinned on the board` and the pin line `- <n>. [<id>] On **<zone>**, “<label>”: <text>`, which `Live.ts` parses. `shared/pins.test.ts` drives the module alone; `Board.test.ts` and `Live.test.ts` are the brainstorm's.

**On every board by default** (#232; the user, 2026-10-26: "tout comme Live mode, pin feature devrait être par défaut sur tous les boards"). Every template carries the pins, as every board is live; `pins: off` in a source's frontmatter is the only way a board goes without them (the button, the box and the `c` key are then absent). Most templates key pins the same way, so the answer is written once: `shared/pinkeys.js` (`window.NB.pinKeys`) creates the module from a list of `targets`, each a selector with the key, zone and label of what it matches, the innermost match winning, and keys every paragraph, list point, table and code block of the template's `prose` by its section and a hash of its words, as the architecture board does. Nothing in the side panel's copy, the box, the bar or the pins layer is ever picked, and a template names the rest in `never`: the shared editor's code view, whose lines take their own line comments on the PR and interfaces boards, so no element carries two comment systems. A part that already takes a comment of its own and should still light up in pin mode is named in `own` (`[{ sel, open(el) }]`): a pick of it ends picking and calls `open` instead of opening the box, on a click and on the context menu's Comment here (the interfaces board's human-table rows and file header). A template whose prose blocks are better named by something other than their section's heading gives `zone(section, container)`. An element that has a thread (a requirement, an issue, a question, a decision) takes a pin too: a thread discusses the item, a pin is a margin note on it (pm#48; reversible with a `never` entry). A template whose views redraw names in `offstage(key)` what is simply not drawn now, so its pin hides instead of going to the tray. A key is never hashed from what the reader changes in place: a badge, a chip or anything marked `data-volatile` is left out of a block's words. `shared/pinkeys.ts` gives a template its markup (`pinsMarkup(pinsOn(frontmatter))`), and `shared/pintest.ts` the three steps every template's `<template>.pins.test.ts` runs (the session board is a derived page with no reader state, and takes no pins): a pin placed and keyed, found again after a rebuild with nothing in the tray and carried by Send, and `pins: off`.

| Template | Keys |
|---|---|
| requirements | `r:<requirement id>` a row, `q:<question id>` an open question, `p:<section>:<hash>` the prose |
| architecture | `adr:`, `box:`, `spec:`, `if:`, `p:` (above) |
| issues | `i:<issue id>` a backlog row, `e:<epic id>` an epic heading, `q:<question id>` a question, `p:` the prose |
| interfaces | `p:intro:<hash>` the introduction, `p:hv-<path>:<hash>` a paragraph, list point, heading or table of a file's human view (zone: the file's path; the id encodes every character but letters and digits, so two paths never share it; a pin on another file's view hides until that file is open again, and one on a file the source no longer has goes to the tray), `cv:<id>` a coverage chip. A human-table row and the file header light up in pin mode like any part, and a pick opens the comment they already take (`own`): the row's thread, which is its code line's, and the file's comment; a row's thread is exported as `` `path:line` (row `field`) ``. The tree and the code view are never picked (pm#48); `c` on a focused tree row opens the file's comment |
| pr | `fd:<finding id>` a finding on the Overview (by its id, never its words, since its severity badge changes as the reader picks one), `p:` the rest of the Overview's reading; the code view, the tree, the tabs and the panel (findings, replies) keep their own comments and are never picked, and an Overview pin hides while a file is open |
| codeexplain | `box:<component id>` a box on the map, `pg:<page id>` a page, `c:<component id>` a component, `k:<concept key>` a concept, `tr:<trace id>` a trace, `s:<trace id>:<step>` a step, `p:` the prose; a pin on a trace that is not shown hides until that trace is selected again, never in the tray; the code view is never picked. The CodeMap's shortcut is `m`, since `c` is the pins key on every board |
| meeting | `t:<block id>` a turn, decision, open question, note, figure or code block, `a:<action id>` an action, `s:<section id>` a section heading or the TL;DR, `p:` the prose; the page had no Send, so it gains only what the pins need |

## Light and dark

When the theme answers to `data-theme`, the bar shows a switch that cycles auto, light and dark. Auto leaves the choice to the OS or to the page's host; the reader's choice is kept in this browser for every board. A theme that only follows `prefers-color-scheme` gets no switch, since it could not obey one. Diagrams follow the switch.

## Embedded in a design-system site

A DevHub draws a published board natively from its source, with its own components and tokens, never as an iframe; where a surface has no native renderer yet, the site frames the compiled board instead, and this build is that fallback (a file not included in this pack § Svelte and SvelteKit says which surfaces are which today).
A design-system site frames a published board in an iframe under its own chrome, which already carries a comments drawer and a light/dark toggle.
`--embed` builds the board for that host: it implies `--public --no-drawer --no-sketch --no-sync`, and every page it writes is a reading surface, whatever its template; it never rebuilds a lifecycle sibling, since those are the local boards beside their sources.
What only serves the local reading and answering loop leaves the markup, and what a runtime builds after load for it (a verdict, a review chip, a comment box) is never shown: the bar's comment on, reset, copy my answers and every export (`⬇ REQUIREMENTS.md`, `⬇ plan.json`, seeds), the saved stamp, the comment pins and their box, Anything else, the lifecycle bar and its Next button, the threads and their 💬 buttons, the rail's hints, every answer box (notes, decision notes, comments), a decision card's picks, the brainstorm's "add a sticky", a meeting's reactions, action notes and "reading as", the "new" badges, and the theme switch; a meeting's check boxes stay, disabled, since they show what is done.
What explores the content stays: the maps and their controls, the spec panel, the rail, search, the keys and the diagram viewer.
The page is never wider than its frame, at any width: a wide map stays inside its frame at a scale its labels can be read at (the maps' floor, pm#82) and pans or zooms in place, a long path or signature wraps or scrolls in its own box, and the body clips whatever still overflows rather than letting the board scroll sideways.
The board's runtimes ship unchanged (`shared/embed.js` runs first and hands them, detached, what the build cut), so a board built without `--embed` is byte for byte what it was.
The theme is the host's: a `data-theme="light"` or `"dark"` the host writes on the board's `<html>` (a same-origin parent can) repaints the page at once, its `html.dark`, its `color-scheme` and every per-theme figure; `?theme=light|dark` in the board's address is the first value; without either, a same-origin host that keeps its theme as `html.dark` (or `data-theme`) on its own `<html>`, as the R&O design system does, is followed at load and on every change; with none of these, the page keeps its own default.
A control a template draws for the host's visitor too carries `data-embed-keep` and is neither cut nor hidden (the dogfood session's checklist, § The session mode).
A theme that only follows the OS (`@media (prefers-color-scheme: dark)`, as the default palette and the R&O theme do) is taught to answer `data-theme` on the embedded page, and so are a meeting's figures.
Every link that leaves the page (another site, another page of the host, `mailto:`) opens in a new tab, `target="_blank" rel="noopener"`: the build marks the page's own and `shared/embed.js` marks one a runtime writes later (the spec panel's Links and code links) as it is followed, since GitHub and most sites refuse to be framed and followed in the frame they left the reader on a broken page; an in-page anchor, the maps' own navigation and a link that names its own target stay as they are.
Links read at 4.5:1 or more in both themes of the R&O and ND themes: a board's links take the theme's `--link` where it names one and its `--accent` otherwise (the R&O dark accent read at 2.99:1).
Code: `Tools/shared/embed.ts`.

## The favicon

Nothing in the source names an icon. Every page of a build carries the project's mark, which the compiler resolves from where the page lands (`Workflows/Build.md` § The favicon); `--icon` overrides it for one build.

## What changed since the last build

Every build writes `<board>.manifest.json` beside the page (`x.board.html` keeps `x.board.manifest.json`): each element's stable key and a hash of its content. The next build diffs against it and stamps what was added or changed, and the page badges exactly those, so after a rebuild the reader's eye goes to what moved.

The same build writes `<board>.board.json` beside it (`x.board.html` keeps `x.board.json`), for readers that are not a browser: today `soush-boards` in Herdr (a file not included in this pack § Native in Herdr says what it draws).
Only this compiler writes it; the templates with their own compiler write none yet. A decision card's `id` there is the key it carries as `data-nk` in the page, so a pick made on either target lands on the same card; a block with no native shape is a `placeholder` carrying its kind and the `id` of its element in the page (`Tools/shared/board-json.ts`). That file declares the contract as an Effect Schema value; the types and `Tools/shared/board.schema.json` come out of it, and a reader that meets an unknown block type refuses the board with a message instead of drawing half of it.

- **Keys are content identities, scoped by zone**: a sticky by its title, a card by its question, a figure by its caption, a lede, idea, tally, compare, index or markdown run by its place in the zone (`findings/sticky/Risk one`, `calls/card/Pick one?`). A sticky inserted above others marks itself only. Rewording a sticky's title or a card's question makes it a new element.
- **A first build marks nothing**: with no manifest beside the board there is no "before".
- **A badge belongs to one version of one element**. It stays, build after build, until they dismiss it with × or "mark all read". A dismissal holds for that version only: if the element changes again, it is badged again. An element that is removed takes its badge with it, and the count in the bar covers every badge not yet dismissed, whichever build made it.
- **A rebuild that changes nothing marks exactly what the one before marked**, and, built with `--no-diagrams`, the output is byte-identical, so a session that rebuilds after a send it did not act on changes nothing on their page.
- **On the page**: a gold "new" badge (in the page's `lang`) on each element not yet dismissed, sitting in its own layer like the pins, so its words never enter a sticky edit, a pin label or the answers, above the board's stickies and cards and under its sticky bar, so a badge scrolled up passes beneath the bar's buttons; a dot on the heading of each zone holding one; and a count in the bar. The count opens a quick list, one row per badge still waiting with its zone and a few words: a click scrolls to the element and makes it flash, × marks that one read, the arrow keys move through the rows and Esc closes the list. « tout marquer comme lu » ("mark all as read") sits beside the count. What they dismissed is kept in this browser per board, by element and content hash, and a dismissal for a version no longer on the page is dropped. `?ephemeral` keeps nothing. A project theme recolours the badges through `--new-bg` and `--new-ink`.
- **Delete the manifest** to start over: the next build marks nothing.
- **A translation is not news** (#722).
  The manifest records the board's `lang` when the source names one.
  A build whose `lang` differs from the previous manifest's marks nothing and drops the stamps it carried, because every hash moved with the words, and records the new language.
  A manifest that records no `lang` (written before this, or by a board that names none) is diffed as before.
- **One source, one manifest.**
  The manifest sits beside the page the build writes, so building the same source with and without `--out` leaves two.
  A build that finds the other one (`<source stem>.manifest.json` or `<source stem>.board.manifest.json` beside its output) prints a warning naming both files on stderr; it deletes nothing.
  Only manifests beside the output are looked for: a board also built with `--out` into another directory is not detected.
- **The requirements and architecture templates do the same** (#225), with the same manifest beside the page, the same badges, list and dismissal (`shared/newmarks.ts` and `shared/newmarks.js`). Their keys name the element, not a zone: a requirements board stamps each row (`req/P1`), question (`q/Q1`) and thread answer (`thread/r:P1/<answer id>`, carried in the page's model because threads.js draws it, and badged once it is drawn under the reader's own words); an architecture board stamps each component's spec section (`component/web`), relation (`relation/web->db`, under both its ends), decision card (`adr/AD1`) and interface (`iface/I1`). A badge's zone is the nearest section with its own heading; the side panel's copy of a section is never a second badge.
- **The issues template does the same** (#743), through the same manifest, badges, list and dismissal. Its keys: each epic (`epic/E1`, on its heading), issue row (`issue/I1`), change to what exists (`edit/X-1`, `milestone/M-1`, `project/P-1`) and question (`q/Q1`, open or settled). A row is stamped when its source moved; what GitHub says today, read at build time and shown beside a change, is never part of the hash. A template built on the issues board through an extension (implementation) carries no badges.

## Files pasted or dropped in a text box

`shared/attachments.js` (inlined with `shared/page.js`, as `window.NB.attachments`) is the one implementation of pasting and dropping files into a text box.
The reply box of a `board-reply` and the live drawer's chat both mount on it, so any new text box takes the feature in one call and nothing writes a second copy.
`NB.attachments.mount(textarea, { live, persist, row, scope, say, max, pick, prepare })` gives the box its attachments and returns `{ items(), add(files), remove(i), clear(), markers(), lines(), destroy() }`.
`pick` (`{ label, accept }`) also draws a button before the thumbnails that opens the file picker, so a file can be attached without a clipboard or a drag.
`prepare(file)` runs on each file before it is attached, and `NB.attachments.shrink(file, { edge, quality })` is the one a screenshot wants: redrawn on a canvas (EXIF and location dropped), within `edge` px on its longest side (1920), as WebP or JPEG, a GIF, a non-image or a browser with no canvas getting its file back unchanged.
`live` is the board file name when the page is served live, or a function that returns it, read at each upload because the live layer arrives after the page; a falsy value means a page opened from disk.
`persist` is `{ read(), write(items) }`, where the box keeps its items across a reload; the reply box keeps them under `replyAtt` in the board's stored state, a field added beside `reply` so no stored board changes.
A pasted or dropped file is uploaded with `NB.attachments.upload(boardFile, file, name)` to `POST /live/attach` (`Tools/attach.ts`) when served live, and held as a data URL when not, with a size guard that says so when a file is too big.
`NB.attachments.bind({ paste, drop, dropClass, onFiles })` is the paste-and-drop wiring itself, on the capture phase so a live Markdown box cannot take the paste first; a paste with no file is left alone, so text still pastes as text.
An attachment the browser cannot keep (its storage is full) is refused with a line in the row, "too big to keep in this browser", and rolled back out of the board's state, so the reply's words keep saving and reloading.
`NB.attachments.busy()` counts the files still going up, and the reply box's Ctrl+Enter, the live Send and the drawer chat's submit wait while it is above 0; `NB.attachments.track(promise)` adds an upload of a caller's own to that count.
`NB.attachments.show(container, items)` draws the same thumbnails read-only, which is what the sent stub uses.
`NB.attachments.copyImage(src)` writes `image/png` through `navigator.clipboard.write` and `ClipboardItem`, converting any other image type through a canvas first.
`attach-client.js`, the drawer's script, calls `upload` and `bind` from this module and keeps only what is the drawer's own: its chips, zones and conversation thumbnails.
The module styles itself (a `<style id="nb-att-css">` from the module), so a template adds nothing.
An item is `{ name, type, src, size, marker?, paste?, excerpt? }`; `src` is `attachments/<file>` or a data URL, and both are checked on the way back in.
Tests: `Board.replydrawer.test.ts` (the reply box) and `Live.attach.test.ts` (the server half and the drawer).

### Pasted text

A long text pasted into a text box on the module is embedded, the way Claude's apps do: it becomes an attachment, not words in the box, so a pasted Discord thread of 131 lines no longer fills the conversation.
**Long means 12 lines or 1500 characters** (`NB.attachments.LONG_LINES`, `LONG_CHARS`; a trailing newline is not a line, and `\r\n` counts as one).
Twelve lines is about what the drawer's box shows before it scrolls, and 1500 characters is a page of prose, so a quoted sentence, a command or a short snippet stays inline and anything that would push the conversation off the screen goes aside.
The rule lives in the module, so the reply box and the drawer's chat cannot disagree.
`bind({ onText(text, event) })` hands the module's callers a long text paste that carries no file; a caller answers `true` to take it.
It is never offered to `onText` when the paste is short, when the target is not a text box, when an IME composition is open (`compositionstart` to `compositionend`, reset on `focusout`), or when the reader pressed **Ctrl+Shift+V** (Cmd+Shift+V) just before: that key pastes inline, once, and the next long paste is a chip again.
The key is read by its letter in either case and by its code, so a French keyboard is the same as a QWERTY one.
Served live, the text goes to `POST /live/attach` with `&kind=text&label=<Pasted text · N lines>` (`NB.attachments.pasteText`): `attach.ts` stores it beside the board as `<board>-pasted-text-<YYYY-MM-DD>-<HHMM>.txt`, always a `.txt` whatever name came with it, byte for byte (accents, guillemets, a no-break space and emoji survive), and answers a marker `[text: Pasted text · 131 lines](attachments/<file>)` (`Texte collé · N lignes` on a French page).
The same bytes pasted twice are one file.
A page opened from disk keeps the text in its stored state as a data URL, and `lines()` (so the export) carries it whole in a fenced block, because nothing else can; past the page's size limit the text is pasted inline instead of being refused.
An upload that fails puts the text into the box at the caret, so a paste is never lost.
In the box it is a card under the field: the label, the first six lines (the whole excerpt on hover), a **view** button that opens the full text below it (read from its file or its data URL only then, drawn as text, never markup), and a remove ×.
The drawer's chat shows the same as a chip with a dashed outline; clicking it opens the text in a panel above the chips, and the chip is kept across a reload with the others (`<board>:files`, with its excerpt).
On Send the message carries only the marker line, so the typed words stay short, and the tail names the file on a `FILE <absolute path>` line like an image: the session reads it before answering.
In the conversation their message shows a chip "Pasted text · N lines" with a disclosure arrow; clicking it opens the whole text under it (`aria-expanded`), and the page loads it from the file the first time.
The stored copy lives in the board's `attachments/` folder, ignored by git like any attachment, and the reply box's export (`copy my answers`, the board's Send) carries its marker line as it does an image's.
Tests: `shared/attachments.paste.test.ts` (the module), `Live.pastedtext.test.ts` (server, tail, drawer chip and history) and `Board.replydrawer.test.ts` (the reply box), each with the exact 131-line shape and a French text (`shared/pastedtext.fixtures.ts`).

## What the reader's browser keeps

Picks, notes, added stickies, pinned comments, the closing comment, sketches and library additions, under `brainstorm:<file>:v1` in localStorage, `<file>` being the name the board was built to, saved on every keystroke. The bar says when it last saved, or that an `?ephemeral` view saves nothing. Every `file://` page shares one origin, so two boards built to the same filename share their state, wherever they sit. Every text box grows with its content.

Every text box Niceboard draws keeps what is typed in localStorage on each change.
The board's own boxes (card notes, stickies, pin comments and the pin box's draft, thread and reply boxes, the closing comment, the PR board's comment, note and review fields) live in this state.
The live drawer's boxes, which sit outside it, go through `shared/drafts.js` (`NB.drafts(board, { ephemeral })`), one key per board and per field (`<board key>:<field>`), dropped only on a successful send; see `Workflows/Live.md`.
The words of an edit of a sent thread entry (`editable` threads) never enter the board state, so they never become the thread's draft or leave with Send.
This is wired for editable threads and reaches no board today: no template passes `editable: true` and nothing calls `T.edit`.
Once a board turns `editable` on, they are kept through `NB.drafts` under `<board key>:edit:<draftsAs>:<anchor>:<entry id>`, with the entry's text they started from, and come back when the edit is reopened after a reload only while the entry still holds that text, so a stale edit never brings old words over a newer send.
Pressing the action (save) or closing the edit (cancel) drops them.
Search and filter boxes are the one exclusion: they hold nothing unsent, and a query restored after a reload would mislead.

**Two tabs on one board share that state, and a tab that falls behind never writes over it**. Every save carries `savedAt`; a tab remembers the stamp it last read or wrote, refuses to save over a newer one, and shows a bar asking for a reload. A load that moves picks to renumbered cards stamps the state too, so an older tab open on the previous build stops saving. Before this, a stale tab put old picks back under renumbered cards and the tray showed them under the wrong questions.

Every sticky the reader adds takes markdown written inline, the way Typora does it: `**word**` turns bold, `*word*` italic and `` `code` `` code the moment the closing mark is typed, and `- ` or `1. ` at the start of a line turns it into a list item (Enter continues the list, Enter twice leaves it). There is no preview pane: the sticky is the rendering. The export carries the sticky back as markdown.

**copy my answers** exports only what the reader changed or wrote, as markdown: picks with their notes (a card left untouched is listed once under "Left open"), stickies they added (with the zone they sit in), what they drew or typed on a sketch, their pinned comments with the zone and the words of the element each sits on, and the closing comment. The board's own content never goes out: a seeded wall or a converted flowchart records its baseline when it loads, and only elements added or retyped against it count. **reset** clears everything. Opening the page with `?ephemeral` loads and saves nothing, which is how a build is checked without touching what a reader stored.

Every board ends on an **Anything else** box for general comments, added by the compiler; the source does not declare it. The bar's **anything else** button (key `a`) opens that same box as a panel at the top right of the window, so it is at hand without scrolling to the bottom; the panel holds the box itself, moved, not a copy, so what they wrote, its storage and its export are unchanged, and the bottom of the board shows a stub that brings it back. Esc closes the panel before it ends picking or closes a comment box, and the box returns to the bottom with its text. The panel does not drag yet.

## The meeting template

A meeting journal compiles to a Meeting Niceboard when its frontmatter says `template: meeting` (or with `--template meeting`). The journal is the source: no `board-*` block, no second file, so the plain page and the board cannot drift. The page reads like the journal, in one column beside a contents rail, with the interaction around the text.

| Journal part | On the page |
|---|---|
| `**Date:**` with `(2h 41m, ... breaks at 54 to 62m)` or `(1 h 47, ..., pause de 80 à 84)` | the length and the breaks, for the timeline |
| `**Attendees:**` / `**Participants :**`, `**Context:**` / `**Contexte :**` | the header |
| a paragraph `**Lead.** ... [62 to 67m]` (or `[2 à 12]`, `[31]`, `[16 à 23, 48]`, and on a meeting in parts `[P2 34 à 36]`, `[P1 12, P3 5]`) under Updates, Discussion or any prose section | an entry with its lead, minute chips, a block on the timeline, and a 💬 comment field |
| `## Decisions` / `## Décisions` bullets | cards to agree with or question, a note on question |
| `## Discussed, not decided` / `## Discuté, non tranché` bullets | cards with a note and **settle** |
| `## Actions` bullets `**Owner:** action [m]` (`**Owner :**`), a paragraph opening on its owner, bullets under a `### Owner` heading, or a table `Owner, Action, Ref` | checklists grouped by owner, a filter by owner; each Actions section keeps its own (an action with no owner goes to Team, or Équipe) |
| `## Outstanding` / `## En suspens`, `## Corrections after the meeting` / `## Corrections après la rencontre` | commentable cards |
| `- [x]` before an action or an open question | done or settled on the record: ticked and locked |
| a fenced block, ` ```mermaid ` with a `%% caption:` first line | a numbered, captioned figure drawn light and dark, opening in the shared zoom viewer; other fences render as code. The source stays out of the no-text-lost count |

Header lines other than Date, Attendees and Context (a facilitator, an intro paragraph) stay in the header, and anything else the parser does not recognise renders as prose, so no text is dropped. A section never takes an id the page itself uses (`comment`, `reset`, ...): it gets a suffix. The UI speaks the journal's language (French when its headings are French; `lang: fr|en` overrides).

Optional frontmatter: `recording:` (a path, `~/` allowed) adds a player when the file is on the machine, and every minute chip then plays from that minute; a `--public` build never carries it. `kicker:` replaces the label above the title. `readers:` adds names to "reading as" beside the action owners.

**A meeting recorded in parts.** When one meeting comes in several recordings, `recording:` is a list, one item per recording in order, and each recording keeps its own clock.
An item is a path, or a `path:` with optional `label:` (shown on the player and the timeline, `P1`, `P2`... by default), `start:` (the clock time the recording began, `16:06` or `16 h 06`) and `length:` (its minutes):

```yaml
recording:
  - path: "recordings/Nov 17 at 15h09.m4a"
    start: "15:09"
    length: 55
  - path: "recordings/Nov 17 at 16h06.m4a"
    start: "16:06"
    length: 53
  - path: "recordings/Nov 17 at 17h00.m4a"
    start: "17:00"
    length: 18
```

Every minute chip then names its part, the minutes being minutes into that part's file: `[P2 34]`, `[P2 34 à 36]`, `[P2 34 to 36m]`, `[P1 12, P3 5]`.
A prefix holds for the ranges after it in the same brackets until the next prefix, so `[P1 3 à 6, 8 à 10]` is two ranges in part 1.
A chip with no part on a journal in parts fails the build, since `[34]` could be any of the recordings, and so does a chip naming a part the list does not have or a part on a journal whose `recording:` is a single path; the error names the paragraph and the chip to write.
A part's chip shows as `P2 34–36m`, and the export writes `[P2 34-36]`.

The timeline shows the whole meeting with the parts one after the other, each block placed in its part, a labelled row above the track naming each part (and its start time), and each part's ticks counting its own minutes as its chips do.
When every part has a `start:`, each sits at its clock time and the gap between two recordings is hatched, titled with its times; otherwise the parts run end to end.
A part's width is its `length:`, else the time up to the next part's start, else its last chip's minute.
When every part has a `start:` and a part's `length:` runs past the next part's start, the width is clamped to the gap, so two parts never overlap on the track.
The breaks on the `**Date:**` line are not read on a journal in parts: the gaps between recordings take their place.

The player is one audio element with a button per part: a chip loads its part's file and plays from its minute, a part that ends hands over to the next, a part whose file is not on the machine is shown disabled, and `#t=p2:2040` in the address opens on that moment (part 2, second 2040).
A `--public` build carries no player, no file name and no path, and keeps the timeline.
A journal whose `recording:` is a single path builds exactly as before: none of this is on its page.

What the reader does stays in the browser under `brainstorm:<file>:v1`, the key Live mode reads, so a meeting board served live gets Send like any board. **copy my answers** (Ctrl+Shift+Enter) and Send carry only what changed: decisions agreed or questioned, open questions settled or annotated, comments on paragraphs, ticked actions with their notes, and Anything else, each labelled with its lead and its minutes.

## The PR template

A source whose frontmatter says `template: pr` (or `--template pr`) compiles to the PR Niceboard: a read-only editor over one pull request, not a wall of stickies (12 October: *PR blocks, not stickies*). First drafted on R&O #320, 14 October.

The forge data comes first: `bun niceboard/Tools/pr/Gather.ts <number|url> [--repo <dir>]` writes `<repo>/.local/forge/pr<N>/pr<N>.pr.json` (title, body, commits, CI checks, every changed file with both sides highlighted by Pygments at build time, the side-by-side rows, the repo tree at the head sha) and checks out a detached worktree of the head sha at `pr<N>.code` beside it (call 7). It reads the forge and posts nothing. **Each PR has its own folder**, `.local/forge/pr<N>/`, holding its source `pr<N>.md`, the board `pr<N>.html` and everything the board reads or writes (data, code worktree, highlights, cross-reference, plans, answers, replies, review body), under the same names as before, so the paths a board holds are relative to its folder; boards about several PRs (a review queue, a triage page) go in `.local/forge/queues/`. A PR reviewed as part of a release batch names it with `batch: ../queues/<repo>-<milestone>.batch.json` (the JSON `batch/Batch.ts` wrote, § The batch template): the bar then shows a pill with the PR's lane and position in it (`Review · 3/13`) and **Next in batch**, the next PR of the same lane opened on its own board, or named without a link when that board is not built yet. Past the end of its lane, a PR outside Review leads on to the first PR of the Review lane, labelled **Next to review**, so the board of a PR that has just been approved and sits alone in Ready opens the next review instead of nowhere; the last of Review says *last in Review*, as does any lane when Review is empty. A PR the batch does not hold shows *not in the batch*, and a PR out of batch gets the pill and no Next. The position and the next PR are the batch JSON's order, which carries the batch board's hand order once the batch Watch or `Batch.ts --source` has written it, so the PR boards walk the order the batch board shows. The activity bar also gets a fourth view, **Batch**, beside Files, Repo and Commits: it shows in the side panel the Files tree uses, hidden until chosen (the board opens on Files), every PR of the batch JSON grouped by lane in the batch's lane order, each row its number, title, verdict (the `board-verdict` lean of that PR's own source `pr<N>/pr<N>.md` as `approve`, `comment` or `changes`, else its lane) and CI word, linked to its board when one is built and greyed otherwise, the current PR highlighted. It is an entry of the bar, never a column of its own. `b` opens it with the focus on the current PR and, pressed again, goes back to the view it replaced; inside the list the arrows walk every row across lanes, Home and End jump to the ends, Enter follows a link and Escape hands the focus to the Batch entry. A PR the batch does not hold, or a board without `batch:`, has no Batch entry. The bar links the PR's stack inside the batch from the batch JSON's `stackParent`: `↑ #N` the PR it sits on and `↓ #N` each PR on it, to their boards, dashed when not built; and **← Batch** leads to the batch board, the batch stage of the lifecycle bar or a loopback `lifecycle-batch:`. It is read at build time, so the board stays offline. `flow: batch-review` puts the lifecycle bar on the batch review flow with Review current (§ The lifecycle bar). One `Live.ts serve .local/forge` serves them all, a board found by its name one folder down, and an old flat address (`/pr320.html`) redirects to `/pr320/pr320.html`. A flat forge folder from before 25 October moves over with `bun niceboard/Tools/pr/Layout.ts migrate .local/forge` (`--dry-run` first), which moves each `pr<N>.code` with `git worktree move` and rebuilds each board so its stack links point at the folders. `bun Gather.ts clean <N>` removes the worktree once the review is closed (`clean <branch>` or `clean <slug>` for a local board). GitHub and Gitea/Forgejo, chosen per repository from its own `origin` remote, so both forges work side by side in one install: github.com is GitHub through `gh`; gitea.com, codeberg.org and any host whose name says gitea or forgejo are Gitea through its REST API (`Tools/pr/Gitea.ts`). A self-hosted instance under another name declares itself in its own repository with `git config niceboard.forge gitea`; there is no global switch. On Gitea the token comes from `GITEA_TOKEN` when `GITEA_HOST` names that host (or `FORGEJO_TOKEN` with `FORGEJO_HOST`), else the `tea` login whose URL matches the host, so a token never reaches a forge it was not issued for, and goes in the `Authorization` header, never the URL; a public repository reads without one, a private one and every post need it (scopes `read:repository` and `write:repository`, plus `read:user` for the viewer's own reviews). Gitea's API has no viewed ticks, so a tick on a Gitea board stays on the board, and line comments group into threads by path, side and line.

**A branch with no PR yet** gets the same board from local git alone: `bun niceboard/Tools/pr/Gather.ts --branch <name> --base <ref> [--repo <dir>]` writes `<repo>/.local/forge/<slug>/<slug>.pr.json`, the slug being the branch name made one path segment Live can serve (`release/v1.2` gives `release-v1-2`; a name that would read as a PR's folder, `pr12`, or as `queues`, gets a `branch-` prefix), with the files, rows, commits and tree between the merge-base of the base and the branch head, the code worktree and the SCIP index as for a PR. Nothing is read from or posted to a forge: the board carries a `local` pill where a PR's links to its forge (or, when its `.pr.json` names an `https://` `url`, as for a review on a forge the board does not gather, a link to that review named by its host, `forge.example.org ↗`), its title is the branch, viewed ticks stay on the board, and the publish step is absent (`Publish.ts` refuses a local board). `Watch.ts` keeps it current by reading the branch head with `git rev-parse` and re-gathering when it moves. This is the Implementation stage of the lifecycle (`lifecycle: implementation`), before a PR exists; once one is opened, gather it by number and the board continues as a PR board.

**The plan step.** A PR or local board whose source names `plan: <x>.board.issues.json` (the seeds the interfaces board writes, one per accepted file) opens on a **Plan** tab before the Overview: one card per seed, its status computed from the gathered branch and never typed. A card is *not started* when its file is absent at the head or unchanged since the base, *in the branch* when the file changed, *tested* when it changed and its test file is present at the head, and *passing* or *failing* from an optional `tests: <report.json>` (`npx vitest run --reporter=json --outputFile=report.json`), which speaks only for work the branch did: a result counts when the file is at the head, changed since the base, and its test is at the head too, so a test written first and passing against an absent or untouched file leaves the card *not started*. Only passed and failed files count (an all-skipped file is neither), and vitest's absolute names are matched by their ending, only when exactly one entry matches. Without a report nothing is marked passing. Every card links to its contract on the interfaces board (labelled with its IF id, or "contract" when the file realises none) (the `lifecycle-interfaces` URL with `#f=<path>`, which opens that file there), at that board's own server address when the page is served over http, and its path and test open in the editor at the head sha. An optional `covenant: <ledger dir>` shows on each card the latest record of any chain whose body names the path as a whole path (`src/a.ts` is not `src/a.tsx` nor `src/a.ts.bak`, but `src/a.ts.` ending a sentence is), read-only. A public build reads none of these files. A missing or malformed seeds file fails the build with its path named. Paths in `plan:`, `tests:` and `covenant:` are relative to the source. `plan:` may also be repo-relative: like a `lifecycle-<stage>: <path>.md` link, it is looked up in the checkout holding the source and then, from a linked worktree, in the main checkout, since `.local/` is per checkout and the interfaces board usually lives in the main one. `tests:` and `covenant:` are never looked up elsewhere, because another checkout's report or ledger would read as this branch's.

The **Author** view is the PR's to-do list: *To address* opens the Overview with every change request still standing (each reviewer's latest review) and every open thread, each with a note box (**✎ Draft my reply**: I write the reply properly into `board-replies`, they copy and post it), and failing checks first, with their logs. The **Reviewer** view keeps the findings, claims, verdict, pending review and Publish. The JSON also carries where the PR stands (`state`, `decision`, the submitted `reviews`, `updatedAt`) and its `conversation` on the forge: the comments and review summaries, shown as a timeline under **Conversation on GitHub** in the Overview, and the line threads (resolved, outdated or pending flagged), shown on the lines they were left on, so a PR can be followed without opening GitHub. Bodies are rendered at gather time with raw HTML escaped. Inline code in prose (cards, threads, the Overview, the drawer chat) is a framed chip tinted with the accent, so a name reads as code at a glance in both themes. Each changed file's **viewed** tick follows GitHub both ways: Gather reads their viewed state, the board opens on it (a tick made on the board since the gather wins), and a tick on a live board is sent through `POST /live/pr/viewed` to GitHub's `markFileAsViewed` / `unmarkFileAsViewed` (`pr/Forge.ts`), which only they see. Whether a review is posted is read from GitHub, not from `board-publish`: Gather records their own reviews on the PR (`conversation.mine`, the pending one included), so a pending review they delete on GitHub shows as deleted, Prepare comes back, and a later round may post those comments again; Watch notices the change within a minute. Once their review is submitted, the panel's verdict and pending review give way to **Review submitted** (the verdict, what went out, the body), and the posted findings and comments show once, as their GitHub threads; a reset of the browser state does not reopen the round: the bar shows it as a pill, and the Publish group turns to **✓ submitted** once their review lands. To keep a board current while the PR moves, run `bun niceboard/Tools/pr/Watch.ts <source.md> [--every=60]` as a Monitor: it compares the PR's pulse (state, decision, head, last update, CI) every minute, and on a change re-gathers and rebuilds the board, which the live page swaps in place. The code worktree and highlighted tree are redone only when the head moved. One line per change, `PR <n> <what changed>`; a CI change names each check that moved and to what, in the words pass, fail and pending (`PR 301 CI sweettest pending → fail`), so a Monitor can filter on outcomes.

The source is short, written by Claude after reviewing:

| Part | YAML | On the page |
|---|---|---|
| frontmatter | `template: pr`, `data:` (the JSON), `code:` (the worktree, optional), `view: review` (default) or `author`, the view the board opens on, `head:` the sha the findings were read at (Publish refuses to post when the PR has moved past it) | the reviewer view shows the review; the author view hides it |
| `# Title` and prose | | "Claude's reading" on the Overview tab |
| `board-findings` | list of `severity` (`critical`, `high`, `medium`, `low`, `nit`), `file`, `line`, `side` (`new` default, or `old`), `status` (`verified` default, or `plausible`), `title`, `body` (markdown), optional `revised` (what I changed after their reply) | a card under its line in the diff, a badge on its file in the tree, an entry in the review panel; keep, dismiss or reply |
| `board-claims` | list of `claim`, `verdict` (`confirmed`, `contradicted`, `unverified`), `evidence`, optional `file` and `line` | the description's claims set against the code, on the Overview |
| `board-review` | list of `file`, `line`, optional `start` (a block), `side` (`new` default), optional `severity` (as a finding's), `text` (markdown), `from` (their note) | the pending review's line comments: **their notes are not final wording**. From a note sent with **Add to review**, I write the comment properly and show it as a green "in the review" card with the note it came from; a new note on the same lines reworks that comment, never adds a second one. The review is these comments plus every finding they keep; nothing is on the forge until it is published. Every finding and review comment also has **✎ edit** (and the Pending review group **✎ Edit all comments**): they write the comment themselves, it shows as *your wording*, and it goes to me under *Use my wording for these comments*, which I post exactly as written, fixing typos and obvious errors only (`AISTEERINGRULES` § AI Attribution: their words are theirs). Each one carries **↻ Improve the comment** (I rewrite it with their point) and **💬 Discuss with Claude** (answered as a thread under it, clearable), as a finding does |
| `board-answers` | list of `text` (markdown), `to` (their note it answers, its exact words or their opening) and either `finding` (the finding, or the review comment `r<n>`, whose reply it answers) or `file`, `line`, `side` (their line comment it answers) | my answer, shown in the thread right under what it answers, not only in the drawer. Every **Discuss with Claude** gets its answer here, never only in the drawer. **An answer shows only under the note its `to` names**: one written for an earlier note, or with no `to`, stays out of the thread, so a reused board never answers a new question instantly with an old answer. **A comment's body speaks to its reader only** (the PR author, or the reviewer on an author board): when their Improve carries a point I think is wrong or already covered, the comment is not rewritten to answer them; my case goes here, as a thread to debate, and the comment changes only once we agree. Once their note is sent the box closes into the thread (*sent · waiting for Claude's answer*), and a **✓ clear** on an answered thread empties it from the board (their keep or dismiss stays) |
| `board-body` | `text`, optional `from` (their note it grows from) | under their summary comment in the panel, my improved version of the reader's own note as a **proposal**, with **Use this** (it replaces their text, which the reader then edits freely); their text is never changed without that press, since the review speaks as them. Bullet points in their summary, on any send and not only on Prepare, are folded into this proposal as prose, every point kept with its meaning and their words changed only as far as the reformat needs; the board is rebuilt and the `say` names what was folded (`git/Workflows/PRBoard.md` § Answers into PendingReview) |
| `board-replies` | list of `to` (the item's key: `t:<path>#R<line>` for a thread, `rv:<reviewer>:<submittedAt>` for a change request) and `text` | the **Author** view's reply, drafted from their note: shown under the item in *To address* with Copy, for them to post as themselves |
| `board-publish` | `status` (`planned` or `posted`), and from `pr/Publish.ts`: `threads` (each `at` and `from`), `refused`, then `url`, `comments`, `body` and `postedAt` once posted | the Publish group in the panel: **Prepare the pending review** sends the findings they kept, their verdict and their summary, and **it is their go for the whole publish, done at once with no second press**. I run `bun pr/Publish.ts <source.md> --plan <plan.json>`, and **before anything goes out I make a final pass over everything in it**: every comment and the summary reread against the code at the head sha (each line reference, each quote, each claim, the suggested code compiles in the reader's head), plus spelling and tone, and on an approve every `nit` or `low` comment ends by saying it is worth taking care of but not blocking; whatever I fix is written back into the board, marked *revised*, and named in my reply, so what goes out is the corrected text, never the draft. **When their summary is empty, I draft one** in their register (what the PR does and why it is right or not, the inline points named and whether they block, what merging unblocks), shown as a `board-body` proposal with **Use this** and written to `pr<N>-review-body.md`; a summary they wrote is improved only as a proposal, never replaced. **When their summary is bullet points, they are the points they want made, not the body**: I write the full summary around every one of them in their register, each kept in substance, shown as a `board-body` proposal with **Use this**, and that full text is what goes out once they take it. Then `--post` creates the pending review on GitHub (one per author, each thread read back), the source's `board-publish` turns to `posted` with its `url`, and my drawer reply gives the link. `Publish.ts` holds three of these itself, so none depends on my remembering it: `--post` refuses a plan whose summary is empty (or only the disclosure) before anything reaches the forge; the disclosure is added to the body file only when the plan's body does not already open with it, so it never appears twice; and once the review is posted, the summary that went out is written into the source's `board-body` block (its `from` kept), opening with the disclosure exactly once on a repository in scope and never outside it, so the board's summary box shows it after the rebuild (#438). The panel's **Review body** block, with Copy, sits under the verdict buttons and above the summary input, and shows the disclosure once in scope whatever the text came from (the reader's own words, a proposal taken with **Use this**, or the posted body). There is no separate Publish button: the bar's button is **Prepare the pending review** (Shift+P), the same send, and once the review is on GitHub the group shows its link and the body to copy. GitHub takes no body on a pending review, so the summary, with the Claude disclosure, is in `pr<N>-review-body.md` and shown with Copy; they choose the verdict and submit |
| `board-verdict` | `lean` (`approve`, `comment`, `request-changes`), `why` | ★ on that option of the verdict in the review panel |

**The AI disclosure is the repository's setting.** On a review board, the panel's summary and the body `pr/Publish.ts` prepares open with a one-line AI disclosure when the PR's repository is inside the disclosure's scope. `.local/state/disclosure.json`, in the nearest folder from the board's folder up to the repository root, sets it: `text` (the line), `scope` (owners, or `owner/repo` names, compared without case) and `"off": true` (no disclosure anywhere); a key it leaves out keeps the default in `pr/PR.ts` (`DISCLOSURE`, `DISCLOSED_OWNERS`). It is read only when a board carrying the review is built or published, so an author board built with `--public` never depends on it, and a malformed file stops that build with its error rather than falling back. `--disclosure` on `pr/Publish.ts` adds the line to one review outside the scope.

A finding on a file the PR does not change, or on a line its side does not have, fails the build. The page: changed files as a tree with +/− and badges (`f`), the whole repository at the head sha (`t`, files outside the diff load from the worktree when the board is served live), commits, tabs, a split or unified diff with unchanged runs folded, and the review panel (verdict, findings, claims, CI checks measured from the forge, the reader's comments, Anything else). A click on a line number opens a comment on that line; a drag over line numbers (or Shift+click from the last one) opens one on the block, banded on the page and exported as `file:start-end`; Alt+click on a declaration picks its whole block, by matching braces or, without braces, by indentation (a heuristic until the code index gives real symbol ranges); a changed file's header carries **⤢ whole file**, which opens that path at the head sha in the Repo tab, and the Repo tab of a changed file carries **± diff** back; **Ctrl+click** (Cmd on a Mac) on a name in the new side of a changed file opens a panel with its definition and references, from the SCIP index Gather builds at the head sha (`CodeAnalysis/Tools/Scip.ts`, skipped with `--no-index`), once per head: it is cached in `pr<N>.xref.json`, so Watch's regathers on a CI or review change reuse it and only a new head reindexes: each entry opens that line, in the diff when the file changed, else in the Repo tab, and the Overview says which indexers ran, or why a language has none. The panel's definition and references are one list the arrow keys walk (Enter opens, Escape closes). Resting the pointer on a name shows its declaration and doc comment, from the same index; `s` opens a search over every symbol the repository defines, loaded on first use from `pr<N>.xref/.symbols` (on a board opened from disk, the changed files' own definitions). Files outside the diff are clickable in the Repo tab too: the same pass writes each one's index to `pr<N>.xref/<path>.json`, which the tab loads with the file when the board is served live, so the page itself carries only the changed files; `n` / `p` walk the findings, `]` / `[` the files, `r` folds the right panel, `o` opens the Overview; Ctrl+F or `/` finds in the open diff (n of m, Enter and Shift+Enter, Esc), Ctrl+Shift+F searches every changed file and, on a board served live, the rest of the repository too (`GET /live/grep?f=<board>.html&q=<text>[&case=1][&word=1]`: `git grep` fixed-string in the board's `.code` worktree, loopback and same-origin only, at most 500 hits with the cap stated in the panel, repo hits after the changed files' and never repeating one; from disk the panel says so and searches the changed files), and Ctrl+P opens any file of the repository by a fuzzy name, the changed ones first and marked; the board takes these keys only once a click or focus lands in it, so the browser keeps its own Ctrl+F and Ctrl+P elsewhere (pm#107, `NB.editor.search` in shared/editor.js); a `#f=<path>` link opens that file without a reload; every place they go (a tab, a file, a line they jumped to) is a history entry in that hash, so the browser's Back and Forward walk the board. The diff opens unified by default, split one click away and remembered as their preference; narrow screens get one column. What they write on a finding (keep, dismiss, severity, their reply) is held against the finding's identity, its file, side and title, not its number or its line (a rebase or a corrected anchor moves the line, which only tells apart two findings with one title in one file, the nearest winning): a board rewritten for a new round that gives `f1` to another finding opens that `f1` clean, their state follows the finding that still carries the identity, and state whose finding is gone is set aside in `orphans`, never deleted, and comes back if a later round restores the finding (pr355, 24 October). Every finding and every comment of theirs is one thread on its line: their words, my answer under them, and one status chip (draft, sent, answered, ✓ in the review); a finding I rewrote after their reply carries **revised**, and a dismissed finding folds to its title (a click on the title opens it). Every row of cards under a line (threads, findings, review comments, their comments, my answers) carries **▾ fold**, which shrinks it to one line, *▸ N comments folded · show*, so the code under it can be read; the fold is kept with their board state and a click on that line opens the row again. Each comment box has **＋ Add to review** and **💬 Discuss with Claude**; a reply under a finding has **↻ Improve the finding** (I rework that finding with their point and mark it revised; no new comment on its lines) and **💬 Discuss with Claude**; the two lock once the text is sent and unlock when it is edited; either one sends at once (Live's Send when a session listens, else the clipboard), and the export groups comments under `## Add to the review` and `## Discuss with me before the review`. A comment already sent is not sent again, and one taken into the review shows only as its review card. The export (copy my answers, or Live's Send) carries the verdict, each line comment with its file, line and the code it sits on, the answers to findings, and Anything else. There is no plain page: the forge's own page is that.

**What happened to each changed file** is on its row in the tree: added (A), modified (M), deleted (D, struck and its name dimmed), renamed (R) or moved (V, a rename that kept its name, told apart on the page from the old path), the word in the marker's title and aria-label so it reads without colour, and the tab strip uses the same marker. A renamed or moved row shows where it came from (the old folder of a move, the old name of a rename) and names the old path in its title. The panel head counts each kind present; a click on a count shows only those files, and `]` / `[` then walk only them, a second click shows them all again.

A PR in a stack (its base branch is another open PR's head, or another open PR is based on its head; hand-wired chains and native `gh stack` stacks read the same) shows it in three places: a `stack N/M` pill in the bar, the chain on the Overview (top PR first, this one ringed, the base branch at the foot, with what its diff is against), and the same chain at the top of the right panel. Each PR of the chain links to its own board when `pr<N>.html` sits beside this one, and to the forge. Gather records it as `stack` in the JSON.

One board per PR, for its author and its reviewers alike: the bar switches between the **Reviewer** view and the **Author** view, which hides the review (findings, claims, verdict, Claude's reading) and opens on the description. `view: author` makes a board open on the author view; a `--public` build carries no review at all. Build it to `pr<N>.html` beside `pr<N>.md`. Every text file of the head tree is highlighted at gather time into `pr<N>.hl/<path>.json`, and every markdown file also rendered to `<path>.preview.html`: a markdown file opens as source, preview, or both side by side.


The same board opens a repository at a sha with no pull request (`forge: "none"` in its JSON, written by `pr/Ide.ts`): § Code references open in the IDE. On any board, `#r=path:line` or `#r=path:a-b` opens a file of the repository on those lines, lit, whether or not the PR changed it, and the span survives a reload.

## The requirements template

A source whose frontmatter says `template: requirements` (or `--template requirements`) compiles to the Requirements Niceboard: a spec the user settles row by row, not a wall of cards (2026-10-26: requirements need their own surface, never the brainstorm's stickies with labels added). Owned by `RequirementsDiscovery/Workflows/Board.md`; code in `Tools/requirements/`.

`# Title` names the page, prose before the first `##` is the hero, and every `## Heading` is a group whose markdown, `board-tally` and `mermaid` render above its rows. Three blocks carry the rest; any other `board-*` block fails the build, and an unknown field fails it with its block, line and the fields allowed.

| Block | YAML | On the page |
|---|---|---|
| `board-requirements` | list of `id` (unique on the page), `statement`, `falsifier`, `source`, `priority` (`must`, `should`, `could`, `wont`: my lean), `kind` (`functional`: what the system does, or `non-functional`: how well it does it), all required; optional `quality` (non-functional only, one ISO/IEC 25010 characteristic: `security`, `performance`, `reliability`, `usability`, `maintainability`, `compatibility`, `portability`), `why` (the lean's reason), `detail` (markdown), `code` (list of `path:line` or `path:start-end`, repo-relative), `checks` (list naming the test or acceptance claim that proves the row), `status` (`proposed` default, `accepted`, `reworded`, `rejected`) | one table row: ID (flagged *uncovered* with no `checks`), statement with its kind badge and its thread under it, the four priorities with the lean starred and the reader's pick filled, the four statuses (○ proposed, ✓ accepted, ✎ reworded, ✕ rejected, each coloured; the current one clicked again goes back to proposed; their words fold to the marks while the panel is open); a click opens the side panel, which carries the same priority and status controls and the row's thread, both ways, then the kind, why, falsifier, source, context, checks and code links |
| `board-questions` | list of `id`, `q`, `options` (2+), optional `context` (markdown), `lean` (option index), `why`, `picked` (the option index the user chose, once folded into the source), `answer` (markdown: their words, or the decision as recorded) | a card with one pick and a thread; a question with `picked` or `answer` is decided: see Settled questions below |
| `board-threads` | list of `on` (the thread: `r:<requirement id>` or `q:<question id>`), `to` (the opening words of the entry it answers), `text` (markdown), optional `revised` (an agreed wording) | my answers in the threads, each shown under the one entry it answers; an `on` the page does not have fails the build. The last `revised` on a requirement's thread shows as its statement, marked *revised*, and is the statement the spec exports |

The bar switches between **Requirements** and **Traceability** (source, requirement, check, code; uncovered rows tinted), filters by text and by priority, and narrows to the uncovered rows. Inside each group the rows sit in labelled parts, **Functional** first, then **Non-functional** divided by quality (Security, Performance and the other ISO/IEC 25010 characteristics, then Other qualities), each its own table; a part with no row is not drawn, a filter that empties one hides it, and the rail lists the same parts with their counts as links. The traceability view and REQUIREMENTS.md follow the same split, REQUIREMENTS.md with priority inside each part. Inside each part the rows are ordered by effective priority (the reader's pick, else my lean; Must first, ties in source order); the rail switches to source order and back, and filters by kind beside the counts by kind. A row never moves under the cursor: the order is set on load and on demand, and a row whose priority changed since shows ↕, which sorts again. Keys: `j` / `k` move the selected row, `1` to `4` set its priority, `p` / `a` / `w` / `x` set its status (proposed, accepted, reworded, rejected), `n` opens the row's thread, `/` filters, `t` and `g` switch views, `Esc` closes the panel. Every row and question has a thread (`shared/threads.js`): **💬 Suggest or discuss (keeps the statement)** and, on a row, **✎ Replace the whole statement with these words** (in French on a French board), each named for what it does to the statement; `Ctrl+Enter` presses the first. A `reworded` status opens the thread prefilled with the statement and makes the last rewording sent its new wording, shown in place of the struck statement; left untouched, or left for another status with the words unchanged, it is no reword and nothing of it is exported. A rewording whose Send a newer build folded (its entry marked taken) no longer counts: the row shows the source again, the `reworded` pick goes once no rewording of the reader's is still waiting, and a status pick equal to the source's is no pick; the folded entries stay in the thread, marked sent.

What the reader does stays in the browser under `brainstorm:<file>:v1`, so a board served live gets Send and the drawer like any board. A served board also keeps a copy on its server through the threads module (`NB.threads.backup`), and Live offers it back when the browser's copy is older or gone. **copy my answers** and Send carry only what changed: a priority other than the lean, a status, a question picked, Anything else, then every thread entry not carried yet, under its action's heading. **⬇ REQUIREMENTS.md** downloads the settled spec: rows by effective priority, each with its kind, rejected rows apart, open questions, and one `- [ ] ISC-<id>: <statement> | Falsifier: <falsifier>` claim per Must and Should. Both exports are one file, `requirements/export.js`, inlined into the page and run by the tests, so the page and the suite cannot disagree.

## The architecture template

A source whose frontmatter says `template: architecture` (or `--template architecture`) compiles to the Architecture Niceboard: the page where an architecture is settled, decision by decision, over a model the diagrams are generated from. Owned by `SoftwareDesign/Workflows/Board.md`; code in `Tools/architecture/`.

`# Title` names the page, prose before the first `##` is the hero, and every `## Heading` is a section whose markdown renders as written. The model lives in fenced blocks, and every diagram on the page is generated from them, so a box without a spec cannot exist and the map and the spec cannot disagree. Any block the template does not know fails the build with its block, line and the fields allowed, and so do the blocks of other templates (`board-stickies`, `board-decisions`, `board-requirements` and the rest are refused: a box is a `board-components` item, an arrow a `board-relations` item).

Frontmatter keys:

| Key | Meaning |
|---|---|
| `template` | `architecture` |
| `requirements` | a repo-relative `.md` path to the requirements source the page traces against (no `..`, resolved through symlinks, never outside the git root); read only from the source's own repository, and never on a `--public` build, where the Traceability tab says so instead |
| `requirements-board` | a loopback URL (`http://127.0.0.1:<port>/...` or `localhost`) of the served requirements board; each carried requirement then links to its row there. Anything that is not a loopback URL is ignored |
| `order` | the order of the page's sections, a comma-separated list of `context`, `decisions`, `specification` and `prose` (every prose section, in source order, as one part), for example `order: context, prose, decisions, specification` to read the documents before the decisions. A part the key leaves out follows in the fixed order; an unknown or repeated part fails the build; the rail follows the same order. Without the key the order is the fixed one below, so no existing board changes |
| `change-new`, `change-modified`, `change-removed` | the word the page shows for a change status, for example `change-new: planified` on a board that draws a planned architecture. It replaces `new` in the tag inside the box and on the arrow, the map legend (capitalised), the "current" filter's title, the spec chip and its title, and the spec's Change line. The stored `change:` values stay `new`, `modified` and `removed`, and a key left out keeps its usual word |
| `repo` | `<owner>/<name>` of the GitHub repository the code refs live in; with `sha:`, every `code` entry links to its file at that commit, `#L<a>-L<b>`, on every build, `--public` and `--embed` included (a local build keeps its IDE ref and adds the GitHub link); without `repo:` the refs are as before, and `repo:` without `sha:` fails the build |
| `lifecycle`, `lifecycle-<stage>`, `flow` | where the board sits in its flow, the development lifecycle unless `flow:` names another (§ The lifecycle bar) |

| Block | YAML | On the page |
|---|---|---|
| `board-components` | list of `id` (unique, a letter then letters, digits or `_`, and not a word Mermaid flowcharts reserve), `name`, `level` (`system`, `container`, `component`), `kind` (`person`, `external`, `service`, `store`, `module`, `ui`), all required; `parent` (required for a container or component, forbidden on a system; a container's parent is a system and a component's parent is a container), optional `tech`, `does`, `satisfies` (list of requirement ids), `code` (list of `path:line` or `path:start-end`, repo-relative, no `..`), `change` (`existing`, the default, `new`, `modified`, `removed`), `entry` (`true`, or a short text naming who enters there, such as `entry: adoptant`), `phase` (one of the frontmatter's `phases:`), `links` (a list of `label` and `url`, each url an http(s) address that is not this machine or a site-relative `/path`, never `file:` or a `..` step; a bad one fails the build naming the component) | a box on the map of its level, and a section in the Specification with its technology, what it does, the requirements it carries, what it is part of and holds, who it talks to and who calls it, its interfaces, its code snippets (no snippet on a `--public` build) and its Links, which the side panel shows too |
| `board-relations` | list of `from`, `to` (both component ids; a component never relates to itself), optional `says`, `via`, `change`, `phase` and `links` (as on a component) | an arrow between two boxes, labelled "says [via]", drawn on the map of the level both ends share and listed in each end's spec |
| `board-adrs` | list of `id` (unique across components and decisions), `title`, `options` (two or more, each `pick` and optional `effect`), optional `context`, `lean` (an option index), `why`, `consequences`, `satisfies` (requirement ids), `touches` (component ids), `picked` (the option index the user chose, once folded into the source) | a decision card: the options with their effects, the lean starred, one pick (the same option again clears it) and a note; a card with `picked` is decided and folds into an archive at the foot of the Decisions section, one line (id, title, the option chosen, `✓ decided`), unfolding to the card with that option marked, no pick button or note, its thread kept (below the table); `touches` is what its **⊙ show on the diagrams** button rings: it walks the Context map to the level that draws those components (the one it is on when it draws them all), outlines them there in the warning colour, scrolls to the map and says how many it rang; a component's spec panel carries the same button for the component it shows |
| `board-interfaces` | list of `id`, `component`, `kind` (`route`, `function`, `event`, `config`, `type`), `lang` (`typescript`, `javascript`, `yaml`, `json`, `rust`, `php`, `bash`, `toml`, `sql`, `python`, `go`, `graphql`), `signature` (a block of code), all required; optional `contract`, `satisfies`, `phase` (the step that brings it, one of the frontmatter's `phases:`), `links` (as on a component) | a highlighted signature with its contract and its links, under its component's section |
| `board-threads` | list of `on` (the thread: `adr:<decision id>`, `c:<component id>` or `if:<interface id>`), `to` (the opening words of the entry it answers), `text` (markdown) | my answers in the threads, each shown under the one entry it answers; an `on` the page does not have fails the build |
| `board-annexe` | list of items, each with a required `test` (the repo-relative path, no `..`, of the test that executes it), optional `id` or `name` and `does`; any other field is kept as written | an Executable annexe section after the Specification: each item marked **live** once its test file exists in the source's repository and names the item, **pending** until then, **unchecked** on a `--public` build (`SoftwareDesign/SKILL.md` § The Executable Annexe) |

A board with no `board-adrs` block has nothing to decide, so it shows no Decisions part, no Decisions rail entry and no decision hint.
A decision with `picked` is decided: it leaves the open cards for an archive at the foot of the Decisions section (`Decided <n>`, `Tranchées <n>` on a `lang: fr` board), open by default so its lines show, each decision inside collapsed to one line, as a settled question folds on the issues board.
An unfolded decision keeps its context, options with their effects (the picked one marked), lean, consequences, ring button, carried requirements and thread; it has no pick button and no note field, and a link to it (the traceability matrix, "Decided by", an address with its `#id`) unfolds it.
It never leaves in copy my answers or Send, even when the browser still holds a pick or a note from before; the rail's `n/m decided` already counts it, and a `picked` outside the option range fails the build naming the block, the line and the range.
Its Traceability tab, tab bar entry and rail link show only when the frontmatter names a `requirements:` source or the board has decisions to trace.

Unless `order:` says otherwise, the page opens on **Context** (the system and the people and systems around it), then **Decisions**, then **Specification**, which opens on the Containers map and gives every component a section in tree order, each container's Components map under its own section. **Traceability** is its own tab (`t` for the architecture view, `g` for traceability): the requirements of the requirements source against the components and decisions that carry them, a requirement nothing carries tinted and counted as a gap. A `satisfies` that names an id the requirements source lacks fails the build. The rail counts progress, not what is left: Decisions shows `2/3 decided` (`tranchées` on a `lang: fr` board), tinted warn while one is open and ok once all are.

Full page, the Claude drawer stays reachable (its tab and Ctrl+K) and opens on top: the map lowest, the spec panel above it, the drawer above both. Esc closes the drawer first, then the panel, then full page. The panel is capped to the viewport and scrolls on its own; the wheel over it never zooms the map.

Every map is generated, never drawn by hand: boxes show the name, the technology in brackets and the first sentence of what the component does, whole (the box wraps it; only a run past 200 characters is cut), kinds are coloured from the theme, and each level has a legend. A map walks every level in place, and a drag on it never selects text, even past the figure: the ▸ badge on a box or a double-click opens the level it holds, the breadcrumb above the map and Backspace go back up, and each level has its own hash so the browser's Back and Forward walk them. A level wider than its column opens at the readable floor (pm#82) on the part of the drawing that holds the most of it whole: the view, slid over the drawing, where whole boxes and their arrows count most and boxes cut by the frame's edge count against, then placed so that the boxes it holds stay whole and the fewest boxes are cut at the frame's edge (then the most held whole, then nearest their middle); while the view leaves part of the level out, a **whole map** minimap in the map's head, right after the breadcrumb and never over the figure, draws every box and the links between them (a line from centre to centre, under the boxes), fills the busiest one and frames the view, and a press on it looks there (Enter or Space on the focused minimap looks at the filled box); each level has its own minimap and only the shown level's appears (`Tools/architecture/maps.js` fitIfWide, focusOf, paintMini). Drag pans, `+`, `−` and fit zoom (the wheel too once the map has focus), and ⤢ puts the same map full page, the map stretched to the whole height the head and legend leave whatever its own size (Esc returns). A click on a box, or Enter on a focused box, opens that component's spec in the side panel, the same section the Specification shows; `#c-<id>` opens one directly. A component link in the panel walks the Context map to the level that draws that component (a link stays on the current level whenever that level already draws the component, even as a neighbour; otherwise the map takes the level that is the component's own, a system on the Context, a container among its siblings, a component inside its container), outlines the box in the warning colour, centres it, scrolls the map into view and opens its spec; a link elsewhere on the page opens the spec and follows the level without scrolling; a link followed on the Traceability tab opens the spec at once and walks the map when the Architecture tab is next shown, since a hidden map has no geometry (the same moment places any ▸ badge and first fit that could not be measured while hidden); a component no diagram draws gets a "No diagram draws…" toast, from a link as from ⊙. A container's Components map shows in its panel as a working map of its own (breadcrumb, zoom, ▸ and double-click, a click on a box), drawn under ids of its own and kept out of the page's hash.
Each level is drawn once on the page, in a level store of `<template>`s outside the sections, and a map fills its slot for a level from there when it first shows it; a level the map leaves, and the theme copy the page is not showing, wait outside the page until shown again. The page grows with the level count, not its square, and only what is on screen is styled and laid out.

**What the design changes** (#235). `change` tells the architecture as it is today from what the design does to it. On every map, a new box is outlined in the theme's ok colour, a modified one in its warn colour with a long dash, a removed one ghosted, dashed short in its bad colour and its name struck; each changed box carries its status as a tag above its name, and an arrow is coloured and tagged the same way (an arrow with no `change` of its own takes a new or removed end's status; an arrow drawn for several relations takes their common status, or *modified* when they differ). Each level's legend names the statuses it draws. A map that draws any change gets **all · current · change** in its head, the same choice on every map and in the panel's: *current* draws the architecture as it is today (nothing new, no marks, removed parts as they stand), *change* fades what stays as it is. The spec says it in words: a chip beside the component's name, a **Change** line ("new: this design adds it"), and a chip on each changed arrow in Talks to and Called by. A page with no `change` draws exactly as before.

**Phases**.
A design that lands in steps declares them in order in the frontmatter, `phases: today, U1, U2, U3`, and tags each box, arrow or interface with the step that brings it about, `phase: U2`.
A box or an arrow with a `phase` and no `change` is `new` in that phase; `change: modified` or `removed` says what the phase does instead; an arrow with no phase of its own takes the phase of a new or removed end, and an arrow drawn for several relations takes the latest of theirs.
A `phase` the frontmatter does not declare, a `phase` on a page with no `phases:`, or a phase named twice fails the build.
Every map then carries a **phases** bar under its head, and the Specification carries the same bar above its maps; they are one choice for the whole page.
**All phases**, the default, draws the design whole, exactly as a page without phases does.
A phase's name shows the architecture as it stands after it, cumulative: every earlier phase's boxes and arrows are there, unmarked, the picked phase's own changes keep their marks, what a later phase brings is out of sight, and what a later phase takes out still stands.
The box beside each later phase toggles that layer alone over the base, like an overlay, to compare two phases; **all · current · change** keeps working on top (*change* with a phase picked shows that phase's delta alone).
Under a picked phase the Specification groups the components under the phase that brings or changes them (the untagged ones under the first phase, as they stand), and each says where it stands then: arrived with, changed by, brought by this phase, not there yet, or taken out; an interface from a later phase is out of sight.
The maps and the Specification read one rule, `stateAt` in `maps.js`, so a box and its component always agree; `architecture.phases.test.ts` holds it.
A page with no `phases:` carries no bar and no phase marks, and draws as before.

**Entry points**.
`entry` marks a box where the system is entered: `true`, or a short text naming who enters there; any other value fails the build with its block, line and field.
On every map an entry box carries ▶ before its name, and its spec carries an **Entry point** line ("▶ the system is entered here", followed by the text when the source gives one).
A page with at least one entry point gets **▶ entry points** (**▶ points d'entrée** on a `lang: fr` board) in each map's head, beside all · current · change: a click rings every entry point with ⊙, walking to the level that draws them, and a second click clears the rings.
A page with no `entry` draws exactly as before, its entry runtime cut from the page.

**Threads** (#235). Every decision card, component spec and interface has a **💬 thread**, the requirements board's module (`shared/threads.js`): what the reader writes goes to Claude with **Discuss with Claude**, and a `board-threads` answer shows under the entry it answers, never under another. A decision card keeps its note beside its thread: the note travels with the pick, the thread carries the discussion. A thread that holds something opens by itself, on the page and in the panel.

**Threads for a template that keeps more per thread** (#264). `shared/threads.js` takes four opt-in hooks, so a template that asks for none draws what it drew before:
- `T.meta(anchor, patch)` keeps the template's own words about a thread (a severity, an intent, a line range, a quote) with the thread, merged by patch, and `head(anchor, meta)` draws them above its entries; `head` and `entryHead` return HTML, so every value from the metadata or an entry goes through `T.esc`. An emptied metadata is removed, and the empty thread is forgotten on close.
- `entryHead(anchor, entry, meta)` adds to an entry's header row.
- `hide(anchor, entry)` leaves a sent entry off the drawing while it still counts in the items and the export: the PR board shows a comment taken into its pending review as the review card instead, and draws that entry's answers itself from `T.answersOf`.
- `draftsLeave: "<heading>"` makes a thread's draft count as written, as a comment box does on the PR board: it is in the items as `t:<anchor>:draft` and in the export under that heading with no action pressed, a send marks it carried, and changing it after makes it leave again.
- `editable: true` gives every sent entry an ✎ edit (or `T.edit(root, anchor, id)`): its words go back in that mount's box and the next action pressed there rewrites the entry in place, keeping its action on Ctrl+Enter, so a send carries the new words once and the answers the old words had are cleared. An edit belongs to the mount that opened it and never enters the board state, so a reload or a second mount of the anchor sees the entry as sent; its words are kept apart in localStorage and come back when the edit is reopened (§ What the reader's browser keeps). Closing an edit cancels it: the entry stays as it was sent and the thread's own draft is untouched. `editable` wants a `close` hook, the only way to cancel an edit. The words of an edit stay with the mount until pressed and are never the thread's draft: they never leave with Send as a draft (`draftsLeave`). A thread keeps every draft, one identical to an entry already sent included. `T.edit` opens a hidden entry too.
- `box(anchor, ctx)` draws the box under the entries in the template's own markup, in place of threads.js's, so a board keeps its look; `ctx` holds the draft, the offered actions, the metadata, the last entry, whether a send carried it, whether `T.open` opened it, and the entry being edited. The markup keeps the hooks threads.js reads (`textarea.thr-in`, `[data-act][data-i]`, `[data-close]`). `wrap: "<class>"` names the wrapper in place of `thr`, so `threads.css` leaves that look alone.
- `oneEntry: true`, with `draftsLeave`, keeps one comment per anchor, as on the PR board: a pressed action rewrites that entry in place, a send that takes the draft folds it into the entry (keeping its action, or none), the draft never leaves while it holds the entry's words, and closing a box that holds other words parks them, so they leave with nothing until `T.open(anchor)` opens it again. `T.remove(anchor)` forgets a thread and what its sends carried. The PR board's line comments run on this since #264; the comments a board kept before (`comments`, `parked` and their `c:` marks) move onto threads once, on load, with what was already sent kept as sent.
- `leavesOnceEntered: true` makes a draft count as written once its anchor has an entry, and never before: the PR board's reply to a forge thread or change request leaves only when "✎ Draft my reply" is pressed, and a change made after that leaves with Send, without another press. The replies run on it since #264 C, in a store of their own (`replyThreads`), because one `T` walks every anchor of its store; the replies a board kept before (`replies` and their `a:` marks) move onto it once, on load, with what was already sent kept as sent. Review-comment edits stay with the PR board itself: they replace a comment's text, with no exchange to thread.

What the reader does stays in the browser under `brainstorm:<file>:v1`, so a board served live gets Send and the drawer like any board. **copy my answers** (Ctrl+Shift+Enter) and Send carry only what changed: under `## Decisions`, each card with a pick (and "my lean was X" when it differs from the lean) or a note, then `### Comments I pinned on the board` (every comment not carried yet, § Comments on the architecture board), then Anything else, then under `## Discuss with me` every thread entry not carried yet. A decision that already has `picked` in the source is not repeated unless it is changed.

A spec leaves out a field with nothing in it: a box that carries no requirement shows no Carries, unless the board names a requirements source, where that empty field is a gap.
A container or component map with more than twelve arrows is dense, and draws less so it can still be read (the Context map keeps its words): its arrows carry no words and its boxes no "does", only their name, technology and status; every word stays in the spec of each box, one click away.
A container level draws only the arrows that touch one of its containers, as a component level draws only those that touch one of its components.

### Find on the architecture board

**find** in the bar or Ctrl+P (Cmd on a Mac) opens a picker over every component, interface and relation on the board, as an IDE's Ctrl+P opens a file.
A query matches a name when its letters appear in it in order, with letters at a word start or one after another ranking higher, the matcher the shared editor uses (`shared/fuzzy.js`, pm#107); a component is also found by its id, technology and kind, an interface by its component, a relation by its two ends and what it says.
Ctrl+K opens it too on a page with no Claude drawer, such as an embedded one; where the drawer is, Ctrl+K stays the drawer's.
The arrows move the choice, Enter or a click picks it, Escape closes the picker, and a key typed in a text field stays the field's; a list cut at 80 rows says how many more match.
A pick walks the map to the level that draws the box, rings it there, scrolls it into view and opens its spec beside the page; a relation rings both its ends, and an interface opens its component's spec at the interface.
The button stays on a `--embed` board and on a phone, where it shows its word without the key.
Code: `shared/picker.js`, `shared/picker.css`.

### Comments on the architecture board

the user, 2026-10-26: "le même système de commentaires que Brainstorm". The architecture board opts into the shared pin system (§ Comments pinned on any part of a board), so it has everything the brainstorm has: **comment on…** and the `c` key, numbered pins, the box that is dragged and remembers where it was put, the kept draft, picking a part of a figure in the zoom viewer, the tray of comments whose place changed, the taken marks and the export lines. It declares what is pickable and how each thing is keyed (`architecture.js`):

| Pick | Key (`a.key`) | Stable because |
|---|---|---|
| a decision card, whatever part of it is clicked (an option button picks nothing while picking) | `adr:<ADR id>` | the ADR id |
| a box on any map level, on the board view and on the full-page view alike | `box:<component id>` | the component id; the pin sits on the box that is shown, on the component's spec section when no level shows it |
| a component's spec section | `spec:<component id>` | the component id |
| one field of a spec section (Technology, Does, Talks to and the rest), in the page or in the side panel | `spec:<component id>/<field>` | the component id and the field's label |
| an interface signature and its contract | `if:<interface id>` | the interface id |
| a paragraph, list point, table or figure of the introduction or of a prose section (Context, Evidence, Options and any other `##`) | `p:<section id>:<hash of its words>` | the section and its words, as the manifest keys a sticky by its title |

Every anchor is `{ z: "page", key }`. A paragraph that was reworded in a rebuild is not found any more: its comment waits in the tray, with its words, and still leaves with the answers. A pin is hidden, not lost, while another tab is shown, while a map shows another level, when its box is panned out of the map's frame, and under a full-page map (the `away` hook). A drag that pans a map is never a pick (the architecture board's own `pickable` ignores it while panning, ended by pointerup, pointercancel or the window losing focus). The comments leave with **copy my answers** (shift-click for everything) and Send as the brainstorm's own section, `### Comments I pinned on the board`, after Decisions and before Anything else, and are kept in the board's `brainstorm:<file>:v1` state under `pins`, `taken` and `draft`.

## Code references open in the IDE

Every `path:line` or `path:a-b` a board names, and every code span naming a whole file of the repository (opened at its top), a requirement's `code`, a component's `code`, a code span in its prose, a CodeExplain citation and an interfaces file once written, opens in the IDE (#231): the PR board's editor, on that file at those lines, lit, at the commit the board records. That commit is its `sha:` frontmatter when it has one, else the repository's HEAD when it was built; the snippet shown beside a ref is read at the same commit, never from the working tree. One opener does it, `Tools/shared/codelink.ts`, and every template draws its refs through it.

The IDE without a pull request is one instance per repository and sha, at `<repo>/.local/ide/<sha12>/ide.html`, shared by every board of a series. `bun Tools/pr/Ide.ts <repoDir> [--sha <rev>] [--no-index]` builds it with no forge call: the tree, every text file highlighted, a detached worktree, the SCIP index for Ctrl+click definitions, references and `s` symbol search, and the PR board compiled in its no-PR mode (the editor and the tree, no review, no Publish, no CI). Serve the instances once, `bun Tools/Live.ts serve <repo>/.local/ide`, then rebuild the boards: their refs become the loopback address of the instance, since an instance opened from disk can show only its tree. `bun Tools/pr/Ide.ts clean <repoDir> --sha <rev>` removes one.

The way back: a click on a ref adds `?from=<the board>#<the element>&label=<what it was>` (`shared/page.js`, which every template inlines), and the IDE shows **← <label>** in its bar, back to that board and that element. Only an `http`, `https` or `file` address is shown.

A ref that cannot open says why beside it, never as a dead link: a file the commit lacks, a line past the file's end, or a `sha:` that is not a commit, each struck through with its reason. An instance not built yet is a step to take, not a broken ref (#247): the ref stays plain code with a soft **IDE not built yet**, and its title carries the `Ide.ts` command that builds it. A code span in the prose that only looks like a ref (an address such as `localhost:8080`, a ratio) names no file at the commit and stays code; one that names a file says why it cannot open, as a declared ref does. An instance built but not served opens, and the link's title says what serving it adds. A `--public` build carries no ref link and no local path.

## The lifecycle bar

A board that belongs to a development lifecycle states where it sits in its frontmatter, and the page shows the stages as a breadcrumb with one primary button, **Next: <stage>**. The stages, in order, with what the page says on an English board and on a `lang: fr` one:

| id | en | fr |
|---|---|---|
| `brainstorm` | Brainstorm | Remue-méninges |
| `requirements` | Requirements | Exigences |
| `prototype` | Design | Design |
| `architecture` | Architecture | Architecture |
| `interfaces` | Interfaces | Interfaces |
| `project-management` | Project Management | Gestion de projet |
| `implementation` | Implementation | Implémentation |
| `proofs` | Proofs | Preuves |
| `deployments` | Deployments | Déploiements |
| `batch` | Batch | Lot |
| `review` | Review | Revue |

A board also says which flow it belongs to, `flow: <name>`, and the bar draws that flow's stages only. Without `flow:` a board is on `v`, the development lifecycle: brainstorm, requirements, prototype (optional, below), architecture, interfaces, project-management, implementation, proofs, deployments. `flow: batch-review` is the batch review flow: batch, review, proofs, deployments, a release batch (§ The batch template), the review of each PR in it, then the same last two stages. A stage outside the board's flow, or an unknown flow, fails the build. `shared/lifecycle.ts` holds the one table of flows (`FLOWS`).

**The prototype stage is optional.**
It sits between requirements and architecture, for a project whose design is worked out with the user after the requirements and before the architecture.
Its board is the design board (§ The design template), so the bar shows it as **Design** on English and French boards alike, while the stage keeps its id `prototype` and its key `lifecycle-prototype`; a living prototype (§ The prototype template) is a figure of the design board or a board of the same stage.
The bar draws it only when the board is on it (`lifecycle: prototype`) or names it (`lifecycle-prototype`); a board that does neither gets the bar it always had, and Next from requirements still goes to architecture.
Sibling back-linking (#227) treats it like any stage.

`lifecycle: architecture` names this board's stage by its id; `lifecycle-<id>: <where>` names a sibling, one line each, as a repo-relative `.md` source (a link once its board is built beside it, as the `.board.html` of the same name or else the `.html`) or a loopback URL (a link as given, a `#fragment` kept). A `.md` sibling outside this board's folder whose folder no live server holds at build gets no live address, so served on http its relative link 404s: the build prints `lifecycle: ...` naming the key and both ways out, its loopback URL or a rebuild once that folder is served. Any other value fails the build, and so does an unknown stage. The old `issues` stage and its `lifecycle-issues` key still read as `project-management`, `tests` and `lifecycle-tests` as `proofs` (tests are one view of the Proofs board, beside screenshots, live probes and verify gates), and `implementation-plan` and `lifecycle-implementation-plan` as `implementation` (the plan is the implementation board's first step, not a stage of its own), for one release; a source giving both `lifecycle-issues` and `lifecycle-project-management` fails the build rather than picking one. A stage with no known board is shown but not linked. The Next button opens the next board when it is linked; otherwise it appends `## Next stage: <label> (\`<id>\`)` and what this board settled (for the architecture board, each decision with its pick, or "open") to the answers and sends them, asking the watching session to start that board from what was settled. Every template that carries the bar draws it from `Tools/shared/lifecycle.ts`, the only place that knows the stages and their words: the brainstorm (`lifecycle: brainstorm`), requirements, architecture and interfaces templates, and the PR board as the implementation stage when its source names `lifecycle: implementation`. `shared/lifecycle-all.test.ts` builds each and asserts the bars are the same markup but for which stage is current.

**Siblings keep each other's crumbs** (#227). Building a lifecycle board through `Board.ts` makes every sibling it names name it back. Each sibling's source is read: the `.md`, or for a loopback URL the source behind it, found through the `.live/server.json` the Live server on that port wrote in its folder. When the sibling's key for this board's stage is absent or points at another source (an older board of another scope, say), that one frontmatter line is rewritten in the form this board names the sibling by: its repo-relative `.md`, or this board's own address on the server of its folder. The stages this board names and the sibling does not are added the same way, and a different answer the sibling already gives to one of those is left alone and reported. Every rewritten sibling whose board exists is rebuilt with this build's `--public`, `--no-diagrams`, `--no-sketch`, `--no-drawer`, `--theme` and `--icon`, and each change is printed as `Board: lifecycle: <source>: <key> <was> → <now>`. A sibling whose rebuild fails fails this build, its key already rewritten. A sibling source that changes while the build is rewriting it is refused, not overwritten. A build whose siblings already name it back writes nothing but its own page. The build fails, naming the sibling and the key, when the sibling's own `lifecycle:` is not the stage its key says, or when the URL form is wanted and no Live server serves this board's folder. A sibling with no source yet (the next stage, not started) is skipped. `--no-sync` builds the page alone.

**A stage board is built with sync, and its siblings are checked after.** `--no-sync` exists for fixtures and for the sync's own child builds; a lifecycle stage board built for real never uses it, and `Board.ts` prints a warning when it is (`Board.nosyncwarn.test.ts`). After building a new stage board, every sibling's front matter must hold a `lifecycle-<stage>` key for each stage that exists. Bad: on 2026-11-15 the implementation and proofs boards were built with `--no-sync`, and the three older siblings did not link back until they were rebuilt with sync. Correct: build without `--no-sync`, then read each sibling's front matter for the new key.

A sibling in another folder is linked relatively, which opens from disk and from a server of a common folder but not from a server of this folder alone. So when the sibling's folder is served, its crumb (and Next) also carries its address on that server (`data-live`), which the bar uses on a page served over http once that server answers; a server stopped since the build leaves the relative link. The address is read at build time: rebuild once the folders are served. When this board's folder is served and the sibling's is not, the build prints the crumb that will 404 and the folder to serve. `shared/lifecycle-sync.test.ts` builds three siblings in three folders and opens every crumb from disk and with each folder served on its own.

## The frame every board shares

- **Scrollbars** take the theme's colours on every page: one rule, `SCROLLBAR_CSS` in `Tools/render/projectTheme.ts`, appended to whatever theme resolves, so no template carries a copy. The thumb mixes `--dim` with `--line` on a `--bg` track; WebKit's thumb turns `--accent` under the pointer (Chrome and Firefox draw the standard properties, which have no hover state).
- **The board title in the bar goes back to the top**: a button (focus and Enter work like a click) that scrolls the page and every pane scrolled away from its top, and clears the hash without a history entry; under `prefers-reduced-motion` it jumps instead of gliding. The brainstorm, meeting, requirements and architecture boards mark it `data-top` and share `toTop` in `Tools/shared/page.js`; the interfaces and PR boards wire their own, since the PR board keeps its hash for the Overview tab.
- **Back and Forward step through the view tabs, and back to the place the reader left**. Each tab the reader opens on a codeexplain, architecture, issues (and implementation) or requirements board is one browser history entry, kept in the history state (`{ nbView, nbScroll }`), never in the URL, so the hash stays free for the maps and anchors; Back shows the previous tab scrolled where it was left, and Back past the first tab leaves the page. The PR board keeps its own hash history per tab and file. One helper, `NB.viewHistory` in `Tools/shared/viewhistory.js`, called from each template's view switch.
- **Motion is one shared layer**: `Tools/shared/motion.css` (read once by `shared/motion.ts`, re-exported by `Board.ts` as `MOTION_CSS`) is inlined ahead of each template's own CSS by all seven templates (brainstorm, meeting, requirements, architecture, interfaces, issues, PR), and the Live drawer slides on its tokens. Four tokens set the timing (`--m-fast` 120 ms for hover and focus colours, `--m-mid` 180 ms for the side panel, view panes, revealed `details` and thread boxes, toasts and the diagram viewer, `--m-slow` 220 ms for the page load and the drawer) with one easing, `--m-ease`. Only opacity and transform move, never a layout property (`shared/motion.test.ts` refuses one); elements toggled by `hidden` enter through `@starting-style` and leave through `transition-behavior: allow-discrete`, so no script changes for it; hover rules sit in `:where()`, so a template's own transition wins; `prefers-reduced-motion: reduce` turns all of it off. A tab Chrome keeps in the background pauses transitions, so a page probed there reads its start state (opacity 0); check motion in a visible tab.
- **The rail counts progress, not what is left**: the architecture rail shows `N/M decided` (`tranchées` on a `lang: fr` board), the requirements rail `N/M answered` (`répondues`), tinted warn while one is open and ok once all are.

## The interfaces template

`template: interfaces` compiles to the Interfaces Niceboard, the lifecycle stage after architecture: contracts that are code, each file the implementation will start from with the test that will run it. Its source, the `board-files` fields and the optional `board-threads` answers are specified in `SoftwareDesign/Workflows/InterfacesBoard.md` § The source, which owns the template; code in `Tools/interfaces/`.

- **The build traces every file up.** `architecture:` names the architecture source, read through a guarded read (repo-relative `.md`, inside the git root, never on a public build); the requirements come through that source's own `requirements:`. A file naming neither an interface nor a requirement, an interface the architecture lacks, or a requirement the requirements source lacks fails the build, and so does a thread answer on a line the file does not have.
- **The page leads with what the user decides.** A coverage strip (every architecture interface realised by a file, every accepted Must carried, gaps tinted and counted), then a tree grouped by the component whose interface each file realises, then the file in the shared editor (`Tools/shared/editor.js` for the gestures, `Tools/shared/threads.js` for comments under the lines) under a header saying what it realises, what it carries and what proves it, with accept, rework and drop. The introduction folds under About these contracts.
- **What leaves.** Copy my answers and Live's Send carry the verdicts, then every thread with its file and lines. The build writes `<board>.issues.json` beside the page: one seed per file whose source `status` is `accepted` (title, body, requirements, interface, test), the Project Management board's input; ⬇ issue seeds downloads the same from the reader's own verdicts.

## The issues template

`template: issues` compiles to the Project Management board, the lifecycle stage after interfaces: proposed issues groomed on a board, then filed from the plan it exports. Code in `Tools/issues/`; filing the plan on GitHub is `project-management/Workflows/IssuesBoard.md`. The page is written beside its source as `<source>.html`.

- **The source.** Frontmatter names `repo: owner/name` (where the plan applies), `board:` (the project board number), an optional `parent:` (the existing issue the epics hang under) and an optional `gh: off` (never read the forge at build time). `# Title` names the page and the prose under it is the hero. Three blocks carry the model: `board-epics` (`id`, `title`, `why`, `replaces`), `board-issues` (`id`, `title`, `epic`, `kind`, `size`, `milestone`, `assignees`, `depends_on`, `refines`, `body`, and `repo` when the issue is filed in another repository) and `board-questions` (the requirements template's question card). An id is a letter, then letters, digits, `_` or inner hyphens (`G-A1`). `kind` is one of feature, security, migration, infra, design, research, docs or chore; `size` is S, M or L.
- **Assignees on a new issue.** `assignees` on a `board-issues` item is an optional list of GitHub logins (a leading `@` is dropped, a repeated login kept once), and the build refuses a value that is not a list, an entry that is not text and a login GitHub would refuse (the same pattern apply checks), naming the block, line and login; the page's download refuses the same way, in a toast.
  The issue panel shows them in a comma-separated box the reader can change, and plan.json carries the list per issue, so the issue is filed already assigned; a `board-questions` answer is never read as an assignee.
- **Several repositories, one board** (demo#759; the user, 2026-11-24 01:48: « chaque repos ses issues, mais unifier dans le board »). A `board-issues` item and a `board-edits` item take an optional `repo: owner/name`; without it the item is in the frontmatter's `repo`, and a source with no `repo:` on any item builds and plans exactly as before. A `repo` equal to the frontmatter's (in any case) reads as none; a malformed one fails the build with the block, line and item. The frontmatter's `board:` stays the one project board every issue lands on, whatever its repository.
  The build reads every repository the source names, each on its own: an edit's `issue` is read and changed in the edit's repository (two edits of the same number in two repositories are two issues; in one repository they are refused as `owner/name#N`), and the milestone list of an item offers that item's own repository's milestones, never the page's (`milestoneChoicesByRepo` in the model; the renames of `board-milestones` stay the frontmatter repository's). Each other repository's read is cached beside the page as `<page>.forge.<owner>__<name>.json`. A row shows a repo chip and the panel the repo when it differs from the frontmatter's, the target line reads `owner/name + other/repo · project N`, and a `transfer` is checked against the edit's own repository.
  plan.json gives an issue or an edit in another repository a `repo` key (an item at home has none: it is the plan's `repo`), a milestone the item's own repository lacks is refused when the plan is built, and `depends_on` across repositories is written by apply as `Depends on owner/name#N` (same repository: `#N`). Fixture: `Tools/issues/fixtures/multirepo.md`.
- **Settled questions** (`picked`, `answer`; the user, 2026-11-20 18:08: « Ajuste les réponses pour qu'on puisse marquer la question comme répondue »).
  A question is settled, and shown as decided rather than open, once its source item carries `picked` (an option index, as `picked` on a `board-adrs` item), `answer` (markdown: their words, or the decision as recorded), or both.
  Neither field is required with the other: `picked` alone records the option, `answer` alone records a decision no option fits, and a question with neither is open.
  A `picked` that is not an option index, 0 to the last option, fails the build naming the block, the line of the `picked` and the range.
  A settled question has no pick button left. It folds into an archive at the foot of the Questions tab, collapsed, one line each: the question, the option chosen, a decided stamp (`✓ decided`).
  It unfolds to its card with the picked option marked among the options, the answer under it, and its thread kept. Nothing settled is removed.
  The tab and the rail count the open questions only, and the rail adds a `decided` tally beside them.
  A settled question never leaves in copy my answers or Send, even when the browser still holds a pick made before it was settled.
  The same two fields work on the requirements, issues and implementation templates; on a requirements page the card stays in its group, folded to the same one line (the question, the option chosen, `✓ decided`), and unfolds to the card with the option marked and the answer, without buttons.
  The session folds them: when a Send answers a question, it writes the option into `picked` and their words into `answer` in the source, then rebuilds (`Workflows/Live.md` § Folding a send).
- **The build refuses what the page could not draw honestly:** an unknown field, kind or size, a duplicate id, an issue naming an epic or a dependency the source does not have, a dependency cycle, an epic with no issue. Each refusal names its block and line; `--check` validates without writing.
- **The page leads with what the user decides.** A Backlog view (epics in the rail with N/M decided, rows in dependency order with their chips and a create, later or skip verdict, the full body in the side panel with a rewrite, a milestone and a thread), a Graph view (the dependencies coloured by verdict, an issue filed now or later on top of a skipped one flagged on its row and its node), and a Questions view. `b`, `g` and `q` switch views. The rewrite editor's Text box is the live markdown box every board uses (`shared/mdlive.js`).
- **What leaves.** Copy my answers and Live's Send carry only what changed. ⬇ plan.json is the plan to file: the issues marked create or later, in dependency order, each body opening with the repository's disclosure line unless the reader rewrote it (resolved at build time from `.local/state/disclosure.json`, as the PR board does), status from the verdict.
- **Changes to what exists.** Three more blocks carry changes to milestones, issues and the project board that already exist, each item a row the reader marks apply, later or skip.
  `board-milestones` (`id`, `milestone` its title today, `title`, `description`, `why`) renames a milestone or rewrites its description.
  `board-edits` (`id`, `issue`, `epic`, `why`, `repo` when the issue is in another repository, then one or more writes: `title`, `body` a whole new text, `replace` a list of `{from, to}` passages, `append` a section added at the end, `labels_add`, `labels_remove`, `assignees_add`, `assignees_remove`, `milestone` with `none` to clear it, `transfer` to another `owner/name`, `close` as `completed` or `not planned` with an optional `close_comment`, `comment` to post) changes one existing issue.
  `board-project` (`id`, `op` as `add`, `set` or `archive`, `issue` or `pull`, `set` a mapping of field to value, `why`) changes the board `board:` names: add an item, set any single-select, text, number or date field (Status, Epic), archive it.
  The build refuses an unknown field (naming the block, the line and the fields allowed), an edit that writes nothing, a whole `body` beside `replace` or `append`, a `close_comment` without `close`, a transfer to the same repository or beside a close, a label or assignee both added and removed, two edits of one issue, an `epic` the page does not have, a project item that names both or neither of `issue` and `pull`, `set` on `archive` or missing on `set`, and a project field GitHub fills from the issue (Title, Labels, Milestone and the like: change those with `board-edits`).
  An epic may hold edits alone; an edit with no `epic` goes in an Existing issues section, after the epics, with the Milestones and Project sections.
- **The current state beside the proposed one.** At build time the page reads, with `gh`, every issue or PR the changes name, the repository's milestones and the board's items (one GraphQL call and one `gh project item-list`; a number GraphQL cannot resolve is read over REST, which follows a transfer).
  Each row shows the current title struck beside the new one, the issue's state (with where it lives now when it was transferred) and a chip per write; the panel compares title, labels, assignees, milestone and state, shows the body as a line diff against today's, flags a `replace` passage missing or found twice, and holds every text field (title, body, appended section, each replacement, comments, description) for the reader to rewrite.
  The read is cached beside the page as `<page>.forge.json`; a build that cannot reach GitHub, or one run with `--no-gh` (or `gh: off` in the frontmatter), shows the cache and says from when, and with no cache says the current state was not read.
  A source with no change to what exists (no `board-edits`, `board-project` or `board-milestones` item) still asks the forge, for the repository's milestones alone (the milestone list needs them), and a rebuild within a minute of that read takes them from the cache instead, so a board rebuilt on every ledger append calls `gh` at most once a minute; a source that changes what exists, a milestone included, reads on every build.
- **The milestone field is a list, never free text**, in every panel that has one: a new issue's, an edit's, and the implementation board's, which is built on this one (`shared/milestones.ts` computes the choices, `shared/milestone.js` draws the select).
  The options are none, the repository's open milestones, then its closed ones, from the same forge read and cache, then each title a `board-milestones` row renames to, marked as coming from that row.
  A title the source names that GitHub does not have shows selected and marked not on GitHub, and ⬇ plan.json refuses it until another is picked.
  Built with neither GitHub nor a cache, the list is the titles the source names, marked not read, and nothing is refused that the build could not check.
- **The changes leave in plan.json too**, as `milestones`, `edits` and `project`, only those marked apply, with the reader's rewrites; a comment, a closing comment and a whole new body open with the disclosure line unless the reader rewrote that field, while an appended section and a replaced passage never do, since they sit inside a body someone else wrote.
  `project-management/Workflows/IssuesBoard.md` applies them, in its own order.

## The batch template

`template: batch` in the frontmatter compiles to the batch board, the first stage of the batch review flow (`git/Workflows/BatchBoard.md`). Its data is the batch JSON `Tools/batch/Batch.ts` measured from the forge; the source carries only the framing and the two judgments.

| Frontmatter | Value |
|---|---|
| `batch` | required: the `.batch.json`, relative to the source. A missing file fails the build |
| `log` | optional: a JSONL progress log, one `{ at, text, evidence?, by? }` per line, rendered newest first; `batch/Watch.ts` appends a line per move it measures, and `Watch.ts log` a hand line (`by: hand`) |

| Block | YAML | On the page |
|---|---|---|
| `board-order` | a mapping of lane (`ready`, `review`, `waiting`, `ours`, `out`) to a list of `{ pr, why }` | those PRs first in their lane, in that order, each with its reason; the rest keep the computed order (stack parent before child, then number). The batch Watch and `Batch.ts --source` write this order into the batch JSON (`order`, and `prs` already ordered), the one order every PR board's Next in batch reads. An unknown lane, or a PR not in that lane, fails the build |
| `board-membership` | `propose: [N, …]`, `why:` | one card listing those PRs with a checkbox each, and two picks: tag the milestone on the checked ones, or leave them out of the release. A PR that is not open in the batch fails the build |

The page: counts as tiles, then the lanes in board order, out of batch folded. Each lane opens with a strip of chips, `#N board`, one per PR of that lane whose board is built, in the lane's own order, so every PR board is one click away without scanning the rows; a lane with no built board has no strip, and out of batch folds its strip with its rows. Each row leads with a link to its PR board when `<forge>/pr<N>/pr<N>.html` exists ("no board yet" otherwise), then shows the PR number (to the forge), title, head sha, author, CI in one word (each check on hover), review decision, why it waits, its stack parent, how the milestone reaches it when not directly, the milestone issues it closes, and a note box. The milestone's issues sit in the lanes too: each takes the lane of the first open PR that closes it, the lane heading counts them, and a *Milestone issues* section gives the open, closed, partly covered and unclaimed tally, lists the open issues no open PR names, then the partly covered ones with the PRs that refer to them (`Batch.ts` writes them as `issues`, each with `closedBy` and `partBy`, and `issueCounts`; a batch measured without them shows no section). A PR closes an issue through GitHub's closing link or, since a stacked PR gets none, through its body: `Closes`, `Fixes` or `Resolves` close the issue right after the keyword, as GitHub does, so in `Closes #1, #2` only #1 is closed and #2 is referred to. `Refs`, `Related`, `Relates to`, `Impl`, `Implements`, `Part of` and `Covers` refer without closing and make the issue partly covered. Code fences, inline code, HTML comments and quoted lines are skipped. A body that closes a milestone issue also brings its PR into the batch. Copy my answers or Live's Send carries the membership pick and the notes only. Nothing is written to the forge from the page.

## The proofs template

`template: proofs` compiles to the Proofs board, where a release's gates stand before its tag. It is generic: the gates are data, a JSON the repo's own readiness check writes, so any repo plugs in its own gates and the board only renders them.

| Frontmatter | Value |
|---|---|
| `gates` | required: the gates JSON, relative to the source: `{ release, measuredAt, gates: [{ id, title, state, optional?, detail?, evidence?: [{ label, url, at?, verdict? }] }] }`. A missing or malformed file, a gate without an id or title, or a state other than `pass`, `fail`, `pending`, `deferred` fails the build |

The header says when the gates were measured as `measured 20 November at 06:53`: the `measuredAt` instant printed in America/Toronto with no zone word, whether the file gives UTC (`...Z`), an offset (`-05:00`) or a timestamp with no zone, which is taken to be Toronto time already (`shared/measured.ts`, the same line for the deployments template).
A `measuredAt` that is not a date prints as written.

The page answers first: **Ready** when every required gate passed or was deferred with a reason in its detail, else **Not ready**, naming each blocking gate with a link to its card. A gate with `optional: true` shows as a card marked *optional*, counts in the tally, and is named under the answer as *not blocking* while it has not passed, but it never decides the verdict; a file whose gates are all optional measured nothing required and is never Ready. Then one card per gate in the file's order, coloured by state, with its detail, its evidence links and a note box; the tally of states sits under the title. Image evidence (png, jpg, jpeg, webp or gif, an http(s) link or a path relative to the gates file) shows instead as a strip of thumbnails on its card, each captioned with its label, and its time and verdict when dated, and opening in the shared zoom viewer, as the Dogfooding board shows its shots. A relative path is accepted for an image only, and one that escapes the gates file's folder fails the build. Copy my answers or Live's Send carries the notes only. Nothing is run from the page. It carries the lifecycle bar like every board of a flow (`lifecycle: proofs`).

Evidence with an `at` (an ISO date with its time) is a proof gathered along the way, not a measured link. The card shows undated evidence as its link row and dated evidence as the gate's trail: a timeline, newest first, each proof with its date as written (local time with its offset) and its link, and its `verdict` (`pass` or `fail`) when it carries one. An `at` that is not an ISO date or a verdict outside those two fails the build.

The trail comes from the release's **proofs ledger**, `<release>.proofs.jsonl` beside the gates JSON: append-only JSONL, one proof per line, `{ "at": "2026-11-02T22:53:00-05:00", "gate": "<gate id or core:feature>", "label": "<what it proves>", "url": "<http(s) link>", "verdict"?: "pass" | "fail" | "pending", "title"?: "<core gate title>" }`, where `pending` says aloud that nothing is decided and reads as no verdict, and other fields are ignored. Nothing rewrites it; the release gates tool, `Gates.ts proof --file <ledger> --gate <id> --label <text> --url <url> [--verdict pass|fail]` appends a line, and a measurement run with `--proofs <ledger>` re-reads it whole. A proof joins its gate's evidence and never changes a measured gate's state. A `core:<feature>` id becomes its own required gate, one per core feature, placed before the optional gates and titled by the newest `title` in its proofs (else `Core: <feature>`); its state is its newest explicit verdict, and pending, with its proofs listed, until one is written. No verdict is ever inferred. A proof naming a gate the board does not have stops the measurement rather than vanish. When to append: the release-readiness workflow, § The proofs ledger.

`template: deployments` is the same board for the last stage, the release itself: its `steps:` JSON has the same shape (`{ release, measuredAt, gates: [...] }`), one entry per step of the release (the tag, its assets, the desktop build, the cask, the probe after release). The page says **Shipped** when every step passed, else **Not shipped yet**, naming the step that is not done.

## The release template

`template: release` compiles to the release board, where one release stands: the same board a project's design system publishes at `/releases/<slug>` for the team, as the user's own working Niceboard (compiled locally, served live from the repo's `.local/` with Send, the drawer, pins and live reload).
It is a pure render of a JSON and names no project: the title, the repo, the maintainers, the workstream names, the theme and every section come from data or from the project's theme.

```
---
template: release
release: ../../path/to/content/releases/<slug>.json   # relative to the source; required
meetings: https://host/meetings                        # optional, where a `meeting:` link of the JSON points
---
# Optional title (the release's own title is used without one)
```

**The data** is the `ReleaseBoard` JSON (`schema: 1`), the shape of `src/lib/releases/types.ts` on a design system: `kpis`, `streams` (id, title, tone, tag, why, chips, holds, next, optional `pairing`, optional `github`: the workstream's pull request and issue lists on GitHub, every state, each `{ text, href }` with its count in the text), `legend`, `days`, `plan`, `decided`, `rules`, `calls`, `landed`, `links`, `footer`.
A malformed or missing JSON fails the build and names the field (`release: alpha-2.json: streams[2].chips[0].kind must be one of ...`).
Every hand-written field of the page is optional: a project with no wrapper repo has no pairing card, one with no plan has no timeline, one with no calls has no Open calls section, and a missing section is left out, never an error.
A `meeting:` run is a link only when `meetings:` gives a base (`<base>/<slug>#<anchor>`); without one it stays as its words, never a dead link.

**The order** is the design system page's: the numbers as tiles, the Workstreams grid (a card per stream with a chip per PR or issue showing its state, then the `H` mark for the heavy run at its head, then its author; the optional pairing card; Holds it and Next; then, when the data carries `github`, a foot line "All on GitHub: 11 PRs, 10 merged · 2 issues, 2 closed" whose two links open the filtered lists in a new tab), the legend, the plan to the tag (a timeline on the board's own days, today read in its time zone and moved by the browser's clock), Rules we hold, Open calls, Landed, Links, the footer, and an Anything else box.
Tones and chip states use the project theme's `--ok`, `--warn`, `--bad` and `--accent`, dark first like every board.
A rebuild after the deriver ran shows the new data, because the page holds nothing the JSON does not.
The header carries two stamps so a reader knows how fresh each half is: `Derived from GitHub` (`measuredAt`, the last run that found something new on GitHub) and `Notes last edited, by <name>` (`notesEditedAt`, `notesEditedLine`, `notesEditedBy`, all optional: the author date of the last git commit touching the release file, so a rebase does not move it, and that commit's author mapped through the file's `maintainers`, or the file's mtime and "(uncommitted)" when git does not know it or it was edited since its last commit). The notes stamp is content, so a notes commit rewrites a board whose GitHub data did not move; older JSON without it shows the first stamp alone.
Pins (`pins: off` goes without) are keyed `k:<n>` for a number, `s:<stream id>`, `c:<chip label>`, `t:<step>`, `r:<rule>`, `q:<call>`, `l:<PR number>` and `p:<section>:<hash>` for the intro prose; copy my answers and Send carry the comments and the Anything else box.
Code: `Tools/release/` (`Release.ts`, `release.css`, `release.js`, tests with one fixture JSON from each of the first two projects).

**Deriving the JSON.** `bun niceboard/Tools/release/Derive.ts <path/to/slug.release.yaml> --out <slug.json>` writes the JSON from GitHub, so a project with no design system gets a release board too: the release file is the one hand-written input, `gh` is the only reader (GET and GraphQL queries, nothing is posted, labelled or closed), and the board source above points at the JSON beside it.
The release file needs a `slug`, a `title`, `app.repo` and `app.milestone`; every other key is optional and a board is complete without it: `maintainers` (GitHub login to the name shown), `plan`, `decided`, `rules`, `calls`, `links`, `streams`, `label-prefix`, `wrapper` (the desktop pairing card, for a repo that ships a Kangaroo wrapper), `app.heavy-workflow` (the manual heavy-test workflow, which gives the `H` mark and its number), `self-merge`, `time-zone` and `meetings`.
Notes are plain text with `**bold**`, `[text](https://...)`, `[text](meeting:slug#anchor)`, `[text](source:slug#anchor)` and a bare `#N` for a PR or issue of the repo; keep every note in double quotes.
`meetings:` names the base URL (or a list of them) of the project's meeting pages, so a full link under it becomes a meeting run; `time-zone:` is the zone every date is read in, `America/Toronto` when it is not named; `self-merge:` lists the conventional-commit types an author merges alone after a green run, `fix, docs, chore, test, copy` when it is not named.
The PRs and issues on the milestone sort into workstreams by their one label that starts with `drop:` (`label-prefix:` changes it).
A file with a `streams:` key, even an empty one, opts into workstreams: an item with no such label, or two, is on a red Unsorted card that says what to change on GitHub.
A file with no `streams:` key, in a repo that has no label with the prefix at all, has no workstreams to sort into: every open item is one card, Open work, and the footer says so.
Who holds a PR's next step is computed from its state alone, PR by PR:
1. A draft is its author's, to take out of draft.
2. A Request Changes at the current head is the author's, to answer.
3. A Request Changes the head has moved past is the reviewer's, to re-review.
4. A ready PR nobody has reviewed is the other maintainer's to review, when its type needs review: `feat`, `refactor`, and any type that is not self-merged (a title with no conventional-commit type counts as needing review).
5. A ready PR of a self-merged type (`fix`, `docs`, `chore`, `test`, `copy` unless `self-merge:` says otherwise) is its author's, to merge after a green run; so is an approved PR of any type.
6. A PR to merge whose fast CI is not green is its author's, to make green. A repo with no checks has nothing to wait for.

"The other maintainer" is every maintainer in the release file except the author, or any maintainer for a PR from outside the team; a repo with no maintainers named says "a maintainer".
Flags: `--out` (default `<slug>.json` beside the file), `--check` (parse the file and stop, naming the field a bad edit broke), `--force` (write an unchanged board anyway, and re-derive a release whose milestone is closed, which is otherwise final), `--from <snapshot.json>` and `--record <dir>` (replay or save what GitHub said, as a test fixture), `--meetings <url>`, `--now <iso>` and `--json`.
A board whose content did not change, its measurement instant aside, is left as it is on disk, so `git diff` says whether anything moved.
Code: `Tools/release/Derive.ts` and `Tools/release/derive/` (`gh.ts` reads, `derive.ts` derives, `config.ts` parses the release file), with the derivation tests on a recorded snapshot of each of the first two projects and one of edge cases.
A design system that already derives its own JSON keeps working: the template does not care who writes it.

## The design template

`template: design` (or `--template design`) is the board a design is worked out on with the user: what the screen shows today, their words folded in as the conversation goes, the design drawn, the slices it lands in, what waits on them, and what is settled.
It is the board of the V's prototype stage (§ The lifecycle bar): it always carries the bar with that stage current, shown as Design, whether or not its frontmatter says `lifecycle: prototype`; any other `lifecycle:` fails the build.
It names its siblings with `lifecycle-requirements:` and `lifecycle-architecture:` (and any other stage), and a build without `--no-sync` makes each of them name it back, as for every stage board.
It is built to `<name>.html` beside its source, like the prototype board, so its answers are `<name>.answers.md` and `<name>.answers-log.md`.
It has no plain page: `--plain` on a design source exits 64 and writes nothing.

Everything else is the default board: zones, `{wide}`, figures opening in the zoom viewer, Mermaid, `board-idea`, `board-tally`, decision cards, comments, Send and the live drawer, in French with `lang: fr`.
It is a reading surface, not a brainstorm (demo#668): `designBoard` marks the board `surface: "reading"`, so the page's body carries `data-surface="reading"` and `shared/reading.css`, which drops the brainstorm's look (handwritten fonts, dotted paper, wobbly borders, tilted notes) for the project's sans font, and its diagrams take the classic look. Every rule of that file hangs under the attribute, so a brainstorm is unchanged; `shared/reading.templates.test.ts` sweeps every template folder for the handwritten fonts.
On top of it, three rules, all checked at build:

**Five required sections, in this order.**
A section is recognised by the opening words of its `##` heading, apostrophes, emphasis and case aside, followed by the end of the heading or anything but a letter or a digit (`## Aujourd’hui: ce que l’écran montre` is Aujourd’hui; `## Le designer` is not Le design).

| Section | French | English |
|---|---|---|
| today | Aujourd’hui | Today |
| design | Le design | The design |
| slices | Les tranches | The slices |
| waiting | Ce qui t’attend | What awaits you |
| settled | Déjà tranché | Already settled |

A missing section, one given twice, or two out of order fails the build with a message naming the section and the order.
Every other section is free and sits anywhere: before, between or after the five.

**Stable card numbers.**
Every decision card carries `n:` (§ Decision cards with fields and a check box), fixed when the card is created and never reused: a new card takes the next number above every number on the board and in « Déjà tranché ».
A card without `n:` and two cards under one number fail the build, and so does an open card under a number that a hand-written entry of « Déjà tranché » names (`- **N. …**`); the message proposes the next free number.
Answering or removing a card never renumbers the others, and a settled card keeps its number in « Déjà tranché ».
The answer key stays the question: a card's `data-nk` is built from `q`, and the export line of a card without a `title` is `- **N. <q>** <pick>` with N the stable number (a card with a `title` exports `- **<q>** <pick>`, § Decision cards with fields and a check box).
A card settles when its answer names its question as the page shows it: the plain text of its heading (`q` rendered, tags stripped, entities decoded), or `q` as written on a card with a `title`, so a question holding code, emphasis or a link settles like any other.
The number an answer line carries is not read: the source's `n:` is the number, and a number is reserved by the source and « Déjà tranché », never by the answers log.
A card whose number must stay reserved after it is dropped unanswered is listed by hand in « Déjà tranché » (`- **7.** retirée: …`).

**« Déjà tranché » is derived.**
The build reads the board's answers beside the page: `<name>.answers-log.md`, every Send with its time, or `<name>.answers.md` at its file time when there is no log; never a replies file nor the drawer secret.
A card whose question received a pick (the last answer to it winning) is settled: it leaves the open set on its own, wherever its block sits, and is listed at the end of « Déjà tranché » as `- **N. <q>** « <pick> » (le 29 novembre à 19:27), avec ta note « … »` (in English, `"<pick>" (29 November at 19:27), with your note "…"`), in the user's local time, America/Toronto, ordered by number.
A note with no pick settles nothing.
An answer to a question the source no longer holds adds nothing, so the cards stay in the source once answered.
Hand-written entries in the section stay as written, above the derived ones, and a hand-written entry naming a settled card's number replaces its derived line.
The build only lists the answers: folding what they change into the design, the figures and the slices is still the session's work.

## The prototype template

`template: prototype` is the board of the optional prototype stage (§ The lifecycle bar): the running prototype is the page's main surface, opened in its own browser tab like every stage board.
The frontmatter names `app: <url>`, the loopback http URL of the running app (`http://127.0.0.1:<port>/` or `http://localhost:<port>/`; anything else fails the build with the line and the key), and `designsystem: <path>`, the repo-relative path to the DesignSystem manifest (a `SKILL.md` whose frontmatter holds the `designsystem:` block).
The manifest is read at build time and must declare the `prototype-app` capability; a missing file, a file with no `designsystem:` block or one without `prototype-app` fails the build with a message saying which.
The page shows the lifecycle bar, the app in an iframe filling the main area (sandboxed to `allow-scripts allow-forms`, plus `allow-same-origin` only when the app is on another origin than the board, and never top navigation; Vite's own HMR reloads the app inside the frame), and a side list of the capabilities the manifest declares.
The frame is built with no `src`: the runtime settles the sandbox first and sets `src` after, because a sandbox change only applies to the next navigation.
An optional `board-screens` block lists `route`, `title` and `implements` (requirement or decision ids); each screen is a link that loads its route in the frame and shows its ids.
A route must be a path of the app, never another origin.
Live mode, Send and the drawer work as on any board, and the answers carry the screen last opened and the general comment.
The page is built to `<name>.html` beside its source, and nothing on it starts the app.

## The dogfood template

`template: dogfood` compiles to the Dogfooding board, a run's one report since 2026-11-15; `Dogfooding/Workflows/Board.md` owns the template (it states the zones, the card options and what the export becomes); code in `Tools/dogfood/`.
The page is written beside its source as `<source>.html`.

| Frontmatter | Value |
|---|---|
| `run` | required: the run directory, relative to the source (`.` when the source sits in it, as `BuildBoard.ts` writes it). It holds `results.json` (required), `findings.new.json`, `delta.json` and `shots/` |
| `dogfood` | optional: the dogfood directory holding `scenarios.json` and the `findings.json` ledger; default two levels above the run |

A `verdict:` or `ready:` key fails the build: the release answer is computed, never written.
A missing or malformed `results.json`, an unknown verdict or an unknown tier fails it too, and so does a finding without a measurement (empty `evidence`), one whose `shots` label no scenario of the run captured or that matches more than one scenario other than its own, or one showing a capture that is missing from `shots/` or whose bytes are not PNG, JPEG, WebP or GIF.
The triage since the baseline (regressed, new, fixed, coverage) is read from `delta.json` as DiffRuns wrote it, and the baseline links to that run's own `board.html`, else to the `e2e.html` a run from before the one board wrote.
The baseline decision card (`[data-run-pick]`, promote or keep) leans by the release answer and exports its call under `## Baseline`.
Shots are linked relative to the page, so the board opens offline from the run folder and serves live from it. It reuses `tallyHtml()` and `shared/tally.css`, the shared zoom viewer (each shot is a `data-zoom-html` figure) and the pins (`shared/pinkeys.js`).

### The session mode

`mode: session` in the frontmatter makes the same template the board of a run people drive by hand.
Several named testers walk a scenario checklist, each marks every scenario for their own name, and anyone files findings with a lane.
It is a mode of `template: dogfood`, not a second template.
Code in `Tools/dogfood/Session.ts`, `session.js` and `session.css`; `Dogfooding/Workflows/Board.md` § Session mode owns what the mode states.
The source is one markdown file with no run directory, so the design system page reads the file the board compiles.
`parseSession()` returns plain data (it round-trips through JSON), and `Board.ts <source> --plain` writes the same source as a static document with no script, button or field, beside the board as `<source>.plain.html`.

| Frontmatter | Value |
|---|---|
| `mode` | `session`, required. A `run`, a `verdict` or a `ready` key fails the build |

The body is prose and `board-*` fences in the order the reader needs them.
A fence holds YAML (a markdown list of maps), and a block that is not in this table fails the build.

| Block | Holds | Rendered as |
|---|---|---|
| `board-build` | `key: value` lines (`release`, `commit`, `build_link`, `seed`, `dna: {role: hash}`, any other fact) | the build identity; a value in capitals (`BUILD_LINK`, `DRY_RUN_COMMIT`) is a placeholder, marked as one |
| `board-testers` | `id`, `name` | a progress table (not started, passed, failed, blocked, per tester, live); required |
| `board-scenarios` | `id`, `title`, `agents`, `about` (markdown), `steps`, `checks` (at least one) | one card per scenario: steps and checks folded, then a row per tester with four status buttons (a second click clears) and a note; required |
| `board-limits` | `group`, `items` | known limits, grouped |
| `board-findings` | `id`, `title`, `tester`, `scenario`, `lane`, `tier`, `note` | seed findings; testers file more in the page and they are kept in the browser |
| `board-calls` | `id`, `question`, `context`, `options` (`id`, `label`, `effect`), `lean`, `blocked_lean` | decision cards with the source's own options; the lean is `blocked_lean` while a blocker finding is unresolved, else `lean` |

Headings come from the source's own prose, so a block sits under the heading its author wrote; a block with no heading before it gets none.
The page answer is computed, as the run mode's is.
It reads **Not ready to install** while any value of `board-build` is still a placeholder (naming each), **Ready to install** when none is, and nothing when the source has no `board-build`.

A finding carries a lane, the rule of step R4.
**UI** (what you see: a screen, a control, wording, layout) is the repository label `ui`.
**Backend (zome)** (a write the network refuses, a read that returns wrong data) is the label `backend`, and the repository has no label named `zome`.
A finding needs a title, a note that says what happened and what was expected, and a tier (blocker, major, minor); it fails the build when its tester, scenario, lane or tier is unknown.
Its card carries fixed picks, one per finding: **File an issue**, **Dogfooding fix** (merges to dev, the weekend rule), **Known limit** (no issue), **Not a bug**, **Later**.

Copy my answers and Send carry a work order.
It holds the scenario results per tester (only what was set or written), then one section per pick, each line `- **<id>** (<tier>, <lane>, label `<label>`): <title>, <scenario>, <tester>` with the finding's own words under it.
After those come the notes with no pick, the calls, anything else, the pinned comments and a count of findings left without a pick.
Everything is kept in this browser under the page's name, and `?ephemeral` keeps nothing.
It reuses `shared/pinkeys.js` (pins on a finding `f:<id>`, a scenario `s:<id>`, the build, the answer and any prose paragraph or limit), the shared zoom viewer, Send and the assistant panel, and `dogfood.css`'s card, chip and pick styles.

**Who is marking.** Above the progress table, **You are** names each tester, plus **Everyone** on the reviewer's board (its default): a pick shows that tester's rows only, on every card and in the table, and is kept with the rest.
**Copy my results** copies that tester's scenario results alone, the part a tester pastes into an issue or a comment.
Every heading of the prose is an anchor (`## Report a finding` is `#report-a-finding`), so the source links to its own sections; the scenarios are `#scn-<id>` and the table `#progress`.
A sentence in `board-build` reads as prose, an identifier as code, a link without its scheme.

**Every field is text.** A field of a `board-scenarios`, `board-limits`, `board-testers`, `board-findings` or `board-calls` item is text, and `steps`, `checks` and `items` are lists of text; only a call's `options` holds maps. An item YAML reads as a map or a list fails the build with its source line and the field, `board-scenarios, line 79: i1 checks[2] reads as a key: value map, not text`: an unquoted `: ` inside an item is the usual cause, and quoting the whole item fixes it.
A `board-build` value is text, or one level of `name: text` lines under a key (as `dna:`): a deeper map or a list fails the build the same way, `board-build, line 21: dna hrea reads as a key: value map, not text`.

**Its look comes from the project theme.** Beside the board tokens, a theme may name `--font`, `--card-radius`, `--card-shadow`, `--card-border`, `--heading` and the chip tones `--chip-<tone>-bg` and `--chip-<tone>-ink` (ok, warn, bad, info, muted); the session draws the build, who is marking, each scenario and each group of limits as cards, a tester's status as a badge, and one progress bar per tester, and falls back on the board tokens without them. A board published on a design system wears that design system's theme (`themes/<project>-design-system.css`, for instance), so it reads as one of its pages; `Dogfooding/Workflows/Board.md` § What a published session board has to be holds the rest.

**The visitor's board** is the session built with `Board.ts --embed`, framed by a design-system site for the testers it guides.
The reviewer's side is not drawn: no filing form or finding cards (seed findings show read-only, under **Findings already filed**, when the source has some), no triage picks, no `board-calls` cards, no Anything else, no pins and their "take into account" tray, no bar controls, no theme name in the footer.
What a tester needs stays: **You are** (with no Everyone, and until a pick each card says to pick first instead of showing rows), the status buttons, the note per scenario, the table and **Copy my results**, which says to paste in the host's Comments.
Each scenario note takes screenshots: pasted, dropped on the tester's row, or picked with **Attach a screenshot**, shrunk to 1920 px and redrawn without metadata (`NB.attachments.shrink`), kept in the board's stored state beside the note (`snoteAtt`, under the note's key), and named in the results as `<scenario>-<file>`.
Framed by a site, **Post my results on GitHub** copies the tester's results and asks the host to open the session's thread on github.com, `postMessage({ type: "nb-embed-github", screenshots }, location.origin)`; the tester pastes the words there, then each screenshot through **copy image** on its thumbnail, and GitHub's own comment box uploads and keeps them (the R&O design system: its `src/lib/comments/README.md`).
No image leaves the board through the message, so the host needs no store of its own.
Not framed, the button stays hidden, and **Copy my results** copies the words, the screenshots named but not carried.
A control a template draws for the visitor too carries `data-embed-keep`, which `shared/embed.ts` leaves in the page and its stylesheet leaves visible.
The board follows its host's theme: `?theme=` first, then `data-theme` written by the host, else a same-origin host's own `html.dark` class (or its `data-theme`), read at load and on every change (`shared/embed.js`).

## The codeexplain template

`template: codeexplain` compiles to the CodeExplain Niceboard: existing code explained at one commit, as the architecture template's C4 maps, one page per subsystem, and CodeMap traces that walk a behaviour line by line with predict-then-reveal checks. Its source (`sha:`, `concepts:`, `board-components`, `board-relations`, `board-pages`, `board-traces`, and optionally `board-findings`) is specified in `code-explain/Workflows/Board.md` § Done looks like, which owns the template; code in `Tools/codeexplain/`, the maps shared with the architecture board through `Tools/architecture/maps.ts`. Every citation, in a page, a trace, a component's `code:` or the prose, is read with `git show <sha>:<path>`, and one that names a missing file or a line past its end fails the build. The page is written beside its source as `<source>.board.html`.
A `board-findings` block takes exactly the PR template's finding fields (§ The PR template) on the `new` side, the only one a single commit has; each finding is checked as a citation of its line and drawn as the PR board's card under that line in the CodeMap, with a badge on its file and a list above the traces, its keep, dismiss and reply leaving in the export under `## On Claude's findings` as on the PR board.
Both boards read and draw findings through `Tools/shared/findings.ts`, `findings.js` and `findings.css`.

Version 2 adds what the technical graph design asked of it (`code-explain/Workflows/Board.md` § Done looks like):

- `concepts:` on a page, a trace and a step as well as the frontmatter; a component is about its page's concepts and those of its steps.
- A concept panel: every concept on the board is a button that opens, beside the page, its parts on this board, their citations, the other explain boards on this machine that name it (the `.local/explain/*.md` under every `.local/` the Catalogue walks, `Tools/codeexplain/concepts.ts`), and the Knowledge Archive note whose title, slug or `aliases:` read the same once case, accents and separators are set aside.
- `purpose` and `parent` on a page, `guide` on a trace.
- A page's `book:` is a CodeDocs chapter checked at the sha: present, it links (in the IDE when one is built, else the working tree's file); absent, the build warns on stderr and links nothing.
- The header says how far the sha is from the default branch's head when built, and which cited files changed since.
- `<source>.concepts.json` beside the source, written by every build: repository, sha, and each concept with its components, pages, traces, steps and citations. Derived, never edited.
- A `--public` build looks up no other board and no note.

A citation that stands alone on its own line, a paragraph whose only content is one `path:line` or `path:a-b` code span, is a snippet: in a page body, the introduction or a section's prose it renders as a framed block (a border in the line token, a surface a step off the page) of exactly those lines, read with `git show <sha>:<path>` and coloured in the file's language by `Tools/shared/highlight.ts`, under a header that is the citation's own link into the CodeMap, followed by its line count in the board's `lang` (`lignes 324 à 327` on a `lang: fr` board, from `cx.snip.*` in `Tools/shared/chrome.json`).
A citation inside a sentence stays a link.
A fenced code block on a codeexplain page keeps its Copy button, styled in the board's theme tokens and wired by `COPY_SCRIPT`, which the page carries only when it draws one.
A snippet is checked like any citation (a missing file or a line past the end fails the build with the same message), and one over 40 lines (`MAX_SNIPPET_LINES`) fails the build naming its page or section and the citation, so pages stay readable.
A `--public` build shows snippets too, unlike the architecture template's working-tree snippets: the CodeMap already carries every cited file at the sha on a public build, so a snippet publishes nothing the board did not.
