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

Route to the appropriate workflow based on the request.

| Trigger | Workflow | Description |
|---------|----------|-------------|
| Explain specific code, file, function | `Workflows/Code.md` | Code-level explanation with structure breakdown |
| Explain concept, pattern, principle | `Workflows/Concept.md` | Concept and pattern explanation |
| Explain framework, library, tool | `Workflows/Framework.md` | Framework-specific explanation with Context7 |
| Explain a codebase across more than one level of structure, map it, trace a behaviour through it | `Workflows/Board.md` | The CodeExplain niceboard: C4 maps, DeepWiki pages and CodeMap traces at a sha |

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
