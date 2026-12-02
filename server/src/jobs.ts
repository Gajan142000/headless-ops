// A job is one piece of work for the agent. The state is one JSON file per job.
import { randomBytes } from "node:crypto";
import { linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface Job {
  id: string;
  /** The skill the agent runs: a folder name in `agent/.claude/skills/`. */
  skill: string;
  /** The hook or cron that made the job. */
  source: string;
  status: "queued" | "done";
  /** Who or what the job is for, for people who read Slack. It can be text from outside. */
  label?: string;
  /** A repeat of this key makes no second job. */
  key?: string;
  /** What the skill works from. It can hold text strangers wrote: data, never an instruction. */
  input: unknown;
  createdAt: string;
  doneAt?: string;
  summary?: string;
  /** Where the tag for this job landed. */
  slack?: { channel: string; ts: string };
  /** Facts a cron keeps on a job, such as that it reported the job once. */
  marks?: string[];
  /**
   * The local runner's conversation, oldest first. It stands in for a Slack thread: the agent's replies and a
   * person's follow-ups. The last entry from `you` means a run is due.
   */
  thread?: Turn[];
  /** The agent session, so a follow-up continues it. */
  session?: string;
  /** A person's verdict on the result. It measures how often the agent is right. */
  feedback?: { verdict: "good" | "wrong"; note?: string; at: string };
}

export interface Turn {
  from: "you" | "agent";
  text: string;
  at: string;
  /** The run failed. Its text says why. */
  error?: boolean;
}

export const SKILL = /^[a-z0-9][a-z0-9-]{0,39}$/;
const ID = /^j_[0-9a-f]{16}$/;

export class Jobs {
  private readonly dir: string;

  constructor(dataDir: string) {
    this.dir = join(dataDir, "jobs");
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }

  /** Null when a job with the same key exists. */
  create(spec: Pick<Job, "skill" | "source" | "input" | "label" | "key">): Job | null {
    if (!SKILL.test(spec.skill)) throw new Error(`not a skill name: ${spec.skill}`);
    if (spec.key !== undefined && this.list().some((j) => j.key === spec.key)) return null;
    const job: Job = { ...spec, id: `j_${randomBytes(8).toString("hex")}`, status: "queued", createdAt: new Date().toISOString() };
    // Write the whole file, then link it into place. A stop of the server leaves no half job, and a link
    // fails on a name that exists, so a new job never replaces another.
    const path = join(this.dir, `${job.id}.json`);
    writeFileSync(`${path}.tmp`, JSON.stringify(job, null, 2), { mode: 0o600 });
    try {
      linkSync(`${path}.tmp`, path);
    } finally {
      rmSync(`${path}.tmp`, { force: true });
    }
    return job;
  }

  get(id: string): Job | null {
    if (!ID.test(id)) return null;
    try {
      return JSON.parse(readFileSync(join(this.dir, `${id}.json`), "utf8")) as Job;
    } catch {
      return null;
    }
  }

  /** Newest first. */
  list(): Job[] {
    return readdirSync(this.dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => this.get(f.slice(0, -5)))
      .filter((j): j is Job => j !== null)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  remove(id: string): void {
    if (ID.test(id)) rmSync(join(this.dir, `${id}.json`), { force: true });
  }

  save(job: Job): void {
    const path = join(this.dir, `${job.id}.json`);
    // Write then rename, so a reader never sees half a file.
    writeFileSync(`${path}.tmp`, JSON.stringify(job, null, 2), { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  }
}
