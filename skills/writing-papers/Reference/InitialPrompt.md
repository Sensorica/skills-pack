# Initial Prompt

The brief that starts a piece. Fill the bracketed parts and give it to the agent at the start of a session. The more of sections 2 to 6 the user supplies, the fewer corrections the later roles will need. Leave a section blank when it does not apply.

To prepare it: brainstorm in plain conversation first, or ask the agent to propose answers and let the user correct them. Then write the result into this form.

---

## 1. What to do

We are going to write [a blog post / an article / a paper] with the WritingPapers pipeline.

Run the first role (Research) and work inside `posts/[YYYY-MM-DD-topic]/`. When it is done, stop and invite me to review the files before moving on.

## 2. Topic and purpose

- Topic: [short description]
- Scope: [what to cover, e.g. "short historical overview; evolution; key milestones and inflection points"]
- Purpose: [what the reader should get, e.g. "inform, build trust, encourage adopting the model"]

## 3. Audience and tone

- Audience: [who will read this; minimum background]
- Tone: [e.g. "informative, narrative, somewhat entertaining; show X, avoid Y"]

## 4. Materials

Give each location with its full path. Distinguish a group library from a personal library in a reference manager: they are different places, and a collection may sit in only one.

- Websites: [URLs and what each is for]
- Reference-manager group library "[Name]", collection "[Name]": [what it holds and how to use it]
- Reference-manager personal library (not a group), collection "[Name]", sub-collection "[Name]": [what it holds; must be consulted if listed]
- Local analysis or memos under `posts/.../sources/local/`: [paths. The agent must log each in `human_input_log.md` and give it a Source number in `research_log.md` before citing it]
- Indexed wikis or documentation libraries, if required: [names; the agent must ground in them, not in model memory]

Do not skip sub-collections; consult everything listed.

## 5. Scope and constraints

- Word count: [e.g. 2000 to 4000 words]
- Source coverage: [consult all documents in the listed materials / a representative sample]
- Retained sources: keep and document at least [X] sources in `research_log.md`. [Leave the number out unless you want a short list.]
- Evidence: every substantive claim traces to `research_log.md`; mark `UNVERIFIED` when evidence is missing.

## 6. Known facts and terminology

Whatever expertise you hold that the Researcher, Outliner and Drafter should respect. It goes into `research_log.md` and `outline.md`, so it propagates; do not rely on the human input log alone.

- Key historical facts or framing: ["X was proposed, Y was chosen instead, Z became the exchange firm"]
- Preferred terminology: ["use benefits, not value, in contribution accounting"; list handling, e.g. "abbreviate: A, B, C, etc."]
- Quote interpretations, if key quotes will appear: ["exact quote": your reading, so the Drafter uses it correctly]
- Exclusions: [what not to include or mention]
- Analogical bridges, named explicitly so that AI expansion stays accountable to your leap: ["Value Functions in project X resemble the value equation of Y"; "situate Z on the spectrum between poles P and Q"]

## 7. Checkpoints

- After Research: stop; the human reviews `research_log.md` and `human_input_log.md`.
- After Outline: stop; the human answers "Open Questions and Gaps" in chat before the Drafter runs.
- After Draft: the human may correct facts or framing; log it and propagate it to `outline.md` or `research_log.md`.
- During FactCheck: the human may supply URLs for claims that lack sources; add them to `research_log.md`.
- After each later role: stop for review.

## 8. Pipeline

Research, Outline, Draft, Review, FactCheck, Edit, HumanInput, each with the files listed in `../SKILL.md`, in a post folder created from `../Templates/PostFolder/`.

## 9. Close

Share `publish.md` with `methodology_and_human_contribution.md`. After a first close the piece can be reopened (`../Workflows/Revise.md`).
