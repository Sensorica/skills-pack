import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { buildRequirements } from "../requirements/Requirements.ts"
import { buildIssues } from "../issues/Issues.ts"
import { inject } from "../Live.ts"
import { CHROME, chrome, langOf } from "./chrome.ts"

const REQ = readFileSync(join(import.meta.dir, "../requirements/fixtures/sample.md"), "utf8")
const ISS = readFileSync(join(import.meta.dir, "../issues/fixtures/widgets.md"), "utf8")
const withLang = (src: string, template: string, lang?: string) => src.replace(`template: ${template}`, `template: ${template}${lang ? `\nlang: ${lang}` : ""}`)

const reqOpts = { source: "r.md", out: "/tmp/nb-chrome/r.html", noDiagrams: true, public: true } as never
const issOpts = { source: "i.md", out: "/tmp/nb-chrome/i.html", noDiagrams: true, public: true, noGh: true } as never

/** What a reader sees on the page without running it: text nodes and the words in title, placeholder and aria-label. Scripts and styles are not chrome. */
function visible(html: string): string {
  const page = html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "")
  const attrs = [...page.matchAll(/(?:title|placeholder|aria-label)="([^"]*)"/g)].map((m) => m[1]!)
  return [page.replace(/<[^>]+>/g, "\n"), ...attrs].join("\n")
}

/** True when `word` stands alone in `text`: "Graph" is not found inside "Graphe". */
const hasWord = (text: string, word: string) => new RegExp(`(?<![\\p{L}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "u").test(text)

/** English chrome that must never reach a French board: each is drawn by the template, the shared bar, the comment box or the diagram viewer. */
const ENGLISH_CHROME = [
  "Traceability", "Must", "Should", "Could", "Won't now", "uncovered", "mark all as read", "kept in this browser", "comment on", "reset", "copy my answers",
  "Send to the agent", "Anything else", "Click a row for its falsifier", "Functional", "Non-functional", "General comments on",
  "Graph", "back to the top", "filter requirements", "dismiss board errors", "wheel to zoom", "zoom in", "Pick create, later or skip", "Only you can settle", "your wording",
  "No open question", "Existing issues", "what depends on what", "the issues, epic by epic", "verdict on", "undecided", "Source:", "theme:", "Order", "Kind",
]

/** Words the requirements board draws that the fixture of the issues board uses in its own prose. */
const REQUIREMENTS_ONLY = ["proposed", "accepted", "rejected", "reworded"]

describe("langOf", () => {
  test("French is fr, fr-CA and a quoted fr; anything else, or nothing, is English", () => {
    expect(["fr", "fr-CA", '"fr"', "FR"].map(langOf)).toEqual(["fr", "fr", "fr", "fr"])
    expect([undefined, "", "en", "de"].map(langOf)).toEqual(["en", "en", "en", "en"])
  })

  test("the dictionary has the same keys in both languages, and every French entry keeps its {slots}", () => {
    expect(Object.keys(CHROME.fr).sort()).toEqual(Object.keys(CHROME.en).sort())
    for (const k of Object.keys(CHROME.en)) expect([k, (CHROME.fr[k]!.match(/\{\w+\}/g) ?? []).sort()]).toEqual([k, (CHROME.en[k]!.match(/\{\w+\}/g) ?? []).sort()])
  })

  test("the French dictionary never says épopée: the user writes epic in French too", () => {
    expect(Object.entries(CHROME.fr).filter(([, v]) => /épop[ée]e/i.test(v)).map(([k]) => k)).toEqual([])
    expect(CHROME.fr["iss.epics"]).toBe("epics")
    expect(CHROME.fr["iss.tab.backlogTitle"]).toContain("epic par epic")
  })

  test("a missing key falls back to English, then to the key; slots are filled", () => {
    expect(chrome("fr", "req.status.title", { status: "acceptée", key: "a" })).toBe("acceptée (touche a) ; cliquez à nouveau pour revenir à proposée")
    expect(chrome("fr", "no.such.key")).toBe("no.such.key")
  })
})

describe("a board with lang: fr draws its chrome in French", () => {
  const boards = {
    requirements: (lang?: string) => buildRequirements(withLang(REQ, "requirements", lang), reqOpts),
    issues: (lang?: string) => buildIssues(withLang(ISS, "issues", lang), issOpts),
  }
  for (const [name, build] of Object.entries(boards)) {
    test(`${name}: <html lang> and body[data-lang] are fr, and none of the English chrome list remains`, () => {
      const html = build("fr")
      expect(html).toMatch(/<html lang="fr"/)
      expect(html).toMatch(/<body[^>]*data-lang="fr"/)
      const seen = visible(html)
      expect([...ENGLISH_CHROME, ...(name === "requirements" ? REQUIREMENTS_ONLY : [])].filter((w) => hasWord(seen, w))).toEqual([])
    })

    test(`${name}: lang: en (and no lang) keeps English chrome and lang en`, () => {
      for (const html of [build("en"), build()]) {
        expect(html).toMatch(/<html lang="en"/)
        expect(html).toMatch(/<body[^>]*data-lang="en"/)
      }
      const seen = visible(build("en"))
      expect(ENGLISH_CHROME.filter((w) => hasWord(seen, w)).length).toBeGreaterThan(8)
    })

    test(`${name}: the page carries the dictionary, so its scripts speak the page's language`, () => {
      expect(build("fr")).toContain("window.NB_CHROME=")
    })
  }

  test("requirements: the kind chip names the quality in French, and a row with no check is non couverte", () => {
    const html = buildRequirements(withLang(REQ, "requirements", "fr"), reqOpts)
    expect(html).toContain("non fonctionnelle · sécurité")
    expect(html).not.toContain("non fonctionnelle · security")
    expect(html).toContain(">non couverte</span>")
  })

  test("issues: the reason the current state was not read is in the board's language", () => {
    const fr = buildIssues(withLang(ISS, "issues", "fr"), issOpts)
    expect(visible(fr)).toContain("construit avec --no-gh")
    expect(visible(fr)).not.toContain("built with --no-gh")
    expect(visible(buildIssues(withLang(ISS, "issues", "en"), issOpts))).toContain("built with --no-gh")
    expect(CHROME.fr["iss.offline.off"]).toBe("gh: off dans la source")
  })

  test("a French board puts a space before the colon of its Suivant button, an English one does not", () => {
    expect(buildIssues(withLang(ISS, "issues", "fr"), issOpts)).toMatch(/>Suivant : Impl/)
    expect(readFileSync(join(import.meta.dir, "lifecycle.js"), "utf8")).toContain('word + (fr ? " : " : ": ") + label')
  })

  test("issues: the graph tab's own heading is French", () => {
    expect(buildIssues(withLang(ISS, "issues", "fr"), issOpts)).toContain("<h2>Graphe</h2>")
  })

  test("the language in quotes or with a region still reads as French", () => {
    expect(buildRequirements(withLang(REQ, "requirements", '"fr-CA"'), reqOpts)).toMatch(/<body[^>]*data-lang="fr"/)
  })
})

describe("the Live drawer and Send follow the page's language", () => {
  const page = (lang: string) => buildRequirements(withLang(REQ, "requirements", lang), reqOpts)
  const live = (lang: string) => inject(page(lang), "r.html", "v1")
  test("French: the drawer, its search and its chat are French, and Send is Envoyer à the agent", () => {
    const html = live("fr")
    const drawer = html.slice(html.indexOf('id="liveSay"'), html.indexOf('id="liveTab"') + 400)
    for (const en of ["the agent conversation", "Search the conversation", "previous match", "next match", "close the search", "General comments for the agent", "Enter sends", ">Send<"]) expect(drawer).not.toContain(en)
    expect(drawer).toContain("Chercher dans la conversation")
    expect(drawer).toContain("Envoyer</button>")
    expect(html).toContain('"live.send":"Envoyer à the agent"')
    expect(html).not.toContain('<span class="l">Send to the agent</span>')
  })

  test("English: nothing changes", () => {
    const html = live("en")
    expect(html).toContain('aria-label="the agent conversation"')
    expect(html).toContain('"live.send":"Send to the agent"')
    expect(html).toContain("Send</button>")
  })
})
