# Board source format

A board source is ordinary markdown. Three rules give it structure:

- `# Title` is the hero title (`*word*` gets the highlighter). Paragraphs before the first `##` are the hero text, and a `board-idea` block there becomes the callout beside it.
- Every `## Heading` opens a zone. `## Heading {wide}` spans the whole board width. The zone's first paragraph is its lede.
- Fenced `board-*` blocks hold YAML for what markdown cannot say. Everything else renders through the renderer's `render()` (`Tools/render/RenderMarkdown.ts`): tables, code (highlighted), lists (nested by indentation, 2 to 4 spaces or a tab per level), links, and a `> quote` becomes a hand-written margin note.

A malformed block fails the build with `board-<name> at line N: <field>: <why>`, so a typo never ships as a silently missing card. The same goes for an unquoted value holding ` #` followed by a digit (`PR #10`, `on #9`): YAML reads it as a comment and cuts the value, so the build refuses it and names the line; quote the value. Measured 2026-10-12: three existing boards carried a title or a question cut this way, unnoticed.

## Frontmatter

The frontmatter is optional and the compiler reads one key from it: `drawer: off` turns the live Claude drawer off for this board (no tab, no drawer, no chat; Send, its receipt and the listener dot stay, and replies arrive as dismissable toasts). Anything else, and the default, leaves the drawer on. `--no-drawer` on the build does the same without touching the source.

## Blocks

| Block | YAML | Renders |
|---|---|---|
| `board-idea` | `headline` (multi-line ok), `detail` | the tilted callout in the hero |
| `board-stickies` | list of `title`, `body`, `so`, `kind` (`fact`, `risk`, `habit`, `works`, `model`, `gotcha`, `idea`) | read-only sticky notes (the reader comments on one with a pin, they do not edit it), colour by kind, grouped by kind in the order fact, works, model, habit, idea, gotcha, risk, legend when kinds mix, and a "+ add a sticky" tile for the reader's own, each removable with ×. A `body` written as a YAML `|` block is markdown: paragraphs and `-` or `1.` lists render, nested by indentation (2 to 4 spaces or a tab per level); a one-line body renders bold, italics, code and links |
| `board-decisions` | list of `q`, `context`, `options` (2+, each `pick` and `effect`), `lean` (option index) with `lean_why`; optional `image` (https or a path relative to the page) and `link` (http or https) | a card answerable on its own: the picture across its top when `image` is set, the question linked when `link` is, the context, every option with what it changes, ★ and the reason on the lean, a note field, a "decided" stamp; clicking the picked option again clears the pick |
| `board-compare` | `left` and `right`, each `title`, `who`, `items`; optional `between` | two hand-bordered cards with "vs" |
| `board-tally` | list of `n`, `label`, `pct` (0 to 100) | big numbers with bars |
| `board-reply` | `to` (required), `lang`, `hint`; no `text`, `seed` or `draft`: the build refuses them | the box where the user writes a message themselves, on a facts page: in a side drawer on the right that narrows the board beside it (full width on a phone), opened by the bar button "your reply", the stub left in its zone, or key `r`, and open on a first visit, then as they left it; resizable from its left edge (drag, arrow keys, double-click to reset), the width kept per board; body font, a word count; their text is kept as typed and leads the export under `### My reply to <to>`. the build refuses an unquoted `#` (see above) |
| `board-index` | `items` (list of `title`, optional `link` (http(s) or a path relative to the page), `meta`, `tags` (a mapping of facet to value), `text` (searched, never shown whole)); optional `placeholder`, `facets` (which tag keys get chips, in order; default every key), `cap` (items shown before "show more", default 60) | a list the reader searches and narrows: every typed word must match title, meta, tags or text, accents and case ignored, a snippet shows where a word matched in the text; chips per facet, OR inside a facet and AND across facets, each counting what it would show; nothing is stored or exported, a search is a view and not an answer. Its CSS and script are inlined only on a board that has one, so other boards are unchanged byte for byte. The catalogue board is its first user (a file not included in this pack) |
| `board-sketch` | `height`, `hint`, `seed` (list of `text`, `shape`, `link`, `color`), `library` (list of `name`, `text`, `shape`, `color`) | an Excalidraw canvas, seeded with shapes, text and links, its library pre-filled, with a "⤢ full page" button (Esc leaves) |

## Layout

Zones share a row and grow to fill it. A zone alone between two wide ones takes the whole row, so its stickies spread into as many columns as the width allows instead of one narrow strip; a zone with four or more stickies grows twice as fast as its neighbour. `{wide}` still forces a row of its own.

## Links to local files

Every file a board names opens in the browser. At build time the compiler resolves local links itself, since the renderer refuses `file:` URLs:

- A markdown link to a `file:` URL or a relative path becomes a link relative to the page.
- A link to a markdown file leads to its rendered page: the `.html` beside it when one exists, else a page rendered into `<source>.files/` next to the board, with the file's frontmatter shown as a table.
- A code span naming a file that exists becomes a link too. It is looked up from the source's folder, the source's repository root, then the agent's config folder, so a skill path resolves; a bare name without a slash (`Board.ts`) or a path that resolves nowhere stays plain code.

A board meant to be published is built with `--public`: no local link is resolved and no `.files/` folder is written, since a code span naming a file outside the repository would otherwise copy that file into the folder beside the board. Pages rendered into `.files/` name their source relative to the board, never by an absolute path.

## Writing a decision card

A card is answered on the board, so it carries everything the answer needs; the user should never open the design doc to understand it. The parser refuses a card missing any of these.

- **`context`**: what is being decided and what it touches, in one or two sentences. Name the files, repos or numbers it is about.
- **Each option's `effect`**: what concretely changes if they pick it, stated as an outcome ("every release build stops and asks"), never a restatement of the label.
- **`lean_why`**: the consequence of my lean, why I would take it. A card without a lean is allowed and then needs none.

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

## Mermaid

Every ` ```mermaid ` block renders hand-drawn (`look: handDrawn`, unless the source sets its own `look`), in a light and a dark variant that follow the board's own background. Each one is a framed, numbered figure:

- **Caption** it with a first line `%% caption: Overview: entities and relations`; without one, the caption is the diagram type.
- **Zoom**: click or Enter opens the shared viewer, `Tools/render/DiagramViewer.ts`, the same one every rendered page uses (wheel or +/− to zoom, drag or arrows to pan, fit, 1:1, Esc). Double-click does nothing and a drag never selects text.
- **Copy**: every figure has "⧉ copy mermaid", which puts the block's source on the clipboard without its frontmatter config (the theme and layout belong to this board), ready to paste into a pad or another page.
- **Flowcharts** (`flowchart`, `graph`) also get "✎ edit as sketch", which converts them to editable Excalidraw elements. ER, sequence and state diagrams stay Mermaid: the converter does not handle them.
- **Wide models**: an `erDiagram` with more than about six entities reads better with `direction LR`, and a second, attribute-free overview before the detailed one.
- **Labels never collide**: the default layout (dagre) puts relation labels at edge midpoints, so two crossing edges print their labels on top of each other. The compiler therefore sets `layout: elk` on every flowchart, state and ER diagram that does not choose its own `layout`; ELK reserves room for each label (measured 2026-10-08 on the note lifecycle state diagram, which dagre stacked into an unreadable block). Sequence diagrams keep their own layout.
- **Text stays readable**: on the page a figure fits its zone's width but never shrinks below three quarters of its natural size; a wider diagram scrolls sideways and the zoom viewer shows it whole. Keep edge labels short anyway (a few words); a long explanation belongs in the zone's text, not on an arrow.
- **A diagram that must look professional** (a board shared as a source) sets `look: classic`, since the hand-drawn look reads as a draft. Its own colours come only under the next point's condition.
- **Fonts mmdc can measure.** mmdc lays labels out in the headless browser's fonts, and it cannot measure Inter: a label came out clipped. Set `fontFamily: "Noto Sans, sans-serif"` at the top level of the config whenever the board's own font is Inter.
- **Subgraphs side by side stack.** A `direction LR` diagram whose subgraphs were meant as columns rendered them one above the other. Split the columns into separate diagrams.
- **A block with its own palette** (`theme: base` plus `themeVariables`) replaces both builds: mmdc renders it byte-identical under `default` and `dark`, so the diagram no longer follows the reader's theme. Left to the defaults, the double build already handles light and dark. Use a palette of its own only when the board is shown in one theme; a custom dark palette then needs three settings the page's CSS cannot supply, because the SVG carries its own colours and text metrics. ER attribute rows take `rowOdd` and `rowEven`, or they render light with light text. Fonts take a top-level `fontFamily` in the config, not only in `themeVariables`: the labels are measured with it, and a CSS override after the fact clips them. Edge labels take `edgeLabelBackground`.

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

**comment on…** in the bar, or the `c` key outside a text field, turns picking on (every bar button with a shortcut shows its key on the button: `c` here, `Esc` while picking, `r` on your reply); the next click on a sticky, a card, a figure, a compare card, a tally, a paragraph, a list item or a zone heading opens a box for a comment on it. Inside a diagram, a node, an entity, an edge label, an actor or a message can be picked on its own, not only the whole figure. The same works in the full-page diagram viewer: its own **comment on…** beside the zoom buttons, or `c`, picks a part of the zoomed copy, and the pin is the one the board's figure carries, so it shows on both, follows pan and zoom in the viewer, and exports the same. A drag that pans is never a pick; the first Esc ends picking or closes the comment box, the next one closes the viewer. Saved (the save button, Ctrl+Enter, or Ctrl+click anywhere in the box; Cmd on a Mac), it becomes a numbered pin on that element; clicking the pin edits or deletes it, Esc cancels picking. A pin is anchored by what identifies its element across rebuilds when there is such a thing (a sticky's key, a card's number, a figure's number, a diagram part's figure and words), else by its place in its zone, and it keeps a few words of the element so the export says what it was about. It is the offline port of the anchored pins in DesignSystem's Review pack: no backend, the browser keeps it.

## Light and dark

When the theme answers to `data-theme`, the bar shows a switch that cycles auto, light and dark. Auto leaves the choice to the OS or to the page's host; the reader's choice is kept in this browser for every board. A theme that only follows `prefers-color-scheme` gets no switch, since it could not obey one. Diagrams follow the switch.

## The favicon

Nothing in the source names an icon. Every page of a build carries the project's mark, which the compiler resolves from where the page lands (`Workflows/Build.md` § The favicon); `--icon` overrides it for one build.

## What the reader's browser keeps

Picks, notes, added stickies, pinned comments, the closing comment, sketches and library additions, under `brainstorm:<file>:v1` in localStorage, `<file>` being the name the board was built to, saved on every keystroke. The bar says when it last saved, or that an `?ephemeral` view saves nothing. Every `file://` page shares one origin, so two boards built to the same filename share their state, wherever they sit. Every text box grows with its content.

**Two tabs on one board share that state, and a tab that falls behind never writes over it**. Every save carries `savedAt`; a tab remembers the stamp it last read or wrote, refuses to save over a newer one, and shows a bar asking for a reload. A load that moves picks to renumbered cards stamps the state too, so an older tab open on the previous build stops saving. Before this, a stale tab put old picks back under renumbered cards and the tray showed them under the wrong questions.

Every sticky the reader adds takes markdown written inline, the way Typora does it: `**word**` turns bold, `*word*` italic and `` `code` `` code the moment the closing mark is typed, and `- ` or `1. ` at the start of a line turns it into a list item (Enter continues the list, Enter twice leaves it). There is no preview pane: the sticky is the rendering. The export carries the sticky back as markdown.

**copy my answers** exports only what the reader changed or wrote, as markdown: picks with their notes (a card left untouched is listed once under "Left open"), stickies they added (with the zone they sit in), what they drew or typed on a sketch, their pinned comments with the zone and the words of the element each sits on, and the closing comment. The board's own content never goes out: a seeded wall or a converted flowchart records its baseline when it loads, and only elements added or retyped against it count. **reset** clears everything. Opening the page with `?ephemeral` loads and saves nothing, which is how a build is checked without touching what a reader stored.

Every board ends on an **Anything else** box for general comments, added by the compiler; the source does not declare it.

## The meeting template

A meeting journal compiles to a Meeting Niceboard when its frontmatter says `template: meeting` (or with `--template meeting`). The journal is the source: no `board-*` block, no second file, so the plain page and the board cannot drift. The page reads like the journal, in one column beside a contents rail, with the interaction around the text.

| Journal part | On the page |
|---|---|
| `**Date:**` with `(2h 41m, ... breaks at 54 to 62m)` or `(1 h 47, ..., pause de 80 à 84)` | the length and the breaks, for the timeline |
| `**Attendees:**` / `**Participants :**`, `**Context:**` / `**Contexte :**` | the header |
| a paragraph `**Lead.** ... [62 to 67m]` (or `[2 à 12]`, `[31]`, `[16 à 23, 48]`) under Updates, Discussion or any prose section | an entry with its lead, minute chips, a block on the timeline, and a 💬 comment field |
| `## Decisions` / `## Décisions` bullets | cards to agree with or question, a note on question |
| `## Discussed, not decided` / `## Discuté, non tranché` bullets | cards with a note and **settle** |
| `## Actions` bullets `**Owner:** action [m]` (`**Owner :**`), a paragraph opening on its owner, bullets under a `### Owner` heading, or a table `Owner, Action, Ref` | checklists grouped by owner, a filter by owner; each Actions section keeps its own (an action with no owner goes to Team, or Équipe) |
| `## Outstanding` / `## En suspens`, `## Corrections after the meeting` / `## Corrections après la rencontre` | commentable cards |
| `- [x]` before an action or an open question | done or settled on the record: ticked and locked |

Header lines other than Date, Attendees and Context (a facilitator, an intro paragraph) stay in the header, and anything else the parser does not recognise renders as prose, so no text is dropped. A section never takes an id the page itself uses (`comment`, `reset`, ...): it gets a suffix. The UI speaks the journal's language (French when its headings are French; `lang: fr|en` overrides).

Optional frontmatter: `recording:` (a path, `~/` allowed) adds a player when the file is on the machine, and every minute chip then plays from that minute; a `--public` build never carries it. `kicker:` replaces the label above the title. `readers:` adds names to "reading as" beside the action owners.

What the reader does stays in the browser under `brainstorm:<file>:v1`, the key Live mode reads, so a meeting board served live gets Send like any board. **copy my answers** (Ctrl+Shift+Enter) and Send carry only what changed: decisions agreed or questioned, open questions settled or annotated, comments on paragraphs, ticked actions with their notes, and Anything else, each labelled with its lead and its minutes.

## The PR template

A source whose frontmatter says `template: pr` (or `--template pr`) compiles to the PR Niceboard: a read-only editor over one pull request, not a wall of stickies (12 October: *PR blocks, not stickies*). First drafted on R&O #320, 14 October.

The forge data comes first: `bun niceboard/Tools/pr/Gather.ts <number|url> [--repo <dir>]` writes `<repo>/.local/forge/pr<N>.pr.json` (title, body, commits, CI checks, every changed file with both sides highlighted by Pygments at build time, the side-by-side rows, the repo tree at the head sha) and checks out a detached worktree of the head sha at `pr<N>.code` beside it (call 7). It reads the forge and posts nothing. `bun Gather.ts clean <N>` removes the worktree once the review is closed. GitHub only for now.

The **Author** view is the PR's to-do list: *To address* opens the Overview with every change request still standing (each reviewer's latest review) and every open thread, each with a note box (**✎ Draft my reply**: I write the reply properly into `board-replies`, they copy and post it), and failing checks first, with their logs. The **Reviewer** view keeps the findings, claims, verdict, pending review and Publish. The JSON also carries where the PR stands (`state`, `decision`, the submitted `reviews`, `updatedAt`) and its `conversation` on the forge: the comments and review summaries, shown as a timeline under **Conversation on GitHub** in the Overview, and the line threads (resolved, outdated or pending flagged), shown on the lines they were left on, so a PR can be followed without opening GitHub. Bodies are rendered at gather time with raw HTML escaped. Inline code in prose (cards, threads, the Overview, the drawer chat) is a framed chip tinted with the accent, so a name reads as code at a glance in both themes. Each changed file's **viewed** tick follows GitHub both ways: Gather reads their viewed state, the board opens on it (a tick made on the board since the gather wins), and a tick on a live board is sent through `POST /live/pr/viewed` to GitHub's `markFileAsViewed` / `unmarkFileAsViewed` (`pr/Forge.ts`), which only they see. Whether a review is posted is read from GitHub, not from `board-publish`: Gather records their own reviews on the PR (`conversation.mine`, the pending one included), so a pending review they delete on GitHub shows as deleted, Prepare comes back, and a later round may post those comments again; Watch notices the change within a minute. Once their review is submitted, the panel's verdict and pending review give way to **Review submitted** (the verdict, what went out, the body), and the posted findings and comments show once, as their GitHub threads; a reset of the browser state does not reopen the round: the bar shows it as a pill, and the Publish group turns to **✓ submitted** once their review lands. To keep a board current while the PR moves, run `bun niceboard/Tools/pr/Watch.ts <source.md> [--every=60]` as a Monitor: it compares the PR's pulse (state, decision, head, last update, CI) every minute, and on a change re-gathers and rebuilds the board, which the live page swaps in place. The code worktree and highlighted tree are redone only when the head moved. One line per change, `PR <n> <what changed>`; a CI change names each check that moved and to what, in the words pass, fail and pending (`PR 301 CI sweettest pending → fail`), so a Monitor can filter on outcomes.

The source is short, written by Claude after reviewing:

| Part | YAML | On the page |
|---|---|---|
| frontmatter | `template: pr`, `data:` (the JSON), `code:` (the worktree, optional), `view: review` (default) or `author`, the view the board opens on, `head:` the sha the findings were read at (Publish refuses to post when the PR has moved past it) | the reviewer view shows the review; the author view hides it |
| `# Title` and prose | | "Claude's reading" on the Overview tab |
| `board-findings` | list of `severity` (`critical`, `high`, `medium`, `low`, `nit`), `file`, `line`, `side` (`new` default, or `old`), `status` (`verified` default, or `plausible`), `title`, `body` (markdown), optional `revised` (what I changed after their reply) | a card under its line in the diff, a badge on its file in the tree, an entry in the review panel; keep, dismiss or reply |
| `board-claims` | list of `claim`, `verdict` (`confirmed`, `contradicted`, `unverified`), `evidence`, optional `file` and `line` | the description's claims set against the code, on the Overview |
| `board-review` | list of `file`, `line`, optional `start` (a block), `side` (`new` default), optional `severity` (as a finding's), `text` (markdown), `from` (their note) | the pending review's line comments: **their notes are not final wording**. From a note sent with **Add to review**, I write the comment properly and show it as a green "in the review" card with the note it came from; a new note on the same lines reworks that comment, never adds a second one. The review is these comments plus every finding they keep; nothing is on the forge until it is published  Every finding and review comment also has **✎ edit** (and the Pending review group **✎ Edit all comments**): they write the comment themselves, it shows as *your wording*, and it goes to me under *Use my wording for these comments*, which I post exactly as written, fixing typos and obvious errors only (`AISTEERINGRULES` § AI Attribution: their words are theirs). Each one carries **↻ Improve the comment** (I rewrite it with their point) and **💬 Discuss with Claude** (answered as a thread under it, clearable), as a finding does |
| `board-answers` | list of `text` (markdown), `to` (their note it answers, its exact words or their opening) and either `finding` (the finding, or the review comment `r<n>`, whose reply it answers) or `file`, `line`, `side` (their line comment it answers) | my answer, shown in the thread right under what it answers, not only in the drawer. Every **Discuss with Claude** gets its answer here, never only in the drawer. **An answer shows only under the note its `to` names**: one written for an earlier note, or with no `to`, stays out of the thread, so a reused board never answers a new question instantly with an old answer. **A comment's body speaks to its reader only** (the PR author, or the reviewer on an author board): when their Improve carries a point I think is wrong or already covered, the comment is not rewritten to answer them; my case goes here, as a thread to debate, and the comment changes only once we agree. Once their note is sent the box closes into the thread (*sent · waiting for Claude's answer*), and a **✓ clear** on an answered thread empties it from the board (their keep or dismiss stays) |
| `board-body` | `text`, optional `from` (their note it grows from) | under their summary comment in the panel, my improved version of their own note as a **proposal**, with **Use this** (it replaces their text, which they then edit freely); their text is never changed without that press, since the review speaks as them |
| `board-replies` | list of `to` (the item's key: `t:<path>#R<line>` for a thread, `rv:<reviewer>:<submittedAt>` for a change request) and `text` | the **Author** view's reply, drafted from their note: shown under the item in *To address* with Copy, for them to post as themselves |
| `board-publish` | `status` (`planned` or `posted`), and from `pr/Publish.ts`: `threads` (each `at` and `from`), `refused`, then `url`, `comments`, `body` and `postedAt` once posted | the Publish group in the panel: **Prepare the pending review** sends the findings they kept, their verdict and their summary, and **it is their go for the whole publish, done at once with no second press**. I run `bun pr/Publish.ts <source.md> --plan <plan.json>`, and **before anything goes out I make a final pass over everything in it**: every comment and the summary reread against the code at the head sha (each line reference, each quote, each claim, the suggested code compiles in the reader's head), plus spelling and tone, and on an approve every `nit` or `low` comment ends by saying it is worth taking care of but not blocking; whatever I fix is written back into the board, marked *revised*, and named in my reply, so what goes out is the corrected text, never the draft. **When their summary is empty, I draft one** in their register (what the PR does and why it is right or not, the inline points named and whether they block, what merging unblocks), shown as a `board-body` proposal with **Use this** and written to `pr<N>-review-body.md`; a summary they wrote is improved only as a proposal, never replaced. Then `--post` creates the pending review on GitHub (one per author, each thread read back), the source's `board-publish` turns to `posted` with its `url`, and my drawer reply gives the link. `Publish.ts` holds three of these itself, so none depends on my remembering it: `--post` refuses a plan whose summary is empty (or only the disclosure) before anything reaches the forge; the disclosure is added to the body file only when the plan's body does not already open with it, so it never appears twice; and once the review is posted, the summary that went out, without the disclosure, is written into the source's `board-body` block (its `from` kept), so the board's summary box shows it after the rebuild. There is no separate Publish button: the bar's button is **Prepare the pending review** (Shift+P), the same send, and once the review is on GitHub the group shows its link and the body to copy. GitHub takes no body on a pending review, so the summary, with the Claude disclosure, is in `pr<N>-review-body.md` and shown with Copy; they choose the verdict and submits |
| `board-verdict` | `lean` (`approve`, `comment`, `request-changes`), `why` | ★ on that option of the verdict in the review panel |

**The AI disclosure is the repository's setting.** On a review board, the panel's summary and the body `pr/Publish.ts` prepares open with a one-line AI disclosure when the PR's repository is inside the disclosure's scope. `.local/state/disclosure.json`, in the nearest folder from the board's folder up to the repository root, sets it: `text` (the line), `scope` (owners, or `owner/repo` names, compared without case) and `"off": true` (no disclosure anywhere); a key it leaves out keeps the default in `pr/PR.ts` (`DISCLOSURE`, `DISCLOSED_OWNERS`). It is read only when a board carrying the review is built or published, so an author board built with `--public` never depends on it, and a malformed file stops that build with its error rather than falling back. `--disclosure` on `pr/Publish.ts` adds the line to one review outside the scope.

A finding on a file the PR does not change, or on a line its side does not have, fails the build. The page: changed files as a tree with +/− and badges (`f`), the whole repository at the head sha (`t`, files outside the diff load from the worktree when the board is served live), commits, tabs, a split or unified diff with unchanged runs folded, and the review panel (verdict, findings, claims, CI checks measured from the forge, the reader's comments, Anything else). A click on a line number opens a comment on that line; a drag over line numbers (or Shift+click from the last one) opens one on the block, banded on the page and exported as `file:start-end`; Alt+click on a declaration picks its whole block, by matching braces or, without braces, by indentation (a heuristic until the code index gives real symbol ranges); a changed file's header carries **⤢ whole file**, which opens that path at the head sha in the Repo tab, and the Repo tab of a changed file carries **± diff** back; **Ctrl+click** (Cmd on a Mac) on a name in the new side of a changed file opens a panel with its definition and references, from the SCIP index Gather builds at the head sha (`CodeAnalysis/Tools/Scip.ts`, skipped with `--no-index`), once per head: it is cached in `pr<N>.xref.json`, so Watch's regathers on a CI or review change reuse it and only a new head reindexes: each entry opens that line, in the diff when the file changed, else in the Repo tab, and the Overview says which indexers ran, or why a language has none. Files outside the diff are clickable in the Repo tab too: the same pass writes each one's index to `pr<N>.xref/<path>.json`, which the tab loads with the file when the board is served live, so the page itself carries only the changed files; `n` / `p` walk the findings, `]` / `[` the files, `r` folds the right panel, `o` opens the Overview; a `#f=<path>` link opens that file without a reload; every place they go (a tab, a file, a line they jumped to) is a history entry in that hash, so the browser's Back and Forward walk the board. Narrow screens get one column and the unified diff. Every finding and every comment of theirs is one thread on its line: their words, my answer under them, and one status chip (draft, sent, answered, ✓ in the review); a finding I rewrote after their reply carries **revised**, and a dismissed finding folds to its title (a click on the title opens it). Every row of cards under a line (threads, findings, review comments, their comments, my answers) carries **▾ fold**, which shrinks it to one line, *▸ N comments folded · show*, so the code under it can be read; the fold is kept with their board state and a click on that line opens the row again. Each comment box has **＋ Add to review** and **💬 Discuss with Claude**; a reply under a finding has **↻ Improve the finding** (I rework that finding with their point and mark it revised; no new comment on its lines) and **💬 Discuss with Claude**; the two lock once the text is sent and unlock when it is edited; either one sends at once (Live's Send when a session listens, else the clipboard), and the export groups comments under `## Add to the review` and `## Discuss with me before the review`. A comment already sent is not sent again, and one taken into the review shows only as its review card. The export (copy my answers, or Live's Send) carries the verdict, each line comment with its file, line and the code it sits on, the answers to findings, and Anything else. There is no plain page: the forge's own page is that.

A PR in a stack (its base branch is another open PR's head, or another open PR is based on its head; hand-wired chains and native `gh stack` stacks read the same) shows it in three places: a `stack N/M` pill in the bar, the chain on the Overview (top PR first, this one ringed, the base branch at the foot, with what its diff is against), and the same chain at the top of the right panel. Each PR of the chain links to its own board when `pr<N>.html` sits beside this one, and to the forge. Gather records it as `stack` in the JSON.

One board per PR, for its author and its reviewers alike: the bar switches between the **Reviewer** view and the **Author** view, which hides the review (findings, claims, verdict, Claude's reading) and opens on the description. `view: author` makes a board open on the author view; a `--public` build carries no review at all. Build it to `pr<N>.html` beside `pr<N>.md`. Every text file of the head tree is highlighted at gather time into `pr<N>.hl/<path>.json`, and every markdown file also rendered to `<path>.preview.html`: a markdown file opens as source, preview, or both side by side.

