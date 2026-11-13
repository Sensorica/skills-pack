// #232: pins on the meeting board, by the steps every template runs (shared/pintest.ts)
import { pinCases } from "../shared/pintest.ts"
import { buildMeeting } from "./Meeting.ts"

const SRC = `---
template: meeting
topic: "Seed library sync"
---

# Seed Library Meeting Journal

**Date:** Thursday 4 March 2027 (1h 00m, from about 09:10 to 10:10)

**Attendees:** Orla Fenwick (librarian), Bram Okafor (volunteer).

**Context:** Monthly seed library sync.

## TL;DR

The spring swap moved to 17 April.

## Updates

**The label printer works again.** A new roll fixed the smudged barcodes. [6 to 10m]

## Decisions

- **The spring swap moves to 17 April.** The tomato seedlings need two more weeks. [20 to 22m]

## Actions

- **Orla:** sort the bean drawer, then the squash. [30 to 32m]
`

pinCases({
  name: "meeting",
  build: (src, out) => buildMeeting(src, { out, source: "m.md" }),
  src: SRC,
  target: ".entry[data-id] p",
  key: "t:",
  prose: { target: "header .context", key: /^p:[^:]+:[0-9a-z]+$/ },
})
