---
template: requirements
---

# Requirements: a *sample* pack

Hero prose with a [link](https://example.com).

## The pattern

Every binding gives these.

```board-requirements
- id: P1
  statement: "Every entry point declares who may call it"
  falsifier: "An entry point with no declaration is refused at build"
  source: "ASVS V8.1.1"
  priority: must
  kind: non-functional
  quality: security
  why: "It turns a missing check into a visible refusal"
  code: ["ui/src/routes/api/+server.ts:12"]
  checks: ["policy.test.ts: undeclared route refused"]
- id: P2
  statement: "Only the author changes an object"
  falsifier: "A second agent's update is refused"
  source: "ASVS V8.2.2"
  priority: should
  kind: functional
  status: accepted
```

## Measured

```board-tally
- n: 48
  label: route files
  pct: 100
```

```board-requirements
- id: P3
  statement: "Field-level update rules"
  falsifier: "A protected field update is refused"
  source: "ASVS V8.2.3"
  priority: could
  kind: functional
```

## Open questions

```board-questions
- id: Q1
  q: "Where does the manifest live?"
  context: "Two places are possible."
  options: ["in the app", "in the pack"]
  lean: 0
  why: "the app owns its rules"
```
