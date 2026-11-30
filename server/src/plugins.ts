// The two things you add: a hook (a webhook source) and a cron (a job on a clock).
// Each is one file with a default export. The server loads every file in `hooks/` and `crons/` at boot.
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { Held } from "./inbox.ts";
import type { Job } from "./jobs.ts";

export interface Ctx {
  /**
   * Hand work to the agent: make a job and tag the agent in Slack. `input` is what the skill reads.
   * A second call with the same `key` makes no job and returns null, so a webhook retry is safe.
   */
  run(spec: { skill: string; input: unknown; label?: string; key?: string }): Promise<Job | null>;
  /** Post to the Slack channel as the server. Use it for work that needs no judgement. False when Slack is off: nothing was sent. */
  post(text: string): Promise<boolean>;
  /** Every job, newest first. */
  jobs(): Job[];
  /**
   * Hold an item on a named list, for a cron to take in a batch. False when the list held this key before.
   * Use it when one run for each event would be too many runs.
   */
  hold(list: string, key: string, item: unknown): boolean;
  /** The oldest `n` items on a list. They stay there until `release`. */
  held(list: string, n: number): Held[];
  /** Take items off a list, by key. Call it after `run` made the job for them. */
  release(list: string, keys: string[]): void;
  /** Keep a fact on a job, such as that a cron reported it. Read it back from the job's `marks`. */
  mark(id: string, name: string): void;
}

/** Throw this from a hook when the body is wrong. The vendor gets 422 and does not retry. */
export class BadBody extends Error {}

export interface Hook {
  /** The path segment: the Worker sends `/webhooks/<source>` here. It must match a line in `edge/src/sources.ts`. */
  source: string;
  handle(body: unknown, ctx: Ctx): Promise<void> | void;
}

export interface Cron {
  name: string;
  /** Five cron fields, in UTC. */
  schedule: string;
  run(ctx: Ctx): Promise<void> | void;
}

async function loadDir<T>(dir: URL): Promise<T[]> {
  const files = readdirSync(fileURLToPath(dir)).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  const loaded: T[] = [];
  for (const file of files.sort()) {
    const mod = (await import(new URL(file, dir).href)) as { default?: T };
    if (!mod.default) throw new Error(`${file} has no default export`);
    loaded.push(mod.default);
  }
  return loaded;
}

export const loadHooks = (): Promise<Hook[]> => loadDir<Hook>(new URL("./hooks/", import.meta.url));
export const loadCrons = (): Promise<Cron[]> => loadDir<Cron>(new URL("./crons/", import.meta.url));

/** Small readers for a body of unknown shape. */
export const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {});
export const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
