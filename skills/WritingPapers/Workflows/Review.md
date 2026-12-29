# Review Workflow

Checks the draft for structure, clarity, gaps and logical flow, refines it, and records what was checked and changed. It does not verify claims (FactCheck) and it does not do the final polish (Edit).

**Invocation:** `/WritingPapers Review [section or focus]`

**Reads:** `draft.md`, `outline.md`, `research_log.md` (to know what the draft's claims may cover, not to check them), and any human focus instruction.
**Writes:** refined `draft.md`, `review_notes.md`. Appends to `human_input_log.md` when the human gives input.

If `outline.md` or `research_log.md` is missing, note it in `review_notes.md` and refine on clarity, gaps and flow alone.

---

## Step 1: Read

Read `outline.md` for Audience and Purpose, the Section Overview, each section's purpose and key points, Impact and Hooks, Notes for Drafter and Open Questions. Skim `research_log.md` for the summary and claims checklist. Then read `draft.md` in full.

## Step 2: Evaluate on five dimensions

1. Structure and alignment: titles and order match the outline; each section serves its purpose and covers its key points; the three layers are present where the outline asks; hooks and viral aspects appear where suggested.
2. Clarity: the argument is easy to follow; no vague, redundant or needlessly complex sentences; terminology is consistent and suits the audience; section openings and closings orient the reader.
3. Gaps: no missing or thin sections; no logical jumps lacking a bridge; the outline's open questions are signalled or deliberately omitted.
4. Logical flow: ideas build in a sensible order; transitions connect sections; the introduction sets up and the conclusion ties back to the purpose.
5. Style and tone: matches Notes for Drafter; length near target; emphasis where the outline puts it.

## Step 3: Decide per issue

Either revise the draft directly (rewrite for clarity, add a transition, reorder, expand an underdeveloped point that the outline and log support), or leave a note in `review_notes.md` only, when the gap needs new research or a human decision.

## Step 4: Write both files

Refined `draft.md`: same structure, exact outline section titles, citations and attributions preserved. When a sentence with a citation moves or is rephrased, its attribution moves with it.

`review_notes.md`, short and actionable (skeleton: `../Templates/PostFolder/review_notes.md`): Review summary, then Structure and alignment, Clarity, Gaps, Logical flow, Style and tone (each with a brief assessment and the changes made), then Remaining recommendations.

## Step 5: Log and stop

Log any human input (focus areas, clarity preferences) per `../Reference/HumanInputLog.md`. Invite the human to read `review_notes.md`.

## Will Not

- Add a claim, quote or fact that the draft or log does not already hold.
- Remove or alter a citation in a way that breaks traceability.
- Verify claims or polish prose beyond what clarity needs; those are the next two roles.
- Use bold or italics in the draft, or add meta commentary to it.
