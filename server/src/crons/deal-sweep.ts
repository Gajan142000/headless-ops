// A cron with no facts to collect: the agent reads the CRM itself, with its read-only tool. Twice a week it
// reads every open deal and says which ones went quiet.
import type { Cron } from "../plugins.ts";

const cron: Cron = {
  name: "deal-sweep",
  schedule: "30 8 * * 3,6",
  async run(ctx) {
    await ctx.run({
      skill: "deal-sweep",
      key: `deal-sweep:${new Date().toISOString().slice(0, 10)}`,
      label: "Deal sweep",
      input: { staleDays: 14 },
    });
  },
};

export default cron;
