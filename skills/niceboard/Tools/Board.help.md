# Board.ts

```
bun Board.ts <source.md> [--out <page.html>] [--plain] [--theme <file.css>] [--icon <file>] [--template meeting|pr|requirements|architecture|codeexplain] [--public] [--no-diagrams] [--no-sketch] [--no-drawer] [--check]
```

| Flag | Meaning |
|---|---|
| `--out` | output path; default `<source>.board.html`, or `<source>.html` with `--plain`. The path decides the theme, and local links are written relative to it. |
| `--plain` | reference page through the renderer's `page()` instead of the board |
| `--theme` | CSS file with the `:root` tokens, overriding the project theme |
| `--icon` | image file (`.png`, `.svg`, `.ico`) inlined as the favicon of every page the build writes, overriding the project icon |
| `--public` | a board meant to leave the machine: no local link is resolved, nothing is rendered into `.files/`, and the theme is named by file name, never by absolute path |
| `--no-diagrams` | keep Mermaid as source (no `mmdc`) |
| `--no-sketch` | no Excalidraw: no sketch wall, no "edit as sketch" |
| `--no-drawer` | the live Claude drawer is off for this build: no tab, no drawer, no chat; Send, its receipt and the listener dot stay. The same as `drawer: off` in the source's frontmatter, which survives rebuilds |
| `--template meeting` | compile the source as a Meeting Niceboard (`Format.md` § The meeting template); the same as `template: meeting` in its frontmatter |
| `--template pr\|requirements\|architecture\|codeexplain` | the same for the PR, Requirements, Architecture and CodeExplain Niceboards (`Format.md` § The PR template, § The requirements template, § The architecture template, § The codeexplain template) |
| `--allow-long-stickies` | silence the warning for a sticky whose `body` plus `so` passes 500 characters (the build never fails on it) |
| `--check` | parse only; prints `{title, zones, sketch}`, or `{template, title, lang, sections, actions, words}` for a meeting |

Every page the build writes (board, plain page, each page in `.files/`) carries a favicon inlined as a data URI, resolved from the output path, first hit wins: `--icon`; a declared `.local/state/icon.{png,svg,ico}` in the output's folder or the nearest folder above it, past the git root, so a folder grouping several repositories declares one mark for all of them; the repository's own `favicon.{png,svg,ico}` under `static/`, `ui/static/`, `app/static/`, `web/static/`, `public/`, `src/lib/assets/` or its root; else none, and the head says `<!-- icon: none -->`. A raster is shrunk to 64 px when ImageMagick (`magick` or `convert`) is on PATH, and inlined as it is otherwise. Code: `projectIcon.ts`.

Markdown files the board links to that have no `.html` beside them are rendered into `<source>.files/` next to the output (`Format.md` § Links to local files).

Exit 0 on success with the output path on stdout. Exit 1 with `Board: board-<name> at line N: ...` on a malformed source. Exit 64 without a source.

Files beside it: `Board.css` (board layer over the project tokens), `BoardRuntime.js` (page script), `projectIcon.ts` (the favicon lookup), `SketchEntry.tsx` and `SketchFonts.ts` (the Excalidraw bundle entry), `Caveat.woff2` and `Kalam.woff2` (OFL hand fonts), `package.json` and `bun.lock` (pinned Excalidraw, mermaid-to-excalidraw, React; happy-dom as the dev dependency the runtime tests load the built page into). Tests: `bun test Board.test.ts`.

`meeting/` holds the meeting template: `parse.ts` (the journal reader, English and French), `Meeting.ts` (the page), `meeting.css` and `meeting.js` (its look and runtime). Tests: `bun test meeting/`.
