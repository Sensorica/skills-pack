---
template: requirements
---

# Requirements: sample

## Functional

```board-requirements
- id: R1
  statement: Every route declares its policy.
  falsifier: An undeclared route answers.
  source: sample
  kind: functional
  priority: must
  status: accepted
- id: R2
  statement: The guard runs first.
  falsifier: A handler runs before the guard.
  source: sample
  kind: functional
  priority: must
  status: accepted
- id: R3
  statement: Logs name the subject.
  falsifier: A refusal is logged without its subject.
  source: sample
  kind: functional
  priority: should
  status: accepted
- id: R4
  statement: A dropped idea.
  falsifier: none
  source: sample
  kind: functional
  priority: must
  status: proposed
```
