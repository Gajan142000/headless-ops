// The Slack bridge. It listens for a tag of the agent over Socket Mode, runs the agent, and posts the reply in
// the thread. Socket Mode is an outbound connection, so the bridge opens no port.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { SocketModeClient } from "@slack/socket-mode";
import { WebClient } from "@slack/web-api";

import { capLimit, takeRun } from "./cap.ts";
import { accepts, type Mention, type Policy, promptFor, replyText, threadKey } from "./policy.ts";
import { claudeRunner, RunError, type Runner, type RunnerConfig } from "./runner.ts";
import { t3Runner } from "./t3.ts";

const envFile = process.env.ENV_FILE ?? ".env";
if (existsSync(envFile)) process.loadEnvFile(envFile);

function need(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
const list = (name: string): string[] => (process.env[name] ?? "").split(",").map((s) => s.trim()).filter(Boolean);

const web = new WebClient(need("AGENT_SLACK_BOT_TOKEN"));
const socket = new SocketModeClient({ appToken: need("AGENT_SLACK_APP_TOKEN") });

const self = await web.auth.test();
// The server tags the agent as its own Slack app. Its bot user may start a run, like a person on the list.
const server = await new WebClient(need("SLACK_POST_TOKEN")).auth.test();
if (!self.user_id || !server.user_id) throw new Error("auth.test returned no bot user");

const policy: Policy = {
  botUserId: self.user_id,
  wakeUsers: new Set([...list("WAKE_USERS"), server.user_id]),
  channels: new Set([need("SLACK_CHANNEL"), ...list("BRIDGE_CHANNELS")]),
};

const runnerConfig: RunnerConfig = {
  runAs: process.env.RUN_AS?.trim() ?? "",
  agentDir: resolve(process.env.AGENT_DIR ?? "agent"),
  timeoutMs: Number(process.env.RUN_TIMEOUT_MIN ?? 15) * 60_000,
};
const runner: Runner =
  process.env.RUNNER === "t3"
    ? t3Runner({ ...runnerConfig, project: need("T3_PROJECT"), model: process.env.T3_MODEL })
    : claudeRunner(runnerConfig);

// Slack thread -> agent session. A file, so a restart keeps every conversation.
const dataDir = process.env.DATA_DIR ?? "data";
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const sessionsFile = join(dataDir, "sessions.json");
const sessions: Record<string, string> = existsSync(sessionsFile) ? (JSON.parse(readFileSync(sessionsFile, "utf8")) as Record<string, string>) : {};

// Runs a day: each run uses plan quota. The file is shared with the local runner and read by the server's page.
const capFile = join(dataDir, "cap.json");
const DAILY_RUN_CAP = capLimit(process.env.DAILY_RUN_CAP);

// A few runs at once, and one at a time in a thread.
const MAX_RUNS = Number(process.env.MAX_RUNS?.trim() || 2);
if (!Number.isInteger(MAX_RUNS) || MAX_RUNS < 1) throw new Error("MAX_RUNS must be a whole number, 1 or more");
let running = 0;
const waiting: Array<() => void> = [];
const threads = new Map<string, Promise<void>>();

async function slot(): Promise<void> {
  if (running >= MAX_RUNS) await new Promise<void>((go) => waiting.push(go));
  running++;
}
function release(): void {
  running--;
  waiting.shift()?.();
}

const react = (m: Mention, name: string): Promise<unknown> =>
  web.reactions.add({ channel: m.channel, timestamp: m.ts, name }).catch(() => undefined);

async function handle(m: Mention): Promise<void> {
  const key = threadKey(m);
  const prompt = promptFor(m, policy);
  await react(m, "eyes");
  await slot();
  const keep = (session: string): void => {
    sessions[key] = session;
    writeFileSync(sessionsFile, JSON.stringify(sessions), { mode: 0o600 });
  };
  try {
    if (!takeRun(capFile, DAILY_RUN_CAP)) {
      await web.chat.postMessage({ channel: m.channel, thread_ts: m.threadTs ?? m.ts, text: `:no_entry: The daily cap of ${DAILY_RUN_CAP} runs is used. Ask again tomorrow, or raise DAILY_RUN_CAP.` });
      return;
    }
    const result = await runner.run(prompt, sessions[key] ?? null, `Slack: ${prompt.slice(0, 60)}`);
    keep(result.session);
    await web.chat.postMessage({ channel: m.channel, thread_ts: m.threadTs ?? m.ts, text: replyText(result.text), unfurl_links: false });
    await react(m, "white_check_mark");
  } catch (err) {
    console.error(`[bridge] ${key}: ${err instanceof Error ? err.stack : String(err)}`);
    if (err instanceof RunError && err.session) keep(err.session);
    await web.chat.postMessage({ channel: m.channel, thread_ts: m.threadTs ?? m.ts, text: replyText(`:x: The run failed. ${err instanceof Error ? err.message : String(err)}`) });
  } finally {
    release();
  }
}

const seen = new Set<string>();

socket.on("app_mention", async ({ event, ack }: { event: { user?: string; text?: string; channel: string; ts: string; thread_ts?: string }; ack: () => Promise<void> }) => {
  await ack();
  const m: Mention = { user: event.user, text: event.text ?? "", channel: event.channel, ts: event.ts, threadTs: event.thread_ts };
  // Slack sends an event again when an ack is late.
  if (seen.has(m.ts) || !accepts(m, policy)) return;
  seen.add(m.ts);
  const key = threadKey(m);
  // The chain must never reject: a rejected chain would skip every later message in the thread.
  const next = (threads.get(key) ?? Promise.resolve())
    .then(() => handle(m))
    .catch((err: unknown) => console.error(`[bridge] ${key}: ${String(err)}`));
  threads.set(key, next);
});

await socket.start();
console.log(`headless-ops bridge: ${self.user} listens in ${[...policy.channels].join(", ")}. Runner: ${process.env.RUNNER === "t3" ? "t3" : "claude"}${runnerConfig.runAs ? `, as ${runnerConfig.runAs}` : ", as you (no isolation)"}`);
