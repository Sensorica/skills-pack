export async function send(text: string): Promise<string> {
  const res = await fetch("/api", { method: "POST", body: text })
  return res.text()
}
