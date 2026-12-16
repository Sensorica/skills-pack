/**
 * launch-queue.ts: the pill's « start a session » request, kept in a file beside the board for a host to read.
 *
 * WHY: a board served by Live.ts alone has nowhere to leave `live:start-session`, so no Herdr host can pick it up. Live.ts
 * starts nothing itself (it never spawns a process for it): it keeps the request, a host takes it and starts the
 * session, and the pill reads the outcome back. One request per board, in `x.launch.json` beside `x.html`.
 *
 * The transitions are pure; `update` is the one place that writes the file. It holds an exclusive lock file (`x.launch.json.lock`,
 * created O_EXCL) around the read-modify-write, so « the first take wins » holds across processes (a host and the server, two
 * hosts), and writes a temp file renamed over the queue, so a reader (who takes no lock) sees the whole old state or the whole new one.
 */
import { linkSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs"

export type LaunchRequest = {
  readonly id: string
  readonly board: string // the board.html, relative to the served folder
  readonly folder: string // the served folder, real path
  readonly source: string | null // the board's .md, repo-relative, when the page names it
  readonly asked: string // ISO time
}

export type LaunchState =
  | { readonly state: "none" }
  | { readonly state: "pending"; readonly request: LaunchRequest }
  | { readonly state: "taken"; readonly request: LaunchRequest; readonly by: string; readonly at: string }
  | { readonly state: "launched"; readonly request: LaunchRequest; readonly terminal: string; readonly at: string }
  | { readonly state: "refused" | "expired"; readonly request: LaunchRequest; readonly why: string; readonly at: string }

/** A request nobody takes in this long expires, and the pill says so. */
export const LAUNCH_TTL_MS = 10 * 60_000

/** Beside the board, as its other sidecars: `x.html` keeps `x.launch.json`. */
export const launchPath = (boardFile: string): string => boardFile.replace(/\.html?$/, "") + ".launch.json"

/** A live request holds the slot: a second ask rides on it instead of starting another session. */
const holds = (s: LaunchState): boolean => s.state === "pending" || s.state === "taken"

/** Pure: a second request while one waits or is taken is the same request; after one ended, a new one gets in. */
export function ask(s: LaunchState, req: LaunchRequest): LaunchState {
  return holds(s) ? s : { state: "pending", request: req }
}

/** Pure: the first take of a pending request wins; any other take (a late host, a wrong id) leaves the state as it is. */
export function take(s: LaunchState, id: string, by: string, now: string): { next: LaunchState; won: boolean } {
  if (s.state !== "pending" || s.request.id !== id) return { next: s, won: false }
  return { next: { state: "taken", request: s.request, by, at: now }, won: true }
}

/** Pure: a taken request ends launched in a terminal, or refused with why. Anything else is not finished by this call, and nor is a request another host took when `by` names a host. */
export function done(s: LaunchState, id: string, outcome: { terminal: string } | { refused: string }, now: string, by?: string): LaunchState {
  if (s.state !== "taken" || s.request.id !== id) return s
  if (by !== undefined && by !== s.by) return s
  return "terminal" in outcome
    ? { state: "launched", request: s.request, terminal: outcome.terminal, at: now }
    : { state: "refused", request: s.request, why: outcome.refused, at: now }
}

/** Pure: a request still waiting (or taken but never finished) past the TTL is expired. */
export function expire(s: LaunchState, now: number): LaunchState {
  const mins = LAUNCH_TTL_MS / 60_000
  const lapsed = (since: string) => Date.parse(since) <= now - LAUNCH_TTL_MS
  const gone = (request: LaunchRequest, why: string): LaunchState => ({ state: "expired", request, why, at: new Date(now).toISOString() })
  if (s.state === "pending" && lapsed(s.request.asked)) return gone(s.request, `nobody took it in ${mins} minutes`)
  if (s.state === "taken" && lapsed(s.at)) return gone(s.request, `taken by ${s.by} but never started in ${mins} minutes`)
  return s
}

const STATES = ["none", "pending", "taken", "launched", "refused", "expired"]

/** Pure: a state read back from a file; anything malformed is an empty queue, never an error. */
export function parseState(text: string): LaunchState {
  try {
    const j = JSON.parse(text)
    if (j && typeof j.state === "string" && STATES.includes(j.state) && (j.state === "none" || (j.request && typeof j.request.id === "string"))) return j as LaunchState
  } catch {}
  return { state: "none" }
}

const readText = (file: string): string => { try { return readFileSync(file, "utf8") } catch { return "" } }


/** What a reader of the routes gets: the request without `folder`, the served folder's absolute path, which the board-relative `board` already stands for. */
export type PublicLaunchRequest = Omit<LaunchRequest, "folder">
export type PublicLaunchState =
  | { readonly state: "none" }
  | { readonly state: "pending"; readonly request: PublicLaunchRequest }
  | { readonly state: "taken"; readonly request: PublicLaunchRequest; readonly by: string; readonly at: string }
  | { readonly state: "launched"; readonly request: PublicLaunchRequest; readonly terminal: string; readonly at: string }
  | { readonly state: "refused" | "expired"; readonly request: PublicLaunchRequest; readonly why: string; readonly at: string }

/** Pure: a request as the unauthenticated routes show it. */
export const publicRequest = ({ folder: _folder, ...rest }: LaunchRequest): PublicLaunchRequest => rest

/** Pure: a state as the unauthenticated routes show it. */
export const publicState = (s: LaunchState): PublicLaunchState => (s.state === "none" ? s : { ...s, request: publicRequest(s.request) }) as PublicLaunchState

/** Edge: the queue file's state as a reader sees it at `now`: an overdue request shown as expired, nothing written (a read never writes). */
export const peek = (file: string, now: number): LaunchState => expire(parseState(readText(file)), now)

/** A lock this old is a dead writer's, whatever its pid says: an update holds it for milliseconds. */
export const LOCK_STALE_MS = 5_000
/** How long an update waits for a lock held by a live writer before it gives up. */
const LOCK_WAIT_MS = 10_000

const sleepMs = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM" } }

/** A lock is stale when it is older than the limit, or its owner pid is gone. A lock still being written (empty) is not, until it ages. */
function stale(lock: string): boolean {
  let age: number
  try { age = Date.now() - statSync(lock).mtimeMs } catch { return false }
  if (age > LOCK_STALE_MS) return true
  const pid = Number(readText(lock).trim())
  return Number.isInteger(pid) && pid > 0 && !alive(pid)
}

/**
 * Break a stale lock by moving it aside (a rename takes it from one breaker only), then judging what was moved: had a live writer
 * made a fresh lock in the meantime, the move took that one, so it is put back (the link fails if yet another exists, which is fine).
 */
function breakStale(lock: string): void {
  const aside = `${lock}.stale.${process.pid}`
  try { renameSync(lock, aside) } catch { return }
  try {
    if (!stale(aside)) { try { linkSync(aside, lock) } catch {} }
  } finally { try { unlinkSync(aside) } catch {} }
}

/** Run `body` holding the exclusive lock beside `file`; the lock is released on every path. */
function locked<T>(file: string, body: () => T): T {
  const lock = `${file}.lock`
  const giveUp = Date.now() + LOCK_WAIT_MS
  for (;;) {
    try { writeFileSync(lock, String(process.pid), { flag: "wx" }); break } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e }
    if (stale(lock)) { breakStale(lock); continue }
    if (Date.now() > giveUp) throw new Error(`launch queue ${file} is locked by another writer`)
    sleepMs(2)
  }
  try { return body() } finally { try { unlinkSync(lock) } catch {} }
}

/**
 * Edge: apply a transition to the file's state and write the result, serialised by the lock file so two processes never
 * interleave a read-modify-write. The write is a temp file renamed over the queue, removed on every path. Nothing is written
 * when the state did not change. Returns what `fn` made of the state.
 */
export function update<T>(file: string, fn: (s: LaunchState) => { next: LaunchState; out: T }): T {
  return locked(file, () => {
    const prev = parseState(readText(file))
    const { next, out } = fn(prev)
    const text = JSON.stringify(next)
    if (text === JSON.stringify(prev)) return out
    const tmp = `${file}.${process.pid}.tmp`
    try {
      writeFileSync(tmp, text)
      renameSync(tmp, file)
    } finally { rmSync(tmp, { force: true }) }
    return out
  })
}
