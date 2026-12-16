/**
 * shared/measured.ts: the one way a board prints the instant something was measured.
 *
 * the user's rule is that every time a page shows is America/Toronto local time with no zone suffix, so a gates file
 * that carries UTC (`...Z`) or an offset (`-05:00`) prints as Toronto wall-clock time, and a timestamp with no zone at
 * all is taken to be Toronto time already and printed as written. Something that is not a date at all is returned
 * untouched rather than guessed at, and never gets a zone word added to it.
 */
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const ZONE = "America/Toronto"

const longDate = (day: number, month: number) => `${day} ${MONTHS[month - 1]}`
const hhmm = (h: number, m: number) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`

/** `20 November at 06:53` for a date and time, `20 November` for a date alone, the input itself when it is neither. */
export function measuredLocal(raw: string): string {
  const s = raw.trim()
  const zoned = /(Z|[+-]\d{2}:?\d{2})$/i.test(s)
  const naive = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(s)
  if (naive && !zoned) {
    const [, , mo, d, h, mi] = naive
    return h === undefined ? longDate(+d, +mo) : `${longDate(+d, +mo)} at ${hhmm(+h, +mi)}`
  }
  const at = new Date(s)
  if (isNaN(at.getTime())) return raw
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at).map((x) => [x.type, x.value]))
  return `${longDate(+p.day, +p.month)} at ${hhmm(+p.hour, +p.minute)}`
}
