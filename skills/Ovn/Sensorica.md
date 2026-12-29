# Sensorica, OVN Profile

Everything specific to the Sensorica open value network. The generic workflows in
`Workflows/` read this file and contain no Sensorica vocabulary of their own.

A venture in `ovn-registry.yaml` points here with `ovn: Sensorica`.

---

## Identity

| | |
|---|---|
| OVN | Sensorica |
| Site | https://www.sensorica.co |
| Wiki | https://ovn.world |
| Venture model | PEP (six work packages, shared across all Sensorica ventures) |
| Venture registry | https://www.sensorica.co/ventures |
| Ventures tracked here | Nondominium (`https://www.sensorica.co/ventures/infrastructure/nondominium`) |

Sensorica is the network. A **venture** is an endeavour incubated inside it, with its
own page, Drive folder, governance doc and contribution stream. Affiliates contribute
to a venture; the OVN supplies the process vocabulary, the contribution form, and the
benefit redistribution algorithm.

---

## Contribution form

**URL:** https://docs.google.com/forms/d/e/1FAIpQLSeW4OigEN72aioByDVPw4ONBWjmmTo5UFD6B4fpYqBHtYNxdQ/viewform

Title: "Nondominium proof of concept". Only active affiliates may file.

**One task at a time.** Page 1 states: *"You had to save one task at a time. Choose an
option below. Repeat the process for another task."* A reporting period is therefore
N submissions, one per (Process x Role) pair, not one submission with a summary.

Four pages, captured live 2026-08-13:

### Page 1, Identification

| Field | Type | Required | Options |
|---|---|---|---|
| Record my email | checkbox | yes | single checkbox, blocks Next until ticked |
| Date | date | yes | native `input[type=date]` |
| Name | text | yes | |
| Process | radio | yes | Work Package 1 Project formalization / Work Package 2 Building capacity / Work Package 3 Process maintenance / Work Package 4 Deliverables / Work Package 5 Wrapping up / Work Package 6 Dissemination pipeline / Other |

### Page 2, Contribution type

| Field | Type | Required | Options |
|---|---|---|---|
| Type of contribution | dropdown | yes | time / financial / material |

Pages 3 and 4 below assume `time`. The `financial` and `material` branches have not
been walked; walk and document them before filing either type.

### Page 3, Time contributions

| Field | Type | Required | Notes |
|---|---|---|---|
| Role | radio | yes | 16 options plus Other, listed below |
| Hours | text | yes | decimal, e.g. `1.5`, `1.25` |
| Description | text | yes | "Briefly describe the work you have done. If you have worked with someone else, enter the name(s) of this individual(s)." |

### Page 4, Submit contribution

| Field | Type | Required | Notes |
|---|---|---|---|
| URL | text | no | "link to your deliverable, element of proof, if relevant" |
| Is this a voluntary contribution? | dropdown | no | Choose / No / Yes |
| Send me a copy of my responses | checkbox | no | |

---

## Work packages

The Process field. These are Sensorica's standard PEP work packages, used across every
venture, not Nondominium inventions.

| WP | Form label | What it actually means |
|----|-----------|------------------------|
| 1 | Project formalization | Standing the venture up as an entity: venture main doc, governance doc, venture page, registry entry, roles structure, methodology |
| 2 | Building capacity | "HR" and additional funding: outreach, onboarding, orientation, support, animation, engagement, partnerships, grant and funding proposals |
| 3 | Process maintenance | "Venture stewarding": keeping the venture's processes running, coordination, planning upkeep |
| 4 | Deliverables | "Design and prototyping": the thing being built. All code, tests, technical architecture and specifications, dependency upgrades, design systems |
| 5 | Wrapping up | Closing out a phase or release |
| 6 | Dissemination pipeline | Publishing outward: blog posts, presentations, whitepapers, social media |

**Default for engineering work: WP4 Deliverables.**

This default matters because the labels mislead a developer. "Building capacity" sounds
like it covers building test capacity; it means recruiting people and raising money.
"Process maintenance" sounds like it covers maintaining the codebase; it means stewarding
the venture's social processes. Writing code, tests, specs, ADRs, upgrades and design
systems is all WP4.

A submission leaves WP4 only when the work genuinely was formalization (WP1), outreach
or funding (WP2), venture stewarding (WP3), release closeout (WP5), or outward
publishing (WP6).

**Evidence grade.** WP2, WP3 and WP4 glosses are quoted verbatim from the `Nondominium
- Venture main doc` footer (Drive `1q5VuUZEvKMskef6eM1IfHDupHVxKcqf7WyYNrsS-jZA`). WP2 is
expanded from `Nondominium - Building Capacity` (Drive `1m03f4t88_e8ketHRRt2BZdW7Uhf_p5XmYtgH9-FB9_Y`),
whose stated objectives are outreach, onboarding, orientation, support, animation,
engagement and funding. WP5 and WP6 are confirmed by the `PEP Master 2024` folder
structure but have no written gloss. WP1 is inferred from that same structure and has
no written gloss; treat a WP1 assignment as a judgment call worth surfacing.

---

## Roles

The Role field, 16 options plus Other:

Administrator, Ambassador, Animator, Capacity builder, Connector, Coordinator,
Custodian, Designer, Developer, Facilitator, Guide, Harvester, Outreach,
Process designer, Representative, Technical support, Other

Commonly used for software contributions:

| Role | Fits |
|---|---|
| Developer | Writing code, tests, infrastructure, dependency upgrades |
| Designer | UI, UX, visual design, design systems |
| Process designer | Designing how work or governance is structured |
| Coordinator | Planning, sequencing, release management, issue triage |
| Technical support | Helping others use or run the thing |

The form notes that the role affects benefit redistribution for the task, and that
playing more than one role on the same task means repeating the submission per role.

---

## Conventions

- **One submission per (Process, Role) pair.** Same task, two roles means two
  submissions.
- **Voluntary contributions.** Answering Yes donates the contribution: it does not
  count toward revenue redistribution, but still counts toward governance access.
  Default No unless the affiliate says otherwise.
- **Date.** The form takes a single date per submission. When work spans several days,
  use a representative day and note the real span in the supporting detail.
- **Evidence URL.** A GitHub PR search link is the norm for software contributions.
  See the evidence-link method in `Workflows/ContributionReport.md`.
- **Affiliation.** Only active affiliates may file. The form header says so.

---

## Form quirks

Mechanical facts about driving this form with a browser automation tool. Each one cost a
wasted round trip when the form was first walked; they belong to the form, so they hold
whatever tool drives it. The snippets are JavaScript to run in the page.

- **The email checkbox is required** and silently blocks Next. The page shows "This is
  a required question" only after a failed Next.
- **Radios and checkboxes only register when the tab is in the foreground.** Verified
  2026-08-13: identical clicks left `aria-checked="false"` while the tab was in the
  background, then took immediately once the tab was brought to the front. Foreground
  the tab right before every radio or checkbox click, not once per page.
- **Long descriptions go in through a file** when your tool types through a shell, so
  apostrophes and punctuation survive it.
- **Drafts survive a tab close and reload.** Verified 2026-08-13: closing the tab and
  reopening the form restored every page-1 value. A draft can only be cleared by the
  Clear form button, so a degraded session leaves a draft that needs a manual click.
- **The Date field ignores synthetic typing.** Typing into it, whole or digit by
  digit, leaves it empty. It needs the native value
  setter plus events:

  ```js\n  var i=document.querySelector("input[type=date]");
    var s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,"value").set;
    s.call(i,"2026-08-13");
    i.dispatchEvent(new Event("input",{bubbles:true}));
    i.dispatchEvent(new Event("change",{bubbles:true}));
  ```

- **Dropdowns need two acts**, one to expand the listbox and one on the option. Refs
  are reassigned when the listbox expands, so re-read the tree between the two acts or
  the second act reopens the listbox instead of selecting.
- **Verify radio and checkbox state before Next**, rather than trusting the act result:

  ```js
  JSON.stringify({
    checks:[...document.querySelectorAll("[role=checkbox]")].map(e=>e.getAttribute("aria-checked")),
    radios:[...document.querySelectorAll("[role=radio]")].map(e=>e.getAttribute("aria-checked"))})
  ```

- **Clear form opens a confirmation modal** whose confirm button is a second element
  also named "Clear form". A search for "Clear form" returns both; act on the\n  second. Between submissions, reloading the form is simpler than clearing it.
- **Drafts persist.** Google saves a draft as pages advance. Leaving a half-filled form
  behind risks it being submitted later by accident, so clear or reload when stopping
  partway.
