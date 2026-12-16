// The texts a pasted-text test pastes: the exact shape of the Discord thread the user pasted into the drawer on 2026-11-21
// (131 lines: a header, then messages of a name and a time, a body of one to four lines, a blank line between), and a
// French one with accents, guillemets, a non-breaking space and an emoji, as a French keyboard and an IME produce them.

/** A Discord-shaped thread of exactly `n` lines (default 131), blank lines included. */
export function discordThread(n = 131): string {
  const out = ["# Discord thread, #holochain-dev", ""]
  let i = 0
  while (out.length < n) {
    const who = ["ada", "bob", "ceri"][i % 3]!
    out.push(`${who} | 2026-11-20 ${String(9 + (i % 8)).padStart(2, "0")}:${String((i * 7) % 60).padStart(2, "0")}`)
    const body = 1 + (i % 4)
    for (let b = 0; b < body && out.length < n; b++) out.push(`message ${i} line ${b}: the conductor logs show agent ${i} timing out on the dht op`)
    if (out.length < n) out.push("")
    i++
  }
  const lines = out.slice(0, n)
  // a copied thread ends on a message, not a blank line, so its last line counts
  if (lines[lines.length - 1] === "") lines[lines.length - 1] = "last message: the fix is merged"
  return lines.join("\n")
}

/** A French text: accents, guillemets, a no-break space before the colon, an emoji, a ligature; `n` lines. */
export function frenchText(n = 14): string {
  const out: string[] = []
  for (let i = 0; i < n; i++) out.push(`Ligne ${i + 1} : « l'œuvre d'été à Montréal », déjà là, ça va très bien 🙂`)
  return out.join("\n")
}
