# HumanInput Workflow

Runs last. Reads what the human contributed over the whole piece, tags each contribution, separates it from what the AI roles did, and writes `methodology_and_human_contribution.md`: an account that a reader who was not there can understand, to be shared next to `publish.md`.

**Invocation:** `/WritingPapers HumanInput`

**Reads:** `human_input_log.md` (the main input), `publish.md`, and for context `outline.md` (Audience and Purpose, Notes for Drafter), `review_notes.md`, `fact_check_report.md`, `edit_notes.md`, plus anything the human adds about their own process.
**Writes:** `methodology_and_human_contribution.md` (skeleton: `../Templates/PostFolder/methodology_and_human_contribution.md`).

The lens for tagging and for the division of labour is `../Reference/HumanAiCollaboration.md`. Read it before Step 2.

---

## Step 1: Read the log, and say if it is thin

Read `human_input_log.md` in full. If it is missing or empty, say so, still write the methodology and the division of roles, state that no human input was recorded, and recommend that each role append to the log whenever the human speaks. Never invent human contributions to fill the gap.

Then read the context files. Review, fact-check and edit notes often carry decisions the human made that never reached the log; use them to corroborate, and flag any contribution that appears only there.

## Step 2: Tag every entry

For each entry, in the log's order (including post-publish revision entries, which weigh as much as early ones; they are often the densest human work):

1. Contribution type: the tag already on the entry (Goal-setting, Ethical constraint, Reframing, Selection, Correction, Synthesis, Evaluative override, Other), or infer one from the summary and say it was inferred.
2. Cognitive domain or domains: one to three of the fourteen in `../Reference/HumanAiCollaboration.md`, using its crosswalk from type to domain. Leave the domain blank when none honestly fits, rather than forcing one.
3. Monitoring tag: Human framing, AI expansion, Human correction, Human synthesis, Human evaluative override, or Hybrid construction.
4. Optionally the cognitive process level (Remember or Understand, Apply, Analyse, Evaluate, Create) when it clarifies the entry.

Apply the same tag to the same kind of input every time. Do not invent categories; use Other with a short note.

## Step 3: Delineate human, AI and hybrid

Using the structural model in the reference:

- AI-dominant: research gathering, structuring from evidence, drafting prose, structural review, claim verification, language polish. Say which role did which and what file it produced.
- Human-dominant: topic, audience, purpose and constraints; reframing scope or criteria; selection among options; correction or override of AI output; naming analogical bridges; choosing local analysis files as evidence; ethical or stylistic boundaries; final approval.
- Hybrid: ideation, structured argument building, creative exploration and refinement cycles where human feedback met AI revision, including post-publish deepenings under human reframes.

Credit the AI precisely and the human precisely. Neither overclaims.

## Step 4: Check the monitoring signals

Against the session, note whether each signal appears: goals set, constraints or ethical concerns introduced, reframing of the task, selections among alternatives, edits to AI output, emotional or value-laden language, fact-checking and questioning of AI claims. A signal that never occurred is worth saying so; it tells the reader where the AI ran unsupervised.

## Step 5: Place the session, tentatively

The reference describes five stages of human-AI partnership (tool use, cognitive extension, reflective delegation, strategic integration, meta-cognitive partnership). From one session you can see at most signs of a stage. Write "this session shows signs of ..." with the entries that show it, and say that one session is thin evidence for a trajectory. Where an earlier methodology file for the same author exists, compare against it; otherwise make no claim about change over time.

## Step 6: Write the document

Five sections, in this order (the skeleton has the headings):

1. Writing methodology: the pipeline in order, one sentence per step on what the agent did and the file it produced; post-publish loops described separately (what was reopened, which sources were added, which sections changed); the final deliverable.
2. Human input log summary: per entry, Step, Human input (summary or quote), Cognitive contribution type, Cognitive domain(s), Monitoring tag.
3. Delineation: AI contribution by step, human contribution synthesised, hybrid zone.
4. Cognitive processes identified in the human: the domains and types that appeared, each with a short example from the log, and any pattern ("goals set early, selective corrections later"). A subsection, Co-evolution signals, holds Step 4 and Step 5.
5. Recommendations for transparency and co-evolution, concrete and drawn from this run. Include, where they apply: keep `publish.md` and this file together; keep logging post-publish reframes; log local analysis files at once and number them in the research log; name analogical bridges in the prompt; optional checks outside the pipeline (live legal or disclosure, primary archives, a bias or AI-authorship pass), with the outcome recorded in the review or edit notes.

Every statement about what the human contributed rests on a logged entry or a corroborating note. The framework organises the evidence; it is not evidence about this person.

Plain Markdown: no bold, no italics, a blank line between paragraphs and sections.

## Step 7: Pair and stop

Leave `publish.md` unchanged, apart from an optional one-line pointer to this file. Give the user both files and say they travel together. Ask the human to confirm that the account of their own contribution is right; their correction is itself a logged entry.

When refreshing after a post-publish revision, rewrite or extend the file so it matches the current log and the current `publish.md`. A first-close methodology that omits the later reframes is out of date.

## Will Not

- Invent a human contribution, or credit the human for what an AI role did.
- Treat the reference framework as proof of anything about the person.
- Change the body of `publish.md`.
- Revise the article's content; a post-publish content revision is Revise's job, not this role's.
