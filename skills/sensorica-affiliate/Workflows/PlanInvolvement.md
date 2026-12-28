# PlanInvolvement

## Ideal state

Affiliate plan aligned to existing venture planning and work packages.

## Constraints

Read existing planning before proposing new plans. Require a Drive connector for Drive reads. If none is available, emit clickable Drive URLs from ArgIndex and mark Drive work blocked. If a live name differs from the stored name, use the live name. If a doc is deprecated and links to a successor, follow the successor.

## Inputs

Venture; affiliate skills; time box.

## Mode

Plan

## Procedure contract

1. Read existing planning (main doc, drawings, CAS).
2. List open traces.
3. Propose contributions and logging path.
4. If the affiliate wants to offer funding, outreach, or CE help, route Offer through UseCommunitySupport.
5. Emit involvement-plan.md.

Knowledge concepts: `sen.work_packages, sen.cas_current, ovn.planning, sen.community_support`.

## Artifacts

`involvement-plan.md` in `./sensorica-skill-output/<venture_or_affiliate>/`.

## OvnBuilder handoff

None

## Human gates

Low See `HumanEscalation.md`.

## Failure behavior

Do not invent venture plan. Cite ArgIndex concept IDs and clickable URLs. Mark UNVERIFIED / NEEDS SOURCE when evidence is missing.
