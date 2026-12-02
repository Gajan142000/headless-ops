import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";

import { readCap } from "../../bridge/src/cap.ts";

import { allowed, identify, type Principal, type Verify } from "./auth.ts";
import type { Config } from "./config.ts";
import { type Crm, type Status, STATUSES } from "./crm.ts";
import type { Inbox } from "./inbox.ts";
import { type Jobs, SKILL, type Turn } from "./jobs.ts";
import { renderPage } from "./page.ts";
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
  /** The local CRM. Without it, CRM writes are logged and skipped. */
  crm?: Crm;
  /** The skill names the page offers. Default: the folders in `agent/.claude/skills`. */
  skills?: () => string[];
}

const SKILLS_DIR = resolve(import.meta.dirname, "../../agent/.claude/skills");
const listSkills = (): string[] => {
  try {
    return readdirSync(SKILLS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory() && SKILL.test(e.name)).map((e) => e.name).sort();
  } catch {
    return [];
  }
};

const TEXT_MAX = 4_000;
const NOTE_MAX = 1_000;

/** A form from the page, or JSON from a script. */
async function readBody(c: Context): Promise<{ body: Record<string, unknown>; form: boolean }> {
  const type = c.req.header("content-type") ?? "";
  if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
    return { body: (await c.req.parseBody()) as Record<string, unknown>, form: true };
  }
  return { body: obj(await c.req.json().catch(() => null)), form: false };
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


export function createApp(d: Deps): Hono<{ Variables: { who: Principal } }> {
  const app = new Hono<{ Variables: { who: Principal } }>();
  const hooks = new Map(d.hooks.map((h) => [h.source, h]));
  const write = d.write ?? ((writes: Write[]) => applyWrites(writes, d.config, fetch, d.crm));
  const capFile = join(d.config.dataDir, "cap.json");

  app.get("/healthz", (c) => c.json({ ok: true }));

  app.use(bodyLimit({ maxSize: 1_000_000 }));
  // The page posts forms to /api. A form from another site must not reach them through your browser. Hooks take
  // no forms, and a vendor may send its body as text/plain, so they are left out.
  app.use("/api/*", csrf({ origin: (origin) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) }));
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

  app.get("/", (c) =>
    c.html(
      renderPage({
        jobs: d.jobs.list(),
        crons: d.crons,
        skills: (d.skills ?? listSkills)(),
        cap: readCap(capFile),
        capLimit: d.config.dailyRunCap,
        companies: d.crm?.list() ?? [],
        counts: d.crm?.counts() ?? {},
      }),
    ),
  );
  app.get("/api/jobs", (c) => c.json(d.jobs.list()));

  // Start a skill by hand: {"skill": "research-company", "input": {"domain": "acme.com"}}. From the page,
  // `input` is JSON text in a form field.
  app.post("/api/jobs", async (c) => {
    const { body, form } = await readBody(c);
    const skill = str(body.skill);
    if (!skill || !SKILL.test(skill)) return c.json({ error: "skill: a skill name" }, 422);
    let input: unknown = body.input ?? {};
    if (form) {
      try {
        input = JSON.parse(str(body.input) || "{}");
      } catch {
        return c.json({ error: "input: not JSON" }, 422);
      }
    }
    const job = await makeCtx(d, "manual").run({ skill, input, label: str(body.label) || undefined });
    return form ? c.redirect("/", 303) : c.json(job, 201);
  });

  // A question for the agent, from a person. The local runner runs its text as the prompt, as the bridge
  // runs a person's Slack message.
  app.post("/api/chat", async (c) => {
    const { body, form } = await readBody(c);
    const text = str(body.text)?.trim();
    if (!text) return c.json({ error: "text: the question" }, 422);
    const job = await makeCtx(d, "manual:chat").run({ skill: "chat", input: { text: text.slice(0, TEXT_MAX) } });
    return form ? c.redirect("/", 303) : c.json(job, 201);
  });

  // A person's verdict on a result: {"verdict": "good" | "wrong", "note": "..."}.
  app.post("/api/jobs/:id/feedback", async (c) => {
    const job = d.jobs.get(c.req.param("id"));
    if (!job) return c.json({ error: "no such job" }, 404);
    const { body, form } = await readBody(c);
    const verdict = str(body.verdict);
    if (verdict !== "good" && verdict !== "wrong") return c.json({ error: "verdict: good or wrong" }, 422);
    const note = str(body.note)?.trim().slice(0, NOTE_MAX) || undefined;
    d.jobs.save({ ...job, feedback: { verdict, note, at: new Date().toISOString() } });
    return form ? c.redirect("/", 303) : c.json({ ok: true });
  });

  // A follow-up in a job's thread. The local runner continues the job's session with it.
  app.post("/api/jobs/:id/ask", async (c) => {
    const job = d.jobs.get(c.req.param("id"));
    if (!job) return c.json({ error: "no such job" }, 404);
    const { body, form } = await readBody(c);
    const text = str(body.text)?.trim();
    if (!text) return c.json({ error: "text: the follow-up" }, 422);
    const turn: Turn = { from: "you", text: text.slice(0, TEXT_MAX), at: new Date().toISOString() };
    d.jobs.save({ ...job, thread: [...(job.thread ?? []), turn] });
    return form ? c.redirect("/", 303) : c.json({ ok: true });
  });

  // The local runner reports what the agent said: {"text": "...", "session": "...", "error": false}.
  app.post("/api/jobs/:id/reply", async (c) => {
    const job = d.jobs.get(c.req.param("id"));
    if (!job) return c.json({ error: "no such job" }, 404);
    const body = obj(await c.req.json().catch(() => null));
    const text = str(body.text);
    if (text === undefined) return c.json({ error: "text: the reply" }, 422);
    const turn: Turn = { from: "agent", text: text.slice(0, 40_000), at: new Date().toISOString(), ...(body.error === true ? { error: true } : {}) };
    // Read again: the agent's `complete` call landed during the run and changed the job.
    const now = d.jobs.get(job.id) ?? job;
    // A question has no `complete` call: the first answer closes it.
    const closes = now.skill === "chat" && now.status === "queued" && !turn.error;
    d.jobs.save({
      ...now,
      ...(closes ? { status: "done" as const, doneAt: turn.at } : {}),
      thread: [...(now.thread ?? []), turn],
      session: str(body.session) ?? now.session,
    });
    return c.json({ ok: true });
  });

  // The local CRM, read only. The agent reads it here: it holds no database.
  app.get("/api/crm/companies", (c) => {
    if (!d.crm) return c.json({ error: "no local CRM" }, 404);
    const status = c.req.query("status");
    if (status && !STATUSES.includes(status as Status)) return c.json({ error: `status: one of ${STATUSES.join(", ")}` }, 422);
    const limit = Math.min(Number(c.req.query("limit") ?? 200) || 200, 500);
    return c.json(d.crm.list(status as Status | undefined, limit));
  });

  app.get("/api/crm/companies/:domain", (c) => {
    if (!d.crm) return c.json({ error: "no local CRM" }, 404);
    const found = d.crm.get(c.req.param("domain").toLowerCase());
    return found ? c.json(found) : c.json({ error: "not in the CRM" }, 404);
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
    // A refusal from middleware, such as the form check, keeps its own status.
    if (err instanceof HTTPException) return err.getResponse();
    console.error(`[server] ${c.req.method} ${c.req.path}: ${err.stack ?? err.message}`);
    return c.json({ error: "server error" }, 500);
  });

  return app;
}
