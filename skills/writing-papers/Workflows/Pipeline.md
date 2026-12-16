# Pipeline Workflow

Runs a piece from brief to a shared pair of deliverables (`publish.md` and `methodology_and_human_contribution.md`), one role at a time, stopping after each for the human to review. Read `../Reference/Rules.md` once before starting; every role obeys it.

**Invocation:** `/WritingPapers Pipeline [topic]`

---

## Step 1: Get the brief

A good brief is most of the work, so settle it before any role runs. `../Reference/InitialPrompt.md` is the form. Fill what the user already said and ask only for what is missing:

- topic, scope and purpose (what the reader should get)
- audience and tone
- materials: websites, reference-manager collections, local files, indexed wikis, with full paths, and whether to consult all of them or a sample
- length, and the minimum number of sources to retain
- known facts, preferred terminology, exclusions
- analogical bridges, named explicitly ("A resembles B"), so that AI expansion stays accountable to a human-originated leap

If the user wants to think first, brainstorm the brief with them in plain conversation, then write it into the form. Record the brief's content as the first entry in `human_input_log.md` (Step: Brief, type Goal-setting).

## Step 2: Create the post folder

Copy `../Templates/PostFolder/` to `posts/YYYY-MM-DD-topic/` (or the user's posts root). Create `sources/web/` and `sources/local/`. Never write into the template itself.

If the user supplied local analysis files, copy them into `sources/local/` now. Each one gets logged and numbered as a Source in Step 3.

## Step 3: Run the roles in order, stopping after each

| Role | Workflow | Checkpoint before moving on |
|------|----------|-----------------------------|
| Research | `Research.md` | The human reviews `research_log.md` and `human_input_log.md` |
| Outline | `Outline.md` | The human answers "Open Questions and Gaps" in chat. Do not draft until the gaps are filled |
| Draft | `Draft.md` | The human may correct facts or framing; log it and propagate it to `outline.md` or `research_log.md` |
| Review | `Review.md` | The human reads `review_notes.md` |
| FactCheck | `FactCheck.md` | The human may supply URLs for claims that lack sources; add them to `research_log.md` |
| Edit | `Edit.md` | The human reads `publish.md` and `edit_notes.md` |
| HumanInput | `HumanInput.md` | The human confirms the account of their own contribution |

Before each role, say which workflow is starting (`Running the **Research** workflow in the **WritingPapers** skill...`).

Keeping every role in one session is preferable: the later roles benefit from what the earlier ones learned. One session per role also works, and then each role is given only the files it reads (see the table in `../SKILL.md`).

When the human corrects something at a checkpoint, the correction goes into the file the next role reads, not only into the log (`../Reference/Rules.md`).

## Step 4: Hand over the pair

Give the user `publish.md` and `methodology_and_human_contribution.md` together, and say they are meant to travel together: the first is the article, the second shows the division of labour behind it.

Offer the optional follow-ups that fit the piece, and record any outcome in `review_notes.md` or `edit_notes.md`:

- a bias or AI-authorship check, when framing or authorship style has become a claim of the piece
- a live legal or disclosure check, when capital, entity or licence claims matter
- primary archives beyond secondary paraphrases, when the history carries weight

After publication the piece can be reopened: `Revise.md`.

## Will Not

- Run past a checkpoint without the human's go-ahead.
- Start Draft while the outline still has open gaps the human has not answered.
- Write into `Templates/PostFolder/`.
