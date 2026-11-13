import { homedir } from "node:os"
import { join, resolve } from "node:path"

/**
 * The Claude Code home: CLAUDE_PLUGIN_ROOT, then PAI_DIR, then `your agent config directory`. Niceboard keeps this resolver to itself
 * so it works wherever the skill is installed; where the hooks and other tools resolve the same home, they use this
 * order too, and a parity test holds them to one answer.
 */
export function getClaudeHome(): string {
  const expand = (p: string) => p.replace(/^(?:\$HOME|\$\{HOME\}|~)(?=\/|$)/, homedir())
  if (process.env.CLAUDE_PLUGIN_ROOT) return expand(process.env.CLAUDE_PLUGIN_ROOT)
  if (process.env.PAI_DIR) return resolve(expand(process.env.PAI_DIR))
  return join(homedir(), ".claude")
}
