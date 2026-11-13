// #232: pins on the issues board, by the steps every template runs (shared/pintest.ts)
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { pinCases } from "../shared/pintest.ts"
import { buildIssues } from "./Issues.ts"

pinCases({
  name: "issues",
  build: (src, out) => buildIssues(src, { out, source: "widgets.md", noDiagrams: true }),
  src: readFileSync(join(import.meta.dir, "fixtures/widgets.md"), "utf8"),
  target: ".row[data-id] .rtitle",
  key: "i:",
  prose: { target: "header .prose p", key: /^p:[^:]+:[0-9a-z]+$/ },
})
