/**
 * shared/chrome.ts: the words a board's own chrome draws (bar, rail, panels, the comment box, the Live drawer),
 * in each language a board can be written in. One dictionary, `chrome.json`, read by the builders here and by the
 * page itself (`NB.t`, shared/i18n.js), so a template never picks a language with a ternary of its own.
 * The language is the source's `lang:` frontmatter; anything but French is English. Meeting boards keep their own
 * LABELS table (meeting/Meeting.ts), which predates this one.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import dictionary from "./chrome.json"

export type Lang = "en" | "fr"

/** `lang: fr`, `lang: "fr"`, `lang: fr-CA` are French; a missing or any other value is English. */
export const langOf = (value: string | undefined): Lang => (/^["']?fr\b/i.test(value ?? "") ? "fr" : "en")

export const CHROME: Record<Lang, Record<string, string>> = dictionary

/** One entry in a language, with `{name}` slots filled; French falls back to English, then to the key itself. */
export function chrome(lang: Lang, key: string, vars: Record<string, string | number> = {}): string {
  const text = CHROME[lang][key] ?? CHROME.en[key] ?? key
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))
}

/** The translator for one language: `const t = chromeFor(doc.lang)`. */
export const chromeFor = (lang: Lang) => (key: string, vars?: Record<string, string | number>) => chrome(lang, key, vars)

/** The whole dictionary as a script statement, for a page that translates at run time (`NB.t`). */
export const CHROME_SCRIPT = `window.NB_CHROME=${JSON.stringify(CHROME).replaceAll("<", "\\u003c")};`

/** The dictionary and `NB.t` (shared/i18n.js) as one block, for a template that does not inline SHARED_JS. */
export const I18N_JS = `${CHROME_SCRIPT}\n${readFileSync(join(import.meta.dir, "i18n.js"), "utf8")}`.replaceAll("</script", "\\x3C/script")
