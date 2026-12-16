// Browser entry bundled by Board.ts into the page when it needs Excalidraw: the sketch wall and
// "edit as sketch" on flowcharts. It exposes one global, window.BrainstormSketch, so the page's
// plain script never imports anything.
import "./SketchFonts"
import { createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { Excalidraw, convertToExcalidrawElements, exportToBlob, restoreElements } from "@excalidraw/excalidraw"
import { parseMermaidToExcalidraw } from "@excalidraw/mermaid-to-excalidraw"

type Scene = { elements: readonly unknown[]; files?: Record<string, unknown> }
type MountOptions = {
  initial?: Scene | null
  /** Kept for callers; the canvas is always light (see CANVAS_BG). */
  dark?: boolean
  /** The scene's own background colour, else CANVAS_BG. */
  background?: string
  /** Grid cell in scene units (the scene's own, else 20). Grid mode is on, so shapes snap. */
  gridSize?: number
  onChange?: (scene: Scene) => void
  /** Library to show: saved items when the reader changed it, else the board's generated kit. */
  library?: { saved?: readonly unknown[] | null; kit?: LibrarySpec[] }
  onLibraryChange?: (items: readonly unknown[]) => void
}

/**
 * Why the canvas is always light. Excalidraw's dark theme is not a palette: it draws the whole scene through the
 * canvas filter `invert(93%) hue-rotate(180deg)` (THEME_FILTER in the package), so every fill the author chose
 * flips to a muddy dark tone and no prop changes that. `theme: "light"` is the one supported way to keep the
 * original fills, and a warm off-white sheet on a dark board reads as paper laid on the table.
 */
const CANVAS_BG = "#faf6ec"

const roots = new WeakMap<HTMLElement, Root>()

function mount(el: HTMLElement, opts: MountOptions = {}) {
  roots.get(el)?.unmount()
  const root = createRoot(el)
  roots.set(el, root)
  let api: any = null
  let ready: (a: any) => void
  const apiReady = new Promise<any>((r) => (ready = r))
  let timer: ReturnType<typeof setTimeout> | undefined
  let libraryReady = false
  root.render(
    createElement(Excalidraw as any, {
      excalidrawAPI: (a: any) => { api = a; ready(a) },
      // A promise: Excalidraw waits for it, which lets the library be measured in Excalifont.
      initialData: (async () => {
        const lib = opts.library
        let libraryItemsData: readonly unknown[] = lib?.saved?.length ? lib.saved : []
        if (!libraryItemsData.length && lib?.kit?.length) {
          await preloadFonts()
          libraryItemsData = libraryItems(lib.kit)
        }
        setTimeout(() => { libraryReady = true; el.dataset.libraryItems = String(libraryItemsData.length) }, 0)
        return {
          elements: (opts.initial?.elements ?? []) as any,
          files: (opts.initial?.files ?? {}) as any,
          // the library opens docked beside the canvas, so the board's components are in view from the start
          appState: { theme: "light", viewBackgroundColor: opts.background ?? CANVAS_BG, gridModeEnabled: true, gridSize: opts.gridSize ?? 20, openSidebar: { name: "default", tab: "library" }, defaultSidebarDockedPreference: true },
          libraryItems: libraryItemsData as any,
          scrollToContent: true,
        }
      })(),
      theme: "light",
      UIOptions: { dockedSidebarBreakpoint: 0 },
      onLibraryChange: (items: readonly unknown[]) => { if (libraryReady) opts.onLibraryChange?.(items) },
      onChange: (elements: readonly unknown[], _state: unknown, files: Record<string, unknown>) => {
        clearTimeout(timer)
        timer = setTimeout(() => opts.onChange?.({ elements: elements.filter((e: any) => !e.isDeleted), files }), 400)
      },
    }),
  )
  return {
    unmount: () => root.unmount(),
    /** Load a scene built after Excalifont is ready, so text is measured in the font it renders in. */
    load: async (produce: () => Scene | Promise<Scene>, page?: { background?: string; gridSize?: number }) => {
      const a = await apiReady
      const scene = await produce()
      // files first: an image element must find its data when it is added
      if (scene.files && Object.keys(scene.files).length) a.addFiles(Object.values(scene.files))
      const app: Record<string, unknown> = {}
      if (page?.background) app.viewBackgroundColor = page.background
      if (page?.gridSize) app.gridSize = page.gridSize
      a.updateScene({ elements: scene.elements, ...(Object.keys(app).length ? { appState: app } : {}) })
      // Excalidraw registers a font face only once a scene uses it, so text converted before this
      // point was measured in a fallback font and renders clipped. Load the faces the scene just
      // registered, then re-measure every text element in the real font.
      await fontsReady()
      a.updateScene({ elements: restoreElements(a.getSceneElements(), null, { refreshDimensions: true, repairBindings: true }) })
      a.scrollToContent(undefined, { fitToContent: true })
      const settled: Scene = { elements: a.getSceneElements(), files: a.getFiles() }
      opts.onChange?.(settled)
      // the caller keeps this as the scene's baseline: what the board put there, not the reader
      return settled
    },
    /** The Excalidraw API, for a test page that selects and measures elements (BoardRuntime exposes it only under ?sketchtest). */
    api: () => api,
    png: async () => (api ? exportToBlob({ elements: api.getSceneElements(), files: api.getFiles(), mimeType: "image/png" }) : null),
    scene: (): Scene | null => (api ? { elements: api.getSceneElements(), files: api.getFiles() } : null),
  }
}

/**
 * Register Excalifont from the page's embedded data before anything is measured. Excalidraw adds
 * its own faces only once a scene uses the font, too late for text built ahead of the scene.
 */
let preloaded: Promise<unknown> | null = null
function preloadFonts() {
  preloaded ??= Promise.all(
    Object.entries(window.__BRAINSTORM_FONTS ?? {})
      .filter(([name]) => name.startsWith("Excalifont") || name.startsWith("Nunito"))
      .map(([name, url]) => {
        const face = new FontFace(name.startsWith("Nunito") ? "Nunito" : "Excalifont", `url(${url})`)
        document.fonts.add(face)
        return face.load().catch(() => null)
      }),
  )
  return preloaded
}

async function fontsReady() {
  await preloadFonts()
  await Promise.all(["20px Excalifont", "20px Assistant", "20px Nunito"].map((f) => document.fonts.load(f).catch(() => [])))
  await document.fonts.ready
}

async function fromMermaid(source: string): Promise<Scene> {
  const { elements, files } = await parseMermaidToExcalidraw(source, { themeVariables: { fontSize: "18px" } } as any)
  return { elements: convertToExcalidrawElements(elements as any, { regenerateIds: true }), files: files ?? {} }
}

export type SeedItem = { text: string; shape?: "rectangle" | "ellipse" | "diamond" | "text"; link?: string; color?: string }

const SEED_COLORS = ["#ffec99", "#ffc9c9", "#b2f2bb", "#a5d8ff", "#eebefa", "#ffd8a8"]

/** Lay seed items out on a loose grid: shapes carry their text as a bound label, links stay clickable. */
function fromSeed(items: SeedItem[]): Scene {
  const skeleton = items.map((it, i) => {
    const x = (i % 4) * 270 + (i % 2) * 12
    const y = Math.floor(i / 4) * 180 + (i % 3) * 10
    if (it.shape === "text") return { type: "text", x, y, text: it.text, fontSize: 22, link: it.link ?? null }
    return {
      type: it.shape ?? "rectangle", x, y, width: 230, height: 120,
      backgroundColor: it.color ?? SEED_COLORS[i % SEED_COLORS.length], fillStyle: "solid", roundness: { type: 3 },
      label: { text: it.text, fontSize: 18 }, link: it.link ?? null,
    }
  })
  return { elements: convertToExcalidrawElements(skeleton as any, { regenerateIds: true }), files: {} }
}

/**
 * A real Excalidraw scene, kept where it was drawn: no grid, no re-layout. restoreElements only repairs
 * what the file may lack (versions, bindings); positions and sizes pass through untouched.
 */
function fromScene(scene: Scene): Scene {
  return { elements: restoreElements(scene.elements as any, null, { repairBindings: true }), files: scene.files ?? {} }
}

export type LibrarySpec = SeedItem & { name: string }

/**
 * One library item per spec: a single shape with its text bound as a label, placed at the origin.
 * The library shows each item as a thumbnail, so the label is short and large against a compact
 * shape: a 230 px card with 18 px text shrank to unreadable in a 55 px cell.
 */
function libraryItems(specs: LibrarySpec[]) {
  const short = (t: string) => (t.length > 34 ? t.slice(0, 33).trimEnd() + "…" : t)
  return specs.map((s, i) => {
    const shape = s.shape === "text"
      ? { type: "text", x: 0, y: 0, text: short(s.text), fontSize: 32 }
      : { type: s.shape ?? "rectangle", x: 0, y: 0, width: 220, height: 110, backgroundColor: s.color ?? SEED_COLORS[i % SEED_COLORS.length], fillStyle: "solid", roundness: { type: 3 }, label: { text: short(s.text), fontSize: 28 } }
    return {
      id: `brainstorm-${i}`,
      status: "unpublished" as const,
      created: 0,
      name: s.name,
      elements: convertToExcalidrawElements([shape] as any, { regenerateIds: true }),
    }
  })
}

;(window as any).BrainstormSketch = { mount, fromMermaid, fromSeed, fromScene }
