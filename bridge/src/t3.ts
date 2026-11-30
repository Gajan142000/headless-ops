// The T3 Code runner (RUNNER=t3). Each Slack thread is a T3 thread, so a person can open the run in the T3
// app, read every step and take it over. It needs the T3 Code server on the box, signed in as the agent user.
import { execAgent, RunError, type Runner, type RunnerConfig } from "./runner.ts";

const ACTIVE = new Set(["preparing", "queued", "starting", "running"]);
const POLL_MS = 5_000;
const COMMAND_TIMEOUT_MS = 60_000;

interface Shown {
  thread: { status: string };
  messages: Array<{ role: "user" | "assistant"; text: string }>;
}

export interface T3Config extends RunnerConfig {
  /** The T3 project: the path of the agent's folder on the box. */
  project: string;
  model?: string;
}

export function t3Runner(config: T3Config, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))): Runner {
  const t3 = async (args: string[], stdin = ""): Promise<unknown> => JSON.parse(await execAgent(config, "t3", args, stdin, COMMAND_TIMEOUT_MS));

  return {
    async run(prompt, session, title) {
      let threadId = session;
      if (threadId) {
        await t3(["thread", "send", "--json", threadId, "-"], prompt);
      } else {
        const args = ["thread", "start", "--json", "--title", title];
        if (config.model) args.push("--model", config.model);
        threadId = ((await t3([...args, config.project, "-"], prompt)) as { threadId: string }).threadId;
      }

      const deadline = Date.now() + config.timeoutMs;
      for (;;) {
        await sleep(POLL_MS);
        const shown = (await t3(["thread", "show", "--json", "--messages", "20", threadId])) as Shown;
        if (!ACTIVE.has(shown.thread.status)) {
          const last = shown.messages.findLast((m) => m.role === "assistant");
          return { text: last?.text ?? `The T3 thread ended as ${shown.thread.status}.`, session: threadId };
        }
        if (Date.now() > deadline) throw new RunError(`T3 thread ${threadId} still runs after the timeout. Open it in T3.`, threadId);
      }
    },
  };
}
