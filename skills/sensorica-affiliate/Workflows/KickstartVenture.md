# KickstartVenture

## Ideal state

Kickstart plan: capacity, structure, core team, incentives, planning, stigmergy, documentation.

## Constraints

After CreateVenture human copies, or for an existing venture. Require a Drive connector for Drive reads. If none is available, emit clickable Drive URLs from ArgIndex and mark Drive work blocked. If a live name differs from the stored name, use the live name. If a doc is deprecated and links to a successor, follow the successor.

## Inputs

Venture; capacity notes.

## Mode

Kickstart

## Procedure contract

1. Read Capacity and main doc.
2. Plan outreach → onboarding → orientation → help.
3. If the venture needs peer help for funding, outreach, or collaborative entrepreneurship, point to Community Support (`CommunitySupport.md`).
4. Mix planning and stigmergy.
5. Emit kickstart-plan.md.

Knowledge concepts: `sen.capacity, sen.work_packages, sen.stigmergy, sen.ce, sen.community_support`.

## Artifacts

`kickstart-plan.md` in `./sensorica-skill-output/<venture_or_affiliate>/`.

## OvnBuilder handoff

None

## Human gates

Low unless funding/brand. See `HumanEscalation.md`.

## Failure behavior

UNVERIFIED if Capacity doc unread. Cite ArgIndex concept IDs and clickable URLs. Mark UNVERIFIED / NEEDS SOURCE when evidence is missing.
