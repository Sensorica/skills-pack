// A container level draws only the relations that touch one of its containers, as the component level does.
// Run alone: systemd-run --user --scope -p MemoryMax=2G -p RuntimeMaxSec=300 env -u PAI_DIR bun test architecture/diagrams.containers.test.ts
import { describe, expect, test } from "bun:test"
import { componentDiagram, containerDiagram, DENSE_EDGES } from "./diagrams.ts"
import { parseArchitecture } from "./parse.ts"

const SRC = `---
template: architecture
---
# T

## C

\`\`\`board-components
- id: app
  name: App
  level: system
  kind: service
- id: web
  name: Web
  level: container
  kind: ui
  parent: app
- id: api
  name: API
  level: container
  kind: service
  parent: app
- id: h
  name: Handler
  level: component
  kind: module
  parent: api
- id: idp
  name: Identity provider
  level: system
  kind: external
- id: mail
  name: Mail
  level: system
  kind: external
- id: user
  name: User
  level: system
  kind: person
\`\`\`

\`\`\`board-relations
- from: web
  to: api
  says: calls
- from: h
  to: idp
  says: checks tokens
- from: user
  to: idp
  says: signs in
- from: idp
  to: mail
  says: sends codes
\`\`\`
`

describe("the containers of a system", () => {
  const doc = parseArchitecture(SRC)
  const d = containerDiagram(doc, "app")!

  test("keeps an arrow between two of its containers and one that crosses into it, lifted to the container", () => {
    expect(d.edges).toEqual([["web", "api"], ["api", "idp"]])
  })

  test("drops an arrow between two systems outside it, and the systems only that arrow brought in", () => {
    expect(d.edges.some(([a, b]) => a === "user" || b === "mail" || (a === "idp" && b === "mail"))).toBe(false)
    expect(d.nodes.sort()).toEqual(["api", "idp", "web"])
    expect(d.source).not.toContain("signs in")
    expect(d.source).not.toContain("sends codes")
  })

  test("follows the component level's rule: only what touches the boxes drawn inside", () => {
    const c = componentDiagram(doc, "api")!
    expect(c.edges).toEqual([["h", "idp"]])
  })
})

// a map with more arrows than DENSE_EDGES is drawn without words on its arrows and without what each box does, so it
// stays small enough to read; the spec of every box carries them
describe("a dense map draws less, so it can be read", () => {
  const many = (n: number) => {
    const comps = Array.from({ length: n }, (_, i) => `- id: c${i}\n  name: Container ${i}\n  level: container\n  kind: service\n  parent: app\n  does: does thing ${i}`).join("\n")
    const rels = Array.from({ length: n }, (_, i) => `- from: c${i}\n  to: c${(i + 1) % n}\n  says: calls the next one, at length`).join("\n")
    return parseArchitecture(`---\ntemplate: architecture\n---\n# T\n\n## C\n\n\`\`\`board-components\n- id: app\n  name: App\n  level: system\n  kind: service\n${comps}\n\`\`\`\n\n\`\`\`board-relations\n${rels}\n\`\`\`\n`)
  }

  test("up to the threshold, arrows keep their words and boxes say what they do", () => {
    const d = containerDiagram(many(DENSE_EDGES), "app")!
    expect(d.edges).toHaveLength(DENSE_EDGES)
    expect(d.source).toContain('-->|"calls the next one, at length"|')
    expect(d.source).toContain("does thing 0")
  })

  test("past it, arrows are bare and boxes carry their name only, while the edges and their statuses are all there", () => {
    const d = containerDiagram(many(DENSE_EDGES + 1), "app")!
    expect(d.edges).toHaveLength(DENSE_EDGES + 1)
    expect(d.source).not.toContain("calls the next one")
    expect(d.source).not.toContain("does thing")
    expect(d.source).toContain("  c0 --> c1")
    expect(d.source).toContain("<b>Container 0</b>")
  })
})
