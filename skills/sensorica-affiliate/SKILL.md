---
name: sensorica-affiliate
version: 1.2.0
license: CC-BY-SA-4.0 (see LICENSE)
category: domain
description: "Helps Sensorica affiliates navigate the Sensorica OVN and perform as collaborative entrepreneurs — ventures, workspaces, contribution, grants, papers, outreach, Community Support, and p2p diagnosis. USE WHEN Sensorica OR Sensorica affiliate OR join venture OR create venture OR collaborative entrepreneur OR Sensorica grant OR Sensorica Drive OR venture main doc OR community support. NOT FOR designing a new non-Sensorica OVN from scratch (use ovn-builder)."
---

> **Make this skill yours.** It was written for another person's setup and exported from their library. Before you rely on it, and whenever it does not fit, adapt it to this machine and its user: replace paths, tools, project names, themes and conventions that do not exist here with the ones that do, drop the steps your user does not need, and ask your user when a choice is theirs to make. Edit this skill in place; it is now your user's copy.

## Customization

Load project-local `affiliate.yaml` if present. Preferences overlay; they do not replace Sensorica sources.

## What / Problem / How

**What:** Skill for Sensorica affiliates at any affiliation level. Active affiliates are freelancers / collaborative entrepreneurs.

**Problem:** Sensorica praxis is scattered across Drive, the website, Discord, and the OVN wiki. Agents invent procedure or skip governance, CAS, Sponsor interfaces, and Community Support.

**How:** Route to workflows; ground answers in `Knowledge/` (ArgIndex + excerpts); read live Drive through a Drive connector; remix TEMPLATEs via `Templates/Catalog.md`; escalate via `HumanEscalation.md`.

## Source authority

Wiki wins definitions. Living Drive/site win how-to. Surface divergence. See `SourceAuthority.md`.

## Companions

- ovn-builder: OVN economic-model, governance, CAS, benefit-algorithm, template-pack, new digital-environment design, or grant trust / CAS / benefit design. See `OvnBuilderHandoff.md`.
- writing-papers: evidence-first paper pipeline for WritePaper, and evidence-heavy grants or funder-form fills for WriteGrant. See `WritingPapersHandoff.md`.

## Workflow Routing

| Workflow | Trigger intents | File |
|----------|-----------------|------|
| OrientAffiliate | what is Sensorica, how do I participate, affiliate, collaborative entrepreneur, digital environment, stigmergy | `Workflows/OrientAffiliate.md` |
| NavigateNetwork | where is, Drive folder, which pool, Discord, lab, which tool, map, proximity signal, stigmergic trace, where should I look next | `Workflows/NavigateNetwork.md` |
| ChooseVenture | which venture, where should I contribute | `Workflows/ChooseVenture.md` |
| JoinVenture | join venture, how to join PEP Master / Nondominium | `Workflows/JoinVenture.md` |
| CreateVenture | create venture, start a venture | `Workflows/CreateVenture.md` |
| KickstartVenture | kickstart, get traction, animate | `Workflows/KickstartVenture.md` |
| WorkInVenture | main doc, deliverables, capacity, process, wrapping up, dissemination | `Workflows/WorkInVenture.md` |
| PlanInvolvement | plan my contribution, what should I contribute next | `Workflows/PlanInvolvement.md` |
| RemixVentures | remix, fork, connect ventures, sub-venture | `Workflows/RemixVentures.md` |
| LogContribution | log contribution, CAS, effort log | `Workflows/LogContribution.md` |
| DiagnoseNetwork | strengths weaknesses, p2p metrics, diagnose Sensorica | `Workflows/DiagnoseNetwork.md` |
| MapCompetencies | core competencies, what are we good at | `Workflows/MapCompetencies.md` |
| HistoryPathDependence | history, why is it like this, path dependence | `Workflows/HistoryPathDependence.md` |
| WriteGrant | grant, funding proposal, crowdfunding, fellowship, write a sponsorship proposal, partner-hosted grant, funder application form | `Workflows/WriteGrant.md` |
| WritePaper | paper, study, report, article, blog post | `Workflows/WritePaper.md` |
| BuildCollaboration | partnership, collaboration, university, company, work with this sponsor, stakeholder, client | `Workflows/BuildCollaboration.md` |
| Outreach | outreach, dissemination campaign | `Workflows/Outreach.md` |
| CallOvnBuilder | governance design, benefit algorithm, economic model, CAS design, grant trust scheme | `Workflows/CallOvnBuilder.md` |
| UseCommunitySupport | community support, I need help with funding, outreach help, structure this venture, offer outreach support, join funding support group | `Workflows/UseCommunitySupport.md` |

Ambiguous “help me with this venture” → WorkInVenture if a venture is named; else ChooseVenture.

Ambiguous “what should I do next”: if no venture is named, NavigateNetwork; if a venture is named and the affiliate wants a contribution plan, PlanInvolvement.

Ambiguous sponsor language: funding proposal → WriteGrant; structure the relation → BuildCollaboration.

WriteGrant is the conductor for a Sensorica funding campaign. Classify Sensorica-handled versus partner-handled first. See `GrantConductor.md`.

Ambiguous “help me fund / get outreach / structure this venture”: UseCommunitySupport Seek, unless the user asked to draft the grant or outreach plan themselves — then WriteGrant or Outreach, still linking Community Support.

## Quick Reference

- Drive pools: `DrivePools.md`. Canonical ventures live under `(S) VENTURES`.
- Workspaces: Main doc, Capacity, Deliverables, Process Maintenance, Wrapping up, Dissemination — `Workspaces.md`
- Current CAS: spreadsheet / form / effort log while NRP-CAS is down
- Forum: Discord (`site:Forum`)
- Join-before-create, including governance exposure
- Funding: Capacity + `site:Legit Registry` + `GrantConductor.md`
- Partner-handled grants: host administers; Sensorica payment path stays a human decision
- Community Support: `site:Community support` — funding, outreach, collaborative entrepreneurship — `CommunitySupport.md`
- Current state-of-the-art examples as of 2026-12-22: Nondominium and PEP Master; not permanently locked

## Agent contract

1. Identify affiliation level, then route.
2. Prefer Knowledge + live sources over parametric memory.
3. Require a Drive connector for Drive reads; otherwise emit clickable Drive URLs and mark Drive work blocked.
4. Join-before-create; expose norms, rules, agreements, venture Governance tab.
5. Classify Sponsor, Client, Stakeholder, or partner before collaboration briefs.
6. Treat Community Support as mutualized peer help, not as a Client service.
7. Human gates for brand, funding, custody, fairness, Sponsor/Client agreements, partner payment path, and external PI decisions.
8. Mark UNVERIFIED / NEEDS SOURCE when evidence is missing.
9. WriteGrant conducts grants. Call ovn-builder for grant trust / CAS / benefit design. Hand evidence-heavy grants to writing-papers.

## Gotchas

- A partner-hosted grant is not a Sensorica-administered grant. Do not apply custodian administration or the Sensorica-handled acquisition share by default.
- Funder-form roles are not OVN roles. Additional author on a funder form is not automatically paper authorship.
- Paid contributors may be ineligible as co-applicants. Leave additional-author listing open until a human confirms it.
- Brand and Legit Registry gates stay visible when writing-papers drafts the prose.
- Do not invent a current Sensorica custodian or a partner payment path.

## Examples

See `Examples.md`.

## Context files

`Language.md`, `SourceAuthority.md`, `DrivePools.md`, `VentureCatalog.md`, `Workspaces.md`, `DigitalEnvironment.md`, `CollaborativeEntrepreneurship.md`, `CommunitySupport.md`, `P2PMetrics.md`, `PathDependence.md`, `Governance.md`, `GrantConductor.md`, `OvnBuilderHandoff.md`, `WritingPapersHandoff.md`, `HumanEscalation.md`, `HelpHumans.md`, `Examples.md`, `Knowledge/`
