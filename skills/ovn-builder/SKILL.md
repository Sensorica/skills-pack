---
name: ovn-builder
version: 1.4.0
license: CC-BY-SA-4.0 (see LICENSE)
category: domain
description: "Helps design, stand up, operate, and diagnose Open Value Networks from the OVN form — governance, ventures, contribution accounting, benefit algorithms, digital environment features, collaborative entrepreneurship, capacity development and outreach — infrastructure-agnostic. USE WHEN OVN OR open value network OR Sensorica-like network OR collaborative entrepreneurship OR venture custodian OR contribution accounting OR benefit redistribution OR nondominium OR NRP-CAS OR diagnose P2P-ness OR fourth sector OR outreach OR find contributors OR capacity development. NOT FOR Sensorica affiliate operations (use sensorica-affiliate) OR logging hours (use ovn) OR generic startup incorporation without OVN intent."
---

> **Make this skill yours.** It was written for another person's setup and exported from their library. Before you rely on it, and whenever it does not fit, adapt it to this machine and its user: replace paths, tools, project names, themes and conventions that do not exist here with the ones that do, drop the steps your user does not need, and ask your user when a choice is theirs to make. Edit this skill in place; it is now your user's copy.

## Customization

If present, load project-local `network.yaml` / preferences. These override defaults. If absent, use `network.example.yaml` patterns and ask for network name / jurisdiction when needed.

## What / Problem / How

**What:** Portable skill for the OVN organizational and economic **form**: design, stand-up, operation patterns, and diagnosis of any Open Value Network.

**Problem:** OVN doctrine and Sensorica praxis are scattered across wiki, Drive TEMPLATEs, `(S)` foundational docs, and living ventures; AI agents invent doctrine, collapse Sensorica identity into every network, or skip human judgment where complexity requires experience.

**How:** Route to workflows; ground answers in `Knowledge/` (ArgIndex + excerpts); remix Drive TEMPLATEs via `Templates/Catalog.md`; read `(S)` praxis via `Praxis/Catalog.md`; escalate to humans via `HumanEscalation.md` + `HelpHumans.md` when stakes require lived network experience. If the agent operates inside Sensorica, call sensorica-affiliate for operational work. If the agent operates outside Sensorica, show Sensorica praxis as a reference and ask the user to abstract and transpose.

## Source authority

Prefer Knowledge pack citations over parametric memory. Order: OVN wiki → living praxis (TEMPLATE / `(S)` / mature ventures) → sensorica.co → complementary blogs/p2p wiki → archived. See `SourceAuthority.md`.

Sensorica is a **historical precursor**, a **reference implementation**, and a **living help destination**. It is not the required brand of the user’s network.

## Companions

- sensorica-affiliate: operational Sensorica network skill. Call it when the agent operates inside Sensorica. See `SensoricaAffiliateHandoff.md`.
- Outside Sensorica: `SensoricaReference.md`.

## Environment gate (every substantive turn)

1. Detect whether the agent is operating inside Sensorica (`SensoricaAffiliateHandoff.md`).
2. Inside Sensorica + operational job → `CallSensoricaAffiliate`.
3. Inside Sensorica + OVN-form design job → stay in the matching ovn-builder workflow; accept a sensorica-affiliate packet when present; return for Sensorica mapping. A grant trust / CAS / benefit design uses `DesignGrantPacket`.
4. Outside Sensorica → stay in ovn-builder; use `SensoricaReference.md`.

## Workflow Routing

| Workflow | Trigger intents | File |
|----------|-----------------|------|
| Orient | what is an OVN, explain OVN, Sensorica history, fourth sector, 4th sector, private/public/solidarity sectors | `Workflows/Orient.md` |
| AssessReadiness | ready to start, critical path, gap analysis | `Workflows/AssessReadiness.md` |
| BootstrapNetwork | stand up OVN, bootstrap network | `Workflows/BootstrapNetwork.md` |
| DesignGovernance | governance canvas, network vs venture rules | `Workflows/DesignGovernance.md` |
| DesignDigitalEnvironment | which tools, digital environment, stigmergy | `Workflows/DesignDigitalEnvironment.md` |
| CreateVenture | create venture, new open enterprise | `Workflows/CreateVenture.md` |
| KickstartVenture | kickstart, first sprint, stigmergy vs plan | `Workflows/KickstartVenture.md` |
| DevelopCapacity | outreach, find contributors, capacity, skills gap | `Workflows/DevelopCapacity.md` |
| DesignContributionAccounting | contribution log, CAS design | `Workflows/DesignContributionAccounting.md` |
| DesignBenefitRedistribution | revenue share, benefit algorithm | `Workflows/DesignBenefitRedistribution.md` |
| SetupCustodianAndExchange | custodian, exchange firm, nondominium custody | `Workflows/SetupCustodianAndExchange.md` |
| GenerateTemplatePack | agreements, templates, brand rules, remix TEMPLATEs | `Workflows/GenerateTemplatePack.md` |
| DiagnoseOvnness | P2P-ness, evaluate OVN, audit network | `Workflows/DiagnoseOvnness.md` |
| CollaborativeEntrepreneurship | enterprise stack, business model patterns | `Workflows/CollaborativeEntrepreneurship.md` |
| DesignGrantPacket | grant trust scheme, grant CAS, grant benefit flow, grant design packet | `Workflows/DesignGrantPacket.md` |
| CallSensoricaAffiliate | Sensorica affiliate operations, Sensorica Drive, Sensorica venture workspace, log Sensorica contribution, Sensorica Community Support, Sensorica grant | `Workflows/CallSensoricaAffiliate.md` |

Ambiguous “create a venture”: if the environment is Sensorica, CallSensoricaAffiliate; otherwise CreateVenture.

Ambiguous “diagnose this network”: if the network is Sensorica and the job is Sensorica strengths, competencies, or path dependence, CallSensoricaAffiliate; otherwise DiagnoseOvnness.

Ambiguous Sensorica history: OVN origin story stays in Orient; Sensorica path dependence and living venture history go to CallSensoricaAffiliate when the environment is Sensorica.

Ambiguous “help me fund / get outreach / structure this venture”: if the environment is Sensorica, CallSensoricaAffiliate. WriteGrant in sensorica-affiliate is the grant conductor. If the grant designs trust, CAS, or benefits, stay for `DesignGrantPacket` and return. If outside Sensorica, treat mutualized peer help as OVN form and transpose the Sensorica example (`SensoricaReference.md`). Collaborative-entrepreneurship **pattern design** stays in CollaborativeEntrepreneurship.

## Quick Reference

- **Critical Path (6 Cs):** Cause, Capital, Currency, Credibility, Community, Conjugation — `CriticalPath.md`
- **Fourth Sector:** OVNs sit in the 4th sector (p2p economy, nondominium, collaborative entrepreneurs); contrast private / public / solidarity — `FourthSector.md`
- **Roles:** Affiliates / Agents; Custodian (property, liability, referee); Exchange firm (market interface); Ventures; Sponsor (support); Client (service); Stakeholder (interest without logged contribution) — never conflate custodian with exchange, or Sponsor with Client
- **Community Support:** mutualized peer help for funding, outreach, and collaborative entrepreneurship; not a Client service. Inside Sensorica, CallSensoricaAffiliate. Outside Sensorica, transpose the form (`SensoricaReference.md`)
- **Tools:** features first (`InfrastructureFeatures.md`); examples with caveats (`ToolSelection.md`)
- **Templates:** full living Drive TEMPLATE catalog — `Templates/Catalog.md` (remix + Drive URLs)
- **`(S)` praxis:** foundational Sensorica docs, including non-TEMPLATE files — `Praxis/Catalog.md`
- **Outreach:** Attract → Apply → Retain — `OutreachBestPractices.md`
- **Work packages:** Capacity, Deliverables, Dissemination, Process Maintenance; Wrapping up at close — `WorkPackagePlanning.md`
- **Human help:** escalate complexity — `HumanEscalation.md`; Sensorica OVN support + Open Badges trust — `HelpHumans.md`
- **Sensorica precursor:** https://www.sensorica.co/ — help: https://www.sensorica.co/products/ovn-support
- **sensorica-affiliate companion:** `SensoricaAffiliateHandoff.md`

## Agent contract (every substantive turn)

1. Run the environment gate before routing.
2. Prefer Knowledge citations over parametric memory.
3. Feature-first tools; examples with caveats.
4. Evaluate Human gates before presenting done.
5. Never claim legal sufficiency; never invent a missing Exchange firm agreement TEMPLATE.
6. When escalating: name human skills; point to OVN support and badge trust pattern; leave prepared artifacts.
7. When packing templates: use `Templates/Catalog.md`; surface Drive URLs for remix.
8. When planning outreach or capacity: use `Praxis/Catalog.md` and `OutreachBestPractices.md`; open the `(S)` Outreach Drive URL when Drive tools work.
9. Keep Sponsor, Client, Stakeholder, Affiliate, Contributor, Custodian, Exchange firm, Community Support, funder, host, and partner distinct.
10. Outside Sensorica: show Sensorica examples, then abstract and transpose. Inside Sensorica operational work, including Community Support and Sensorica grants: call sensorica-affiliate.

## Gotchas

- A public research funder is not automatically a Sponsor. Classify funder, host, and partner separately.
- A grant that designs trust or CAS is OVN-form work. Return the packet; do not write the funder application here.
- If the funder requires a usable product, trust work supports that product.
- Do not invent Sensorica custodian identity or a partner payment path.

## Examples

See `Examples.md` for: bootstrap a reference OVN; create a product venture; diagnose an existing network; develop capacity / outreach; collaborative entrepreneurship; sensorica-affiliate handoff; Sensorica as reference outside Sensorica.

## Context files

`Principles.md`, `Language.md`, `FourthSector.md`, `CriticalPath.md`, `InfrastructureFeatures.md`, `GovernanceLevels.md`, `ToolSelection.md`, `SourceAuthority.md`, `HumanEscalation.md`, `HelpHumans.md`, `WorkPackagePlanning.md`, `OutreachBestPractices.md`, `EvaluationFramework.md`, `CollaborativeEntrepreneurship.md`, `BusinessModelPatterns.md`, `SensoricaAffiliateHandoff.md`, `SensoricaReference.md`, `Examples.md`, `Knowledge/`, `Praxis/`.
