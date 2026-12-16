// shared/newmarks.ts: "new since the last build" for the templates that are not the brainstorm board.
//
// The same contract as Board.ts § What changed since the last build: every element a reader would notice
// moving gets a stable key (a content identity, never a counter) and a content hash, the build diffs them
// against the manifest beside the board (diffBuild), and stampHtml writes `data-new="<hash>"` beside each
// stamped `data-nk`. The browser side is shared/newmarks.js, which keeps the dismissals as BoardRuntime does.
import { createHash } from "node:crypto"
import { escapeHtml } from "../render/RenderMarkdown.ts"
import { type Hashes, type Manifest, diffBuild, stampHtml } from "../Board.ts"

const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16)

/** The keys and hashes of one build. A key met twice (a relation drawn under both its ends) takes `~2`. */
export class Stamps {
  hashes: Hashes = {}
  private seen = new Map<string, number>()

  /** Register an element and return its key. */
  key(kind: string, id: string, content: unknown): string {
    const base = `${kind}/${id}`
    const n = (this.seen.get(base) ?? 0) + 1
    this.seen.set(base, n)
    const key = n > 1 ? `${base}~${n}` : base
    this.hashes[key] = hash(content)
    return key
  }

  /** Register an element and return the attribute that names it. */
  attr(kind: string, id: string, content: unknown): string {
    return ` data-nk="${escapeHtml(this.key(kind, id, content))}"`
  }

  /** The manifest for this build against the previous one, if there was one; `lang` is the board's language (a translation stamps nothing). */
  diff(since: Manifest | null | undefined, lang?: string): Manifest {
    return diffBuild(since ?? null, this.hashes, lang)
  }
}

export { stampHtml }
