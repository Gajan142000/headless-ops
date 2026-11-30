import { describe, expect, it } from "vitest";

import { cronMatches, parseCron } from "../server/src/clock.ts";

const at = (iso: string) => new Date(iso);

describe("cron", () => {
  it("matches in UTC", () => {
    expect(cronMatches("0 8 * * 1-5", at("2026-11-30T08:00:00Z"))).toBe(true); // a Monday
    expect(cronMatches("0 8 * * 1-5", at("2026-11-29T08:00:00Z"))).toBe(false); // a Sunday
    expect(cronMatches("*/15 * * * *", at("2026-11-30T08:45:00Z"))).toBe(true);
    expect(cronMatches("*/15 * * * *", at("2026-11-30T08:46:00Z"))).toBe(false);
  });

  it("reads Sunday as 0 or 7", () => {
    expect(cronMatches("0 9 * * 0", at("2026-11-29T09:00:00Z"))).toBe(true);
    expect(cronMatches("0 9 * * 7", at("2026-11-29T09:00:00Z"))).toBe(true);
  });

  it("throws on a schedule it cannot read", () => {
    for (const bad of ["* * * *", "60 * * * *", "a * * * *", "*/0 * * * *", "5-1 * * * *"]) expect(() => parseCron(bad)).toThrow();
  });
});
