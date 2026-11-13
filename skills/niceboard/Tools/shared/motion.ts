import { readFileSync } from "node:fs"
import { join } from "node:path"

/** shared/motion.css: the motion tokens and transitions every template inlines before its own CSS. */
export const MOTION_CSS = readFileSync(join(import.meta.dir, "motion.css"), "utf8")
