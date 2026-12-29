# Research Workflow

Collects authoritative sources, extracts the exact quotes and facts that matter, and records them in `research_log.md` so every later role can work from the log alone. This role makes it possible to trace every claim.

**Invocation:** `/WritingPapers Research [topic]`

**Reads:** the brief (topic, scope, audience, materials), `sources/`, the web, any reference manager or indexed wiki the brief names.
**Writes:** `research_log.md` (format: `../Reference/ResearchLogFormat.md`; skeleton: `../Templates/PostFolder/research_log.md`). Appends to `human_input_log.md` when the human gives input.

---

## Step 1: Understand the brief

Restate the topic, audience and scope in one or two sentences at the top of the log (RESEARCH TOPIC). If anything that decides what counts as relevant is missing, ask before searching.

## Step 2: Collect candidates

Gather roughly 10 to 50 candidates, by whichever routes the brief and the machine allow:

- web search for recent articles, documentation and authoritative sites
- the reference manager the brief names, keyword search and, where available, semantic search (find papers by meaning). Consult every collection the brief lists, including sub-collections. A group library and a personal library are different places
- local files in `sources/local/` and `sources/web/`
- indexed wikis and documentation. When the subject is Open Value Networks, peer production or Sensorica, search the indexed wiki libraries first and keep the URL each result returns. When the subject is a specific library, framework, protocol or API, index its official documentation and search it, so technical claims rest on the current version's docs and not on memory (`../Reference/Setup.md`)
- another research or paper-search skill, if one is available. Treat its output as raw input: lift sources, quotes and facts into the log's format. Its own report is not a substitute for `research_log.md`

## Step 3: Handle what the human supplies

These two inputs carry human judgement, so they are logged the moment they appear:

**A local analysis file** (a memo or notes under `sources/`, or any file the human points to as evidence or as a lens):
1. Append to `human_input_log.md`, type Selection or Correction, naming the path.
2. Add it as a numbered SOURCES entry (Type: local analysis memo; Authority usually Secondary unless it is primary data).
3. Map the claims drawn from it in the CLAIMS CHECKLIST before they can appear in prose.
4. A chat paraphrase of the file is not a substitute for the numbered Source.

**An analogical bridge** ("concept A resembles concept B"):
1. Record it in the log as an analysis claim, with sources for each side of the comparison.
2. Expand and ground the parallel. Do not swap in a different bridge or drop the human's mapping.
3. Log the input (Reframing, Selection or Synthesis). If one side has no evidence, mark the claim `UNVERIFIED`.

## Step 4: Select and extract

Judge each candidate on authority, currency, relevance and quality. Keep 5 to 30 (more when the brief sets a floor), preferring primary over secondary sources and diverse authors over one author's repeats.

For each kept source record: author or organisation, URL or local path, date, type, authority level (Primary, Secondary, Tertiary), relevance, a short summary, exact key quotes with page, section or timestamp, key facts with attribution, method, and any stated limitations.

Quotes are exact. A paraphrase goes under facts, not under quotes.

## Step 5: Summarise and map claims

Finish the log with RESEARCH SUMMARY (primary sources, key themes, gaps and unanswered questions) and the CLAIMS CHECKLIST: each significant claim the piece is likely to make, mapped to at least one source. Claims that no source supports are marked `UNVERIFIED`. Distinguish facts the sources state from interpretations, and label the interpretations.

## Step 6: Log human input and stop

If the human gave input during this step (scope, audience, files to use, bridges, feedback), append an entry to `human_input_log.md` per `../Reference/HumanInputLog.md`. If they gave none, do not touch the file.

Invite the human to review `research_log.md` and `human_input_log.md` before Outline runs.

## Will Not

- Cite a source that has no URL or citation someone can check.
- Put a paraphrase in quote marks, or attribute a quote to the wrong source.
- Treat a global skill's report, or the chat's account of a file, as the research log.
- Add warnings or commentary to the log; the requested sections only.
