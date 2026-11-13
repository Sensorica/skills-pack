import { describe, expect, test } from "bun:test"
import { InterfacesError, isInterfacesSource, parseInterfaces, traceFiles } from "./parse.ts"

const src = (files: string, fm = "template: interfaces\narchitecture: .local/architecture/a.md") => `---\n${fm}\n---\n\n# Interfaces\n\nThe contracts.\n\n\`\`\`board-files\n${files}\n\`\`\`\n`
const ok = `- path: ui/src/lib/server/enforce.ts
  lang: typescript
  interface: I3
  satisfies: [S2]
  test: ui/src/lib/server/enforce.test.ts
  code: |
    export function enforce() {}`

describe("board-files", () => {
  test("a file reads its path, lang, interface, requirements, test, code, and draft as its default status", () => {
    const d = parseInterfaces(src(ok))
    expect(d.title).toBe("Interfaces")
    expect(d.intro).toBe("The contracts.")
    expect(d.files[0]).toMatchObject({ path: "ui/src/lib/server/enforce.ts", lang: "typescript", interface: "I3", satisfies: ["S2"], test: "ui/src/lib/server/enforce.test.ts", status: "draft", code: "export function enforce() {}" })
    expect(isInterfacesSource(src(ok))).toBe(true)
  })

  test("an unknown field stops the build naming the block, its line and the field", () => {
    expect(() => parseInterfaces(src(ok + "\n  owner: me"))).toThrow(/board-files at line \d+: item 1: unknown field `owner`/)
  })

  test("a file that names neither an interface nor a requirement traces to nothing and is refused", () => {
    const bare = ok.replace("  interface: I3\n", "").replace("  satisfies: [S2]\n", "")
    expect(() => parseInterfaces(src(bare))).toThrow(/traces to nothing/)
  })

  test("a path or a test outside the repository is refused", () => {
    expect(() => parseInterfaces(src(ok.replace("path: ui/", "path: ../ui/")))).toThrow(/path `..\/ui\/.*` must be a path inside the repository/)
    expect(() => parseInterfaces(src(ok.replace("test: ui/", "test: /etc/")))).toThrow(/test `\/etc\/.*` must be a path inside/)
    // a # would make a file read as a line of another one: f:raw.ts#R1 is line 1 of raw.ts (pm#119)
    expect(() => parseInterfaces(src(ok.replace("path: ui/src/lib/server/enforce.ts", "path: ui/raw.ts#R1")))).toThrow(/path `ui\/raw\.ts#R1` must not contain #/)
  })

  test("a status outside draft, accepted, rework, dropped is refused; a file listed twice is refused", () => {
    expect(() => parseInterfaces(src(ok + "\n  status: done"))).toThrow(/status must be one of/)
    expect(() => parseInterfaces(src(ok + "\n" + ok))).toThrow(/listed twice/)
  })

  test("a block of another template is refused by name", () => {
    expect(() => parseInterfaces("---\ntemplate: interfaces\n---\n# T\n```board-components\n- id: a\n```\n")).toThrow(/board-components belongs to another template/)
  })
})

describe("traceFiles", () => {
  const files = parseInterfaces(src(ok)).files
  test("a file whose interface the architecture lacks is refused, naming what it has", () => {
    expect(() => traceFiles(files, new Set(["I1", "I2"]), null)).toThrow(/interface I3 is not in the architecture source \(it has I1, I2\)/)
  })
  test("a requirement the requirements source lacks is refused", () => {
    expect(() => traceFiles(files, new Set(["I3"]), new Set(["P1"]))).toThrow(/requirement S2 is not in the requirements source/)
  })
  test("a file that traces to what exists passes", () => {
    expect(() => traceFiles(files, new Set(["I3"]), new Set(["S2"]))).not.toThrow()
  })
  test("the error is an InterfacesError", () => {
    try { traceFiles(files, new Set(), null) } catch (e) { expect(e).toBeInstanceOf(InterfacesError) }
  })
})

describe("human: the reading a person gets before the code (pm#99)", () => {
  test("a file may carry a human: markdown field, kept as written; an unknown field is still refused", () => {
    const withHuman = ok.replace("  test: ui/", "  human: |\n    Takes the request and the subject; **refuses** an undeclared route with 403.\n  test: ui/")
    expect(parseInterfaces(src(withHuman)).files[0]!.human).toBe("Takes the request and the subject; **refuses** an undeclared route with 403.")
    expect(parseInterfaces(src(ok)).files[0]!.human).toBeUndefined()
    expect(() => parseInterfaces(src(withHuman + "\n  humane: x"))).toThrow(/unknown field `humane`/)
  })
})
