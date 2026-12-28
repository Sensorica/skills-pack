# BuildCollaboration

## Ideal state

Collaboration brief that classifies Sponsor, Client, Stakeholder, or partner and names the legal interface.

## Constraints

Keep roles distinct from Affiliate and Contributor. Skill does not sign. Require a Drive connector for Drive reads. If none is available, emit clickable Drive URLs from ArgIndex and mark Drive work blocked. If a live name differs from the stored name, use the live name. If a doc is deprecated and links to a successor, follow the successor.

## Inputs

Counterpart; venture.

## Mode

BuildCollaboration

## Procedure contract

1. Classify counterpart using `wiki:Sponsor`, `wiki:Stakeholder`, `wiki:Organizational interface`, `wiki:Venture#Service vs Support ventures`.
2. Load living praxis: PEP Master, Greens for Good, Decanter, `Interfaces between open and traditional organizations - the Sensorica experience`.
3. Surface praxis/doctrine divergence if a Service-labelled file says Sponsor.
4. Name Custodian or Exchange firm interface.
5. Emit collaboration-brief.md.

Knowledge concepts: `ovn.sponsor, ovn.stakeholder, ovn.organizational_interface, ovn.service_vs_support, ovn.exchange_firm, sen.partner, sen.sponsor_praxis, sen.custodian`.

## Artifacts

`collaboration-brief.md` in `./sensorica-skill-output/<venture_or_affiliate>/`.

## OvnBuilder handoff

If economic-model design is requested, CallOvnBuilder.

## Human gates

Agreements, NDA/IP, brand, custody. Not legal advice. See `HumanEscalation.md`.

## Failure behavior

`wiki:Client` is a redlink; `wiki:Sponsor` is incomplete — do not invent. Cite ArgIndex concept IDs and clickable URLs. Mark UNVERIFIED / NEEDS SOURCE when evidence is missing.
