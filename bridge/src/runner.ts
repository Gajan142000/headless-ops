// Runs the agent. Two runners: headless `claude -p` (the default) and a T3 Code thread.
import { spawn } from "node:child_process";
import { resolve } from "node:path";

export interface Result {
  text: string;
  /** Pass it back to continue the same conversation. */
  session: string;
}

/** A failed run. `session` is set when the run has one, so a reply in the thread continues it. */
export class RunError extends Error {
  readonly session?: string;
  constructor(message: string, session?: string) {
    super(message);
    this.session = session;
  }
}

export interface Runner {
  run(prompt: string, session: string | null, title: string): Promise<Result>;
}

export interface RunnerConfig {
  /**
   * The Unix user the agent runs as. Set on the box: that user cannot read the env file. Empty on a laptop:
   * the agent then runs as you, with a clean environment, and nothing stops it from reading `.env`.
   */
  runAs: string;
  /** The folder the agent works in: the `agent/` folder of this repo, or its copy on the box. */
  agentDir: string;
  timeoutMs: number;
}

/** On the box, root owns this script and sudo allows nothing else as the agent. */
const RUN_AGENT = "/usr/local/libexec/headless-ops/run-agent";

/** What the agent's process gets on a laptop: no key of ours. `claude` needs HOME for its login. */
function cleanEnv(): NodeJS.ProcessEnv {
  const toolsDir = resolve(import.meta.dirname, "../../tools");
  const keep = ["HOME", "USER", "LANG", "TERM", "TMPDIR", "SHELL"];
  const env: NodeJS.ProcessEnv = { PATH: `${toolsDir}:${process.env.PATH ?? ""}` };
  for (const name of keep) if (process.env[name]) env[name] = process.env[name];
  return env;
}

/** Runs `program` as the agent, with `stdin` as its input. Rejects on a non-zero exit or the timeout. */
export function execAgent(config: RunnerConfig, program: "claude" | "t3", args: string[], stdin: string, timeoutMs = config.timeoutMs): Promise<string> {
  const [cmd, argv] = config.runAs
    ? ["sudo", ["-n", "-H", "-u", config.runAs, RUN_AGENT, program, ...args]]
    : [program, args];
  return new Promise((done, fail) => {
    const child = spawn(cmd, argv, {
      cwd: config.runAs ? undefined : config.agentDir,
      env: config.runAs ? { PATH: process.env.PATH } : cleanEnv(),
      stdio: ["pipe", "pipe", "pipe"],
      // Its own process group, so a stop reaches the tools the program started.
      detached: true,
    });
    // Under sudo the program is another user's process, and only sudo can signal it. sudo passes SIGTERM on
    // and cannot pass SIGKILL, so ask first and kill after a grace period.
    const stop = (signal: NodeJS.Signals): void => {
      try {
        if (config.runAs) child.kill(signal);
        else if (child.pid) process.kill(-child.pid, signal);
      } catch {
        // It already exited.
      }
    };
    let timedOut = false;
    let killTimer: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      stop("SIGTERM");
      killTimer = setTimeout(() => stop("SIGKILL"), 10_000);
    }, timeoutMs);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", fail);
    child.on("close", (code) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      if (code === 0 && !timedOut) done(stdout);
      else fail(new Error(`${program} ${timedOut ? "was stopped after the timeout" : `exited ${code}`}: ${stderr.trim() || stdout.trim()}`));
    });
    // The program can exit before it reads stdin. The close handler reports its real error.
    child.stdin.on("error", () => undefined);
    child.stdin.end(stdin);
  });
}

/** `claude -p --output-format json` prints one object. `--resume` continues a session. */
export function claudeRunner(config: RunnerConfig): Runner {
  return {
    async run(prompt, session) {
      const args = ["-p", "--output-format", "json", "--dangerously-skip-permissions"];
      if (session) args.push("--resume", session);
      const out = JSON.parse(await execAgent(config, "claude", args, prompt)) as { result?: string; session_id?: string; is_error?: boolean };
      if (out.is_error || !out.session_id) throw new Error(`claude reported an error: ${out.result ?? "no result"}`);
      return { text: out.result ?? "", session: out.session_id };
    },
  };
}
