/**
 * The skill's theme: the tokens, and nothing else.
 *
 * **A theme is a fact, and two readers of a fact share its definition instead of rewriting it.**
 * One definition, two consumers: the document renderer and the boards.
 *
 * **This file carries no layout, which is what makes it shareable.** A document reads in one
 * 52rem column, a dashboard scans as a 104rem grid: the two layouts contradict each other and
 * neither belongs to the theme. What they share answers "which colour, which font", never
 * "where". A theme that starts carrying a grid becomes the shell of one of its callers, and the
 * other copies it: the very duplication this file exists to prevent, back by another door.
 *
 * Held by `theme.test.ts` on the tree itself rather than on intent: a "do not copy" rule held by
 * discipline lasts until the first hurried evening.
 */

/**
 * The default, in structured form, so `projectTheme.ts` can fall back on it token by token when a
 * project declares a floor but no semantic colours. It is not a second definition:
 * `projectTheme.test.ts` checks that every value here is the one `TOKENS` declares, so the two
 * cannot diverge without the suite saying so.
 */
export type Palette = {
  bg: string; panel: string; ink: string; dim: string; line: string
  accent: string; ok: string; warn: string; bad: string; idle: string
}

export const DEFAULT_LIGHT: Palette = {
  bg: "#f6f6f4", panel: "#ffffff", ink: "#1a1a18", dim: "#6b6b66", line: "#e0e0da",
  accent: "#2f5d8a", ok: "#2e7d44", warn: "#a86b1f", bad: "#aa3333", idle: "#8a8a84",
}

export const DEFAULT_DARK: Palette = {
  bg: "#15161a", panel: "#1c1e23", ink: "#e8e8e4", dim: "#9a9a94", line: "#2c2f36",
  accent: "#7aa8d6", ok: "#5fbf7d", warn: "#d4a04a", bad: "#e07070", idle: "#70737a",
}

/** The monospace stack, named once because two consumers set it. */
export const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace"

export const TOKENS = `:root{
  --bg:#f6f6f4; --panel:#fff; --ink:#1a1a18; --dim:#6b6b66; --line:#e0e0da;
  --accent:#2f5d8a; --ok:#2e7d44; --warn:#a86b1f; --bad:#a33; --idle:#8a8a84;
  --mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
}
@media (prefers-color-scheme:dark){
  :root{--bg:#15161a;--panel:#1c1e23;--ink:#e8e8e4;--dim:#9a9a94;--line:#2c2f36;
        --accent:#7aa8d6;--ok:#5fbf7d;--warn:#d4a04a;--bad:#e07070;--idle:#70737a;}
}`;
