import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Compiles a source through the real CLI and returns the page, or the error text. */
function build(zones: string): { html: string; code: number; err: string } {
  const dir = mkdtempSync(join(tmpdir(), "board-fields-"));
  const src = join(dir, "b.md");
  const out = join(dir, "b.html");
  writeFileSync(src, `# T\n\n## Z\n\n${zones}\n`);
  const r = Bun.spawnSync(["bun", join(import.meta.dir, "Board.ts"), src, "--out", out, "--no-sketch", "--no-diagrams"], { stderr: "pipe", stdout: "pipe" });
  return { html: r.exitCode === 0 ? readFileSync(out, "utf8") : "", code: r.exitCode ?? 1, err: r.stderr.toString() };
}

const card = (extra: string, options = `    - pick: "Done"\n      effect: "it is ticked"`) => `\`\`\`board-decisions
- q: "Filed: 2026-11-16 item1 15 min"
  context: "tick it when filed"
${extra}  options:
${options}
\`\`\``;

describe("decision card fields, tick, title and stamp", () => {
  const html = build(card(`  tick: true
  title: "2026-11-16, 15 min"
  stamp: "Filed, to send"
  fields:
    - label: Date
      value: "2026-11-16"
      copy: true
    - label: Task
      value: item1
      copy: true
      link: "https://example.org/item1"
    - label: Logged
      value: "13 min"
    - label: Description
      value: "Did <b>the</b> work"
      copy: true
      long: true
`)).html;

  test("a tick card is a check box on top, then a labelled row per field", () => {
    expect(html).toContain('class="dec tick"');
    expect(html).toContain('<div class="decs ticks">');
    expect(html.indexOf('class="opt')).toBeLessThan(html.indexOf("<h3>"));
    expect(html).toContain('<span class="fl">Date</span>');
    expect(html).toContain('<span class="stamp">Filed, to send</span>');
    expect(html).toContain("2026-11-16, 15 min</h3>");
  });

  test("each copy field gets a Copy button right before its value, the other rows none", () => {
    expect(html).toContain('<button class="copy" type="button">Copy</button><span class="fv">2026-11-16</span>');
    expect(html).toContain('<button class="copy" type="button">Copy</button><span class="fv long">');
    expect(html).toContain('<span class="fl">Logged</span><span class="fv">13 min</span>');
  });

  test("a field value is text, never markup, and a field link is an anchor", () => {
    expect(html).toContain("Did &lt;b&gt;the&lt;/b&gt; work");
    expect(html).toContain('<a href="https://example.org/item1" target="_blank" rel="noopener">item1</a>');
  });

  test("a card with a title keeps its question on data-q, which is its export key; a card without one has none", () => {
    expect(html).toContain('data-q="Filed: 2026-11-16 item1 15 min"');
    const plain = build(card("", `    - pick: "A"\n      effect: "a"\n    - pick: "B"\n      effect: "b"`)).html;
    expect(plain).not.toContain("data-q=");
  });

  test("a tick card carries its image like any card", () => {
    const withImage = build(card(`  tick: true\n  image: "https://example.com/a.png"\n`)).html;
    expect(withImage).toContain('<img class="dec-img" src="https://example.com/a.png"');
  });

  test("the page script that copies is on the page", () => {
    expect(html).toContain('closest("button.copy")');
  });

  test("a card with none of this renders as before: no field rows, no tick class", () => {
    const plain = build(card("", `    - pick: "A"\n      effect: "a"\n    - pick: "B"\n      effect: "b"`)).html;
    expect(plain).toContain('<div class="decs">');
    expect(plain).not.toContain('class="frow"');
    expect(plain).not.toContain("dec tick");
    expect(plain).toContain('<span class="stamp">decided</span>');
  });

  test("a tick card takes a second box, the alternative, and its note opens when that one is ticked", () => {
    const two = build(card("  tick: true\n", `    - pick: "Déposé"\n      effect: "a"\n    - pick: "Pas à déposer"\n      effect: "b"`));
    expect(two.code).toBe(0);
    expect(two.html).toContain("dec tick");
    expect(two.html).toContain('value="Déposé"');
    expect(two.html).toContain('value="Pas à déposer"');
    expect(readFileSync(join(import.meta.dir, "Board.css"), "utf8")).toContain(".dec.tick:has(.opt+.opt input:checked) .mdlive,.dec.tick:has(.opt+.opt input:checked) textarea[data-md]:not(.mdlive-src){display:block");
  });

  test("a tick card with three options is refused, and so is a field link that is not http(s)", () => {
    const three = build(card("  tick: true\n", `    - pick: "A"\n      effect: "a"\n    - pick: "B"\n      effect: "b"\n    - pick: "C"\n      effect: "c"`));
    expect(three.code).toBe(1);
    expect(three.err).toContain("one or two options");
    const bad = build(card(`  fields:\n    - label: L\n      value: v\n      link: "javascript:alert(1)"\n`, `    - pick: "A"\n      effect: "a"\n    - pick: "B"\n      effect: "b"`));
    expect(bad.code).toBe(1);
    expect(bad.err).toContain("fields[0].link");
  });
});

describe("decision card fields: editable rows", () => {
  const two = `    - pick: "A"\n      effect: "a"\n    - pick: "B"\n      effect: "b"`;
  const rows = `  fields:
    - label: Date
      value: "2026-11-16"
      copy: true
      editable: true
    - label: Task
      value: item1
      copy: true
      editable: true
      link: "https://example.org/item1"
    - label: Logged
      value: "13 min"
    - label: Description
      value: "Did <b>the</b> work"
      long: true
      editable: true
`;
  const r = build(card(`  tick: true\n  title: "t"\n${rows}`));

  test("an editable row is a text box holding the value, the other rows stay text", () => {
    expect(r.code).toBe(0);
    expect(r.html).toContain('<textarea class="fv fedit" data-fe="Date" data-orig="2026-11-16" data-noslash rows="1" spellcheck="false" aria-label="Date">2026-11-16</textarea>');
    expect(r.html).toContain('<span class="fl">Logged</span><span class="fv">13 min</span>');
    expect(r.html).toContain('<div class="frow editable">');
  });

  test("its Copy button sits right before the box, and the page's copy script reads the box's value", () => {
    expect(r.html).toContain('<button class="copy" type="button">Copy</button><textarea class="fv fedit" data-fe="Date"');
    expect(r.html).toContain('el.tagName === "TEXTAREA" ? el.value : el.innerText');
  });

  test("a value is text, never markup, and a link stays beside the box instead of replacing it", () => {
    expect(r.html).toContain(">Did &lt;b&gt;the&lt;/b&gt; work</textarea>");
    expect(r.html).toContain('<a class="flink" href="https://example.org/item1"');
    expect(r.html).not.toContain('<a href="https://example.org/item1" target="_blank" rel="noopener">item1</a>');
  });

  test("the slash picker leaves the box alone (data-noslash), and the stylesheet keeps editable boxes visible on a tick card", () => {
    expect(r.html).toContain("data-noslash");
    const css = readFileSync(join(import.meta.dir, "Board.css"), "utf8");
    expect(css).toContain(".dec.tick textarea:not(.fedit)");
    expect(css).toContain(".frow textarea.fedit");
    expect(readFileSync(join(import.meta.dir, "shared/slash.js"), "utf8")).toContain('!t.hasAttribute("data-noslash")');
  });

  test("a card without editable rows renders as before: no box, no editable class", () => {
    const plain = build(card(`  tick: true\n  fields:\n    - label: Date\n      value: x\n      copy: true\n`)).html;
    expect(plain).not.toContain("data-fe=");
    expect(plain).not.toContain("frow editable");
  });

  test("two editable rows with one label are refused (an edit is exported under its label), and so is a non-boolean editable", () => {
    const dup = build(card(`  fields:\n    - label: A\n      value: x\n      editable: true\n    - label: A\n      value: y\n      editable: true\n`, two));
    expect(dup.code).toBe(1);
    expect(dup.err).toContain('two editable rows are both labelled "A"');
    const bad = build(card(`  fields:\n    - label: A\n      value: x\n      editable: "yes"\n`, two));
    expect(bad.code).toBe(1);
    expect(bad.err).toContain("fields[0].editable");
  });
});

describe("decision card fields: an editable row may start empty with a placeholder", () => {
  const two = `    - pick: "A"\n      effect: "a"\n    - pick: "B"\n      effect: "b"`;
  test("value \"\" and a placeholder give an empty box that shows the hint", () => {
    const r = build(card(`  fields:\n    - label: D\n      value: ""\n      editable: true\n      placeholder: "Write it here"\n`, two));
    expect(r.code).toBe(0);
    expect(r.html).toContain('data-orig="" data-noslash placeholder="Write it here" rows="1" spellcheck="false" aria-label="D"></textarea>');
  });

  test("a row that is not editable still needs a value, and an empty editable one needs none", () => {
    const bad = build(card(`  fields:\n    - label: D\n      value: ""\n`, two));
    expect(bad.code).toBe(1);
    expect(bad.err).toContain("must be a non-empty string");
    expect(build(card(`  fields:\n    - label: D\n      value: ""\n      editable: true\n`, two)).code).toBe(0);
  });
});
