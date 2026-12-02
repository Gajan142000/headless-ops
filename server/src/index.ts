import { serve } from "@hono/node-server";

import { createApp, type Deps, runCron } from "./app.ts";
import { accessVerifier } from "./auth.ts";
import { startClock } from "./clock.ts";
import { loadConfig, loadEnvFile } from "./config.ts";
import { Crm } from "./crm.ts";
import { Inbox } from "./inbox.ts";
import { Jobs } from "./jobs.ts";
import { loadCrons, loadHooks } from "./plugins.ts";
import { slackClient } from "./slack.ts";

loadEnvFile();
const config = loadConfig();
const deps: Deps = {
  config,
  jobs: new Jobs(config.dataDir),
  inbox: new Inbox(config.dataDir),
  slack: slackClient(config),
  verify: accessVerifier(config.accessTeamDomain, config.accessAud),
  hooks: await loadHooks(),
  crons: await loadCrons(),
  crm: new Crm(config.dataDir),
};

startClock(deps.crons, (name) => {
  const cron = deps.crons.find((c) => c.name === name);
  if (cron) runCron(deps, cron).catch((err: unknown) => console.error(`[cron] ${name}: ${String(err)}`));
});

// Loopback only. The tunnel is the one way in.
serve({ fetch: createApp(deps).fetch, hostname: "127.0.0.1", port: config.port });

console.log(`headless-ops server on http://127.0.0.1:${config.port}`);
console.log(`  hooks: ${deps.hooks.map((h) => h.source).join(", ") || "none"}`);
console.log(`  crons: ${deps.crons.map((c) => `${c.name} (${c.schedule})`).join(", ") || "none"}`);
if (config.accessMode === "off") console.log("  ACCESS_MODE=off: every caller is a person. Never open a tunnel to this server.");
if (config.dryRun) console.log("  DRY_RUN=1: no Slack post and no Attio write is made. The local CRM still takes writes: it is on this machine.");
console.log(`  local CRM: ${config.dataDir}/crm.db. Daily run cap: ${config.dailyRunCap}`);
