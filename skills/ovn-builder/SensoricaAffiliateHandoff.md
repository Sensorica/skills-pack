# SensoricaAffiliate handoff

Hard handoff, not a merge.

OvnBuilder is the generic OVN **form**: doctrine, governance canvases, economic-model patterns, CAS design, benefit algorithms, template packs, and digital-environment design for any network.

SensoricaAffiliate is the operational skill for **this** OVN: Sensorica ventures, Drive pools, workspaces, contribution logging, grants, papers, outreach, Community Support, and Sensorica p2p diagnosis.

## Detect the operating environment

Treat the agent as operating **inside Sensorica** when any of these is true:

- `network.yaml` has `operating_environment: sensorica`, or `network.name` is Sensorica
- The user identifies as a Sensorica affiliate, or asks to work in Sensorica
- The request names living Sensorica work: Drive pools, Discord, the lab, Legit Registry, Community Support, PEP Master, Nondominium, Greens for Good, Decanter Centrifuge, or Sensorica venture workspaces (Main doc, Capacity, Deliverables, Process Maintenance, Wrapping up, Dissemination)

Treat the agent as operating **outside Sensorica** otherwise. Then use `SensoricaReference.md`: show Sensorica praxis as an example, then abstract and transpose into the user’s own network.

If the environment is unclear, ask once: “Are you working inside Sensorica, or designing / operating another network?”

## When to call sensorica-affiliate

Call sensorica-affiliate when the environment is Sensorica **and** the job is operational:

- join, choose, remix, or create a Sensorica venture using Sensorica TEMPLATEs and Drive
- work in Sensorica venture workspaces
- log a contribution in the current Sensorica CAS
- navigate Sensorica Drive, Discord, or the lab
- write a Sensorica grant, paper, or outreach piece. SensoricaAffiliate WriteGrant is the grant conductor
- seek or offer Sensorica Community Support (funding, outreach, collaborative-entrepreneurship peer help)
- diagnose Sensorica with p2p metrics, map Sensorica competencies, or explain Sensorica history / path dependence
- structure a Sensorica Sponsor, Client, Stakeholder, or partner relation using Sensorica praxis

Stay in OvnBuilder when the job is OVN-model design, even inside Sensorica:

- governance canvas or new governance design
- economic-model patterns
- CAS design from first principles
- benefit redistribution algorithm
- generic template pack
- design of a new digital environment
- OVN-ness of a new or other network
- grant trust objects, contribution accounting, or benefit flow (`DesignGrantPacket`)

If SensoricaAffiliate handed the design job to OvnBuilder, accept the packet, complete the design, and return so SensoricaAffiliate can map results onto Sensorica TEMPLATEs and Drive locations.

## If SensoricaAffiliate is missing

Say so. Point to the SensoricaAffiliate skill package. Still complete the OVN-form work. Mark operational Sensorica steps **NEEDS SensoricaAffiliate**. Do not invent Sensorica Drive procedure, venture status, or CAS rows.

## Packet shape

Outbound (OvnBuilder → SensoricaAffiliate):

```yaml
handoff:
  intent: join_venture | create_venture | work_in_venture | log_contribution | navigate | diagnose_sensorica | history | grant | paper | outreach | collaboration | community_support
  network: Sensorica
  venture: ""
  from: OvnBuilder
  ovn_design_context: ""
  return_to: OvnBuilder
```

Inbound (SensoricaAffiliate → OvnBuilder), as emitted by SensoricaAffiliate:

```yaml
handoff:
  intent: design_governance | design_cas | design_benefits | economic_patterns | template_pack | diagnose_ovn | design_grant_packet
  network: Sensorica
  venture: ""
  venture_type: product_service | social | ecosystem_service
  existing_governance_url: ""
  existing_cas_url: ""
  custodian_note: ""
  brand_rules_url: ""
  return_to: SensoricaAffiliate
```

Emit `sensorica-affiliate-handoff.md` in `./ovn-builder-output/<network_or_toy>/`.
