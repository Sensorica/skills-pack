# SubmitContributions Workflow

Files the submissions from a contribution sheet into the OVN's contribution form,
driving a real browser with your agent's browser tool (Cursor's built-in browser, a
browser MCP server, or any automation that can click, type and read the page back).

**Optional and opt-in.** ContributionReport offers this at the end of its output; it
never runs on its own. Filing is outward-facing and irreversible, so the confirmation
rules below are not negotiable.

**Invocation:** `/OVN SubmitContributions [venture] [--sheet PATH] [--only N,M] [--dry-run]`

Defaults: newest `ovn-contribution-*.md` in the domain folder ContributionReport wrote it to (`{repo_path}/.local/<domain>/`), all submissions.

This workflow is OVN-agnostic. Page order, field names, option values and input quirks
all come from the OVN profile. Never hard-code a network's form here.

---

## The Safety Contract

Read this before anything else. It is the reason this workflow exists as a separate,
opt-in surface.

- **`--dry-run` is the default on the first run against a given sheet.** It fills every
  field on every page and stops at Submit without clicking it.
- **A real run confirms per submission.** Fill the submission, read the final page back,
  print the filled values, and ask for confirmation **for that specific submission**
  before clicking Submit. One confirmation per submission. A blanket "yes to all" is
  never accepted, even if offered.
- **Any field that will not take stops the run.** Report which field and on which page.
  Never submit a partial or a guessed record.
- **Never invent a value.** Everything comes from the sheet. A missing required field is
  an error, not a prompt to improvise.
- **Never file a submission already stamped `submitted:`** in the sheet.
- **Leave no draft behind.** If the run stops partway, clear or reload the form, because
  Google saves drafts and a stale half-filled draft can be submitted later by accident.

---

## Step 1: Load Sheet, Registry and Profile

Read `.notes/ovn-registry.yaml`, resolve the venture, read the OVN
profile at `../{ovn}.md`.

Resolve the sheet: `--sheet PATH` if given, else the newest
`{repo_path}/.local/<domain>/ovn-contribution-*.md`, where `<domain>` is the existing `.local/` subfolder that fits it. When none fits, ask the user where the sheet is.

Parse the sheet's `## Submission N of M` blocks into records. Each field label in a block
maps to a field in the profile's form schema.

Validate before touching the browser:
- every required field in the profile's schema has a value in every selected block
- every Process value is one of the profile's process options
- every Role value is one of the profile's role options
- Hours parses as a decimal
- blocks already carrying `submitted:` are dropped from the run, and named in the summary

If validation fails, report exactly which submission and which field, and stop. No
browser work happens against an invalid sheet.

Apply `--only N,M` if given.

---

## Step 2: Confirm Scope

Print a one-screen summary before opening anything: sheet path, form URL, mode
(`dry-run` or `live`), and the table of submissions to be filed with their process,
role, hours and date.

In live mode, get a go-ahead for the run as a whole. This is scope confirmation, not
per-submission consent: Step 4 still confirms each one individually.

---

## Step 3: Open a Fresh Form

Per submission, open the form URL fresh rather than reusing the previous page:

Open `{form_url}` in a new tab with your browser tool, then read the page's controls.

Reloading is simpler and safer than clearing between submissions.

---

## Step 4: Fill, Read Back, Confirm, Submit

For each page in the profile's schema, in order:

1. Read the tree to get current refs.
2. Fill each field on that page using the profile's input method for its type. The
   profile's quirks section is authoritative on how each control actually accepts input;
   controls that look ordinary often are not.
3. **Verify the page took the values before advancing.** Read state back from the DOM
   rather than trusting the act result. Radios and checkboxes expose `aria-checked`;
   text and date inputs expose `value`.
4. Advance to the next page. If the page does not advance, a required field did not
   take: report which one and stop.

On the final page, before Submit:

1. Read the whole form state back.
2. Print the filled values next to the sheet's intended values.
3. **Ask for confirmation for this submission.**
   - Confirmed: click Submit, then verify the confirmation page rendered.
   - Declined: clear or reload the form, count it skipped, continue to the next.
4. In `--dry-run`, skip the confirmation and the click entirely. Print the read-back and
   move on. Say plainly that nothing was submitted.

---

## Step 5: Stamp the Sheet

After each successful submit, append to that block in the sheet:

```
**submitted:** YYYY-MM-DD HH:MM
```

Write it immediately after the submit succeeds, not batched at the end. A crash between
submissions must not leave a filed submission unstamped, because the next run would
double-file it.

In `--dry-run`, stamp nothing.

---

## Step 6: Summary

One block, no ceremony:

```
Filed N of M submissions to {ovn} ({form_url})
  Submitted: #1, #3
  Skipped:   #2 (declined), #4 (already submitted 2026-08-13 15:02)
  Total hours filed: N.N
```

If the run stopped early, say which submission it stopped on and why, and confirm no
draft was left behind.

---

## Notes

- Filing changes the world, so this workflow is the explicit, per-submission
  confirmation any browser tool's "no state-changing action without confirmation"
  rule requires.
- If the form's structure has drifted from the profile (a field missing, an option
  renamed), stop and report the drift rather than adapting on the fly. Then update the
  OVN profile, which is the record of what the form is.
- A dry run is the cheapest way to re-verify the profile against the live form. Run it
  before the first live filing of any period.
