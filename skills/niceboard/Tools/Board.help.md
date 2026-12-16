# Board.ts

```
bun Board.ts <source.md> [--out <page.html>] [--plain] [--theme <file.css>] [--icon <file>] [--template meeting|pr|requirements|architecture|codeexplain] [--public] [--no-diagrams] [--no-sketch] [--no-drawer] [--embed] [--no-gh] [--check]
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
| `--embed` | a board framed inside a design-system site, which brings its own comments and theme toggle: implies `--public --no-drawer --no-sketch --no-sync`, and every page it writes is a reading surface with no reader controls, comment pins, lifecycle bar, threads, answer boxes, "new" badges or theme switch; the host sets the theme through `data-theme` on the board's `<html>`, or `?theme=light\|dark` in its address (`Format.md` § Embedded in a design-system site) |
| `--no-gh` | ask no forge: links to pull requests, issues and milestones get no hover card (`Format.md` § Hover cards on PR, issue and milestone links); the issues and implementation templates also skip their own forge reads |
| `--template meeting` | compile the source as a Meeting Niceboard (`Format.md` § The meeting template); the same as `template: meeting` in its frontmatter |
| `--template pr\|requirements\|architecture\|codeexplain` | the same for the PR, Requirements, Architecture and CodeExplain Niceboards (`Format.md` § The PR template, § The requirements template, § The architecture template, § The codeexplain template) |
| `--allow-long-stickies` | silence the warning for a sticky whose `body` plus `so` passes 500 characters (the build never fails on it) |
| `--check` | parse only; prints `{title, zones, sketch}`, or `{template, title, lang, sections, actions, words}` for a meeting |

Every page the build writes (board, plain page, each page in `.files/`) carries a favicon inlined as a data URI, resolved from the output path, first hit wins: `--icon`; a declared `.local/state/icon.{png,svg,ico}` in the output's folder or the nearest folder above it, past the git root, so a folder grouping several repositories declares one mark for all of them; the repository's own `favicon.{png,svg,ico}` under `static/`, `ui/static/`, `app/static/`, `web/static/`, `public/`, `src/lib/assets/` or its root; else none, and the head says `<!-- icon: none -->`. A raster is shrunk to 64 px when ImageMagick (`magick` or `convert`) is on PATH, and inlined as it is otherwise. Code: `projectIcon.ts`.

Every board built through `Board.ts` or `Implementation.ts` carries the hover cards of the GitHub and GitLab pull requests, merge requests and issues, and the GitHub milestones, it links to, read once per repository with `gh api graphql` (a milestone with `gh api repos/<owner>/<repo>/milestones/<n>`) or `glab api`, cached in `$NICEBOARD_PREVIEW_CACHE` (default `~/.cache/niceboard/link-previews/`) and embedded in the page; a forge that cannot be reached warns and never fails the build (`Format.md` § Hover cards on PR, issue and milestone links). Code: `shared/linkpreview.ts`.

Markdown files the board links to that have no `.html` beside them are rendered into `<source>.files/` next to the output (`Format.md` § Links to local files).

A board build (the brainstorm and facts type `Board.ts` compiles itself; the other templates have their own compiler) also writes `<board>.board.json` beside the page (`x.html` and `x.board.html` both give `x.board.json`): the declarative twin of the page for targets that are not a browser, drawn from the same parsed tree, with no HTML or script in it and each block a typed node (`decision`, `reply`, `markdown`, or a `placeholder` that names its kind and the anchor of `board.html`). Written by the default and `--public` builds; `--plain` and `--embed` write none. The page itself is unchanged by it, byte for byte. Test: `bun test Board.json.test.ts`.

The contract is one Effect Schema value, `Tools/shared/board-json.ts`: the TypeScript types are `typeof BoardDoc.Type`, and the JSON Schema is `shared/board.schema.json`, printed by `bun shared/board-json.ts schema [file]` and never edited by hand (after changing the schema, regenerate it with `bun shared/board-json.ts schema shared/board.schema.json`). `decodeBoardDoc` refuses a document with an unknown block type or a missing field, and `boardDocRefusal` turns the refusal into one line. Test: `bun test Board.schema.test.ts`.

Exit 0 on success with the output path on stdout. Exit 1 with `Board: board-<name> at line N: ...` on a malformed source. Exit 64 without a source.

Files beside it: `Board.css` (board layer over the project tokens), `BoardRuntime.js` (page script), `projectIcon.ts` (the favicon lookup), `SketchEntry.tsx` and `SketchFonts.ts` (the Excalidraw bundle entry), `Caveat.woff2` and `Kalam.woff2` (OFL hand fonts), `package.json` and `bun.lock` (pinned Excalidraw, mermaid-to-excalidraw, React; happy-dom as the dev dependency the runtime tests load the built page into). Tests: `bun test Board.test.ts`.

Run `bun install --frozen-lockfile` in `Tools/` before any test in a fresh worktree, and in `claude/` as well, or `prototype/Prototype.ts` cannot import `yaml` and every test file that loads it fails before its first test.
When the Tools dependencies folder is empty, `bun test` can resolve an older happy-dom from a parent directory (20.9.0 was seen on 2026-11-20) instead of the pinned `^20.14.5`, and the DOM runtime tests fail on a selector parse error rather than on anything in the page: `architecture/architecture.test.ts` loses 69 tests that way.

`meeting/` holds the meeting template: `parse.ts` (the journal reader, English and French), `Meeting.ts` (the page), `meeting.css` and `meeting.js` (its look and runtime). Tests: `bun test meeting/`.
