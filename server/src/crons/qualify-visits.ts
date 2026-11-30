// A cron that does work in batches: each hour it hands the agent up to 25 of the companies the visit hook held.
// One run judges 25 companies, so a busy site costs 1 run an hour and not 1 run a visit.
import type { Cron } from "../plugins.ts";

const BATCH = 25;

const cron: Cron = {
  name: "qualify-visits",
  schedule: "5 * * * *",
  async run(ctx) {
    const batch = ctx.held("visits", BATCH);
    if (batch.length === 0) return;
    const job = await ctx.run({
      skill: "qualify-leads",
      key: `qualify-visits:${new Date().toISOString().slice(0, 13)}`,
      label: `Site visits: ${batch.length} companies`,
      input: { source: "site visit", companies: batch.map((h) => h.item) },
    });
    // Null: this hour's batch exists. The companies stay on the list for the next hour.
    if (job) ctx.release("visits", batch.map((h) => h.key));
  },
};

export default cron;
