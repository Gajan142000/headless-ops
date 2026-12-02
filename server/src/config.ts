import { existsSync } from "node:fs";

import { capLimit } from "../../bridge/src/cap.ts";

export interface Config {
  port: number;
  dataDir: string;
  /** Log every Slack post and CRM write, and make none. */
  dryRun: boolean;
  /** `enforce` checks the Cloudflare Access JWT on every route. `off` is for a laptop: every caller is a person. */
  accessMode: "enforce" | "off";
  accessTeamDomain: string;
  accessAud: string;
  /** The client id of the edge Worker's Access service token. An id, not a secret. */
  edgeClientId: string;
  /** The client id of the agent's Access service token. */
  agentClientId: string;
  slackToken: string;
  slackChannel: string;
  /** The bot user of the agent's Slack app. A tag of this user starts a run. */
  agentSlackUserId: string;
  attioKey: string;
  /** Agent runs a day, across the bridge and the local runner. The page shows how many are used. */
  dailyRunCap: number;
}

type Env = Record<string, string | undefined>;

/** Reads `ENV_FILE`, or `.env` in the working directory. On the box the file is `/etc/headless-ops/env`. */
export function loadEnvFile(env: Env = process.env): void {
  const file = env.ENV_FILE ?? ".env";
  if (existsSync(file)) process.loadEnvFile(file);
}

export function loadConfig(env: Env = process.env): Config {
  const get = (name: string): string => env[name]?.trim() ?? "";
  const accessMode = get("ACCESS_MODE") === "off" ? "off" : "enforce";
  const config: Config = {
    port: Number(get("PORT") || 5005),
    dataDir: get("DATA_DIR") || "data",
    dryRun: get("DRY_RUN") === "1",
    accessMode,
    accessTeamDomain: get("ACCESS_TEAM_DOMAIN"),
    accessAud: get("ACCESS_AUD"),
    edgeClientId: get("EDGE_ACCESS_CLIENT_ID"),
    agentClientId: get("AGENT_ACCESS_CLIENT_ID"),
    slackToken: get("SLACK_POST_TOKEN"),
    slackChannel: get("SLACK_CHANNEL"),
    agentSlackUserId: get("AGENT_SLACK_USER_ID"),
    attioKey: get("ATTIO_API_KEY"),
    dailyRunCap: capLimit(get("DAILY_RUN_CAP")),
  };
  // Fail closed: a server that cannot check a login must not start.
  if (accessMode === "enforce") {
    const needed = { ACCESS_TEAM_DOMAIN: config.accessTeamDomain, ACCESS_AUD: config.accessAud, EDGE_ACCESS_CLIENT_ID: config.edgeClientId, AGENT_ACCESS_CLIENT_ID: config.agentClientId };
    const unset = Object.entries(needed).filter(([, value]) => !value).map(([name]) => name);
    if (unset.length) throw new Error(`${unset.join(", ")} not set. On a laptop only, set ACCESS_MODE=off`);
  }
  return config;
}
