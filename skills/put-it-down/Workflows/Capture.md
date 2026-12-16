# Capture Workflow

Captures conversation content to `.local/{domain}/{slug}.md` in the current working directory, and compiles it to a niceboard beside it unless `--md-only` was passed.

## Steps

### 1. Parse Arguments

From the user's invocation, extract:
- `--mine` flag: present if user wants their own message captured
- `--md-only` flag: write the markdown and skip the rendering
- `--plain` flag: render the old plain reading page through `RenderMarkdown.ts` instead of a niceboard
- `--html` flag: accepted for old habits and ignored, since rendering is the default
- Topic/description: all remaining text after removing the flags

Both files are the default: the `.md` is the greppable, diffable record and the source of the page, the `.html` beside it is how the capture gets read. The page never replaces the markdown, and no capture ships HTML without its markdown.

**There is no `--dashboard` flag.** If one is asked for, say why and point at `/dashboard`: a capture's facts are typed out of a transcript with no source to re-derive from, so a dashboard built from one would only look derived. Work whose facts do have sources on disk goes to `/dashboard` directly.

### 2. Determine Content to Capture

**If `--mine` is present:**
Look at the conversation context and extract the user's last substantive message or question
(the content the user wrote before this `/put-it-down` invocation).

**If a topic/description was provided:**
Scan the conversation context and extract the most relevant AI response or analysis about
that topic. Use judgment to find the most complete, useful portion, not just the most
recent mention. Prefer full explanations over fragments.

**If no arguments:**
Scan the conversation context and extract the most substantive AI response or work
product from this session: the thing most worth saving. Prefer the most complete,
useful content (a full implementation summary, analysis, or plan) over short
acknowledgments or one-liners. Do NOT use `last-response.txt`; it may be stale
from a previous session.

### 3. Determine Filename

Derive the filename from the **content**, not from the user's argument text.

- Infer a short, descriptive slug from the captured content itself (3-5 words, lowercase, hyphenated)
- Slug must describe the **topic**, never the tool, and never start with `put-it-down`
- Always derive from content; timestamp fallback only if content is completely empty

Examples:
- User says "this work session" + content is about creating a skill → `skill-creation-workflow.md`
- User says "the analysis" + content is about Banathy methodology → `banathy-conversation-methodology.md`
- User says "earlier brainstorm" + content is about host-proof hosting → `host-proof-hosting-brainstorm.md`

### 4. Resolve the Domain Folder

An artefact is written to `.local/<domain>/<name>`, never `.local/<name>`. List the domain folders the repo already has and pick the one the file belongs to:

```bash
ls -d .local/*/
```

For example `.local/meetings/`; create it if the repo has none yet. **A meeting resume always goes in `.local/meetings/`**, which is where `Transcribe` sends its captures too. Otherwise, when none fits: ask the user which domain to use, and never create an ad-hoc folder or fall back to the `.local/` root. Everything below that says `.local/{domain}/{filename}` means that folder.

### 5. Sanitize Content

Two passes before writing, both non-negotiable.

**Em dashes.** Scan for em dash characters (—) and replace each with a context-appropriate alternative (colon, comma, or parentheses). Never write em dashes to the output file. This violates the global no-emdash rule.

**Hard line breaks.** The captured text comes out of a terminal-rendered conversation, so it arrives wrapped at whatever width the terminal used. Those wraps are rendering artifacts, not authored structure, and they must not survive into the file. Reflow every prose paragraph onto a single unbroken line: join lines that continue the same sentence, and keep a newline only where it carries meaning.

Meaningful newlines, the only ones that stay: blank lines between paragraphs, one per list item, headings, table rows, and everything inside fenced code blocks (never reflow code, ASCII diagrams, or YAML frontmatter).

Falsifier: after writing, no prose line in the file ends mid-sentence, and no line begins with a lowercase continuation of the line above it.

### 6. Write the File

Write `{cwd}/.local/{domain}/{filename}` with this structure:

```markdown
---
captured: {ISO timestamp}
source: conversation-context | mine
topic: "{topic description}"
---

# {Title Case of topic, or "Put It Down: YYYY-MM-DD HH:MM"}

{one-paragraph summary}

## Links

{every addressable thing the capture names: repos, commits, PRs, issues, releases, packages, specs, artifacts, sibling .local/ pages}

{captured content, linking each of those again where it is used}
```

**The Links section is not optional**. The conversation usually shows `#418` or a file name bare; the capture turns each into its URL, pins code references to a commit SHA, and resolves every URL with `curl -s -o /dev/null -L -w '%{http_code}'` before reporting. A dead link is replaced and flagged; a login-gated one (a claude.ai artifact) is kept verbatim; something with no address is named as unlinked. A capture with nothing addressable in it says so in one line instead of an empty section.

Use the `Write` tool to create the file. Content should be the full captured text,
cleaned of the agent's own output-format headers and status lines
but preserve substantive content, code blocks, and structure.

**A fact board always ends with its reply panel**.
A capture is a fact board when it gathers the facts for a message the user will write themselves: an issue, a comment, an email, a review reply.
Its last zone holds one `board-reply` block per message, each with its `to` naming the recipient and the channel (`niceboard/Format.md` § `board-reply`), so several messages get one tab each.
Never put a drafted text in it: the build refuses `text`, `seed` and `draft`, and the words are theirs (your own rules file).

### 7. Render (always, unless `--md-only` was passed)

**Compile from the `.md` you just wrote, do not re-author its content in HTML.**
The default is a niceboard:

```bash
bun ../../niceboard/Tools/Board.ts <the .md> --no-sketch --out <the .html>
```

**Both flags are load-bearing.**
`--out` is needed because `Board.ts` otherwise writes `<slug>.board.html`, and a plain `<slug>.html` beside it would then be left stale next to a second page.
`--no-sketch` matters only when the capture holds a flowchart or a sketch segment: it leaves out the Excalidraw bundle (about 8 MB less) and flowcharts lose "edit as sketch".
A prose capture compiles the same either way.
`Board.ts` refuses a source with no `# Title` line, which the template in step 6 always writes.
A capture needs no `board-*` block: the prose is the board, and comments, Send, copy-my-answers and the drawer come with the compiler.

**With `--plain`**, or when the page only records state that has a source on disk and nothing to answer, render the plain page instead:

```bash
bun ../../niceboard/Tools/render/RenderMarkdown.ts <the .md> --out <the .html>
```

Either way there is one source, so the page and the capture cannot drift, and mermaid fences come out as real diagrams.

**A niceboard is then served and watched in the turn it is built**.
`<folder>` is the page's own folder, and `<label>` names this session's watch.

```bash
bun ../../niceboard/Tools/Live.ts url <folder> <the .html>
```

When it prints the live address, a server already runs for the folder: reuse it.
When it answers "not running", start one in the background and read the port back with `url`:

```bash
bun ../../niceboard/Tools/Live.ts serve <folder>
```

Then keep a background watch on the tail bound to this page, restarting it whenever it ends while the session lasts:

```bash
bun ../../niceboard/Tools/Live.ts tail <folder> --board <the .html> --as "<label>"
```

**The page goes to the user as that live `http://` URL, never as `file://`**, so a Send from the page lands where it is heard.
A `--plain` page is a file and has nothing to serve or watch.

**The colours are the project's, resolved from the `--out` path, and nothing here needs passing.** The renderer finds the repository the page lands in, uses `<repo>/.local/state/theme.css` when it exists (a link into `niceboard/themes/`), then `niceboard/themes/<repo-name>.css`, derives one there from what the project declares when neither exists, and falls back to the skill's default for a repo that declares nothing. `--theme <file.css>` overrides all of it. The rule and its two derivers are in this skill's `SKILL.md`; if a page comes out wrong, the fix is to edit that repo's theme in `niceboard/themes/` (its `.local/state/theme.css` links there), never to hand-author the page. Hand-authoring the page instead means maintaining a second copy of the same content, which is the divergence the `Dashboard` skill exists to kill.

**Hand-author only when the page needs what markdown cannot say** (kickers, tags, cards, `.arch` band diagrams), and say so in the report, since a hand-authored page is not a niceboard. Then inline `Assets/page.css` from this skill into a single `<style>` block rather than re-authoring a stylesheet or linking one, since the file has to survive being moved or mailed on its own. The layout is a single reading column either way, because a rendered document is not a dashboard and there the sequence is the content.

**Then open the page in a real browser, on its live URL with `?ephemeral`, and look at it before reporting.** A page nobody looked at is not verified. Three gotchas, the first and last from the 2026-09-10 capture that made this the default:

- **A wide `flowchart LR` shrinks to fit the reading column.** Ten nodes left to right rendered 765×63 px, too flat to read. Past about five nodes, write `flowchart TD`. A node that is both a source and a destination drags itself below its successors; split it into two nodes.
- **A niceboard's default screenshot can come back blank.** A capture rendered from the DOM can return a uniform dark page for a board whose text reads fine. Take a pixel screenshot of the real window instead, open the page with `?ephemeral` so nothing you do is stored, and read the picture before reporting.
- **Screenshots start at the top of the document**, so anything below the fold is out of reach.
  Isolate the section under review by hiding its siblings with injected CSS and screenshot that.

**The page is a private local file.** Never publish a capture unasked, whatever the content looks like: captures routinely carry account names and local paths, and publishing distributes them.

The rendered text inherits section 5's sanitization: no em dashes there either.

### 8. Report

Output exactly one line. By default it names both files:

```
📝 Saved to .local/{domain}/{slug}.md and .local/{domain}/{slug}.html, live at http://127.0.0.1:{port}/{slug}.html
```

The `, live at` URL is the one `Live.ts url` printed; a `--plain` capture ends at the `.html` path.

With `--md-only`:

```
📝 Saved to .local/{domain}/{slug}.md
```

No other output. No summary. No elaboration.
