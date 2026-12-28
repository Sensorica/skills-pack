# WriteGrant

## Ideal state

A grant package that follows Sensorica funding praxis and the funder form: classified funding type, brand and registry gates, TEMPLATE stops, role map, open-decision list, and either a completed outline or a writing-papers handoff.

## Constraints

Funding is Capacity work. All funding initiatives MUST be logged at `site:Legit Registry`. Sponsorship proposals still use Capacity, Custodian, Legit Registry. Require a Drive connector for Drive reads. If none is available, emit clickable Drive URLs from ArgIndex and mark Drive work blocked. If a live name differs from the stored name, use the live name. If a doc is deprecated and links to a successor, follow the successor.

WriteGrant is the conductor. See `GrantConductor.md`. Do not skip classification because another pipeline is writing the prose.

## Inputs

Funding type; venture; funder; host; principal applicant.

## Mode

WriteGrant

## Procedure contract

1. Classify Sensorica-handled versus partner-handled collaboration, or crowdfunding / sponsorship. Read `(S) HELP Funding methodology`.
2. Check `site:Legit Registry` before drafting. Surface brand rules. If the campaign is not listed, keep that as an open human step. Do not invent a registry entry.
3. Follow `(S) TEMPLATE - Funding Proposal` or `(S) TEMPLATE - Crowdfunding methodology`. Use the TEMPLATE stops: shared understanding, clarifications, research, budget considerations, then writing.
4. Map roles: funder, host, principal applicant, co-applicant, additional author, Sensorica partner, custodian. Translate OVN roles into funder-form roles.
5. If counterpart is a Sponsor, classify with `wiki:Sponsor` and living praxis. Keep funder, host, and partner distinct from Sponsor.
6. If the grant designs trust objects, CAS, or benefit flow, CallOvnBuilder with intent `design_grant_packet`. Wait for the return packet before treating the OVN design as done.
7. If the grant needs evidence-first prose or a funder-form fill, hand off to writing-papers. See `WritingPapersHandoff.md`.
8. For a partner-handled grant, do not invent a Sensorica custodian transfer. Leave the payment path open for a Sensorica / host discussion.
9. Apply the 5 to 10 percent acquisition share only when the live methodology applies it to this funding type. Otherwise mark it as a human decision.
10. Keep one open-decision list. If an external principal applicant owns remaining choices, mark them `[OPEN FOR PI: ...]`.
11. Include registry listing step, not-legal-advice, and human gates.
12. If the affiliate needs peer help, point to `site:Community support for funding`. Community Support is not a Client service.
13. Emit grant-outline.md, and grant-form.md when a funder form is in scope.

Knowledge concepts: `sen.funding, sen.legit_registry, sen.crowdfunding, sen.brand, sen.custodian, ovn.sponsor, sen.community_support_funding, ovnbuilder.handoff, writingpapers.handoff`.

## Artifacts

`grant-outline.md` in `./sensorica-skill-output/<venture_or_affiliate>/`.
`grant-form.md` when a funder form is in scope.
`open-decisions.md` when any item remains for a human or external PI.

## OvnBuilder handoff

Call ovn-builder when the grant designs trust objects, contribution accounting, or benefit flow. Packet intent: `design_grant_packet`. After return, map the packet onto Sensorica praxis and the funder text.

## writing-papers handoff

If writing-papers is installed, hand off evidence-heavy grants and funder-form fills. If missing, complete the TEMPLATE outline and mark **NEEDS writing-papers**.

## Human gates

Brand, funding, custody, partner payment path, external PI decisions. Not legal advice. See `HumanEscalation.md`.

## Failure behavior

Old Legit URL is 404; use `site:Legit Registry`. Do not invent registry entries. Cite ArgIndex concept IDs and clickable URLs. Mark UNVERIFIED / NEEDS SOURCE when evidence is missing.
