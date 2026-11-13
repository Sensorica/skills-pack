---
name: value-flows
category: domain
description: ValueFlows 1.0 ontology mapping and reference. Maps domain entities/concepts to VF classes and properties, explains ontology concepts, generates TypeScript/GraphQL/JSON-LD types from VF classes, and validates existing mappings against the VF 1.0 spec. USE WHEN valueflows, vf ontology, map to valueflows, vf class, vf property, economic event, economic resource, vf agent, vf commitment, vf process, vf mapping, ontology mapping, hREA, REA accounting, distributed economy, generate vf types, validate vf mapping.
argument-hint: "[MapEntity | ExplainConcept | GenerateTypes | ValidateMapping]"
---

> **Make this skill yours.** It was written for another person's setup and exported from their library. Before you rely on it, and whenever it does not fit, adapt it to this machine and its user: replace paths, tools, project names, themes and conventions that do not exist here with the ones that do, drop the steps your user does not need, and ask your user when a choice is theirs to make. Edit this skill in place; it is now your user's copy.


## Workflow notification

Output: `Running the **WorkflowName** workflow in the **ValueFlows** skill to ACTION...`

# ValueFlows Skill

Reference and mapping assistant for the ValueFlows 1.0 ontology — a vocabulary for distributed economic networks coordinating creation, distribution, and exchange of economic resources.

## Workflow Routing

| Workflow | Trigger | File |
|----------|---------|------|
| **MapEntity** | "map to valueflows", "what vf class is", "map this entity" | `Workflows/MapEntity.md` |
| **ExplainConcept** | "explain vf:", "what is vf class", "how does X work in valueflows" | `Workflows/ExplainConcept.md` |
| **GenerateTypes** | "generate vf types", "typescript for vf", "graphql schema for vf", "json-ld context" | `Workflows/GenerateTypes.md` |
| **ValidateMapping** | "validate mapping", "check vf mapping", "is this correct vf" | `Workflows/ValidateMapping.md` |

## Code Intelligence Integration

Valueflows work turns on what a zome or a schema actually implements, which regularly differs from what its spec document claims.

- `ghSearchCode` and `ghGetFileContent` against hREA: read the coordinator zome, never the README, before naming a function or a field.
- `lspGetSemantics(type:"references")` on an entry type before any schema change: every usage site, including the ones a grep spells differently.
- `ghSearchPullRequests`: why an ontology mapping was chosen. The rationale is in the review thread, not the merged code.
- Spell it Valueflows, one word, and confirm every class name against the source before writing it down.

**Contract:** your own reference docs holds the tool list, the `lspGetSemantics` types, the retired names and the gotchas. `lineHint` always comes from a prior search anchor, never a guess.

## Quick Reference

**Full ontology reference:** `Ontology.md` (load on demand)

**Namespace:** `vf:` = `https://w3id.org/valueflows/ont/vf#` · Version 1.0.0

**Layers at a glance:**
- **Core** — EconomicResource, EconomicEvent, Agent, Process, Action, Measure
- **Planning** — Intent, Commitment, Claim, Plan
- **Exchange** — Agreement, Proposal
- **Recipe** — Recipe, RecipeProcess, RecipeFlow

**The REA flow:** Intent → Commitment → EconomicEvent (planned → promised → observed)
