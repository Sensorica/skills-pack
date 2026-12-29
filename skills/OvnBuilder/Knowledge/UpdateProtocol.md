# UpdateProtocol

## When to refresh

- Wiki edit waves on core OVN pages
- New or changed living Drive TEMPLATEs / `(S)` docs
- Newly matured venture folders (PEP Master–class)
- sensorica.co stewarding/help page changes
- Evaluation or pattern library updates in Principles-of-P2P

## Steps

1. Re-walk `04-ResourceIndex.md` hubs (or equivalent ARG).
2. Drive query: names containing `(S)` **or** `TEMPLATE`; sort by modifiedTime; flag `- old`, HISTORICAL, ARCHIVED.
3. Diff against `Templates/Catalog.md` and `Praxis/Catalog.md` — add missing living TEMPLATEs and `(S)` praxis docs; mark historical; never omit living ones. `(S)` docs that are not TEMPLATEs belong in the praxis catalog.
4. Update ArgIndex concept sources (`as_of` dates); regenerate JSON isomorphic to YAML.
5. Refresh Excerpts for changed P0 concepts.
6. Bump `Knowledge/VERSION` (patch for excerpt-only; minor for new concepts; major for authority/schema breaks).
7. Note skill CHANGELOG if agent behavior changes; excerpt-only may skip skill bump.
8. Check whether Exchange firm **agreement** TEMPLATE appeared — close TODO if found.
9. Spot-check 10 doctrinal claims → ArgIndex.
10. Re-read `wiki:Sponsor`, `wiki:Stakeholder`, `wiki:Organizational interface`, and `wiki:Venture#Service vs Support ventures`. Keep `wiki:Client` as a redlink until a page exists.
11. Confirm SensoricaAffiliate companion pointers still match `SensoricaAffiliateHandoff.md`.
12. Re-read `wiki:Venture#Funding ventures` and Sensorica `https://www.sensorica.co/products/community-support`. Keep Community Support distinct from Client service.

## Precedence

`(S)`, TEMPLATE, newly edited VENTURES > HISTORICAL/ARCHIVED.
