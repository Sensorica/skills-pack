# NavigateNetwork

## Ideal state

Question mapped to navigation mode(s), wiki space, current Sensorica tool or trace, pool or hub, clickable URL, current vs deprecated note.

## Constraints

Require a Drive connector for Drive reads. If none is available, emit clickable Drive URLs from ArgIndex and mark Drive work blocked. If a live name differs from the stored name, use the live name. If a doc is deprecated and links to a successor, follow the successor.

## Inputs

Question; optional venture.

## Mode

Map, proximity signalling, stigmergy. Combine: map, then proximity, then stigmergic traces.

## Procedure contract

1. Choose mode(s) from `wiki:Digital environment#Navigation`.
2. Map wiki space to current Sensorica tool (DigitalEnvironment.md).
3. Route to Drive pool before searching all of Drive (DrivePools.md).
4. Surface current vs deprecated tools.
5. If the question is peer help for funding, outreach, or structuring a venture, route to `site:Community support`.
6. Emit navigation-brief.md.

Knowledge concepts: `sen.drive_pools, ovn.digital_environment, sen.digital_environment, ovn.navigation_modes, sen.discord, sen.lab, sen.nrp_deprecated, sen.community_support`.

## Artifacts

`navigation-brief.md` in `./sensorica-skill-output/<venture_or_affiliate>/`.

## OvnBuilder handoff

If the job is to design a new digital environment, CallOvnBuilder.

## Human gates

Custody if creating a Sensorica-named online account. See `HumanEscalation.md`.

## Failure behavior

If Drive blocked, still emit URLs. Cite ArgIndex concept IDs and clickable URLs. Mark UNVERIFIED / NEEDS SOURCE when evidence is missing.
