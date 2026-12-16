// #232: pins on the Dogfooding board, by the steps every template runs (shared/pintest.ts)
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pinCases } from "../shared/pintest.ts"
import { buildDogfood } from "./Dogfood.ts"

const root = mkdtempSync(join(tmpdir(), "dogfood-pins-"))
const run = join(root, "runs", "20261102-120000")
mkdirSync(join(run, "shots"), { recursive: true })
writeFileSync(join(run, "results.json"), JSON.stringify({
  runId: "20261102-120000", appName: "App", baseUrl: "http://localhost:1", startedAt: "2026-11-02T12:00:00Z", finishedAt: "2026-11-02T12:10:00Z", harness: "real Chrome", buildMoved: false, consoleCoverage: "post-injection-only",
  scenarios: [{ id: "a", title: "A works", verdict: "partial", elapsedMs: 10, assertions: [], shots: [] }],
}))
writeFileSync(join(run, "findings.new.json"), JSON.stringify({ version: 1, findings: [{ id: "a/x", scenarioId: "a", kind: "functional", tier: "major", title: "X breaks", mechanism: "m", evidence: "e", status: "new", firstSeen: "1", lastSeen: "1" }] }))

pinCases({
  name: "dogfood",
  build: (src, out) => buildDogfood(src, { out, source: "board.md", sourcePath: join(run, "board.md"), drawer: false }),
  src: "---\ntemplate: dogfood\nrun: .\n---\n\n# The run\n\nWhat the three lanes drove tonight.\n",
  target: '.finding[data-id="a/x"] h3',
  key: "f:a/x",
  prose: { target: "header .prose p", key: /^p:/ },
  diagram: true,
})
