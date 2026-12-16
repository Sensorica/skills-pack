// The in-place refresh fetches the board from the address the page was opened at, so it works at the root,
// in a subfolder, and under a host prefix such as SoushUI's /boards/<root>/, instead of rebuilding the address
// from the file name (which 404s under a prefix and turns a nested "/" into %2F).
import { expect, test } from "bun:test"
import { Window } from "happy-dom"
import { inject } from "./Live.ts"

const BOARD = `<!doctype html><html><head><title>t</title></head><body><nav class="bar"><span id="saved"></span></nav>
<script>window.BRAINSTORM_KEY="brainstorm:x.html";</script></body></html>`

async function fetched(file: string, url: string) {
  const out = inject(BOARD, file, "1")
  const script = out.slice(out.lastIndexOf("<script>(function(){var D=") + 8, out.lastIndexOf("</script>"))
  const w = new Window({ url }) as any
  w.document.write(out.replace(/<script[\s\S]*?<\/script>/g, ""))
  const seen: string[] = []
  let tick: () => void = () => {}
  const fetch = (u: string) => {
    seen.push(u)
    const body = u.startsWith("/live/version") ? "2" : u.startsWith("/live/") ? "[]" : `${out}<script>var V="1",C=0</script>`
    return Promise.resolve({ ok: true, json: () => Promise.resolve(u.startsWith("/live/") ? [] : {}), text: () => Promise.resolve(body) })
  }
  const G = ["window", "document", "location", "localStorage", "fetch", "setInterval"]
  new Function(...G, script)(w, w.document, w.location, w.localStorage, fetch, (f: () => void) => { if (String(f).includes("/live/version")) tick = f; return 0 })
  for (let i = 0; i < 5; i++) await Promise.resolve()
  await Bun.sleep(0)
  return { seen, board: () => seen.filter((u) => !u.startsWith("/live/")), tick, settle: async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); await Bun.sleep(0) } }
}

test("at the root, the baseline is fetched from the board's own address", async () => {
  const { board } = await fetched("x.html", "http://127.0.0.1/x.html")
  expect(board()).toEqual(["/x.html"])
})

test("in a subfolder, the slash stays a slash", async () => {
  const { board } = await fetched("sub/dir/x.html", "http://127.0.0.1/sub/dir/x.html")
  expect(board()).toEqual(["/sub/dir/x.html"])
})

test("under a host prefix, the baseline is fetched under that prefix", async () => {
  const { board } = await fetched("sub/x.html", "http://127.0.0.1/boards/proj/sub/x.html")
  expect(board()).toEqual(["/boards/proj/sub/x.html"])
})

test("a new version under a prefix patches from the prefixed address", async () => {
  const r = await fetched("sub/x.html", "http://127.0.0.1/boards/proj/sub/x.html")
  r.tick()
  await r.settle()
  expect(r.board().slice(1)).toEqual(["/boards/proj/sub/x.html"])
})
