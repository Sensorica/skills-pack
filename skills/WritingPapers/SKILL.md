---
name: WritingPapers
version: 2.0.0
category: domain
description: "Write an article, blog post or technical paper through an evidence-first, multi-role pipeline (Research, Outline, Draft, Review, FactCheck, Edit, HumanInput), where every claim traces to a research log, every human intervention is logged, and the piece ships with a record of what the human did and what the AI did. USE WHEN write an article, write a blog post, write a paper, technical paper, research log, claims checklist, outline a post, draft from an outline, fact-check a draft, edit for publication, human input log, human contribution, methodology and human contribution, human vs AI contribution, post-publish revision, reopen a published post, evidence-traceable writing. NOT FOR code documentation, README or commit-message writing, session capture (use PutItDown), or designing an Open Value Network (use OvnBuilder)."
argument-hint: "[Pipeline | Research | Outline | Draft | Review | FactCheck | Edit | HumanInput | Revise]"
---

> **Make this skill yours.** It was written for another person's setup and exported from their library. Before you rely on it, and whenever it does not fit, adapt it to this machine and its user: replace paths, tools, project names, themes and conventions that do not exist here with the ones that do, drop the steps your user does not need, and ask your user when a choice is theirs to make. Edit this skill in place; it is now your user's copy.

## Workflow notification

Output: `Running the **WorkflowName** workflow in the **WritingPapers** skill to ACTION...`

# WritingPapers Skill

An evidence-first way to write an article, blog post or technical paper with AI. The work is split into roles that run in a fixed order on shared files, so that research, structure, drafting, review, fact-checking and editing are each done in a focused pass. The human sets the goals and constraints and can step in at any point. A last role turns the record of those interventions into a plain account of who contributed what, which ships next to the article.

Two promises hold the whole thing together:

- **Every substantive claim traces to `research_log.md`.** If a claim cannot be supported, it is marked `UNVERIFIED` and written tentatively, never smoothed over.
- **Every human intervention is logged** in `human_input_log.md`, so the record of the collaboration is built as the work happens, not reconstructed afterwards.

The method comes from Sensorica's Working with AI programme. The skill is generic: it names no network, no topic and no publication.

## The pipeline

| Step | Role | Reads | Writes |
|------|------|-------|--------|
| 1 | Research | the brief, web, local `sources/`, reference manager | `research_log.md` |
| 2 | Outline | `research_log.md` | `outline.md` |
| 3 | Draft | `outline.md`, `research_log.md` | `draft.md` |
| 4 | Review | `draft.md`, `outline.md`, `research_log.md` | refined `draft.md`, `review_notes.md` |
| 5 | FactCheck | `draft.md`, `research_log.md`, `outline.md` | `claims_checklist.md`, `fact_check_report.md` |
| 6 | Edit | everything above | `publish.md`, `edit_notes.md` |
| 7 | HumanInput | `human_input_log.md` and the notes of steps 4 to 6 | `methodology_and_human_contribution.md` |

`human_input_log.md` is written by whichever role is running when the human gives input. `publish.md` and `methodology_and_human_contribution.md` are shared as a pair.

## Workflow Routing

| Workflow | Trigger | File |
|----------|---------|------|
| **Pipeline** | "write a post on X", "run the writing pipeline", a brief with a topic, audience and purpose | `Workflows/Pipeline.md` |
| **Research** | "research this for the post", "fill the research log", "gather sources" | `Workflows/Research.md` |
| **Outline** | "outline the post", "structure this", an existing `research_log.md` | `Workflows/Outline.md` |
| **Draft** | "draft it", "write the first version", an existing `outline.md` | `Workflows/Draft.md` |
| **Review** | "review the draft", "check clarity and flow", "find the gaps" | `Workflows/Review.md` |
| **FactCheck** | "fact-check the draft", "verify the claims", "claims checklist" | `Workflows/FactCheck.md` |
| **Edit** | "edit for publication", "polish", "make publish.md" | `Workflows/Edit.md` |
| **HumanInput** | "write the methodology", "what did I contribute", "human vs AI contribution" | `Workflows/HumanInput.md` |
| **Revise** | "reopen the post", "add a section after publishing", "new reframe on a finished piece" | `Workflows/Revise.md` |

When unsure, a new piece goes to Pipeline; a piece with a `publish.md` already in its folder goes to Revise.

## Where the work lives

One folder per piece, `posts/YYYY-MM-DD-topic/`, containing:

```
sources/web/            saved pages, PDFs
sources/local/          memos and analysis files the human supplies
research_log.md         Research
outline.md              Outline
draft.md                Draft, refined by Review
claims_checklist.md     FactCheck
fact_check_report.md    FactCheck
review_notes.md         Review
publish.md              Edit
edit_notes.md           Edit
human_input_log.md      any role, when the human gives input
methodology_and_human_contribution.md   HumanInput
```

`Templates/PostFolder/` is the empty skeleton; copy it to start a piece. This is the one place the skill departs from the pack's `.notes/` convention: a post is a deliverable, not a work record, so it gets a folder of its own. The root (`posts/`) is the user's to change; ask once and keep it.

## Reference

| File | Holds |
|------|-------|
| `Reference/Rules.md` | The conventions every role obeys: evidence, `UNVERIFIED`, logging, plain Markdown, paired deliverables |
| `Reference/ResearchLogFormat.md` | The shape of `research_log.md`: SOURCES, RESEARCH SUMMARY, CLAIMS CHECKLIST |
| `Reference/HumanInputLog.md` | The log entry format and the eight contribution-type tags |
| `Reference/HumanAiCollaboration.md` | The framework for reading the log: 14 human-proper domains, the human, AI and hybrid division of labour, monitoring tags, co-evolution stages |
| `Reference/OutlineLayers.md` | The three structural layers (thematic, pragmatic, logical or emotional), impact hooks, and a merged example |
| `Reference/InitialPrompt.md` | The brief a user fills in to start a piece |
| `Reference/Setup.md` | Optional tools: Zotero, Google Drive, MediaWiki, a documentation index |

## Examples

**Example 1: a new piece**
```
User: "Write a blog post on the history of X for people new to the field"
→ Pipeline: ask for the brief (topic, audience, purpose, sources, length), copy Templates/PostFolder/
  to posts/2026-09-10-history-of-x/
→ Research, then stop: the human reviews research_log.md
→ Outline, then stop: the human answers "Open Questions and Gaps" in chat
→ Draft, Review, FactCheck, Edit, HumanInput, each stopping for review
→ hands over publish.md and methodology_and_human_contribution.md as a pair
```

**Example 2: a single role**
```
User: "Fact-check posts/2026-09-10-history-of-x/draft.md"
→ FactCheck: claims_checklist.md with a Verification status per claim, fact_check_report.md
→ draft.md is not touched
```

**Example 3: reopening a finished piece**
```
User: "Expand section 3 so it compares X with Y, and use sources/local/memo.md"
→ Revise: log the reframe, give the memo a numbered Source, map its claims, re-edit publish.md,
  refresh methodology_and_human_contribution.md
```

## Constraints that bind every role

- **One source of truth.** Prose uses only what `research_log.md` holds. A role that finds a gap writes it down; it does not fill it from memory.
- **The human's corrections propagate.** A correction goes into `research_log.md` or `outline.md` as well as the log, so the next role sees it.
- **Grounded where the subject allows.** When the topic is Open Value Networks, peer production or Sensorica, query the indexed wikis first and cite the URL they return; when it is a software library, index and search its documentation (`Reference/Setup.md`). Doctrine does not come from model memory.
- **Other research tools are raw input.** If a general research or paper-search skill is available, its report is not `research_log.md`. Transcribe its sources, quotes and facts into the log's format before anything downstream relies on them.
- **Plain Markdown in the piece.** No bold or italics in the post files; asterisks are hard to read in plain text.
- **Stop for review.** Each role ends by inviting the human to review its files. Running on without that stop needs the human's say-so.
- **Fresh context per piece.** Start a new session for a new piece so one piece's sources do not leak into the next.

## Related skills

- `OvnBuilder`: OVN and P2P doctrine for pieces on those subjects.
- `SensoricaAffiliate`: Sensorica operational praxis, including grants and papers written inside Sensorica.
- `ISA`: an essay is a valid ISA subject; use it when the piece needs testable done-criteria beyond a brief.
- `PutItDown`: capture a conversation into a page when the output is a note, not a piece.
