// A cron that needs judgement: it hands the results no digest has covered to the agent, which writes one Slack message.
import type { Cron } from "../plugins.ts";

const MARK = "in-digest";

const cron: Cron = {
  name: "daily-digest",
  schedule: "0 8 * * 1-5",
  async run(ctx) {
    // A mark, not a time window: the run after a weekend or a stop of the server covers every result it missed.
    const done = ctx.jobs().filter((j) => j.status === "done" && j.skill !== "daily-digest" && !j.marks?.includes(MARK));
    if (done.length === 0) return;
    const job = await ctx.run({
      skill: "daily-digest",
      key: `digest:${new Date().toISOString().slice(0, 10)}`,
      label: `Daily digest: ${done.length} jobs`,
      input: { jobs: done.map((j) => ({ skill: j.skill, source: j.source, summary: j.summary })) },
    });
    // Null: today's digest exists. These results go in the next one.
    if (job) for (const j of done) ctx.mark(j.id, MARK);
  },
};

export default cron;
