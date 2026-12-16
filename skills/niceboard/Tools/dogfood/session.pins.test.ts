// #232: pins on the Dogfooding board's session mode, by the steps every template runs (shared/pintest.ts)
import { join } from "node:path"
import { tmpdir } from "node:os"
import { pinCases } from "../shared/pintest.ts"
import { buildDogfood } from "./Dogfood.ts"

const SRC = `---
template: dogfood
mode: session
---

# The session

What the testers walk this weekend.

\`\`\`board-testers
- id: sam
  name: Alex
\`\`\`

\`\`\`board-scenarios
- id: s1
  title: First profile
  steps:
    - Open the app.
  checks:
    - The message appears.
\`\`\`

## Reporting

One issue per finding, filed on the repository.

\`\`\`board-findings
- id: f1
  title: Wall stays
  tester: sam
  scenario: s1
  lane: ui
  tier: major
  note: It stays after approval.
\`\`\`
`

pinCases({
  name: "dogfood-session",
  build: (src, out) => buildDogfood(src, { out, source: "session.md", sourcePath: join(tmpdir(), "session.md"), drawer: false }),
  src: SRC,
  target: '.finding[data-id="f1"] h3',
  key: "f:f1",
  prose: { target: "section.sprose p", key: /^p:/ },
})
