# Capture Workflow

Captures conversation content to `.local/{domain}/{slug}.md` in the current working directory, and renders it as a private HTML page beside it unless `--md-only` was passed.

## Steps

### 1. Parse Arguments

From the user's invocation, extract:
- `--mine` flag: present if user wants their own message captured
- `--md-only` flag: write the markdown and skip the rendering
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

### 7. Render (always, unless `--md-only` was passed)

**Render from the `.md` you just wrote, do not re-author its content in HTML:**

```bash
bun ../../niceboard/Tools/render/RenderMarkdown.ts <the .md> --out <the .html>
```

One source, so the page and the capture cannot drift, and mermaid fences come out as real diagrams.

**The colours are the project's, resolved from the `--out` path, and nothing here needs passing.** The renderer finds the repository the page lands in, uses `<repo>/.local/state/theme.css` when it exists (a link into `niceboard/themes/`), then `niceboard/themes/<repo-name>.css`, derives one there from what the project declares when neither exists, and falls back to the skill's default for a repo that declares nothing. `--theme <file.css>` overrides all of it. The rule and its two derivers are in this skill's `SKILL.md`; if a page comes out wrong, the fix is to edit that repo's theme in `niceboard/themes/` (its `.local/state/theme.css` links there), never to hand-author the page. Hand-authoring the page instead means maintaining a second copy of the same content, which is the divergence the `Dashboard` skill exists to kill.

**Hand-author only when the page needs what markdown cannot say**: kickers, tags, cards, `.arch` band diagrams. Then inline `Assets/page.css` from this skill into a single `<style>` block rather than re-authoring a stylesheet or linking one, since the file has to survive being moved or mailed on its own. The layout is a single reading column either way, because a rendered document is not a dashboard and there the sequence is the content.

**Then open the page in a real browser and look at it before reporting.** A page nobody looked at is not verified. Two gotchas from the 2026-09-10 capture that made this the default:

- **A wide `flowchart LR` shrinks to fit the reading column.** Ten nodes left to right rendered 765×63 px, too flat to read. Past about five nodes, write `flowchart TD`. A node that is both a source and a destination drags itself below its successors; split it into two nodes.
- **Screenshots start at the top of the document**, so anything below the fold is out of reach. Serve `.local/` over a loopback `http.server`, then isolate the section under review by hiding its siblings with injected CSS and screenshot that.

**The page is a private local file.** Never publish a capture unasked, whatever the content looks like: captures routinely carry account names and local paths, and publishing distributes them.

The rendered text inherits section 5's sanitization: no em dashes there either.

### 8. Report

Output exactly one line. By default it names both files:

```
📝 Saved to .local/{domain}/{slug}.md and .local/{domain}/{slug}.html
```

With `--md-only`:

```
📝 Saved to .local/{domain}/{slug}.md
```

No other output. No summary. No elaboration.
