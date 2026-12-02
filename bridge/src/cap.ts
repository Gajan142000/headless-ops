// A cap on agent runs per local day. Each run uses plan quota, so a busy day stops at the cap and waits for
// tomorrow. The state is one JSON file, so the server's page can show it and a restart keeps the count.
import { readFileSync, renameSync, writeFileSync } from "node:fs";

export interface CapState {
  date: string;
  used: number;
}

/** The local date as YYYY-MM-DD. The day turns at local midnight, not UTC. */
export const localDate = (now: Date): string => now.toLocaleDateString("en-CA");

export function readCap(file: string, now = new Date()): CapState {
  const today = localDate(now);
  try {
    const s = JSON.parse(readFileSync(file, "utf8")) as Partial<CapState>;
    if (s.date === today && typeof s.used === "number") return { date: today, used: s.used };
  } catch {
    // No file yet: nothing used today.
  }
  return { date: today, used: 0 };
}

export function capLimit(value: string | undefined): number {
  const n = Number(value?.trim() || 50);
  if (!Number.isInteger(n) || n < 1) throw new Error("DAILY_RUN_CAP must be a whole number, 1 or more");
  return n;
}

/** Takes one run from today's cap. False when the cap is used up: do not run. */
export function takeRun(file: string, limit: number, now = new Date()): boolean {
  const s = readCap(file, now);
  if (s.used >= limit) return false;
  const next: CapState = { date: s.date, used: s.used + 1 };
  writeFileSync(`${file}.tmp`, JSON.stringify(next), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
  return true;
}
