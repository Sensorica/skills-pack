/**
 * A project's theme: resolved from the repository the page lands in, never from the skill.
 *
 * `theme.ts` sets the rule and it holds here: a theme is a fact, defined once and consumed. What
 * this file decides is which fact. The skill's default is only the fallback; the project's own
 * palette comes first: `requests-and-offers` declares its indigo in `happening_theme.ts`, another
 * project its near-black in `app.css`, and a page dropped into their `.local/` wears what they
 * declare.
 *
 * **Two derivers, not a framework.** Each was written against a real file, measured first; a
 * third, for Tailwind colours, was left out for lack of a project that declares any. A deriver
 * with no source to prove itself against is a guess dressed up as a test.
 *
 * **The floor, and what falls back.** A palette is usable when it gives `bg`, `panel`, `ink` and
 * `line`: that is what makes a page look like the project. The six semantic tokens fall back to
 * the default one by one when the project names no equivalent, and the written file's header
 * says which. A project may declare `--brand-gold`, `--brand-ember` and `--brand-arcane`: one of
 * the three is the accent and no keyword list can tell which. Guessing would promote a colour at
 * random; refusing the whole palette would throw away a correctly derived floor for one
 * unnameable colour. Naming the gap in a file the user can edit is neither.
 */

import { execFileSync } from "node:child_process"
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs"
import { basename, dirname, join, relative, resolve } from "node:path"
import { langOf, type Lang } from "../shared/chrome.ts"
import { DEFAULT_DARK, DEFAULT_LIGHT, MONO, TOKENS, type Palette } from "./theme.ts"

/** A derivation: the two sets, plus what the deriver could and could not name. */
export type Derived = {
  light: Palette
  dark: Palette
  /** Tokens taken from the default for lack of a declared equivalent. */
  fallen: string[]
  /** Colour properties seen in the source that no token claims. */
  unnamed: string[]
}

const GROUND = ["bg", "panel", "ink", "line"] as const
const SEMANTIC = ["accent", "dim", "ok", "warn", "bad", "idle"] as const

const hex = (s: string): string | null => {
  const m = s.trim().match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/)
  if (!m) return null
  const v = m[1]!.toLowerCase()
  return v.length === 3 ? `#${v[0]}${v[0]}${v[1]}${v[1]}${v[2]}${v[2]}` : `#${v}`
}

/** Skeleton sets its colours as decimal RGB triplets, not hexadecimal. */
const triplet = (s: string): string | null => {
  const m = s.trim().match(/^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})$/)
  if (!m) return null
  const c = m.slice(1, 4).map((n) => Number(n))
  if (c.some((n) => n > 255)) return null
  return `#${c.map((n) => n.toString(16).padStart(2, "0")).join("")}`
}

// ────────────────────────────────────────────────────────────── Skeleton deriver

/**
 * A Skeleton `CustomThemeConfig`. The `surface` ramp makes the floor at both ends: light comes
 * from 50/100/300, dark from 700/800/900, which is exactly how a Skeleton app stacks its cards
 * on its page.
 */
export function skeletonPalette(src: string): Derived | null {
  const map = new Map<string, string>()
  for (const m of src.matchAll(/['"]--([\w-]+)['"]\s*:\s*['"]([^'"]+)['"]/g)) {
    map.set(m[1]!, m[2]!)
  }
  const c = (nom: string) => {
    const v = map.get(nom)
    return v ? triplet(v) : null
  }
  const rampe = ["50", "100", "300", "400", "500", "700", "800", "900"]
  if (rampe.some((n) => !c(`color-surface-${n}`))) return null

  const s = (n: string) => c(`color-surface-${n}`)!
  const fallen: string[] = []
  const ou = (jeton: keyof Palette, valeur: string | null, defaut: Palette): string => {
    if (valeur) return valeur
    if (!fallen.includes(jeton)) fallen.push(jeton)
    return defaut[jeton]
  }

  const light: Palette = {
    bg: s("100"), panel: s("50"), line: s("300"), dim: s("500"), idle: s("400"),
    ink: ou("ink", c("theme-font-color-base"), DEFAULT_LIGHT),
    accent: ou("accent", c("color-primary-500"), DEFAULT_LIGHT),
    ok: ou("ok", c("color-success-500"), DEFAULT_LIGHT),
    warn: ou("warn", c("color-warning-500"), DEFAULT_LIGHT),
    bad: ou("bad", c("color-error-500"), DEFAULT_LIGHT),
  }
  const dark: Palette = {
    bg: s("900"), panel: s("800"), line: s("700"), dim: s("400"), idle: s("500"),
    ink: ou("ink", c("theme-font-color-dark"), DEFAULT_DARK),
    accent: ou("accent", c("color-primary-400"), DEFAULT_DARK),
    ok: ou("ok", c("color-success-400"), DEFAULT_DARK),
    warn: ou("warn", c("color-warning-400"), DEFAULT_DARK),
    bad: ou("bad", c("color-error-400"), DEFAULT_DARK),
  }
  return { light, dark, fallen, unnamed: [] }
}

// ────────────────────────────────────────── CSS custom properties deriver

/**
 * A property's name belongs to the project, not to us, so it is read by suffix: a prefix such as
 * `--brand-` costs nothing. The list is short and refuses to be creative, because one more
 * keyword is one more colour promoted at random.
 */
const NOMS: Record<keyof Palette, RegExp> = {
  bg: /(?:^|-)(bg|background)$/,
  panel: /(?:^|-)(panel|surface|card|elevated)$/,
  ink: /(?:^|-)(ink|text|fg|foreground|body|chalk)$/,
  dim: /(?:^|-)(dim|muted|subtle|mist|secondary)$/,
  line: /(?:^|-)(line|border|divider|rule|stroke)$/,
  accent: /(?:^|-)(accent|primary|brand)$/,
  ok: /(?:^|-)(ok|success|positive)$/,
  warn: /(?:^|-)(warn|warning|caution)$/,
  bad: /(?:^|-)(bad|error|danger|negative|destructive)$/,
  idle: /(?:^|-)(idle|disabled|inactive)$/,
}

/** Splits the source into what sits under `prefers-color-scheme: dark` and what does not. */
function blocs(src: string): { clair: string; sombre: string } {
  let sombre = ""
  let clair = ""
  let i = 0
  const re = /@media[^{]*prefers-color-scheme\s*:\s*dark[^{]*\{/g
  for (const m of src.matchAll(re)) {
    const debut = m.index! + m[0].length
    clair += src.slice(i, m.index!)
    let profondeur = 1
    let j = debut
    while (j < src.length && profondeur > 0) {
      if (src[j] === "{") profondeur++
      else if (src[j] === "}") profondeur--
      j++
    }
    sombre += src.slice(debut, j - 1)
    i = j
  }
  clair += src.slice(i)
  return { clair, sombre }
}

function proprietes(bloc: string): Map<string, string> {
  const m = new Map<string, string>()
  for (const p of bloc.matchAll(/--([\w-]+)\s*:\s*([^;}]+)/g)) {
    const v = hex(p[2]!)
    if (v) m.set(p[1]!, v)
  }
  return m
}

export function cssVarPalette(src: string): Derived | null {
  const { clair, sombre } = blocs(src)
  const pClair = proprietes(clair)
  if (pClair.size === 0) return null

  const fallen: string[] = []
  const vus = new Set<string>()

  const jeu = (props: Map<string, string>, defaut: Palette, compter: boolean): Palette | null => {
    const out = {} as Palette
    for (const jeton of [...GROUND, ...SEMANTIC] as (keyof Palette)[]) {
      const trouve = [...props.entries()].find(([nom]) => NOMS[jeton].test(nom))
      if (trouve) {
        out[jeton] = trouve[1]
        vus.add(trouve[0])
      } else {
        if ((GROUND as readonly string[]).includes(jeton)) return null
        if (compter && !fallen.includes(jeton)) fallen.push(jeton)
        out[jeton] = defaut[jeton]
      }
    }
    return out
  }

  const light = jeu(pClair, DEFAULT_LIGHT, true)
  if (!light) return null
  const pSombre = proprietes(sombre)
  // A project that declares only one palette is single-scheme by choice: it wears it on both sides.
  const dark = pSombre.size > 0 ? (jeu(pSombre, DEFAULT_DARK, false) ?? light) : light

  const unnamed = [...pClair.keys(), ...pSombre.keys()].filter((n) => !vus.has(n))
  return { light, dark, fallen, unnamed: [...new Set(unnamed)] }
}

// ────────────────────────────────────────────────────────────────────── composition

export function derive(src: string, chemin: string): Derived | null {
  return chemin.endsWith(".ts") || /CustomThemeConfig|--color-surface-/.test(src)
    ? skeletonPalette(src)
    : cssVarPalette(src)
}

const bloc = (p: Palette): string =>
  (Object.keys(p) as (keyof Palette)[]).map((k) => `--${k}:${p[k]};`).join("")

/**
 * The written CSS, header included. The header is not decoration: it makes the fallback visible
 * rather than silent, and it tells the user which line to edit.
 */
export function cssFromPalette(d: Derived, source: string, depot?: string): string {
  const tombes = d.fallen.length ? d.fallen.join(", ") : "aucun"
  const inconnues = d.unnamed.length ? d.unnamed.map((n) => `--${n}`).join(", ") : "aucune"
  return `/* Thème du projet, dérivé par niceboard/Tools/render/projectTheme.ts.
   Source: ${source}${depot ? `\n   Dépôt: ${depot}` : ""}
   Retombés sur le défaut du skill: ${tombes}
   Vues dans la source mais non nommables: ${inconnues}
   Éditable: ce fichier n'est jamais réécrit une fois qu'il existe. */
:root{${bloc(d.light)}--mono:${MONO};}
@media (prefers-color-scheme:dark){:root{${bloc(d.dark)}}}`
}

// ────────────────────────────────────────────────────────────────────── resolution

export function repoRoot(from: string): string | null {
  let d = resolve(from)
  for (;;) {
    if (existsSync(join(d, ".git"))) return d
    const parent = dirname(d)
    if (parent === d) return null
    d = parent
  }
}

/** Where a project is likely to declare its palette. Bounded: a whole repository is never scanned. */
const CANDIDATS = [
  "ui/src", "src", "app/src", "frontend/src", "web/src", "ui", "app", ".",
]

function sourceDuTheme(root: string): { chemin: string; texte: string } | null {
  for (const dossier of CANDIDATS) {
    const abs = join(root, dossier)
    if (!existsSync(abs) || !statSync(abs).isDirectory()) continue
    let entrees: string[]
    try { entrees = readdirSync(abs) } catch { continue }
    // A file named "theme" first, then the usual entry stylesheets.
    const ordonne = [
      ...entrees.filter((f) => /theme/i.test(f) && /\.(ts|js|css|postcss)$/.test(f)),
      ...entrees.filter((f) => /^(app|main|global|index|styles?)\.(css|postcss|scss)$/i.test(f)),
    ]
    for (const f of ordonne) {
      const chemin = join(abs, f)
      let texte: string
      try { texte = readFileSync(chemin, "utf8") } catch { continue }
      if (derive(texte, chemin)) return { chemin, texte }
    }
  }
  return null
}

/** `.local/` must be ignored by git before anything is written into it. */
function localIgnore(root: string): boolean {
  try {
    // `env` is explicit: Bun freezes the environment at start-up, so without it a test cannot build
    // the case where `.local/` is not ignored, and the guard would go untested.
    execFileSync("git", ["-C", root, "check-ignore", "-q", ".local/"], {
      stdio: "ignore",
      env: process.env as NodeJS.ProcessEnv,
    })
    return true
  } catch {
    return false
  }
}

/**
 * Where every artefact theme lives: `skills/niceboard/themes/`, under git. A repository keeps only
 * a link to it, `.local/state/theme.css`, because `.local/` is ignored and a `git clean` there
 * would erase a hand-made theme.
 */
export const THEMES_DIR = resolve(import.meta.dir, "..", "..", "themes")

/**
 * The repository a page belongs to, worktree or not: the parent of the common git directory.
 * Without it, a page rendered in `.worktrees/feat-x/` would name its theme `feat-x.css`, miss the
 * project's own and leave a file named after a branch in `themes/`.
 */
export function homeOf(root: string): string {
  try {
    const commun = execFileSync("git", ["-C", root, "rev-parse", "--path-format=absolute", "--git-common-dir"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim()
    // A submodule keeps its common directory under `<parent>/.git/modules/<name>`: only a `.git`
    // names a main checkout, otherwise the root found is kept.
    return commun && basename(commun) === ".git" ? dirname(commun) : root
  } catch {
    return root
  }
}

/** The repository a derived theme declares in its header; `null` for a hand-made theme. */
const depotDeclare = (css: string): string | null => css.match(/^\s*Dépôt: (.+)$/m)?.[1]?.trim() ?? null

/** Links `<repo>/.local/state/theme.css` to the stored theme; a dead link is replaced, nothing else. */
function lier(etat: string, range: string): void {
  try {
    if (lstatSync(etat).isSymbolicLink() && !existsSync(etat)) unlinkSync(etat)
    else return
  } catch {
    // absent: create it
  }
  mkdirSync(dirname(etat), { recursive: true })
  symlinkSync(range, etat)
}

/**
 * Resolves the theme for a page that will land at `outPath`.
 *
 * The order: an explicit `--theme`, then `<repo>/.local/state/theme.css` when it exists (most
 * often a link into `themes/`, never regenerated: once edited it belongs to the user), then
 * `themes/<repo-name>.css` when it exists and belongs to this repository, then a derivation written
 * there, then the skill's default. The name is the main repository's, never a worktree's. In both
 * stored cases `.local/state/theme.css` becomes a link to the file in `themes/`. A `.local/` that
 * git does not ignore is never written, only read.
 */
/** Scrollbars in the theme's own colours (pm#89), one rule for every niceboard and rendered page: the thumb
 * between --dim and --line on a --bg track, thin; WebKit's pseudo-elements carry the same colours, and its
 * thumb turns --accent under the pointer. Chrome and Firefox draw the standard properties, which have no
 * hover state, so there the thumb keeps its colour. Appended to whatever theme resolves, so no template
 * carries a copy. */
export const SCROLLBAR_CSS = `
/* scrollbars in the theme's colours (pm#89) */
html,*{scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--dim) 70%,var(--line)) var(--bg)}
::-webkit-scrollbar{width:10px;height:10px}
::-webkit-scrollbar-track{background:var(--bg)}
::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--dim) 70%,var(--line));border-radius:6px;border:2px solid var(--bg)}
::-webkit-scrollbar-thumb:hover{background:var(--accent)}
::-webkit-scrollbar-corner{background:var(--bg)}
`

/**
 * What the footer says when the page falls back on the skill's own theme, in the board's language: it is read by the
 * person the board is for, so an English board never carries the French one (demo#540).
 */
const DEFAULT_THEME_SOURCE: Record<"outside" | "none", Record<Lang, string>> = {
  outside: { en: "skill default (outside a repository)", fr: "défaut du skill (hors dépôt)" },
  none: { en: "skill default (no theme source in the repository)", fr: "défaut du skill (aucune source de thème dans le dépôt)" },
}

/** `lang` is the board's language (its front matter's), English when a caller names none. */
export function resolveTheme(
  outPath: string,
  opts: { themeFile?: string; themesDir?: string; lang?: string } = {},
): { css: string; source: string } {
  const t = resolveThemeOnly(outPath, opts)
  return { css: t.css + SCROLLBAR_CSS, source: t.source }
}

function resolveThemeOnly(
  outPath: string,
  opts: { themeFile?: string; themesDir?: string; lang?: string } = {},
): { css: string; source: string } {
  const lang = langOf(opts.lang)
  if (opts.themeFile) {
    return { css: readFileSync(opts.themeFile, "utf8"), source: opts.themeFile }
  }

  const root = repoRoot(dirname(resolve(outPath)))
  if (!root) return { css: TOKENS, source: DEFAULT_THEME_SOURCE.outside[lang] }

  const etat = join(root, ".local", "state", "theme.css")
  if (existsSync(etat)) {
    return { css: readFileSync(etat, "utf8"), source: relative(root, etat) }
  }

  const themes = opts.themesDir ?? process.env.NICEBOARD_THEMES_DIR ?? THEMES_DIR
  const home = homeOf(root)
  // Two repositories with the same name never share a derived theme: the second takes its parent
  // folder's name as a prefix. A hand-made theme declares no repository and is linked by name.
  let range = join(themes, `${basename(home)}.css`)
  if (existsSync(range)) {
    const css = readFileSync(range, "utf8")
    const declare = depotDeclare(css)
    if (declare === null || declare === home) {
      if (localIgnore(root)) lier(etat, range)
      return { css, source: range }
    }
    range = join(themes, `${basename(dirname(home))}-${basename(home)}.css`)
    if (existsSync(range) && depotDeclare(readFileSync(range, "utf8")) === home) {
      if (localIgnore(root)) lier(etat, range)
      return { css: readFileSync(range, "utf8"), source: range }
    }
  }

  const trouve = sourceDuTheme(root)
  if (!trouve) return { css: TOKENS, source: DEFAULT_THEME_SOURCE.none[lang] }

  const rel = relative(root, trouve.chemin)
  const css = cssFromPalette(derive(trouve.texte, trouve.chemin)!, rel, home)
  // A file already there that belongs to another repository is never overwritten: the page takes
  // the derivation without writing anything.
  if (localIgnore(root) && !existsSync(range)) {
    mkdirSync(themes, { recursive: true })
    writeFileSync(range, `${css}\n`)
    lier(etat, range)
  }
  return { css, source: rel }
}
