// #109: "Markdown real time preview, no split, for the replies." shared/mdlive.js styles the
// Markdown where it is typed and keeps the textarea as the value store, so what leaves is what was typed.
import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildBoard, parseBoard } from "../Board.ts"

const SRC = readFileSync(join(import.meta.dir, "mdlive.js"), "utf8")
const load = () => {
  const w = new Window({ url: "http://localhost/x.html" }) as any
  new Function("window", SRC)(w)
  return w
}
const text = (w: any, html: string) => { const d = w.document.createElement("div"); d.innerHTML = html; return d.textContent }

describe("the Markdown is styled where it is typed, and nothing typed changes (#109)", () => {
  const w = load(), md = w.NB.mdLive
  const CORPUS = [
    "# Title", "## A *mixed* **heading**", "- a point", "  1. a numbered one", "> a quote with `code`", "**bold** and *italic* and __b__ and _i_",
    "see [the docs](https://example.org/a_b) or https://example.org/x", "thanks @ada and (@ceri)", "```ts\nconst a = <b> & 1\n```", "---",
    "", "  two  spaces  stay  ", "a < b > c & \"d\"", "unclosed **bold and `tick", "#not a heading", "email a@b.c is not a mention",
  ]
  for (const t of CORPUS) test(`its text is the source exactly: ${JSON.stringify(t).slice(0, 40)}`, () => {
    expect(text(w, md.html(t))).toBe(t)
  })
  test("each construct carries its style", () => {
    const h = md.html("# Title\n- point\n**b** *i* `c` [l](u) @who\n> q")
    expect(h).toContain('class="md-line md-h md-h1"')
    expect(h).toContain('<span class="md-bullet">-</span>')
    expect(h).toContain('<b class="md-b">')
    expect(h).toContain('<i class="md-i">')
    expect(h).toContain('<code class="md-code">')
    expect(h).toContain('<span class="md-a">')
    expect(h).toContain('<span class="md-at">@who</span>')
    expect(h).toContain('class="md-line md-q"')
    // the markers stay on screen, dimmed: the source is what the reader writes and what leaves
    expect(h).toContain('<span class="md-m"># </span>')
    expect(md.html("a@b.c")).not.toContain("md-at")
  })
})

describe("the live box and its textarea stay one value (#109)", () => {
  const setup = () => {
    const w = load()
    w.document.body.innerHTML = '<div class="reply"><textarea class="reply-box" placeholder="Write here"></textarea></div>'
    const ta = w.document.querySelector("textarea")
    const live = w.NB.mdLive.attach(ta, { className: "reply-live" })
    return { w, ta, box: live.box }
  }
  test("the box takes the textarea's place, and the page still finds the textarea by its class", () => {
    const { w, ta, box } = setup()
    expect(ta.hidden).toBe(true)
    expect(box.getAttribute("contenteditable")).toBe("plaintext-only")
    expect(box.classList.contains("reply-live")).toBe(true)
    expect(w.document.querySelector(".reply-box")).toBe(ta)
    expect(box.dataset.placeholder).toBe("Write here")
  })
  test("a placeholder changed on the textarea after the box took its place is the one the box shows", async () => {
    const { w, ta, box } = setup()
    ta.setAttribute("placeholder", "General comments for Hermes (Salt)")
    await new Promise((r) => setTimeout(r, 0))
    expect([box.dataset.placeholder, box.getAttribute("aria-placeholder")]).toEqual(["General comments for Hermes (Salt)", "General comments for Hermes (Salt)"])
    ta.removeAttribute("placeholder")
    await new Promise((r) => setTimeout(r, 0))
    expect([box.dataset.placeholder ?? null, box.getAttribute("aria-placeholder")]).toEqual([null, null])
    void w
  })
  test("typing in the box becomes the textarea's value and fires its input; a value set on the textarea redraws the box", () => {
    const { w, ta, box } = setup()
    let heard = 0
    ta.addEventListener("input", () => heard++)
    box.textContent = "# Hi\n\nThanks  @ceri"
    box.dispatchEvent(new w.Event("input", { bubbles: true }))
    expect(ta.value).toBe("# Hi\n\nThanks  @ceri")
    expect(heard).toBe(1)
    expect(box.querySelector(".md-h1")).not.toBeNull()
    ta.value = "**saved**"
    expect(box.textContent).toBe("**saved**")
    expect(box.querySelector(".md-b")).not.toBeNull()
  })
  // demo#563: the textarea is hidden, so its own caret is one nobody sees. A page that asks it where the caret is, or puts
  // the caret somewhere, must reach the box the reader types in.
  test("the textarea's selection API reads and moves the caret of the box the reader sees", () => {
    const { w, ta, box } = setup()
    const caret = () => { const s = w.getSelection(), r = s.getRangeAt(0), pre = r.cloneRange(); pre.selectNodeContents(box); pre.setEnd(r.startContainer, r.startOffset); return pre.toString().length }
    ta.value = "see /Nix and more"
    ta.focus()
    ta.setSelectionRange(9, 9)
    expect(caret()).toBe(9)
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([9, 9])
    ta.setSelectionRange(4, 8)
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([4, 8])
    expect(w.getSelection().toString()).toBe("/Nix")
    // out of range is clamped, as the browser's own does
    ta.setSelectionRange(99, 99)
    expect(ta.selectionStart).toBe(ta.value.length)
    // a caret the reader moves in the box is the one the textarea reports
    const text = box.querySelector(".md-line").firstChild
    const r = w.document.createRange(); r.setStart(text, 2); r.collapse(true); w.getSelection().removeAllRanges(); w.getSelection().addRange(r)
    expect(ta.selectionStart).toBe(2)
  })

  test("the keyboard pattern: Enter and Shift+Enter are a new line, only Ctrl+Enter or Cmd+Enter submits, and never as a newline", () => {
    const { w, ta, box } = setup()
    ta.value = "ab"
    let submits = 0
    ta.addEventListener("keydown", (e: any) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submits++ })
    for (const mod of [{}, { shiftKey: true }]) {
      const k = new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...mod })
      box.dispatchEvent(k)
      // a plain or shifted Enter is the box's own: it is not stopped, and the beforeinput that follows writes the newline
      expect(k.defaultPrevented).toBe(false)
    }
    expect(submits).toBe(0)
    for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
      const k = new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...mod })
      box.dispatchEvent(k)
      // the submit reaches the page, and its default (a newline in the box) never happens
      expect(k.defaultPrevented).toBe(true)
    }
    expect(submits).toBe(2)
    expect(ta.value).toBe("ab")
  })

  test("Enter and Shift+Enter write a newline character, never a block, and the page's keys hear the box", () => {
    const { w, ta, box } = setup()
    ta.value = "ab"
    for (const type of ["insertParagraph", "insertLineBreak"]) {
      const ev = new w.InputEvent("beforeinput", { inputType: type, bubbles: true, cancelable: true })
      box.dispatchEvent(ev)
      expect(ev.defaultPrevented).toBe(true)
    }
    expect(ta.value.split("\n")).toHaveLength(3)
    // no block and no break carries text: the one end <br> only makes a last empty line drawable
    expect(box.querySelector("div, br:not(.md-end)")).toBeNull()
    expect(box.textContent).toBe(ta.value)
    let keys = ""
    ta.addEventListener("keydown", (e: any) => { keys += (e.ctrlKey ? "C-" : "") + e.key; if (e.ctrlKey) e.preventDefault() })
    const k = new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })
    box.dispatchEvent(k)
    expect(keys).toBe("C-Enter")
    expect(k.defaultPrevented).toBe(true)
  })
})

describe("the box edits as a textarea does (#109 pre-open review)", () => {
  const setup = () => {
    const w = load()
    w.document.body.innerHTML = '<textarea class="reply-box"></textarea>'
    const ta = w.document.querySelector("textarea"), box = w.NB.mdLive.attach(ta, { className: "reply-live" }).box
    box.focus()
    return { w, ta, box }
  }
  /** select [a, b) of the box's text */
  const select = (w: any, box: any, a: number, b: number) => {
    const walk = w.document.createTreeWalker(box, 4), at = (n: number) => { let node, left = n; walk.currentNode = box; while ((node = walk.nextNode())) { if (left <= node.length) return [node, left]; left -= node.length } return [box, box.childNodes.length] }
    const [n1, o1] = at(a), [n2, o2] = at(b), r = w.document.createRange(); r.setStart(n1, o1); r.setEnd(n2, o2)
    const s = w.document.getSelection(); s.removeAllRanges(); s.addRange(r)
  }
  test("Enter over a selection replaces it with the newline", () => {
    const { w, ta, box } = setup()
    ta.value = "one two three"
    select(w, box, 4, 7)
    box.dispatchEvent(new w.InputEvent("beforeinput", { inputType: "insertParagraph", bubbles: true, cancelable: true }))
    expect(ta.value).toBe("one \n three")
  })
  test("a paste replaces the selection, as plain text, non-breaking spaces kept", () => {
    const { w, ta, box } = setup()
    ta.value = "Bonjour X !"
    select(w, box, 8, 9)
    const ev = new w.Event("paste", { bubbles: true, cancelable: true }) as any
    ev.clipboardData = { getData: () => "Ceri\u00a0:" }
    box.dispatchEvent(ev)
    expect(ta.value).toBe("Bonjour Ceri\u00a0: !")
    // and the next edit keeps it: the box's text is the source, character for character
    box.dispatchEvent(new w.Event("input", { bubbles: true }))
    expect(ta.value).toBe("Bonjour Ceri\u00a0: !")
  })
  test("a pasted \\r\\n or \\r is a newline, and the caret lands right after the paste (#271 follow-up)", () => {
    for (const clip of ["one\r\ntwo\r\nthree", "one\rtwo\rthree"]) {
      const { w, ta, box } = setup()
      ta.value = "[] end"
      select(w, box, 1, 1)
      const ev = new w.Event("paste", { bubbles: true, cancelable: true }) as any
      ev.clipboardData = { getData: () => clip }
      box.dispatchEvent(ev)
      expect(ta.value).toBe("[one\ntwo\nthree] end")
      // the next key goes where the caret is: right after the paste, before the bracket
      box.dispatchEvent(new w.InputEvent("beforeinput", { inputType: "insertParagraph", bubbles: true, cancelable: true }))
      expect(ta.value).toBe("[one\ntwo\nthree\n] end")
    }
  })
  test("undo and redo restore each step, from the keyboard and from the browser's history input", () => {
    const { w, ta, box } = setup()
    ta.value = "a"
    box.textContent = "ab"; box.dispatchEvent(new w.Event("input", { bubbles: true }))
    select(w, box, 2, 2)
    box.dispatchEvent(new w.InputEvent("beforeinput", { inputType: "insertLineBreak", bubbles: true, cancelable: true }))
    expect(ta.value).toBe("ab\n")
    box.dispatchEvent(new w.KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }))
    expect(ta.value).toBe("ab")
    box.dispatchEvent(new w.InputEvent("beforeinput", { inputType: "historyRedo", bubbles: true, cancelable: true }))
    expect(ta.value).toBe("ab\n")
    box.dispatchEvent(new w.InputEvent("beforeinput", { inputType: "historyUndo", bubbles: true, cancelable: true }))
    expect(ta.value).toBe("ab")
    // typing right after an undo is a new step: redo has nothing stale left to bring back
    box.textContent = "abc"; box.dispatchEvent(new w.Event("input", { bubbles: true }))
    box.dispatchEvent(new w.KeyboardEvent("keydown", { key: "y", ctrlKey: true, bubbles: true, cancelable: true }))
    expect(ta.value).toBe("abc")
    box.dispatchEvent(new w.KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }))
    expect(ta.value).toBe("ab")
  })
  test("a composition (an IME, a dead key) is never redrawn while it is open, and is kept when it ends", () => {
    const { w, ta, box } = setup()
    ta.value = "caf"
    box.dispatchEvent(new w.Event("compositionstart", { bubbles: true }))
    const kept = box.firstChild
    box.textContent = "café"
    const node = box.firstChild
    box.dispatchEvent(new w.InputEvent("input", { bubbles: true, isComposing: true } as any))
    // the textarea follows, the box's nodes are left to the composition
    expect(ta.value).toBe("café")
    expect(box.firstChild).toBe(node)
    box.dispatchEvent(new w.Event("compositionend", { bubbles: true }))
    expect(ta.value).toBe("café")
    expect(box.textContent).toBe("café")
    expect(kept === null || kept !== box.firstChild).toBe(true)
  })
  test("a key pressed in the box reaches the document once, and the textarea's own listeners too", () => {
    const { w, ta, box } = setup()
    let doc = 0, own = 0
    w.document.addEventListener("keydown", () => doc++)
    ta.addEventListener("keydown", () => own++)
    box.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    expect([doc, own]).toEqual([1, 1])
  })
  test("the box is named and described as its textarea was", () => {
    const w = load()
    w.document.body.innerHTML = '<span id="l">Reply</span><textarea aria-labelledby="l" aria-describedby="d" placeholder="Write here"></textarea>'
    const box = w.NB.mdLive.attach(w.document.querySelector("textarea")).box
    expect([box.getAttribute("aria-labelledby"), box.getAttribute("aria-describedby"), box.getAttribute("aria-placeholder")]).toEqual(["l", "d", "Write here"])
  })
})

describe("on a facts board, the reply leaves as typed (#109)", () => {
  const FACTS = "---\nlive: false\n---\n# Facts\n\n## Your reply\n\n```board-reply\nto: \"Ceri on #9\"\n```\n"
  test("the reply box is live, and Send carries the Markdown source verbatim", () => {
    const dir = mkdtempSync(join(tmpdir(), "mdlive-"))
    writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
    const html = buildBoard(parseBoard(FACTS), { out: join(dir, "f.html"), source: "f.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true, drawer: false })
    expect(html).toContain(".mdlive .md-h1")
    const w = new Window({ url: "http://localhost/f.html" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    w.BRAINSTORM_KEY = "brainstorm:f.html"
    const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
    // every script the page runs, in order, as the browser would
    for (const m of html.matchAll(/<script(?: type="module")?>\n?([\s\S]*?)<\/script>/g)) {
      try { new Function(...GLOBALS, m[1]!)(...GLOBALS.map((k) => (k === "window" ? w : w[k]))) } catch (e) { if (!/BRAINSTORM|__BRAINSTORM|Excalidraw|import/.test(String(e))) throw e }
    }
    const box = w.document.querySelector(".mdlive.reply-live")
    expect(box).not.toBeNull()
    const typed = "## Thanks\n\n- one  point\n- **two**\n\nSee [the PR](https://github.com/o/r/pull/9), @ceri.\n"
    box.textContent = typed
    box.dispatchEvent(new w.Event("input", { bubbles: true }))
    expect(w.document.querySelector(".reply-box").value).toBe(typed)
    expect(w.brainstormAnswers()).toContain("### My reply to Ceri on #9\n\n" + typed.replace(/\s+$/, ""))
  })
})

describe("a browser without plaintext-only editing, and a label for the textarea (#271 follow-ups)", () => {
  test("where plaintext-only is not supported (Firefox before 136) the textarea stays, visible and untouched", () => {
    const w = load()
    const desc = Object.getOwnPropertyDescriptor(w.HTMLElement.prototype, "contentEditable")!
    // happy-dom shares element prototypes between windows: the stub is put back, or it reaches every later test
    Object.defineProperty(w.HTMLElement.prototype, "contentEditable", { configurable: true, get: desc.get, set(v: string) { if (v === "plaintext-only") throw new w.DOMException("not supported", "SyntaxError"); desc.set!.call(this, v) } })
    try {
      w.document.body.innerHTML = '<textarea class="reply-box">kept</textarea>'
      const ta = w.document.querySelector("textarea")
      expect(w.NB.mdLive.attach(ta, { className: "reply-live" })).toBeNull()
      expect(ta.hidden).toBe(false)
      expect(!!w.document.querySelector(".mdlive")).toBe(false)
      expect(ta.value).toBe("kept")
    } finally { Object.defineProperty(w.HTMLElement.prototype, "contentEditable", desc) }
  })
  test("a browser that reads plaintext-only back as something else is treated the same", () => {
    const w = load()
    const desc = Object.getOwnPropertyDescriptor(w.HTMLElement.prototype, "contentEditable")!
    Object.defineProperty(w.HTMLElement.prototype, "contentEditable", { configurable: true, get() { return "inherit" }, set: desc.set })
    try {
      w.document.body.innerHTML = "<textarea></textarea>"
      expect(w.NB.mdLive.attach(w.document.querySelector("textarea"), {})).toBeNull()
    } finally { Object.defineProperty(w.HTMLElement.prototype, "contentEditable", desc) }
  })
  test("a <label for> names the box, and a click on it puts the caret in the box", () => {
    const w = load()
    w.document.body.innerHTML = '<label for="reply">Your reply</label><textarea id="reply"></textarea>'
    const ta = w.document.querySelector("textarea"), box = w.NB.mdLive.attach(ta, {}).box, label = w.document.querySelector("label")
    expect(label.id).toBeTruthy()
    expect(box.getAttribute("aria-labelledby")).toBe(label.id)
    label.click()
    expect(w.document.activeElement === box).toBe(true)
  })
  test("a label wrapping the textarea names the box too, a link in it still works, and a taken id is not reused", () => {
    const w = load()
    w.document.body.innerHTML = '<span id="mdlive-label">taken</span><label>Reply (<a href="#help">help</a>) <textarea></textarea></label>'
    const ta = w.document.querySelector("textarea"), box = w.NB.mdLive.attach(ta, {}).box, label = w.document.querySelector("label")
    expect(label.id).toBe("mdlive-label-1")
    expect(box.getAttribute("aria-labelledby")).toBe("mdlive-label-1")
    const a = w.document.querySelector("a"), ev = new w.MouseEvent("click", { bubbles: true, cancelable: true })
    a.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
  })
  test("a textarea named by aria-label keeps that name over its label", () => {
    const w = load()
    w.document.body.innerHTML = '<label for="r3">Reply</label><textarea id="r3" aria-label="Reply to Ceri on #9"></textarea>'
    const box = w.NB.mdLive.attach(w.document.querySelector("textarea"), {}).box
    expect(box.getAttribute("aria-label")).toBe("Reply to Ceri on #9")
    expect(box.getAttribute("aria-labelledby")).toBeNull()
  })
  test("a textarea already labelled by aria-labelledby keeps that name", () => {
    const w = load()
    w.document.body.innerHTML = '<span id="own">Own name</span><label for="r2">Other</label><textarea id="r2" aria-labelledby="own"></textarea>'
    const box = w.NB.mdLive.attach(w.document.querySelector("textarea"), {}).box
    expect(box.getAttribute("aria-labelledby")).toBe("own")
  })
})

