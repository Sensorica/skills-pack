---
name: code-explain
category: analysis
description: "Provide clear explanations of code, concepts, and system behavior with educational clarity. USE WHEN explain, explain code, how does this work, what does this do, teach, understand, concept explanation, framework explanation."
argument-hint: "[Code | Concept | Framework]"
---

> **Make this skill yours.** It was written for another person's setup and exported from their library. Before you rely on it, and whenever it does not fit, adapt it to this machine and its user: replace paths, tools, project names, themes and conventions that do not exist here with the ones that do, drop the steps your user does not need, and ask your user when a choice is theirs to make. Edit this skill in place; it is now your user's copy.


## Workflow notification

Output: `Running the **WorkflowName** workflow in the **CodeExplain** skill to ACTION...`

# CodeExplain Skill

Provide clear, educational explanations of code, concepts, and system behavior. Adapts explanation depth to audience level and supports progressive learning from basic to advanced.

## Workflow Routing

Every explanation is a CodeExplain niceboard, built and served through `Workflows/Board.md`, never a terminal-only answer.
The terminal gets one line: the served board's address.
The other workflows say how a page or a trace is written on that board for each kind of question.

| Trigger | Workflow | What it writes on the board |
|---------|----------|-------------|
| Every explanation: a file, a function, a codebase, a concept, a framework | `Workflows/Board.md` | The CodeExplain niceboard: C4 maps, DeepWiki pages, CodeMap traces and concepts at a sha; one file is one component with its page and one trace |
| Explain specific code, file, function | `Workflows/Code.md` | The page and the trace for that code: structure, control flow, behaviour, at the reader's level |
| Explain concept, pattern, principle | `Workflows/Concept.md` | A page on the concept as this code implements it, its `concepts:` declared, and a trace through one place it lives |
| Explain framework, library, tool | `Workflows/Framework.md` | Pages on how this repository uses the framework, checked against its documentation through Context7 |

## Examples

### Code Explanation
```
/CodeExplain src/auth/login.js
# Clear explanation of authentication login flow
```

### Concept Explanation
```
/CodeExplain "dependency injection"
# Educational explanation with progressive complexity
```

### Framework Explanation
```
/CodeExplain "React hooks" --level intermediate
# Framework-specific explanation using official documentation
```

## Code Evidence

Every claim about code rests on evidence, gathered only as far as the question needs: read the source first, then precise navigation (go to definition, find references), then history (`git log`, `git blame`, the PRs behind a change), and only then what a build actually produced. Reading the source beats reconstructing it from a binary.

An explanation cites what it rests on, `path:line` for what the source says, a symbol and its callers for how things connect. The Artifact rung is for what a build actually contains (a zome's generated exports and host imports, a shipped bundle), never for code that is in the repo.

## Boundaries

**Will:**
- Provide clear explanations adapted to audience level
- Use official documentation via Context7 for framework explanations
- Support progressive learning from basic to advanced

**Will Not:**
- Generate explanations without thorough code analysis
- Expose sensitive implementation details
- Override project documentation standards
