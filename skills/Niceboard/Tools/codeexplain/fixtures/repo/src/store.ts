const rows: string[] = []

export function save(text: string): number {
  rows.push(text)
  return rows.length
}
