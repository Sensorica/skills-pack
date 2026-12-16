// #232: the architecture board's pins (#222) by the steps every template runs (shared/pintest.ts), its opt-out included
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { pinCases } from "../shared/pintest.ts"
import { buildArchitecture } from "./Architecture.ts"

pinCases({
  name: "architecture",
  build: (src, out) => buildArchitecture(src, { out, source: "arch.md", noDiagrams: true }),
  src: readFileSync(join(import.meta.dir, "fixtures/sample.md"), "utf8"),
  target: "#AD1 .adr-head",
  diagram: true,
  key: "adr:",
})
