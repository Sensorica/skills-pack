/**
 * The PR a board sends its reader to next, shared by the PR board (Next in batch, written at build) and the batch Watch
 * (which rebuilds a board when this changes). The next PR of its own lane; past the end of a lane that is not Review,
 * the first PR of Review, because a PR that has just left Review sits alone in Ready and its board must lead on to the
 * next review rather than nowhere. Out of batch is context, not a queue, and the last of Review has nothing further.
 */
export type Next = { number: number; toReview: boolean }

export function nextOf(prs: { number: number; lane: string }[], number: number): Next | null {
  const me = prs.find((p) => p.number === number)
  if (!me || me.lane === "out") return null
  const lane = prs.filter((p) => p.lane === me.lane)
  const n = lane[lane.findIndex((p) => p.number === number) + 1]
  if (n) return { number: n.number, toReview: false }
  if (me.lane === "review") return null
  const first = prs.find((p) => p.lane === "review")
  return first ? { number: first.number, toReview: true } : null
}
