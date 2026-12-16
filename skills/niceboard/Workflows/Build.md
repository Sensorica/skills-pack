# Build

Compile a board source into its pages. Contract: `bun ../Tools/Board.ts --help`, detail in `Tools/Board.help.md`.

## Intent-to-flag mapping

| You say | Flag | Effect |
|---|---|---|
| (default), "build the board" | none | sketch board at `<source>.board.html`, unless `--out` |
| "plain version", "reference page", "printable" | `--plain` | the reference page: board blocks spelled as markdown, the renderer's reading column; its PR and issue links carry the same hover cards as the board (`--no-gh` leaves them out) |
| "put it at X" | `--out <path>` | output path; it also decides the project theme |
| "use this theme", a board to share as a source | `--theme <file.css>` | overrides the project theme: on request, or the client's professional theme for a shareable board (`SKILL.md` § Constraints) |
| "use this icon", a board for another project than the folder's | `--icon <file>` | overrides the project icon on every page of the build |
| "without the sketch wall", "lighter page" | `--no-sketch` | no Excalidraw bundle (about 8 MB less); flowcharts lose "edit as sketch" |
| "quick check", "does it parse" | `--check` | parse only, prints title, zone count, whether Excalidraw is needed |
| "for the design system", a board a design-system site frames | `--embed` | a reading surface for the host: implies `--public --no-drawer --no-sketch --no-sync`, drops every reader control, pin, lifecycle bar, thread, answer box and "new" badge, and takes its theme from the host (`Format.md` § Embedded in a design-system site); the fallback for a surface that has no native renderer yet, since a DevHub draws a board from its source rather than framing it (a file not included in this pack § Svelte and SvelteKit) |
| "fast build", in tests | `--no-diagrams` | Mermaid left as source, no headless browser |

## Execute

```bash
bun ../Tools/Board.ts .local/brainstorms/<slug>-brainstorm-<date>.md --out .local/brainstorms/<slug>-brainstorm-<date>.html
bun ../Tools/Board.ts .local/brainstorms/<slug>-brainstorm-<date>.md --plain --out .local/brainstorms/<slug>-brainstorm-<date>.plain.html
```

A first build installs the skill's pinned dependencies (`bun install --frozen-lockfile` in `Tools/`) and bundles Excalidraw into `~/.cache/niceboard/`, which takes about fifteen seconds; later builds reuse the bundle until the lockfile or the entry changes.

## The favicon

Every page a build writes carries the project's mark as an inlined favicon, resolved from the output path by `Tools/projectIcon.ts`: `--icon`, else the nearest `.local/state/icon.{png,svg,ico}` at or above the output's folder, else the repository's own `favicon.*`, else none. The full order is in `Tools/Board.help.md`. To give a project its mark, put (or link) the image at `<repo>/.local/state/icon.png`; to give a whole client folder of repositories one mark, put it at `<folder>/.local/state/icon.png`, which wins over each repository's own favicon. Never add the link to a built page by hand: the next build would drop it, and the compiler already writes it.

## Writing a theme

A board takes its colours from `<repo>/.local/state/theme.css` when that file exists. Without it, the compiler derives a palette from the project's own stylesheet or design tokens, when it has them, writes it to `themes/<repo-name>.css` beside this skill and links `.local/state/theme.css` to it; failing that, the built-in default applies. Once a theme file exists it is never regenerated, so edit it freely to restyle every board of that project. A worktree wears its main checkout's theme. `--theme <file.css>` overrides all of this for one build.

A theme file is CSS with the `:root` tokens the rendered pages read (`--bg`, `--panel`, `--ink`, `--dim`, `--line`, `--accent`, `--ok`, `--warn`, `--bad`, `--mono`) plus the board's own (`--k-<kind>` for each sticky kind, `--hand`, `--title`, `--paper-ink`).

- **It loads before `Board.css`**, so a rule that must win is prefixed with `html` (`html .sticky{...}`), and `:root` tokens are set on `html:root`.
- **`--k-<kind>` paints both the stickies and the legend swatches.** A theme that neutralises the sticky colours (one card colour, kind shown by a rule) also blanks the legend, which then shows identical squares. Give the swatches the rule's colour: `html .legend i.k-risk{background:#e08078}`, one per kind.
- **Dark first, light on request**: the dark palette sits on `html:root`, the light one under `@media (prefers-color-scheme:light)`.
- **Diagrams are not themed by it.** Every Mermaid block is built twice, with mmdc's `default` and `dark` themes, and the page's background picks which one shows; the theme's colours never reach the SVG. A block that needs other colours or fonts sets them in its own config (`Format.md` § Mermaid).
- **`.local/state/theme.css` is found only inside a git repository.** `resolveTheme()` walks up to the first `.git`, so a theme in a folder that is not a repository applies only through `--theme`.

