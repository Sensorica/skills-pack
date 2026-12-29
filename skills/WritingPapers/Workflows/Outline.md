# Outline Workflow

Turns the research log into a structured, evidence-aware outline that the Drafter can write from section by section and the FactCheck role can map back to the claims checklist.

**Invocation:** `/WritingPapers Outline`

**Reads:** `research_log.md`, plus any instructions on audience, purpose or constraints.
**Writes:** `outline.md` (skeleton: `../Templates/PostFolder/outline.md`). Appends to `human_input_log.md` when the human gives input.

If `research_log.md` is missing or clearly insufficient, say so in one line at the top of `outline.md` and outline from what exists.

---

## Step 1: Read the log for shape

Read RESEARCH TOPIC, RESEARCH SUMMARY (primary sources, themes, gaps), CLAIMS CHECKLIST, and the pattern of what the strongest sources support. Settle three things for yourself: who the audience is, the main question or problem of the piece, and what the reader should know or be able to do afterwards.

## Step 2: Choose three to seven sections

Base them on the key themes, the clusters of related claims, and a natural flow (for example context, problem, evidence, implications, recommendations). Each gets a title, a one-sentence section purpose, three to seven key points, and, where possible, the claims and sources that support it.

## Step 3: Build the three structural layers

Construct three bullet lists for the whole piece and for each section:

- Thematic: what are we talking about here?
- Pragmatic: what do we want to achieve here (outcomes, calls to action, the reader's change)?
- Logical or emotional: what do we demonstrate or prove here, or what emotion are we passing?

Merge them into one point-form structure, three layers per line, separated by `/`:

```
[Thematic element] / [Pragmatic aim] / [Logical or emotional move]
```

Use the merged structure to adjust the sections until the three arcs stay aligned from introduction to conclusion. `../Reference/OutlineLayers.md` has a worked example.

## Step 4: Consider impact

- Stakeholder groups in the audience's ecosystem and how the piece can affect each (reputation, decisions, collaborations).
- Synergy hooks: points of interface that give both parties a reason to act together or to pass the piece on.
- Viral aspects: angles, stories or formulations that make sharing likelier.

## Step 5: Fix style and tone

State them so the Drafter does not guess: narrative or analytical, conceptual or practical, argumentative or descriptive; optimistic or cautious, urgent or reflective, formal or conversational. Add the length target, the sections that deserve the most space, and the brief's constraints.

## Step 6: Check against the log

- Every major or contestable statement traces to at least one row of the CLAIMS CHECKLIST.
- A claim in the research that the outline omits goes into the section where it fits best, or earns a new one.
- Gaps and `UNVERIFIED` claims become Open Questions and tentative points, never firm assertions.
- There is a short introduction, a body in cumulative order, and a conclusion that synthesises, with calls to action and emotional closure where the pragmatic and emotional layers ask for them.

## Step 7: Write, log, stop

Write `outline.md` in the skeleton's structure, plain Markdown with headers and bullets only. Log any human input (audience, purpose, structure preference, chat feedback) per `../Reference/HumanInputLog.md`.

The Drafter must not start until the human has read "Open Questions and Gaps" and answered them. Say so, and stop.

## Will Not

- Invent facts or claims. Evidence-backed material and speculation stay visibly separate.
- Use bold or italics.
- Emit warnings or meta commentary in the outline.
