# Edit Workflow

Takes the reviewed, fact-checked draft through final polish and style alignment into `publish.md`, without changing what the verified claims say. The evidence and the argument are settled by now; this role is language, consistency and format.

**Invocation:** `/WritingPapers Edit [blog | academic | other]`

**Reads:** `draft.md`, `outline.md`, `research_log.md` and `claims_checklist.md` (for scope, not re-checking), `review_notes.md`, `fact_check_report.md`, and the human's style and publication-context instructions.
**Writes:** `publish.md`, `edit_notes.md`. Appends to `human_input_log.md` when the human gives input.

---

## Step 1: Read for scope

Outline: audience, purpose, the three layers, impact and hooks, Notes for Drafter. Log and checklist: what claims exist and how strong each is. Then the draft in full, with the review notes and the fact-check report, so you know which structure and clarity issues were handled and which claims are Weak or Missing.

## Step 2: Edit in five passes

1. Structure and alignment, light touch: titles and order still match the outline; each section still meets its purpose; the three layers and the hooks still show where the outline emphasised them.
2. Language and clarity: tighten sentences, remove repetition, give paragraphs topic sentences and transitions, keep terminology consistent for the audience.
3. Style and tone: align with Notes for Drafter and the human's instructions; one voice across sections; no large expansion or cut without a reason tied to readability.
4. Grammar and mechanics: grammar, punctuation, spelling; plain words over jargon unless the audience expects the jargon; remove filler, cliches and trivial statements.
5. Evidence integrity, non-structural: for every sentence that carries a citation or refers to a checklist claim, check that the edit has not changed, overstated or understated what was verified.

## Step 3: Handle weak evidence only with the human's leave

If the fact-check report lists Weak or Missing claims, you may soften the wording ("preliminary evidence suggests") or recast an unsupported statement as speculation or opinion, but only where that fits the human's instructions. Record each such change in `edit_notes.md`. If you think new evidence is needed, say so there; do not add it.

## Step 4: Write both files

`publish.md`: same high-level structure as the draft (title, sections matching the outline, optional References), publication-ready, plain Markdown, no meta commentary.

`edit_notes.md` (skeleton in `../Templates/PostFolder/`): Edit summary (scope, overall effect); Major changes (structure, clarity, style and tone, grammar and mechanics); Interaction with fact-checking (how claim meanings and citations were preserved, where wording was softened); Remaining questions or suggestions.

## Step 5: Log and stop

Log any human input (style, tone, publication context) per `../Reference/HumanInputLog.md`. Remind the human that `publish.md` is shared with `methodology_and_human_contribution.md`, which HumanInput produces next.

When the human reopens a finished `publish.md`, the step is logged as Editor re-edit and the work follows `Revise.md`.

## Will Not

- Add a fact, statistic or source.
- Move a sentence away from its citation.
- Rewrite a Verified claim so its meaning shifts; if it must change, note it in `edit_notes.md` instead of changing the claim.
- Use bold or italics in the body unless the publication's style calls for them.
