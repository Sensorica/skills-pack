---
name: put-it-down
category: utility
description: "Capture content from the conversation to a .local/ markdown file in the current directory, rendered beside it as a live niceboard by default (`--plain` keeps the old plain page). USE WHEN put it down, put-it-down, write that down, capture this, save this, note this, write this down, capture this as a page, put it down with html."

argument-hint: "[Capture] [--mine] [--md-only] [--plain]"
---

> **Make this skill yours.** It was written for another person's setup and exported from their library. Before you rely on it, and whenever it does not fit, adapt it to this machine and its user: replace paths, tools, project names, themes and conventions that do not exist here with the ones that do, drop the steps your user does not need, and ask your user when a choice is theirs to make. Edit this skill in place; it is now your user's copy.

# PutItDown Skill

Captures conversation content to `.local/{domain}/{slug}.md` in the current working directory, and compiles it to `.local/{domain}/{slug}.html` beside it as a niceboard. The domain folder is the existing `.local/` subfolder that fits the content; when none fits, ask the user which domain, never create an ad-hoc folder, and never write at the `.local/` root.

The slug follows this artefact naming: `<scope>-<topic>-<kind>-<YYYY-MM-DD>`, dated so a second pass at the same subject never overwrites the first.
The argument is **guidance** about what to capture, not literal text to write.

**Every capture produces both files by default**. The markdown is the record: greppable, diffable, the source the page is rendered from. The HTML is how it gets read, and it is a niceboard by default: pinned comments on any element, a Send button, a copy-my-answers export and the live drawer, so the user can answer on the page itself.
`--plain` keeps the old plain reading page (`RenderMarkdown.ts`); `--md-only` skips the rendering for a quick note; `--html` is still accepted and changes nothing.
The page is a private local file.

## Workflow Routing

All invocations use `Workflows/Capture.md`.

| Trigger | Workflow |
|---------|---------|
| Any invocation | `Workflows/Capture.md` |

## Examples

**Example 1: Save most valuable thing from this session**
```
User: "/put-it-down"
→ Scans conversation, extracts most substantive AI output from the session
→ Writes {cwd}/.local/{domain}/commit-auth-rules-implementation-2026-09-10.md
→ Compiles it through Niceboard's Board.ts (`--no-sketch --out <the .html>`) into the .html beside it
→ Serves the folder with Live.ts, arms the watch on the board, opens the live URL in a browser and looks at it before reporting
```

**Example 2: Extract topic from conversation**
```
User: "/put-it-down banathy-methodology"
→ Scans conversation, extracts content about Banathy methodology
→ Writes .local/{domain}/banathy-conversation-methodology-2026-09-10.md and .html
```

**Example 3: Capture user's own message**
```
User: "/put-it-down --mine my-question"
→ Extracts user's last substantive message from conversation
→ Writes .local/{domain}/{slug}-2026-09-10.md and .html
```

**Example 4: A plain page, because the user asked for one**
```
User: "/put-it-down --plain"
→ Same markdown, rendered through RenderMarkdown.ts into a plain reading page (no comments, no Send)
```

**Example 5: A quick note, no page**
```
User: "/put-it-down --md-only"
→ Writes .local/{domain}/{slug}-2026-09-10.md only, no rendering and no browser check
```

## There is no dashboard flag, and that is deliberate

A capture's content is typed: it is prose lifted out of a transcript. The session board's central rule (`/dashboard`, `niceboard/Workflows/Session.md`) is that no displayed fact is typed by hand, because every number carries a `data-*` and comes from a deriver that re-reads its source. A capture has no source to re-derive from, so a dashboard built from one would launder typed facts into something that only looks derived.

**When the work genuinely is state-shaped and its facts have sources on disk (an ISA, `git log`, a recorded suite measurement), the command is `/dashboard`, which reads those sources directly.** Routing that through a capture would insert a hand-typed copy in the middle and lose the derivation.

The general form is worth keeping: a flag that changes presentation is cheap, a flag that changes epistemic status is not. The HTML page only picks a layout for content that already is what it is.

## The minimal template is the default grammar, not a new compiler template

A capture is plain markdown with a `# Title` line, so it compiles through `Board.ts` as it stands.
No `board-*` block is needed: the prose becomes the board's zones (one per `##`), and the comments, Send, copy-my-answers and drawer come with the compiler.
Nothing was added to `Board.ts`; a new compiler template is only worth building when a capture is exactly a brainstorm, a meeting or a PR, and those have their own skills.

**Facts measured compiling a real capture copy with `Board.ts --no-sketch`:**

- A source with no `# Title` line is refused (`the source needs a # Title line before the first zone`).
  The capture template always writes one, so a hand-written source must too.
- Without `--out`, `Board.ts` writes `<slug>.board.html`, not `<slug>.html`.
  The capture passes `--out <slug>.html` so the page lands where every capture's page lands, and so a plain page of the same name is replaced and not left beside a second one.
- A manifest is written either way: `<slug>.manifest.json` with `--out`, `<slug>.board.manifest.json` without it.
  It is a build by-product, and `.local/` housekeeping owns it.
- `--no-sketch` matters only for a capture that holds a flowchart or a sketch segment.
  It leaves out the Excalidraw bundle (about 8 MB less), and flowcharts lose "edit as sketch" (`niceboard/Workflows/Build.md`).
  A prose capture compiles the same with or without it.

**A compiled capture is served and watched, like every board you create** (`niceboard/Workflows/Live.md`).
`Capture.md` step 7 has the commands, and the user gets the live `http://` URL, never `file://`.

## The stylesheet

The shared stylesheet is `Assets/page.css`, inlined into the page rather than linked, so a captured file survives being moved or sent on its own. It is for the hand-authored case only; the default path compiles from the markdown.

## The page wears the theme of the project it lands in

Since 2026-09-07 a captured page takes its colours from the repository it is written into, not from the skill. `niceboard/Tools/render/projectTheme.ts` resolves them from the `--out` path, for `Board.ts` and `RenderMarkdown.ts` alike: an explicit `--theme <file.css>` wins, then `<repo>/.local/state/theme.css` if it exists (a link into `niceboard/themes/`), then `niceboard/themes/<repo-name>.css`, then a derivation from what the project declares, then the skill's shared default. A repo that declares nothing renders exactly as it did before, to the byte inside the `<style>` block.

Two derivers, each written against a real project file rather than an invented fixture. A Skeleton `CustomThemeConfig` (`requests-and-offers/ui/src/happening_theme.ts`) yields the surface ramp as the page's ground and `primary-500` as the accent. A plain `:root` block of custom properties (`pai-data-ui/src/app.css`) is matched by name suffix, so a project prefix like `--athanor-` costs nothing.

**The derived file is written once and then belongs to the user.** It is written to `niceboard/themes/<repo-name>.css`, under git, and `<repo>/.local/state/theme.css` is a symlink to it (state, undated, never ages out). It is never regenerated once it exists: editing it is how you correct a mapping. Its header says which tokens came from the project, which fell back to the default, and which colours the deriver saw but could not name. That last line is the one that matters on a project like `pai-data-ui`, which declares `--athanor-gold`, `--athanor-ember` and `--athanor-arcane`: one of them is the accent, no keyword list can tell which, so the accent falls back and the three candidates are listed instead of one being guessed.

A `.local/` that git does not ignore is never written to, only read from. The theme carries colour and font, never layout: a captured page stays a single reading column whatever repo it lands in.
