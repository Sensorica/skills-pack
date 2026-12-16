// #232: pins on the requirements board, by the steps every template runs (shared/pintest.ts)
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { pinCases } from "../shared/pintest.ts"
import { buildRequirements } from "./Requirements.ts"

pinCases({
  name: "requirements",
  build: (src, out) => buildRequirements(src, { out, source: "req.md" }),
  src: readFileSync(join(import.meta.dir, "fixtures/sample.md"), "utf8"),
  target: "table.req tr[data-id] td.st .stmt",
  key: "r:",
  prose: { target: ".group .prose p", key: /^p:[^:]+:[0-9a-z]+$/ },
  diagram: true,
})
