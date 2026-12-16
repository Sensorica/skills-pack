// A compare never leaves its zone, at any width, and a long `between` is a small connector: the stylesheet must not
// break again each time a board changes. Layout needs a real browser: the page measures itself and writes the
// result into the DOM, which headless Chrome dumps. No Chrome on the machine: the measuring cases skip, the markup
// case still runs.
import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "./Board.ts"

const dir = mkdtempSync(join(tmpdir(), "cmp-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#111;--ink:#eee;--dim:#999;--line:#444;--panel:#1a1a1a;--accent:#e3bf68}")
const LONG = "the one line that changes: 0.7.0 and the rcs go from a warning to a stop"
const SRC = `---
---
# Compare

## Avant

\`\`\`board-compare
left:
  title: "The skill today (rc.2)"
  who: "SKILL.md, Version Check First"
  items:
    - "lit \`holochain_integrity_types\` dans Cargo.lock"
    - "0.7.0, rc.0, rc.1: follow the upgrade first, or say the grant code will not compile"
right:
  title: "One proposal"
  who: "Discord, 10:08"
  items:
    - "one path, no condition on the version"
    - "unlockedlongtokenwithoutanybreakopportunity_holochain_integrity_types_capability_grant"
between: "${LONG}"
\`\`\`

## Beside

\`\`\`board-stickies
- title: A note
  kind: idea
  body: in a neighbouring zone
\`\`\`
`
const html = buildBoard(parseBoard(SRC), { out: join(dir, "b.html"), source: "b.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })

const CHROME = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p))
// the page measures itself after layout: every descendant of every zone against its zone, and the connector's type size
const PROBE = `<script>addEventListener("load",function(){setTimeout(function(){var bad=[],zones=[].slice.call(document.querySelectorAll(".zone"));
zones.forEach(function(z,i){var r=z.getBoundingClientRect();[].slice.call(z.querySelectorAll("*")).forEach(function(e){if(e.closest("svg")||e.closest(".corkwrap"))return;var b=e.getBoundingClientRect();if(!b.width&&!b.height)return;
if(b.right>r.right+1||b.left<r.left-1)bad.push("zone"+i+" "+e.tagName.toLowerCase()+"."+(e.className&&e.className.baseVal===undefined?e.className:"")+" "+Math.round(b.left)+".."+Math.round(b.right)+" vs "+Math.round(r.left)+".."+Math.round(r.right))})});
var m=document.querySelector(".vsmid"),t=document.querySelector(".vs.three");var out={bad:bad,midSize:m?parseFloat(getComputedStyle(m).fontSize):0,rows:t?new Set([].map.call(t.children,function(c){return Math.round(c.getBoundingClientRect().top)})).size:0,spread:t?(function(w){return Math.max.apply(0,w)-Math.min.apply(0,w)})([].map.call(t.children,function(c){return c.getBoundingClientRect().width})):0,docOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth};
var p=document.createElement("pre");p.id="nb-probe";p.textContent=JSON.stringify(out);document.body.appendChild(p)},400)})</script>`
const page = join(dir, "probe.html")
writeFileSync(page, html.replace("</body>", PROBE + "</body>"))

// Three options (#809): a middle card, in a wide zone beside a normal one, long tokens included.
const card = (t: string) => `  title: "${t}"\n  who: "who ${t}"\n  items:\n    - "an item for ${t}"\n    - "unlockedlongtokenwithoutanybreakopportunity_${t}_capability_grant"\n`
const SRC3 = `---\n---\n# Compare three\n\n## Three {wide}\n\n\`\`\`board-compare\nleft:\n${card("A")}middle:\n${card("B")}right:\n${card("C")}\`\`\`\n\n## Beside\n\n\`\`\`board-stickies\n- title: A note\n  kind: idea\n  body: in a neighbouring zone\n\`\`\`\n`
const html3 = buildBoard(parseBoard(SRC3), { out: join(dir, "b3.html"), source: "b3.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
const page3 = join(dir, "probe3.html")
writeFileSync(page3, html3.replace("</body>", PROBE + "</body>"))
// the same board in a wide window with every zone held narrow: only the container rule can stack the cards there
const page3n = join(dir, "probe3n.html")
writeFileSync(page3n, html3.replace("</body>", "<style>.zone{max-width:50rem}</style>" + PROBE + "</body>"))

function measure(width: number, scheme: "light" | "dark", at = page) {
  const r = spawnSync(CHROME!, ["--headless=new", "--no-sandbox", "--disable-gpu", `--window-size=${width},1000`, "--virtual-time-budget=3000", `--blink-settings=preferredColorScheme=${scheme === "dark" ? 1 : 0}`, "--dump-dom", `file://${at}`], { encoding: "utf8", timeout: 60000 })
  const m = /<pre id="nb-probe">([^<]*)<\/pre>/.exec(r.stdout)
  if (!m) throw new Error("no probe result: " + r.stderr.slice(0, 300))
  return JSON.parse(m[1]!.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")) as { bad: string[]; midSize: number; docOverflow: number; rows: number; spread: number }
}

describe("a compare stays in its zone", () => {
  test("a long between is marked as a connector, a short one is not", () => {
    expect(html).toMatch(/<div class="vsmid long">the one line/)
    expect(buildBoard(parseBoard(SRC.replace(LONG, "contre")), { out: join(dir, "c.html"), source: "c.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })).toMatch(/<div class="vsmid">contre</)
  })

  for (const scheme of ["dark", "light"] as const) {
    for (const width of [500, 1000, 1600]) {
      test.skipIf(!CHROME)(`${scheme}, ${width}px: no descendant leaves its zone, the page does not scroll sideways, the connector is small`, () => {
        const got = measure(width, scheme)
        expect(got.bad, got.bad.join("\n")).toEqual([])
        expect(got.docOverflow).toBeLessThanOrEqual(0)
        expect(got.midSize).toBeLessThanOrEqual(20)
      })
    }
  }
})

describe("a compare of three cards", () => {
  test("three cards, no vs, the default caption names all three", () => {
    expect(html3).toMatch(/<div class="vs three"><div class="prof left">[\s\S]*<div class="prof middle">[\s\S]*<div class="prof right">/)
    expect(html3).not.toMatch(/class="vsmid/)
    expect(html3).toMatch(/<figcaption><span class="fn">C1<\/span>A · B · C<\/figcaption>/)
  })

  for (const [width, rows] of [[500, 3], [1000, 1], [1600, 1]] as const) {
    test.skipIf(!CHROME)(`${width}px: the three cards on ${rows} row(s) at one width, nothing leaves its zone, no sideways scroll`, () => {
      const got = measure(width, "dark", page3)
      expect(got.bad, got.bad.join("\n")).toEqual([])
      expect(got.docOverflow).toBeLessThanOrEqual(0)
      expect(got.rows).toBe(rows)
      expect(got.spread).toBeLessThanOrEqual(2)
    })
  }

  test.skipIf(!CHROME)("1600px window, 50rem zone (between the two-card and three-card limits): the zone's own width stacks the three cards", () => {
    const got = measure(1600, "dark", page3n)
    expect(got.bad, got.bad.join("\n")).toEqual([])
    expect(got.rows).toBe(3)
  })
})
