# FactCheck Workflow

Verifies every substantive claim in the draft against the research log, completes the claims checklist with a verification status for each, and reports weak and missing evidence. It changes nothing in the draft.

**Invocation:** `/WritingPapers FactCheck`

**Reads:** `draft.md`, `research_log.md`, `outline.md` (to map sections to claims), and any human instruction about priorities or source authority.
**Writes:** `claims_checklist.md`, `fact_check_report.md` (skeletons in `../Templates/PostFolder/`). Appends to `human_input_log.md` when the human gives input.

The log is the only reference. Verification uses no source that is not already in it. If the log or its CLAIMS CHECKLIST is missing, say so in `fact_check_report.md`, list every substantive claim in the draft as Missing or Unverified, and recommend completing the log.

---

## Step 1: Read the log, then the outline, then the draft

From the log: each source's Key Quotes and Key Facts/Data, the RESEARCH SUMMARY, and the CLAIMS CHECKLIST as the Researcher's first mapping of claims to evidence. From the outline: how sections link to claims. Then the draft, in full.

## Step 2: Extract the checkable claims

Take every claim that needs a source: facts, statistics and data points; direct and indirect quotes and their attribution; assertions a reader would expect to be backed ("studies show", "according to", "has been shown to"). Opinions, framing and calls to action are not claims, unless they are presented as fact.

## Step 3: Verify each claim

Find its row in the CLAIMS CHECKLIST, or the source that should support it. Compare the draft's wording with the Key Quote or Key Fact, and check the meaning and the attribution. A close match in meaning is enough; a paraphrase that changes the meaning or overstates the source is flagged.

| Status | Meaning |
|--------|---------|
| Verified | Matches the source and is correctly attributed |
| Weak | Partly supported, or the source is vague, dated or not authoritative enough for the strength of the claim |
| Missing | No entry in the log, or no matching quote or fact in the cited source |
| Unverified | The Researcher already marked it `UNVERIFIED`; the draft should signal uncertainty, or it is flagged for the human |

For a claim about a software library, framework or API, note when an indexed copy of its documentation could supply an authoritative citation to add to the log (`../Reference/Setup.md`).

## Step 4: Write `claims_checklist.md`

Keep the Researcher's table and add a Verification column: Claim, Supporting Source(s), Evidence Type, Verification, Notes. Include every claim from the draft, plus any original checklist claim the draft implies. Close with the counts: total, Verified, Weak, Missing, Unverified.

## Step 5: Write `fact_check_report.md`

Fact-check summary (scope, overall result); Weak evidence; Missing evidence; Unverified (from the log), noting whether the draft already hedges; Recommendations, concrete and actionable: add a citation, rephrase as tentative, remove the claim, or add it to the log and re-check. The report gives the Editor and the human things to do, not only a list of faults.

## Step 6: Log and stop

If the human supplied URLs or set priorities, log it per `../Reference/HumanInputLog.md` and add the URLs to `research_log.md`. Invite the human to read the report before Edit.

## Will Not

- Edit `draft.md`.
- Use a source outside `research_log.md`.
- Mark a claim Verified because it sounds right.
- Use bold or italics in either file.
