# Human Input Log

`human_input_log.md` is the running record of what the human said and decided while the piece was written. Whichever role is running appends to it. The HumanInput role reads it last, and `methodology_and_human_contribution.md` is built from it, so an entry that is missing here is a contribution that will not be credited.

## When to append

Whenever the human gives input during a step: a topic, scope, audience, purpose, constraint, a correction, a preference, a reframe, a selection among options, a file to use as evidence, a named analogy, or feedback on a draft in chat. That includes post-publish reframes and revision requests.

Do not append when the human gave nothing in that step. Do not create or touch the file for a step with no human input.

The file starts with the heading `# Human input log`. Create it with that heading if it does not exist.

## Entry format

```
## [Step]

Step: Researcher | Outliner | Drafter | Reviewer | Fact-checker | Editor | Human-input | Brief | Revise (post-publish) ...
Human input: summary, or a direct quote when the exact words matter
Cognitive contribution type: Goal-setting | Ethical constraint | Reframing | Selection | Correction | Synthesis | Evaluative override | Other
```

Use a direct quote when the wording carries the judgement ("this feels wrong", "expand section X to compare with Y"). Otherwise a faithful one-line summary. Name file paths when the human pointed to a file.

## The eight types

| Type | Use it for |
|------|-----------|
| Goal-setting | Setting the topic, audience, purpose, scope or success criteria |
| Ethical constraint | Naming a limit: what must not be claimed, included or outsourced |
| Reframing | Changing how the problem or the question is posed; moving scope or criteria |
| Selection | Choosing among alternatives, or choosing which files, sources or framings count |
| Correction | Fixing a fact, a term, or an AI misreading |
| Synthesis | Joining separate things into a new whole; supplying a conceptual bridge |
| Evaluative override | Judging AI output unfit, or overruling a recommendation, and deciding otherwise |
| Other | Anything that fits none; say what it was |

When two types fit, take the dominant one and mention the other in the text. When none is obvious, log Other and let the HumanInput role place it.

## What the log does not hold

Roles log the type only. The cognitive domain and the monitoring tag are added later by the HumanInput role (`HumanAiCollaboration.md`), so that logging stays cheap while the work is under way. Entries are not edited after the fact, except to correct a mistake the human points out.
