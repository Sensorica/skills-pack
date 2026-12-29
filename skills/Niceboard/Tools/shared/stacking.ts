// Reads a built page's stylesheet for the z-index the cascade gives a selector: the last rule naming it wins,
// as in the browser, and a `var(--name, N)` reads the page's last `--name` or N. Used by the tests that hold the "new" badges and the comment pins between the page content and its sticky bar.
export function zIndexOf(html: string, selector: string): number {
  const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n")
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const hits = [...css.matchAll(new RegExp(`(?:^|[}\\s,])${esc}\\s*\\{([^}]*)\\}`, "g"))].map((m) => m[1].match(/z-index:\s*(?:(-?\d+)|var\(--([\w-]+)\s*,\s*(-?\d+)\))/)).filter(Boolean) as RegExpMatchArray[]
  if (!hits.length) throw new Error(`no z-index for ${selector}`)
  const [, n, name, fallback] = hits[hits.length - 1]
  if (n !== undefined) return Number(n)
  // z-index: var(--name, N): the page's last declaration of --name, else N
  const set = [...css.matchAll(new RegExp(`--${name}\\s*:\\s*(-?\\d+)`, "g"))]
  return Number(set.length ? set[set.length - 1][1] : fallback)
}

/** Every z-index the page's stylesheet sets, for checking a layer against all the others. */
export function zIndexes(html: string): number[] {
  const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n")
  return [...css.matchAll(/z-index:\s*(-?\d+)/g)].map((m) => Number(m[1]))
}
