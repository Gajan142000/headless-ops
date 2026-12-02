// A cron that needs no judgement, so it runs no model: it says in Slack when the agent did not finish a job.
import type { Cron } from "../plugins.ts";

const STALE_MS = 30 * 60_000;
const MARK = "stale-reported";

const cron: Cron = {
  name: "stale-jobs",
  schedule: "*/15 * * * *",
  async run(ctx) {
    const now = Date.now();
    // A job whose run failed already shows the failure on the local page: it is not stale, it is failed.
    const stale = ctx
      .jobs()
      .filter((j) => j.status === "queued" && now - Date.parse(j.createdAt) >= STALE_MS && !j.marks?.includes(MARK) && !j.thread?.some((t) => t.from === "agent"));
    if (stale.length === 0) return;
    const lines = stale.map((j) => `• \`${j.id}\` ${j.skill}, from ${j.source}`);
    const sent = await ctx.post(`:warning: ${stale.length} job(s) have no result after 30 minutes. Check that the bridge runs.\n${lines.join("\n")}`);
    // Mark only a post that Slack took, so a post that fails or is not sent is tried again on the next run.
    if (sent) for (const j of stale) ctx.mark(j.id, MARK);
  },
};

export default cron;
