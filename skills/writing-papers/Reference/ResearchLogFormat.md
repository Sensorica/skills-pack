# Research Log Format

The shape of `research_log.md`. The Researcher fills it; the Outliner, Drafter, FactCheck role and Editor read it and nothing else for evidence, so it has to be complete enough to verify claims without going back to the originals. Skeleton: `../Templates/PostFolder/research_log.md`.

## Sections, in order

1. RESEARCH TOPIC: one or two sentences.
2. SOURCES: one numbered entry per kept source.
3. RESEARCH SUMMARY: primary sources, key themes, gaps or unanswered questions.
4. CLAIMS CHECKLIST: the claims the piece is likely to make, each mapped to evidence.
5. NEXT STEPS: a short checklist (sources vetted, quotes extracted, claims mapped, log ready for the Outliner).

## A source entry

```
### Source N: Title

- Author/Organization:
- URL (or local path):
- Date: publication or access date
- Type: academic paper / technical documentation / blog post / book / local analysis memo / other
- Authority Level: Primary / Secondary / Tertiary
- Relevance: one or two sentences

Summary: two or three sentences on the main points.

Key Quotes:
- "Exact quote" (page or section)

Key Facts/Data:
- Fact or statistic, with attribution

Methodology/Approach (if applicable):

Limitations/Caveats (if the source states any):
```

## Rules for entries

- Every field is filled, or the entry says why it cannot be.
- Quotes are exact, with a page, section or timestamp where one exists. Paraphrases belong under Key Facts/Data.
- Every source can be checked: it has a URL, a citation or a path.
- Local analysis files supplied by the human get a numbered entry (path as the URL). Authority is usually Secondary unless the file is primary data. Their claims reach the CLAIMS CHECKLIST before use.
- Analogical bridges: document both sides as sources, or cite existing Source numbers, and add a CLAIMS CHECKLIST row for the comparative claim. Mark it `UNVERIFIED` when one side lacks evidence.
- Prefer primary over secondary sources, and diverse authors over many sources from one author or organisation.

## The claims checklist

A table:

```
| Claim | Supporting Source(s) | Evidence Type | Notes |
|-------|---------------------|---------------|-------|
| statement | Source 2 | Quote / Data / Analysis | context |
```

Each significant claim maps to at least one source. A claim with no support is marked `UNVERIFIED`. The FactCheck role later copies this table into `claims_checklist.md` with a Verification column added (Verified, Weak, Missing, Unverified).
