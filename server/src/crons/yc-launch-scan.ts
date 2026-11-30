// A cron that finds new leads: each day the agent reads the new Launch YC posts and keeps the companies that
// fit an ICP card.
import type { Cron } from "../plugins.ts";

const cron: Cron = {
  name: "yc-launch-scan",
  schedule: "41 8 * * *",
  async run(ctx) {
    const today = new Date().toISOString().slice(0, 10);
    await ctx.run({ skill: "yc-launch-scan", key: `yc-launch-scan:${today}`, label: "YC launch scan", input: { days: 2 } });
  },
};

export default cron;
