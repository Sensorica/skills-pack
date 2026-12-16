# Rules

The conventions every role obeys. They exist so that a reader of the finished piece, and a later role working on it, can trust what is written and see who contributed what.

## Evidence

- **Traceability.** Every substantive claim traces to `research_log.md` (SOURCES and CLAIMS CHECKLIST). Do not invent facts, quotes or claims.
- **Single source of truth.** The Drafter, Reviewer and Editor use only evidence the log holds. Anything not documented there is not added.
- **Attribution.** Every quote or fact in the draft carries its attribution ("According to Source 2 ...", "[Author, Title]"). Quotes are exact.
- **UNVERIFIED.** When a claim cannot be supported, mark it `UNVERIFIED` in the claims checklist, and in the draft write it tentatively ("One open question is ...", "Evidence here is limited ..."). A gap is never smoothed over.
- **Section alignment.** Draft section titles match the outline's, so the FactCheck role can map draft sections to the claims checklist.
- **Correction propagation.** When the human corrects a fact or completes a gap, the active role also updates `research_log.md` or `outline.md`. A correction left only in `human_input_log.md` does not reach the next role.

## Human input

- **Logging.** When the human gives input during a step (topic, feedback, constraints, reframes), append an entry to `human_input_log.md` in the format of `HumanInputLog.md`. This includes post-publish reframes and revision requests, not only the first pass. If the human gave no input in a step, leave the file alone.
- **Local analysis files.** When the human supplies or points to a file under `sources/` (or similar) as evidence or lens, log it at once (usually Selection or Correction), add it as a numbered SOURCES entry in `research_log.md`, and map its claims in the CLAIMS CHECKLIST before treating them as publishable.
- **Analogical bridges.** When the human names a parallel ("A resembles B"), treat it as a human-originated claim to ground and expand, not invent. Document the mapping in the log and attribute it in prose as analysis grounded in cited sources on each side.
- **Tagging.** Entries are tagged with the eight contribution types when logged. The HumanInput role adds domain and monitoring tags later, using `HumanAiCollaboration.md`. Roles do not tag for domain while they work.

## Deliverables

- **Paired.** `publish.md` and `methodology_and_human_contribution.md` are shared together. The article is not fully transparent without the methodology file once the HumanInput role has run, or after it has been refreshed following revisions.
- **Post-publish revisions.** When the human reopens a finished piece: log the reframe, update the log and claims as needed, re-edit `publish.md`, and refresh the methodology file so the collaboration record matches the final text.

## Structure and format

- **Folder.** Work within `posts/YYYY-MM-DD-topic/` (root changeable). The key files are `research_log.md`, `outline.md`, `draft.md`, `claims_checklist.md`, `fact_check_report.md`, `review_notes.md`, `edit_notes.md`, `publish.md`, `human_input_log.md`, `methodology_and_human_contribution.md`.
- **Formatting.** Plain Markdown: headers, paragraphs, simple lists. No bold or italics in the piece's files; asterisks are hard to read in plain text. A blank line between paragraphs, after headings, and between list items where that helps.
- **No commentary in deliverables.** Warnings and notes go in the notes files (`review_notes.md`, `edit_notes.md`, `fact_check_report.md`), not in the draft or `publish.md`.

## Precedence

These rules and the workflows win over the output format of any other skill that auto-triggers during a piece. Such a skill's report is raw input to be transcribed into the pipeline's files with traceability kept, never a deliverable.
