# Draft Workflow

Expands the outline into one coherent first draft, section by section, using only the evidence in the research log, so the Review and FactCheck roles can work without redoing structure or evidence.

**Invocation:** `/WritingPapers Draft`

**Reads:** `outline.md` (including Notes for Drafter and Open Questions and Gaps), `research_log.md`, and any extra wording preferences from the human.
**Writes:** `draft.md`. Appends to `human_input_log.md` when the human gives input.

If `outline.md` or `research_log.md` is missing or incomplete, say so in one line at the top of `draft.md`, produce the best draft the material allows, and mark unsupported claims as such.

---

## Step 1: Read the outline in full

Note the title, Audience and Purpose, the Section Overview (each line encodes Thematic / Pragmatic / Logical-Emotional), each section's purpose, key points and evidence mapping, Impact and Hooks, and Notes for Drafter (style, tone, length, emphasis, constraints). Treat Open Questions and Gaps as tentative or flagged, never as firm assertions.

## Step 2: Read the log as the single source of truth

Exact quotes (Key Quotes), facts and statistics (Key Facts/Data), citation details (author or organisation, URL, date, Source number), and the CLAIMS CHECKLIST: which claims are supported and which are `UNVERIFIED`.

## Step 3: Write each section, in order

For every section of the Detailed Outline:

1. Take the section purpose and key points. Where a key point has three layers, write so the prose does all three: the thematic content, the pragmatic aim (what the reader should do or achieve), and the logical or emotional move.
2. Follow the evidence mapping to the claims and primary sources, and pull the exact quotes and facts from the log.
3. Write continuous prose, weaving quotes and data in with clear attribution ("According to Source 2 ...", "[Author, Year]"). Do not invent claims or evidence.
4. Work in the outline's synergy hooks and viral aspects where they belong, naturally and without adding content.
5. If a point rests on an `UNVERIFIED` claim or a gap, phrase it as such: "One open question is ...", "Evidence here is limited ...".

## Step 4: Pass over the whole draft

- Structure: section order and headings match the outline, so the FactCheck role can map draft to outline to checklist.
- Evidence: every claim supported by the log; quotes exact; facts attributed.
- Flow: style and tone applied consistently; length near target; transitions smooth; few bullet lists, only where they help.

The draft has a title from the outline, an optional short introduction, body sections titled as in the outline, a brief conclusion, and optionally a References section listing the sources used with URLs or short citations matching the log.

## Step 5: Log and stop

Log any human input (wording preferences, tone, chat feedback) per `../Reference/HumanInputLog.md`. Invite the human to review. Corrections they make now go into `outline.md` or `research_log.md` too, so the next role sees them.

## Will Not

- Write a claim, quote or number that `research_log.md` does not hold.
- Silently drop an `UNVERIFIED` flag.
- Use bold or italics in the draft body.
- Add warnings or commentary; the draft only.
