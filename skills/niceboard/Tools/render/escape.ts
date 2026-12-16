/** HTML escaping, in a module of its own so the highlighter and the renderer can both use it without importing each other. */
export function escapeHtml(s: string): string {
  // The double quote matters as much as `<`: without it, a URL containing one closes the
  // `href="…"` and opens an attribute, which rendered `<a href="a"onfocus=alert(1">x</a>` from
  // `[x](a"onfocus=alert(1)"y)`.
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}
