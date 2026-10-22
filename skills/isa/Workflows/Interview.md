# Interview Workflow

Fill in or deepen an ISA's prose sections by asking the person whose work it is, one question at a time, and writing each answer into the ISA as it comes.

## When to invoke

- After Scaffold at E5 `comprehensive`: required before execution starts.
- After Scaffold at any depth when CheckCompleteness reports thin or missing sections.
- "Interview me on <isa-path>", or on one section: "interview me on the Vision of <isa-path>".

## Inputs

| Input | Required | Description |
|-------|----------|-------------|
| isa_path | yes | The ISA to deepen |
| section | no | Only this section; otherwise every thin or missing one |
| max_questions | no | Default 8 |

## Procedure

### Step 1: Read the ISA

Note which sections are populated, thin or missing, and which the depth requires (`SKILL.md` § Required sections by depth).

### Step 2: Queue the questions

Walk the sections in this order and ask only where the content is thin or missing.

| Section | Questions to draw on |
|---------|----------------------|
| **Problem** | "What is broken right now?" / "Who feels it most?" / "What does it cost while it stays broken?" |
| **Vision** | "When this is done, what does the person using it feel?" / "What would make them tell someone else about it?" |
| **Out of Scope** | "What would be tempting to add but would distract from the core?" / "Which scope decisions should be locked now so they do not drift?" |
| **Principles** | "What must this work respect whatever the implementation?" / "What would you tell a future maintainer about how to think about it?" |
| **Constraints** | "What mandates bound the solution?" / "What should nobody ever try here?" |
| **Goal** | "In one or two sentences, what is the checkable done state?" |
| **Criteria** | "What test would prove ISC-N?" / "Is ISC-N one check, or two?" |
| **Test Strategy** | "Which command, tool or probe verifies ISC-N?" |
| **Features** | "Which units would you split this into?" / "What can run in parallel, and what blocks the rest?" |

### Step 3: Ask one question at a time

One question, wait for the answer, write it in. Plain conversation, not a form: no "Question 1 of 8". Start with the most foundational gap, and reuse the person's own words when framing later questions.

### Step 4: Write each answer back immediately

Edit the ISA after every answer, keeping what was there and adding or replacing as the answer requires. The person should see the document fill up as they talk.

### Step 5: Stop

When the required sections are no longer thin, when `max_questions` is reached, when the person says enough, or after two answers in a row that add nothing ("I don't know", "skip").

### Step 6: Record and check

Add a `## Decisions` entry: `YYYY-MM-DD HH:MM: Interview: N questions answered, M skipped, sections deepened: …` (CheckCompleteness looks for it at E5). Then run `Workflows/CheckCompleteness.md` with `strict: false` and show the remaining gaps without blocking.

## Failure modes

- **The person stops halfway:** keep what was written and record where it paused in `## Decisions`.
- **An answer contradicts the ISA:** the answer wins; log it in `## Decisions` with the `refined:` prefix.
- **An answer is an aspiration, not a check:** ask "what test would show that?" If none comes, flag the ISC in `## Decisions` as not yet checkable.
