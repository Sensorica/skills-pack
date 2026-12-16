# Revise Workflow

Reopens a piece that already has a `publish.md`. The first close is not always the end: high-value human work often arrives as reframes after publication, such as a new comparison pole, an attribution audit, or a local memo to bring in. This workflow keeps the evidence discipline and the collaboration record intact through that second round.

**Invocation:** `/WritingPapers Revise [what the human wants changed]`

**Reads:** the whole post folder, and the human's request.
**Writes:** updated `research_log.md`, `claims_checklist.md` where needed, a re-edited `publish.md`, `edit_notes.md`, a refreshed `methodology_and_human_contribution.md`, and new entries in `human_input_log.md`.

---

## Step 1: Log the request first

Append the request to `human_input_log.md` before touching anything, with Step set to a post-publish revision (or "Researcher revisit", "Editor re-edit") and the contribution type it really is: usually Reframing, Selection, Correction or Synthesis. The pipeline having finished is not a reason to skip the log.

## Step 2: Ground what the human brought

- A local analysis file (under `sources/local/` or pointed to): log it as Selection or Correction, add a numbered SOURCES entry to `research_log.md`, and map its claims in the CLAIMS CHECKLIST before any of it enters prose.
- An analogical bridge ("A resembles B"): treat it as a human-originated claim to ground and expand, not to replace. Record the mapping in the log with sources for each side, add a CLAIMS CHECKLIST row for the comparative claim, mark it `UNVERIFIED` if one side lacks evidence, and attribute it in prose as analysis grounded in the cited sources.
- New research the revision needs: run `Research.md` for the new part only, in the same log, with the same rules.

## Step 3: Re-edit under the same constraints

Revise `publish.md` (and the draft, outline or checklist it depends on) so that only claims backed by the log appear. Re-run the claims check on the changed sections (`FactCheck.md`, scoped to them) and keep `claims_checklist.md` current. Record what changed and why in `edit_notes.md`.

Prefer an explicit reframe ("expand section X to do Y") to a vague "make it better"; explicit reframes are the densest human contribution and must be logged.

## Step 4: Refresh the methodology

Run `HumanInput.md` in refresh mode so `methodology_and_human_contribution.md` matches the final text and the current log, with the post-publish loop described in section 1 and its entries tagged like any other.

## Step 5: Hand over the pair again

Give the user `publish.md` and the refreshed `methodology_and_human_contribution.md` together.

## Will Not

- Edit `publish.md` before the request is logged.
- Cite a new file or bridge that has no numbered Source.
- Leave a stale methodology file next to a revised article.
