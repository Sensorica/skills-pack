// A worker for the two-process test of launch-queue.update: it waits for a shared start time, then tries to take the pending
// request of each queue file q0..q<n-1> in `dir`, and prints the indexes it won as JSON. Run by Live.launch.test.ts, never by hand.
import { join } from "node:path"
import { take, update } from "./launch-queue.ts"

const [dir, n, startAt, by] = process.argv.slice(2) as [string, string, string, string]
while (Date.now() < Number(startAt)) { /* spin: both workers leave the gate together */ }
const won: number[] = []
for (let i = 0; i < Number(n); i++) {
  const ok = update(join(dir, `q${i}.launch.json`), (s) => { const r = take(s, "r1", by, new Date().toISOString()); return { next: r.next, out: r.won } })
  if (ok) won.push(i)
}
console.log(JSON.stringify({ by, won }))
