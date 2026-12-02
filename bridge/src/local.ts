// The local runner: the bridge for a laptop with no Slack. It asks the server for jobs that need a run, runs
// the agent on each, and hands the reply back. Open the server's page to read the replies and steer.
//
//   pnpm dev      # the server, in one terminal
//   pnpm local    # this runner, in another
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

import type { Job } from "../../server/src/jobs.ts";
import { capLimit, readCap, takeRun } from "./cap.ts";
import { claudeRunner, RunError, type Runner } from "./runner.ts";

const envFile = process.env.ENV_FILE ?? ".env";
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** What to run next for a job, or null when it needs no run. Pure, so it has tests. */
export function nextRun(job: Job): { prompt: string; session: string | null } | null {
  const last = job.thread?.at(-1);
  if (!last) {
    // A first run. A job the server made runs its skill. A person's question runs as typed, as in Slack.
    if (job.status !== "queued") return null;
    if (job.skill === "chat") {
      const text = (job.input as { text?: unknown } | null)?.text;
      return typeof text === "string" && text.trim() ? { prompt: text, session: null } : null;
    }
    return { prompt: `/${job.skill} ${job.id}`, session: null };
  }
  if (last.from === "you") return { prompt: last.text, session: job.session ?? null };
  return null;
}

async function main(): Promise<void> {
  if (process.env.ACCESS_MODE?.trim() !== "off") throw new Error("The local runner is for a laptop: set ACCESS_MODE=off in .env");
  const base = `http://127.0.0.1:${process.env.PORT?.trim() || 5005}`;
  const dataDir = process.env.DATA_DIR ?? "data";
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const capFile = join(dataDir, "cap.json");
  const limit = capLimit(process.env.DAILY_RUN_CAP);
  const maxRuns = Number(process.env.MAX_RUNS?.trim() || 2);
  const runner: Runner = claudeRunner({
    runAs: "",
    agentDir: resolve(process.env.AGENT_DIR ?? "agent"),
    timeoutMs: Number(process.env.RUN_TIMEOUT_MIN ?? 15) * 60_000,
  });

  const running = new Set<string>();
  let warnedCap = "";

  const reply = async (id: string, body: { text: string; session?: string; error?: boolean }): Promise<void> => {
    const res = await fetch(`${base}/api/jobs/${id}/reply`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) console.error(`[local] ${id}: the reply did not save: ${res.status} ${await res.text()}`);
  };

  const run = async (job: Job, prompt: string, session: string | null): Promise<void> => {
    console.log(`[local] ${job.id} ${job.skill}: start`);
    try {
      const result = await runner.run(prompt, session, `${job.skill} ${job.id}`);
      await reply(job.id, { text: result.text || "(the run ended with no text)", session: result.session });
      console.log(`[local] ${job.id}: done`);
    } catch (err) {
      console.error(`[local] ${job.id}: ${err instanceof Error ? err.message : String(err)}`);
      await reply(job.id, { text: `The run failed. ${err instanceof Error ? err.message : String(err)}`.slice(0, 4_000), session: err instanceof RunError ? err.session : undefined, error: true });
    } finally {
      running.delete(job.id);
    }
  };

  const tick = async (): Promise<void> => {
    let jobs: Job[];
    try {
      jobs = (await (await fetch(`${base}/api/jobs`)).json()) as Job[];
    } catch {
      console.error(`[local] the server at ${base} does not answer. Start it with pnpm dev`);
      return;
    }
    // Oldest first, so work is done in the order it came.
    for (const job of jobs.reverse()) {
      if (running.size >= maxRuns) return;
      if (running.has(job.id)) continue;
      const next = nextRun(job);
      if (!next) continue;
      if (!takeRun(capFile, limit)) {
        const today = readCap(capFile).date;
        if (warnedCap !== today) console.log(`[local] the daily cap of ${limit} runs is used. Jobs wait for tomorrow, or raise DAILY_RUN_CAP`);
        warnedCap = today;
        return;
      }
      running.add(job.id);
      void run(job, next.prompt, next.session);
    }
  };

  console.log(`headless-ops local runner: watches ${base}, up to ${maxRuns} runs at once, ${limit} a day. Runs as you (no isolation).`);
  for (;;) {
    await tick();
    await new Promise((go) => setTimeout(go, 5_000));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
