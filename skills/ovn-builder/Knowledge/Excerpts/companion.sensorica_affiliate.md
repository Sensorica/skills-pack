---
id: companion.sensorica_affiliate
title: SensoricaAffiliate companion
license_note: "Skill-package companion pointer"
as_of: "2026-12-28"
status: current
---

# SensoricaAffiliate companion

SensoricaAffiliate is the operational skill for the Sensorica OVN. OvnBuilder remains the generic OVN-form skill.

If the agent operates inside Sensorica, OvnBuilder calls SensoricaAffiliate for operational work, including Community Support and Sensorica grants. SensoricaAffiliate WriteGrant is the grant conductor. If a Sensorica grant designs trust objects, CAS, or benefit flow, SensoricaAffiliate calls OvnBuilder for `DesignGrantPacket`, then maps the return.

If the agent operates outside Sensorica, OvnBuilder uses Sensorica as a reference implementation and asks the user to abstract and transpose.

See `SensoricaAffiliateHandoff.md` and `SensoricaReference.md`.
