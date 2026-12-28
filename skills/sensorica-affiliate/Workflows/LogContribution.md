# LogContribution

## Ideal state

Current logging path for that venture; bill proofs; NRP status; validation.

## Constraints

Current CAS is spreadsheet/form/effort log. NRP app down. Require a Drive connector for Drive reads. If none is available, emit clickable Drive URLs from ArgIndex and mark Drive work blocked. If a live name differs from the stored name, use the live name. If a doc is deprecated and links to a successor, follow the successor.

## Inputs

Contribution description; venture.

## Mode

Log

## Procedure contract

1. Identify venture CAS (ArgIndex / living spreadsheet).
2. Point to form/spreadsheet; bills folder for purchases.
3. Note validation / red flag practice.
4. If the contribution is Community Support, log it against the venture that asked for help.
5. Emit logging-path.md.

Knowledge concepts: `sen.cas_current, sen.nrp_deprecated, ovn.contribution, sen.custodian, sen.community_support`.

## Artifacts

`logging-path.md` in `./sensorica-skill-output/<venture_or_affiliate>/`.

## OvnBuilder handoff

CAS design → CallOvnBuilder.

## Human gates

Fairness disputes. See `HumanEscalation.md`.

## Failure behavior

Do not invent a live NRP-CAS. Cite ArgIndex concept IDs and clickable URLs. Mark UNVERIFIED / NEEDS SOURCE when evidence is missing.
