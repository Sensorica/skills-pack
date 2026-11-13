---
name: niceboard
category: presentation
description: "The board compiler behind Brainstorm boards and the PR Niceboard: one markdown source compiled into an interactive, offline, project-themed page. A brainstorm board carries stickies, decision cards with a copy-my-answers export, zoomable diagrams and a sketch wall; the PR template is an editor over one pull request (changed-file tree, split or unified diff, findings under their lines, the description's claims checked against the code, a review panel with verdict and a pending review to publish); the meeting template ships too. Boards can be served live so notes sent from the board reach the session. USE WHEN niceboard, board, compile or rebuild a board, PR board, review board, board for this PR, review this PR on a board, serve the board live, watch the board, Board.ts, board format."
argument-hint: "[Build | Live]"
---

> **Make this skill yours.** It was written for another person's setup and exported from their library. Before you rely on it, and whenever it does not fit, adapt it to this machine and its user: replace paths, tools, project names, themes and conventions that do not exist here with the ones that do, drop the steps your user does not need, and ask your user when a choice is theirs to make. Edit this skill in place; it is now your user's copy.

# Niceboard

A niceboard is a page that hands you a piece of work to read and answer on: findings sit under their lines, each decision is a card you click, diagrams zoom, and a "copy my answers" export (or Send, when the board is live) carries what you wrote back to the session as a work order. The page is one offline `.html` file; nothing leaves the machine unless you publish it.

This pack uses it for two jobs:

- **Brainstorming.** The `Brainstorm` skill writes one markdown source and this skill compiles it into a sketch board: stickies, decision cards, compare cards, tallies, diagrams and a sketch wall. That is the default board, with no template.
- **Reviewing a pull request.** The PR template (`template: pr`) is a read-only editor over a PR, with a Reviewer view and an Author view. The Git skill's `PRReview` and `PRBoard` workflows say what to review and in what shape; this skill compiles the board they fill.

The meeting template (`template: meeting`) ships too, because the compiler carries it.

## Setup

- Bun on PATH, then `bun install` once in `Tools/` (it pins the Mermaid renderer and Excalidraw).
- `gh` authenticated for the repository, since `Tools/pr/Gather.ts` reads the PR through it.
- Pygments on PATH (`pygmentize`), for the code highlighting in the diff and in the repository tree.

## Workflow Routing

| Workflow | Trigger | File |
|----------|---------|------|
| **Build** | "compile the board", "rebuild", "plain version", a source already exists | `Workflows/Build.md` |
| **Live** | "serve the board live", "let me answer on the board", "watch the board", a board handed over for your calls | `Workflows/Live.md` |

## A PR board in four commands

Run them from the repository the PR belongs to; `NB` is the folder this skill is installed in.

```bash
bun NB/Tools/pr/Gather.ts <number|url>                       # PR data + a worktree of its head into .local/forge/pr<N>/
bun NB/Tools/Board.ts .local/forge/pr<N>/pr<N>.md --out .local/forge/pr<N>/pr<N>.html   # compile the review source
bun NB/Tools/Live.ts serve .local/forge                      # serve it on loopback, in the background
bun NB/Tools/Live.ts url .local/forge pr<N>.html             # the address to open
```

The source `pr<N>.md` is short and written after the review: its frontmatter says `template: pr` and points at the gathered data, and its `board-*` blocks (findings, claims, verdict) are described in `Format.md` § The PR template. `Tools/pr/Watch.ts` keeps a board current while the PR moves, and `Tools/pr/Publish.ts` turns the settled review into a GitHub pending review that you submit yourself. `Tools/pr/Gather.ts clean <N>` removes the head worktree once the review is closed.

## The pieces

| File | Holds |
|---|---|
| `Format.md` | the source format: every `board-*` block, its fields, what it renders, and the PR and meeting templates |
| `Templates.md` | the templates this pack ships and where their sources live |
| `Tools/Board.ts` | the compiler (`bun Tools/Board.ts --help`, detail in `Tools/Board.help.md`) |
| `Tools/BoardRuntime.js`, `Tools/Board.css` | the page runtime and the board layer over the project theme |
| `Tools/Live.ts` | live mode: serves a folder of boards on loopback with Send and its receipt, a who-is-listening dot and the assistant drawer (conversation, chat, working indicator), and the tail a Monitor wakes on (`Workflows/Live.md`) |
| `Tools/pr/` | the PR template: `Gather.ts` (reads the PR), `PR.ts` (parses and renders), `Publish.ts` (the pending review), `Watch.ts` (keeps the board current), `pr.js` and `pr.css` (the page) |
| `Tools/meeting/` | the meeting template |
| `Tools/BoardIndex.js`, `Tools/BoardIndex.css` | the `board-index` block's runtime and styles, inlined only on a board that has one |
| `Tools/projectIcon.ts` | the favicon lookup every page of a build uses (`Workflows/Build.md` § The favicon) |
| `Tools/render/` | the page renderer every board goes through: `RenderMarkdown.ts` (`render()`, `page()`, the CLI), `DiagramViewer.ts` (the zoom viewer), `projectTheme.ts` (`resolveTheme()`), `theme.ts` (the colour tokens) |

## Constraints that bind every board

- **The AI disclosure is the repository's setting.** A review body opens with a one-line AI disclosure on repositories inside its scope; `.local/state/disclosure.json` in the repository sets the line, the owners or `owner/repo` names it covers, or `"off": true` (`Format.md` § The PR template).
- **Offline and private.** Fonts, diagrams and the Excalidraw bundle are inlined; pictures are downloaded beside the board. Boards live in a repo's `.local/<domain>/` and never leave the machine, except an author PR board built with `--public`, which carries no review and no local link.
- **Themed by project, dark first**, through `resolveTheme()` in `Tools/render/projectTheme.ts`; `Workflows/Build.md` § Writing a theme says how a project gets its own colours. `themes/sensorica.css` is a ready Sensorica theme, light first: copy it to `.local/state/theme.css` in a repository to use it there.
- **Every page carries the project's favicon**, inlined by the compiler from the nearest `.local/state/icon.*` or the repo's own `favicon.*`; `--icon` overrides it.
- **Every call is a card.** A question that needs your answer is a `board-decisions` card that answers itself (`Format.md` § Writing a decision card).
- **Counts are measured.** Every number on a board comes from a tool run, and the board says which.
- **Looked at before it is handed over.** Open the page in a real browser with `?ephemeral` (nothing you do there is stored), read every figure, and check that the error strip is empty.
- **The runtime keeps its names.** `BRAINSTORM_KEY`, `brainstormAnswers()` and the `brainstorm:<file>:v1` storage key predate this skill; renaming them would orphan the answers already stored in every existing board.
