import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { allowed, identify, type Principal, type Verify } from "./auth.ts";
import type { Config } from "./config.ts";
import type { Inbox } from "./inbox.ts";
import { type Job, type Jobs, SKILL } from "./jobs.ts";
import { BadBody, type Cron, type Ctx, type Hook, obj, str } from "./plugins.ts";
import { type Slack, SlackRefused, wakeMessage } from "./slack.ts";
import { applyWrites, parseWrites, type Write } from "./writes.ts";

export interface Deps {
  config: Config;
  jobs: Jobs;
  inbox: Inbox;
  slack: Slack;
  verify: Verify;
  hooks: Hook[];
  crons: Cron[];
  /** Returns how many writes it made. */
  write?: (writes: Write[]) => Promise<number>;
}

/** What a hook or a cron gets. `source` names it on each job it makes. */
export function makeCtx(d: Deps, source: string): Ctx {
  return {
    async run(spec) {
      const job = d.jobs.create({ ...spec, source });
      if (!job) return null;
      let ts: string | null;
      try {
        ts = await d.slack.post(wakeMessage(job, d.config.agentSlackUserId));
      } catch (err) {
        // Slack said no: the job has no tag and never runs. Remove it, so its key does not stop the vendor's retry.
        // After any other error the tag can be in the channel. Keep the job, so a retry cannot run it twice.
        if (err instanceof SlackRefused) d.jobs.remove(job.id);
        throw err;
      }
      if (ts) d.jobs.save({ ...job, slack: { channel: d.config.slackChannel, ts } });
      return job;
    },
    async post(text) {
      return (await d.slack.post({ text })) !== null;
    },
    jobs: () => d.jobs.list(),
    hold: (list, key, item) => d.inbox.add(list, key, item),
    held: (list, n) => d.inbox.peek(list, n),
    release: (list, keys) => d.inbox.drop(list, keys),
    mark(id, name) {
      const job = d.jobs.get(id);
      if (job && !job.marks?.includes(name)) d.jobs.save({ ...job, marks: [...(job.marks ?? []), name] });
    },
  };
}

export async function runCron(d: Deps, cron: Cron): Promise<void> {
  try {
    await cron.run(makeCtx(d, `cron:${cron.name}`));
  } catch (err) {
    console.error(`[cron] ${cron.name} failed: ${err instanceof Error ? err.stack : String(err)}`);
    await d.slack
      .post({ text: `:warning: cron \`${cron.name}\` failed. See the server log.` })
      .catch((postErr: unknown) => console.error(`[cron] ${cron.name}: the failure notice did not post: ${String(postErr)}`));
  }
}

const esc = (s: string): string => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function dashboard(jobs: Job[], crons: Cron[]): string {
  const rows = jobs
    .slice(0, 100)
    .map((j) => `<tr><td>${esc(j.createdAt.slice(0, 16))}</td><td>${esc(j.skill)}</td><td>${esc(j.source)}</td><td>${j.status}</td><td>${esc(j.summary ?? j.label ?? "")}</td></tr>`)
    .join("");
  const clock = crons.map((c) => `<li><code>${esc(c.schedule)}</code> ${esc(c.name)}</li>`).join("");
  return `<!doctype html><meta charset="utf-8"><title>headless-ops</title>
<style>body{font:14px system-ui;margin:2rem;max-width:60rem}td,th{padding:.3rem .8rem .3rem 0;text-align:left;vertical-align:top}</style>
<h1>headless-ops</h1><h2>Crons (UTC)</h2><ul>${clock}</ul>
<h2>Jobs</h2><table><tr><th>When</th><th>Skill</th><th>From</th><th>Status</th><th>Summary</th></tr>${rows}</table>`;
}

export function createApp(d: Deps): Hono<{ Variables: { who: Principal } }> {
  const app = new Hono<{ Variables: { who: Principal } }>();
  const hooks = new Map(d.hooks.map((h) => [h.source, h]));
  const write = d.write ?? ((writes: Write[]) => applyWrites(writes, d.config));

  app.get("/healthz", (c) => c.json({ ok: true }));

  app.use(bodyLimit({ maxSize: 1_000_000 }));
  app.use(async (c, next) => {
    const who = await identify(c.req.header("cf-access-jwt-assertion"), d.config, d.verify);
    if (!who) return c.json({ error: "no login" }, 401);
    if (!allowed(who, c.req.method, c.req.path)) return c.json({ error: "not for this caller" }, 403);
    c.set("who", who);
    return next();
  });

  // A webhook body the edge Worker checked and passed on.
  app.post("/hooks/:source", async (c) => {
    const hook = hooks.get(c.req.param("source"));
    if (!hook) return c.json({ error: "no such hook" }, 404);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "not JSON" }, 400);
    }
    try {
      await hook.handle(body, makeCtx(d, `hook:${hook.source}`));
    } catch (err) {
      if (err instanceof BadBody) return c.json({ error: err.message }, 422);
      throw err;
    }
    return c.json({ ok: true });
  });

  app.get("/", (c) => c.html(dashboard(d.jobs.list(), d.crons)));
  app.get("/api/jobs", (c) => c.json(d.jobs.list()));

  // Start a skill by hand: {"skill": "research-company", "input": {"domain": "acme.com"}}
  app.post("/api/jobs", async (c) => {
    const body = obj(await c.req.json().catch(() => null));
    const skill = str(body.skill);
    if (!skill || !SKILL.test(skill)) return c.json({ error: "skill: a skill name" }, 422);
    const job = await makeCtx(d, "manual").run({ skill, input: body.input ?? {}, label: str(body.label) });
    return c.json(job, 201);
  });

  app.post("/api/crons/:name/run", async (c) => {
    const cron = d.crons.find((x) => x.name === c.req.param("name"));
    if (!cron) return c.json({ error: "no such cron" }, 404);
    await runCron(d, cron);
    return c.json({ ok: true });
  });

  // The two routes the agent may call.
  app.get("/api/jobs/:id", (c) => {
    const job = d.jobs.get(c.req.param("id"));
    return job ? c.json(job) : c.json({ error: "no such job" }, 404);
  });

  app.post("/api/jobs/:id/complete", async (c) => {
    const id = c.req.param("id");
    if (!d.jobs.get(id)) return c.json({ error: "no such job" }, 404);
    const body = obj(await c.req.json().catch(() => null));
    const summary = str(body.summary);
    if (!summary) return c.json({ error: "summary: one line" }, 422);
    let writes: Write[];
    try {
      writes = parseWrites(body.writes);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "bad writes" }, 422);
    }
    // One result per job. No await sits between this read and the save, so two calls cannot both claim the job.
    const job = d.jobs.get(id);
    if (!job) return c.json({ error: "no such job" }, 404);
    if (job.status !== "queued") return c.json({ error: "the job is closed" }, 409);
    d.jobs.save({ ...job, status: "done", doneAt: new Date().toISOString(), summary: summary.slice(0, 500) });
    try {
      const made = await write(writes);
      return c.json({ ok: true, writes: made, skipped: writes.length - made });
    } catch (err) {
      // Open the job again, so the agent can send the result once more. A write that did land is then made twice.
      d.jobs.save(job);
      console.error(`[server] job ${id}: a write failed: ${err instanceof Error ? err.message : String(err)}`);
      return c.json({ error: "a write failed. Send the result again" }, 502);
    }
  });

  app.onError((err, c) => {
    console.error(`[server] ${c.req.method} ${c.req.path}: ${err.stack ?? err.message}`);
    return c.json({ error: "server error" }, 500);
  });

  return app;
}
