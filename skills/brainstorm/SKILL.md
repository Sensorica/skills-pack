---
name: brainstorm
category: presentation
description: "Runs a brainstorm whose deliverable is a visual sketch board compiled from one markdown source: sticky notes the reader can add to (markdown, grouped by kind, in columns), comments pinned on any element, self-explaining decision cards with a copy-my-answers export of only what the reader changed, a closing comments box, compare cards, tallies, hand-drawn Mermaid diagrams in a zoom viewer, flowcharts editable as Excalidraw sketches, and an Excalidraw sketch wall with a pre-filled library; everything kept in the browser, themed by project and fully offline, plus the plain reference page from the same source. USE WHEN brainstorm, let's brainstorm, brainstorm board, sketch board, visual brainstorm, whiteboard, idea board, design board, make it visual, sketch it, explore options visually, decision board, rebuild the board, turn this design into a board."
argument-hint: "[Run | Build]"
---

> **Make this skill yours.** It was written for another person's setup and exported from their library. Before you rely on it, and whenever it does not fit, adapt it to this machine and its user: replace paths, tools, project names, themes and conventions that do not exist here with the ones that do, drop the steps your user does not need, and ask your user when a choice is theirs to make. Edit this skill in place; it is now your user's copy.

# Brainstorm

A brainstorm ends on a page the user can think on, not a document they read: the findings as stickies they can comment on and add to, the open questions as cards they click, the shapes of the system as diagrams they can zoom and redraw, and a wall to sketch on. The markdown stays the source of record; the board is compiled from it, so the two never drift.

## Workflow Routing

| Workflow | Trigger | File |
|----------|---------|------|
| **Run** | "brainstorm", "let's brainstorm X", "make a board for this", a design that needs the user's calls | `Workflows/Run.md` |
| **Build** | "rebuild the board", "compile", "plain version", a source already exists | `../niceboard/Workflows/Build.md` (the compiler lives in Niceboard) |

The source format (every `board-*` block, its fields, and what it renders) is `niceboard/Format.md`: the compiler and the format belong to the Niceboard skill, and Brainstorm is one of its users. Setup is Niceboard's: Bun on PATH, then `bun install` once in Niceboard's `Tools/` folder.

## Examples

**Example 1: a design brainstorm**
```
User: "Let's brainstorm how resources move between agents in the venture"
→ Run: gather what is already decided (docs, issues, open PRs), write .local/brainstorms/<slug>-brainstorm-<date>.md
→ stickies for findings, an erDiagram for the model, flowcharts for the flows, decision cards for the user's calls
→ Build: board + plain page, checked in the browser, link handed over
```

**Example 2: answers come back**
```
User: pastes the "copy my answers" markdown
→ Run: fold the picks into the source (decisions become facts, notes become stickies), rebuild
```

**Example 3: rebuild only**
```
User: "Rebuild the board without the sketch wall"
→ Build with --no-sketch
```

## Constraints that bind every board

- **Offline.** Fonts, diagrams and the Excalidraw bundle are inlined; the page loads nothing from the network.
- **Live when it can be.** A board is handed over served and watched (`niceboard/Workflows/Live.md`), so the user's Send reaches the session; the `file://` link is the fallback, and then answers come back by paste.
- **Themed by project.** Colours resolve from the repo the page lands in, through Niceboard's `resolveTheme()`. Pass `--theme` only for a theme the user asked for by name. Writing a theme: `niceboard/Workflows/Build.md` § Writing a theme; `niceboard/themes/sensorica.css` is a ready Sensorica theme.
- **Local unless the user publishes it.** Boards live in a repo's `.local/brainstorms/` and are never published unasked. To share one, build a reader-facing copy with `--public --no-sketch` (dropping Excalidraw takes a board from about 9 MB to about 1 MB), and scan it for local paths before it leaves the machine.
- **Diagrams are distinct figures.** Every Mermaid block is framed, numbered and captioned; give it a `%% caption:` line. They open in Niceboard's shared `render/DiagramViewer.ts`.
- **Cards answer themselves.** Every decision card states its context, each option's effect and the reason for the lean (`niceboard/Format.md` § Writing a decision card). A board meant for the user's own writing carries no lean at all (`Workflows/Run.md` § When the board is for the user's own writing).
- **Every source is linked.** The hero links the document the board is about, and a `## Links {wide}` zone near the top gathers every issue, PR, commit and file the board names.
- **The export is the user's, not the board's.** "copy my answers" carries only what the user changed or wrote, and a note on a card refines or overrides the pick (`Workflows/Run.md` § When answers come back).
