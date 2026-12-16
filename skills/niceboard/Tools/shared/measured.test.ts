import { describe, expect, test } from "bun:test"
import { measuredLocal } from "./measured.ts"

describe("measuredLocal: every measured instant prints as Toronto time, with no zone word", () => {
  test("a UTC instant becomes Toronto wall-clock time, summer and winter", () => {
    expect(measuredLocal("2026-11-20T11:53:00Z")).toBe("20 November at 06:53") // EST, UTC-5
    expect(measuredLocal("2026-10-27T06:00:00Z")).toBe("27 October at 02:00") // EDT, UTC-4
  })
  test("an offset is converted, whichever offset it carries", () => {
    expect(measuredLocal("2026-11-20T06:53:00-05:00")).toBe("20 November at 06:53")
    expect(measuredLocal("2026-11-20T12:53:00+01:00")).toBe("20 November at 06:53")
  })
  test("the date rolls back across midnight", () => {
    expect(measuredLocal("2026-11-21T03:30:00Z")).toBe("20 November at 22:30")
  })
  test("a timestamp with no zone is Toronto time already and prints as written", () => {
    expect(measuredLocal("2026-11-20T06:53")).toBe("20 November at 06:53")
    expect(measuredLocal("2026-11-20 06:53:10")).toBe("20 November at 06:53")
  })
  test("a date alone prints the date, and a non-date is returned untouched", () => {
    expect(measuredLocal("2026-11-20")).toBe("20 November")
    expect(measuredLocal("this morning")).toBe("this morning")
  })
  test("no result ever carries a zone word", () => {
    for (const s of ["2026-11-20T11:53:00Z", "2026-11-20T06:53:00-05:00", "2026-11-20T06:53", "2026-11-20"]) expect(measuredLocal(s)).not.toMatch(/UTC|GMT|EST|EDT|Z$/)
  })
})
