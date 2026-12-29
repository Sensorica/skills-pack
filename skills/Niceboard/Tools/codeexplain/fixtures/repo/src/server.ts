import { save } from "./store"

export function handle(req: { body: string }): string {
  const text = req.body.trim()
  if (!text) return "empty"
  const id = save(text)
  return `saved ${id}`
}
