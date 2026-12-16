// shared/dialog.js: the board's own confirm and alert, in place of the browser's. Driven in happy-dom on the module alone.
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { DIALOG_CSS, DIALOG_JS } from "./dialog.ts"

function setup() {
  const w = new Window({ url: "http://localhost/b.html", width: 800, height: 600 }) as any
  w.document.write(`<button id="trigger">Clear</button><button id="other">Other</button>`)
  new Function("window", "document", DIALOG_JS)(w, w.document)
  const d = w.document
  const key = (k: string, extra: any = {}, on: any = d.activeElement || d.body) => on.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...extra }))
  const box = () => d.querySelector(".nbdlg")
  const settle = () => new Promise(r => setTimeout(r, 0))
  return { w, d, key, box, settle }
}

describe("NB.dialog.confirm", () => {
  test("opens a labelled, described alertdialog and resolves true on Confirm", async () => {
    const { w, d, box } = setup()
    const p = w.NB.dialog.confirm({ title: "Clear this board", message: "Clear everything?", confirmLabel: "Clear all" })
    const b = box()
    expect(b.getAttribute("role")).toBe("alertdialog")
    expect(b.getAttribute("aria-modal")).toBe("true")
    expect(d.getElementById(b.getAttribute("aria-labelledby")).textContent).toBe("Clear this board")
    expect(d.getElementById(b.getAttribute("aria-describedby")).textContent).toBe("Clear everything?")
    const ok = b.querySelector(".nbdlg-ok")
    expect(ok.textContent).toBe("Clear all")
    expect(d.activeElement).toBe(ok)
    ok.click()
    expect(await p).toBe(true)
    expect(box()).toBeNull()
  })

  test("Cancel resolves false", async () => {
    const { w, box } = setup()
    const p = w.NB.dialog.confirm({ message: "x" })
    ;[...box().querySelectorAll("button")].find((x: any) => x.textContent === "Cancel").click()
    expect(await p).toBe(false)
  })

  test("Escape cancels, Enter confirms", async () => {
    const a = setup()
    const p1 = a.w.NB.dialog.confirm({ message: "x" })
    a.key("Escape")
    expect(await p1).toBe(false)
    const p2 = a.w.NB.dialog.confirm({ message: "x" })
    a.key("Enter")
    expect(await p2).toBe(true)
    expect(a.box()).toBeNull()
  })

  test("Enter on the Cancel button presses Cancel, it does not confirm", async () => {
    const { w, d, box, key } = setup()
    const p = w.NB.dialog.confirm({ message: "x" })
    const cancel = [...box().querySelectorAll("button")].find((x: any) => x.textContent === "Cancel")
    cancel.focus()
    key("Enter", {}, cancel)
    expect(box()).not.toBeNull() // Enter alone did not close it: the button's own click does
    cancel.click()
    expect(await p).toBe(false)
  })

  test("Tab stays inside the dialog in both directions", async () => {
    const { w, d, box, key } = setup()
    const p = w.NB.dialog.confirm({ message: "x" })
    const [cancel, ok] = box().querySelectorAll("button")
    expect(d.activeElement).toBe(ok)
    key("Tab")
    expect(d.activeElement).toBe(cancel)
    key("Tab")
    expect(d.activeElement).toBe(ok)
    key("Tab", { shiftKey: true })
    expect(d.activeElement).toBe(cancel)
    // the focus never reached the page behind it
    expect(d.activeElement.id).not.toBe("trigger")
    key("Escape"); await p
  })

  test("the focus returns to the element that had it", async () => {
    const { w, d, key } = setup()
    const t = d.getElementById("trigger"); t.focus()
    const p = w.NB.dialog.confirm({ message: "x" })
    expect(d.activeElement).not.toBe(t)
    key("Escape"); await p
    expect(d.activeElement).toBe(t)
  })

  test("a click on the backdrop cancels, a click inside the dialog does not", async () => {
    const { w, d, box } = setup()
    const p = w.NB.dialog.confirm({ message: "x" })
    box().querySelector(".nbdlg-msg").dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true }))
    expect(box()).not.toBeNull()
    d.querySelector(".nbdlg-back").dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true }))
    expect(await p).toBe(false)
  })

  test("does not block: the page keeps running while it is open, and a second call waits its turn", async () => {
    const { w, d, box, key, settle } = setup()
    let ticked = false
    setTimeout(() => { ticked = true }, 0)
    const p1 = w.NB.dialog.confirm({ message: "first" })
    const p2 = w.NB.dialog.confirm({ message: "second" })
    await settle()
    expect(ticked).toBe(true)
    expect(d.querySelectorAll(".nbdlg").length).toBe(1)
    expect(box().querySelector(".nbdlg-msg").textContent).toBe("first")
    key("Escape")
    expect(await p1).toBe(false)
    await settle()
    expect(box().querySelector(".nbdlg-msg").textContent).toBe("second")
    key("Enter")
    expect(await p2).toBe(true)
  })

  test("takes the message as a plain string, and shows it as text, never as markup", async () => {
    const { w, d, box, key } = setup()
    const p = w.NB.dialog.confirm("<img src=x onerror=alert(1)>")
    expect(box().querySelector(".nbdlg-msg").textContent).toBe("<img src=x onerror=alert(1)>")
    expect(d.querySelector(".nbdlg img")).toBeNull()
    key("Escape"); await p
  })
})

describe("NB.dialog.alert", () => {
  test("a dialog role with one OK button; OK, Enter and Escape all settle it", async () => {
    for (const how of ["click", "Enter", "Escape"]) {
      const { w, box, key } = setup()
      const p = w.NB.dialog.alert({ title: "Diagram", message: "Could not convert" })
      expect(box().getAttribute("role")).toBe("dialog")
      expect(box().querySelectorAll("button").length).toBe(1)
      if (how === "click") box().querySelector("button").click(); else key(how)
      expect(await p).toBeUndefined()
      expect(box()).toBeNull()
    }
  })
})

describe("the module as the page carries it", () => {
  test("uses the board's tokens and respects reduced motion and print", () => {
    for (const t of ["--panel", "--ink", "--line", "--accent"]) expect(DIALOG_CSS).toContain(`var(${t}`)
    expect(DIALOG_CSS).toContain("prefers-reduced-motion: no-preference")
    expect(DIALOG_CSS).toContain("@media print")
  })
  test("installs once: a second inline run keeps the first", () => {
    const { w } = setup()
    const first = w.NB.dialog
    new Function("window", "document", DIALOG_JS)(w, w.document)
    expect(w.NB.dialog).toBe(first)
  })
})
