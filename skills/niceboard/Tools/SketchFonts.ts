// Runs before Excalidraw loads. Excalidraw builds its FontFace sources from EXCALIDRAW_ASSET_PATH,
// which defaults to a CDN; a board is a local file read offline, so every font URL it asks for is
// rewritten to the data URL the page embedded in window.__BRAINSTORM_FONTS, keyed by file name.
declare global {
  interface Window {
    __BRAINSTORM_FONTS?: Record<string, string>
    EXCALIDRAW_ASSET_PATH?: string
  }
}

window.EXCALIDRAW_ASSET_PATH = "./brainstorm-offline/"

const Native = window.FontFace
const fonts = () => window.__BRAINSTORM_FONTS ?? {}

function rewrite(source: string | BufferSource): string | BufferSource {
  if (typeof source !== "string") return source
  return source.replace(/url\((["']?)([^)"']+)\1\)/g, (whole, _q, url: string) => {
    const name = url.split("/").pop()!.split("?")[0]!
    const data = fonts()[name]
    return data ? `url(${data})` : whole
  })
}

class OfflineFontFace extends Native {
  constructor(family: string, source: string | BufferSource, descriptors?: FontFaceDescriptors) {
    super(family, rewrite(source), descriptors)
  }
}

window.FontFace = OfflineFontFace as typeof FontFace

export {}
