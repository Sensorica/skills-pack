#!/usr/bin/env bun
/**
 * LinkPreviews.ts: the hover cards of shared/linkpreview.ts, for a caller that is not a board (SoushUI's native
 * panes in Herdr show the same card). It answers, as one JSON object on stdout, the card of every forge URL it is given,
 * keyed like the page's `#nb-link-previews` block (`github.com/<owner>/<repo>#<n>`), from the same cache, each without
 * its whole description (`b`): the excerpt (`x`) is what a native card draws.
 *
 *   bun LinkPreviews.ts cards [--cache-only] <url>...   the cards; without --cache-only a stale or unseen item is asked of
 *                                                       the forge first (gh, glab), exactly as a board build asks;
 *                                                       inside a SoushUI profile GitLab is cache-only (no glab process)
 *   bun LinkPreviews.ts dir                             the cache folder it reads
 *   bun LinkPreviews.ts repos                           the GitHub repositories the cache holds, as a JSON list of
 *                                                       `owner/repo` (a native pane reads `owner/repo#N` only for these)
 *
 * The answer is `{ "cards": { <key>: Preview }, "missing": [<key>...], "dir": "<folder>" }`; `missing` names what the
 * cache still lacks after the call. Warnings go to stderr. It never fails on a forge error: the stale cache answers.
 *
 * The folder is linkpreview.ts's, with one turn: inside a SoushUI profile (bin/lib/profile.ts points XDG_CACHE_HOME into
 * the profile's root, beside HERDR_APP_HOME) the cache is the user's own, `SOUSHUI_REAL_XDG_CACHE_HOME` or `~/.cache`, so a
 * dev window and the boards share one copy of what the forge said.
 */
import { readdirSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { cacheDir, gatherPreviews, previewRef, type Preview, type Ref, type Run } from "./shared/linkpreview.ts"

/** The cache folder for this environment: NICEBOARD_PREVIEW_CACHE, else the user's real cache even inside a SoushUI profile. */
export function previewCacheDir(env: Record<string, string | undefined> = process.env, home = homedir()): string {
  if (env.NICEBOARD_PREVIEW_CACHE) return env.NICEBOARD_PREVIEW_CACHE
  const real = env.SOUSHUI_REAL_XDG_CACHE_HOME
  if (real) return join(real, "niceboard", "link-previews")
  if (inProfileOf(env)) return join(home, ".cache", "niceboard", "link-previews")
  return cacheDir({ ...env, NICEBOARD_PREVIEW_CACHE: undefined } as NodeJS.ProcessEnv)
}

const inProfileOf = (env: Record<string, string | undefined>): boolean => {
  const app = env.HERDR_APP_HOME, xdg = env.XDG_CACHE_HOME ?? env.XDG_CONFIG_HOME
  return !!(app && xdg && (xdg + "/").startsWith(dirname(app) + "/"))
}

/**
 * What gh needs inside a SoushUI profile: the profile points XDG_CONFIG_HOME into its root, where gh finds no login
 * (measured in a headless dev copy, 2026-12-01: « You are not logged into any GitHub hosts »), so a card never seen
 * before could not be fetched. gh's own config folder is pointed back at the user's; gh reads it and never rewrites it.
 * glab is not: it rewrites its config.yml when it refreshes an OAuth token, and a dev window never writes the user's
 * real configs, so inside a profile GitLab is cache-only (`cardsFor`, no glab process) and GLAB_CONFIG_DIR is left as
 * it is. Outside a profile, nothing changes.
 */
export function forgeEnv(env: Record<string, string | undefined> = process.env, home = homedir()): Record<string, string> {
  if (!inProfileOf(env)) return {}
  const config = env.SOUSHUI_REAL_XDG_CONFIG_HOME || join(home, ".config")
  return env.GH_CONFIG_DIR ? {} : { GH_CONFIG_DIR: join(config, "gh") }
}

/** The GitHub repositories the cache holds: one file per repository, `<owner>__<repo>.json` (linkpreview.ts cacheFile). */
export function cachedRepos(dir: string = previewCacheDir()): string[] {
  let names: string[] = []
  try { names = readdirSync(join(dir, "github.com")) } catch { return [] }
  return names.filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -5)).map((n) => { const i = n.indexOf("__"); return i > 0 ? `${n.slice(0, i)}/${n.slice(i + 2)}` : "" }).filter((r) => /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(r)).sort()
}

export type Answer = { cards: Record<string, Preview>; missing: string[]; dir: string }

/** The cards for these URLs (anything that is not a forge link is ignored). */
export function cardsFor(urls: ReadonlyArray<string>, opts: { cacheOnly?: boolean; dir?: string; warn?: (m: string) => void; /** a test's fake forge (bun test turns the real one off) */ run?: Run; /** the environment to judge a SoushUI profile by (default: this process's) */ env?: Record<string, string | undefined>; /** GitLab hosts glab may be asked about (default: its own config's) */ glabHosts?: Set<string> } = {}): Answer {
  const dir = opts.dir ?? previewCacheDir()
  const seen = new Map<string, Ref>()
  for (const u of urls) { const r = previewRef(u); if (r && !seen.has(r.key)) seen.set(r.key, r) }
  const refs = [...seen.values()]
  // inside a profile no glab process runs (it would rewrite the user's real config on a token refresh): GitLab cards come
  // only from the cache the board builds fill; gh stays live
  const glabHosts = inProfileOf(opts.env ?? process.env) ? new Set<string>() : opts.glabHosts
  const all = gatherPreviews(refs, { cache: dir, cacheOnly: opts.cacheOnly, run: opts.run, glabHosts, warn: opts.warn ?? ((m) => console.error(`LinkPreviews: ${m}`)) })
  // the native card draws the excerpt (`x`); the whole description (`b`, up to 20 000 characters) stays out of the answer,
  // which a QuickJS script parses inside its ~50 ms budget
  const cards: Record<string, Preview> = {}
  for (const [k, p] of Object.entries(all)) { const { b: _b, ...rest } = p; cards[k] = rest }
  return { cards, missing: refs.map((r) => r.key).filter((k) => !cards[k]), dir }
}

if (import.meta.main) {
  const [cmd, ...rest] = process.argv.slice(2)
  if (cmd === "dir") { process.stdout.write(previewCacheDir() + "\n"); process.exit(0) }
  if (cmd === "repos") { process.stdout.write(JSON.stringify(cachedRepos()) + "\n"); process.exit(0) }
  if (cmd !== "cards") { console.error("usage: LinkPreviews.ts cards [--cache-only] <url>... | dir | repos"); process.exit(2) }
  const cacheOnly = rest.includes("--cache-only")
  Object.assign(process.env, forgeEnv())
  process.stdout.write(JSON.stringify(cardsFor(rest.filter((a) => a !== "--cache-only"), { cacheOnly })) + "\n")
}
