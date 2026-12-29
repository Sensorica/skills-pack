# RemixVentures

## Ideal state

Remix map: parent/child, shared resources, fork vs remix vs join, transfers.

## Constraints

Prefer join/remix over competing create. Require a Drive connector for Drive reads. If none is available, emit clickable Drive URLs from ArgIndex and mark Drive work blocked. If a live name differs from the stored name, use the live name. If a doc is deprecated and links to a successor, follow the successor.

## Inputs

Venture names.

## Mode

Remix

## Procedure contract

1. Load catalog parent/fork relations.
2. Cite `wiki:Transfers between ventures`.
3. Emit remix-map.md.

Knowledge concepts: `sen.venture, ovn.transfers`.

## Artifacts

`remix-map.md` in `./sensorica-skill-output/<venture_or_affiliate>/`.

## OvnBuilder handoff

None

## Human gates

Resource transfer fairness. See `HumanEscalation.md`.

## Failure behavior

UNVERIFIED if relation unknown. Cite ArgIndex concept IDs and clickable URLs. Mark UNVERIFIED / NEEDS SOURCE when evidence is missing.
