// LinkPreviews.ts: the cards for a caller that is not a board, from the cache, without the whole description.
import { expect, test } from "bun:test"
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { cachedRepos, cardsFor, forgeEnv, previewCacheDir } from "./LinkPreviews.ts"

test("the cache folder: the variable, else the user's real cache, even inside a SoushUI profile", () => {
  expect(previewCacheDir({ NICEBOARD_PREVIEW_CACHE: "/c" }, "/h")).toBe("/c")
  expect(previewCacheDir({ SOUSHUI_REAL_XDG_CACHE_HOME: "/r" }, "/h")).toBe("/r/niceboard/link-previews")
  expect(previewCacheDir({ HERDR_APP_HOME: "/p/home", XDG_CACHE_HOME: "/p/cache" }, "/h")).toBe("/h/.cache/niceboard/link-previews")
  expect(previewCacheDir({ XDG_CACHE_HOME: "/x" }, "/h")).toBe("/x/niceboard/link-previews")
})

test("cache only: the cards it holds, keyed like a board's, the rest missing, no body", () => {
  const dir = mkdtempSync(join(tmpdir(), "lp-"))
  mkdirSync(join(dir, "github.com"), { recursive: true })
  const item = { kind: "pull", number: 9, title: "T", state: "open", body: "Hello **world**\n\nmore", updatedAt: "x" }
  writeFileSync(join(dir, "github.com", "o__r.json"), JSON.stringify({ items: { "9": { at: Date.now(), item } } }))
  const a = cardsFor(["https://github.com/O/R/issues/9", "https://github.com/o/r/pull/10", "https://example.org"], { cacheOnly: true, dir, warn: () => {}, run: () => { throw new Error("cache only asks no forge") } })
  expect(Object.keys(a.cards)).toEqual(["github.com/o/r#9"])
  expect(a.cards["github.com/o/r#9"]!.t).toBe("T")
  expect(a.cards["github.com/o/r#9"]!.b).toBeUndefined()
  expect(a.cards["github.com/o/r#9"]!.x[0]).toEqual(["p", "Hello world"])
  expect(a.missing).toEqual(["github.com/o/r#10"])
})

test("inside a SoushUI profile gh reads the user's own config, glab's is left alone; outside, nothing changes", () => {
  const profile = { HERDR_APP_HOME: "/p/home", XDG_CONFIG_HOME: "/p/config", XDG_CACHE_HOME: "/p/cache" }
  expect(forgeEnv(profile, "/h")).toEqual({ GH_CONFIG_DIR: "/h/.config/gh" })
  expect(forgeEnv({ ...profile, SOUSHUI_REAL_XDG_CONFIG_HOME: "/r" }, "/h").GH_CONFIG_DIR).toBe("/r/gh")
  expect(forgeEnv({ ...profile, GH_CONFIG_DIR: "/mine" }, "/h").GH_CONFIG_DIR).toBeUndefined()
  expect(forgeEnv({ XDG_CONFIG_HOME: "/x" }, "/h")).toEqual({})
})

test("the repositories the cache holds, from its file names", () => {
  const dir = mkdtempSync(join(tmpdir(), "lp-"))
  mkdirSync(join(dir, "github.com"), { recursive: true })
  for (const f of ["h-rea__hrea.json", "soushi888__soushai.json", "notes.txt", "o__r.json.123.tmp"]) writeFileSync(join(dir, "github.com", f), "{}")
  expect(cachedRepos(dir)).toEqual(["h-rea/hrea", "owner/repo"])
  expect(cachedRepos(join(dir, "none"))).toEqual([])
})

test("inside a SoushUI profile no glab process is spawned: GitLab is cache-only; outside one glab is asked", () => {
  const dir = mkdtempSync(join(tmpdir(), "lp-"))
  const mr = "https://gitlab.com/example-group/example/-/merge_requests/9887"
  const spawned = (env: Record<string, string>) => {
    const cmds: string[] = []
    cardsFor([mr], { dir, env, glabHosts: new Set(["gitlab.com"]), warn: () => {}, run: (cmd) => { cmds.push(cmd); return { status: 1, stdout: "", stderr: "fake" } } })
    return cmds
  }
  expect(spawned({ HERDR_APP_HOME: "/p/home", XDG_CONFIG_HOME: "/p/config", XDG_CACHE_HOME: "/p/cache" })).toEqual([])
  expect(spawned({})).toContain("glab")
})

test("inside a profile a GitLab card the cache holds is still answered", () => {
  const dir = mkdtempSync(join(tmpdir(), "lp-"))
  mkdirSync(join(dir, "gitlab.com"), { recursive: true })
  const item = { kind: "mr", number: 9887, title: "MR", state: "merged", body: "", updatedAt: "x" }
  writeFileSync(join(dir, "gitlab.com", "example-group__example.json"), JSON.stringify({ private: false, items: { mr9887: { at: 0, item } } }))
  const a = cardsFor(["https://gitlab.com/example-group/example/-/merge_requests/9887"], { dir, env: { HERDR_APP_HOME: "/p/home", XDG_CACHE_HOME: "/p/cache" }, glabHosts: new Set(["gitlab.com"]), warn: () => {}, run: () => { throw new Error("no process inside a profile") } })
  expect(a.cards["gitlab.com/example-group/example/!9887"]!.t).toBe("MR")
})
