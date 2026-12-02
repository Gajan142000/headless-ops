// The free, local setup: the daily cap, the local CRM, its writes, the local runner's choice of work, and the
// page's routes. No network, no keys.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

import { readCap, takeRun } from "../bridge/src/cap.ts";
import { nextRun } from "../bridge/src/local.ts";
import { createApp, type Deps } from "../server/src/app.ts";
import { loadConfig } from "../server/src/config.ts";
import { Crm } from "../server/src/crm.ts";
import { Inbox } from "../server/src/inbox.ts";
import { type Job, Jobs } from "../server/src/jobs.ts";
import { agreement } from "../server/src/page.ts";
import { applyWrites, parseWrites } from "../server/src/writes.ts";

const tmp = (): string => mkdtempSync(join(tmpdir(), "headless-ops-"));

describe("the daily cap", () => {
  it("allows the limit, then refuses, and starts again the next day", () => {
    const file = join(tmp(), "cap.json");
    const day1 = new Date(2026, 11, 2, 10);
    expect(takeRun(file, 2, day1)).toBe(true);
    expect(takeRun(file, 2, day1)).toBe(true);
    expect(takeRun(file, 2, day1)).toBe(false);
    expect(readCap(file, day1)).toEqual({ date: "2026-12-02", used: 2 });
    const day2 = new Date(2026, 11, 3, 0, 5);
    expect(readCap(file, day2).used).toBe(0);
    expect(takeRun(file, 2, day2)).toBe(true);
  });
});

describe("the local CRM", () => {
  it("makes a company on its first note and changes only the fields given", () => {
    const crm = new Crm(":memory:");
    crm.addNote("acme.com", "Research", "They sell X");
    crm.upsert({ domain: "acme.com", name: "Acme", status: "fit", icp: "ops", score: 70 });
    crm.upsert({ domain: "acme.com", status: "contacted" });
    const got = crm.get("acme.com");
    expect(got?.company).toMatchObject({ name: "Acme", status: "contacted", icp: "ops", score: 70 });
    expect(got?.notes.map((n) => n.title)).toEqual(["Research"]);
    expect(crm.list("contacted").map((c) => c.domain)).toEqual(["acme.com"]);
    expect(crm.list("fit")).toEqual([]);
    expect(crm.counts()).toEqual({ contacted: 1 });
    expect(crm.get("nope.com")).toBeNull();
  });

  it("takes crm writes in a dry run, since they stay on this machine", async () => {
    const crm = new Crm(":memory:");
    const config = loadConfig({ ACCESS_MODE: "off", DRY_RUN: "1" });
    const writes = parseWrites([
      { type: "crm.company", domain: "Acme.com", name: "Acme", status: "fit" },
      { type: "crm.note", domain: "acme.com", title: "t", body: "b" },
      { type: "attio.note", domain: "acme.com", title: "old skill", body: "b" },
    ]);
    expect(await applyWrites(writes, config, fetch, crm)).toBe(3);
    expect(crm.get("acme.com")?.notes).toHaveLength(2);
  });

  it("refuses a bad status or score", () => {
    expect(() => parseWrites([{ type: "crm.company", domain: "acme.com", status: "hot" }])).toThrow("status");
    expect(() => parseWrites([{ type: "crm.company", domain: "acme.com", score: 101 }])).toThrow("score");
    expect(() => parseWrites([{ type: "crm.note", domain: "not a domain", title: "t", body: "b" }])).toThrow("domain");
  });
});

const job = (over: Partial<Job>): Job => ({ id: "j_0123456789abcdef", skill: "research-company", source: "manual", status: "queued", input: {}, createdAt: "2026-12-02T00:00:00Z", ...over });

describe("the local runner", () => {
  it("runs a new job's skill, a question as typed, and a follow-up in the same session", () => {
    expect(nextRun(job({}))).toEqual({ prompt: "/research-company j_0123456789abcdef", session: null });
    expect(nextRun(job({ skill: "chat", input: { text: "who fits?" } }))).toEqual({ prompt: "who fits?", session: null });
    const thread = [
      { from: "agent" as const, text: "brief", at: "t1" },
      { from: "you" as const, text: "and their billing?", at: "t2" },
    ];
    expect(nextRun(job({ status: "done", thread, session: "s1" }))).toEqual({ prompt: "and their billing?", session: "s1" });
  });

  it("runs nothing that has an answer, or a job that is done with no run", () => {
    expect(nextRun(job({ thread: [{ from: "agent", text: "x", at: "t" }] }))).toBeNull();
    expect(nextRun(job({ status: "done" }))).toBeNull();
    expect(nextRun(job({ skill: "chat", input: { text: " " } }))).toBeNull();
  });
});

describe("the local page and its routes", () => {
  let deps: Deps;
  beforeEach(() => {
    const dir = tmp();
    deps = {
      config: loadConfig({ ACCESS_MODE: "off", DRY_RUN: "1", DATA_DIR: dir }),
      jobs: new Jobs(dir),
      inbox: new Inbox(dir),
      slack: { post: async () => null },
      verify: async () => ({}),
      hooks: [],
      crons: [],
      crm: new Crm(":memory:"),
      skills: () => ["research-company"],
    };
  });

  const json = (method: string, path: string, body?: unknown): Promise<Response> =>
    Promise.resolve(createApp(deps).request(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }));
  const form = (path: string, fields: Record<string, string>, origin = "http://127.0.0.1:5005"): Promise<Response> =>
    Promise.resolve(createApp(deps).request(path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin }, body: new URLSearchParams(fields).toString() }));

  it("starts a skill from the page form and goes back to the page", async () => {
    const res = await form("/api/jobs", { skill: "research-company", input: '{"domain":"acme.com"}', label: "" });
    expect(res.status).toBe(303);
    expect(deps.jobs.list()[0]).toMatchObject({ skill: "research-company", input: { domain: "acme.com" } });
    expect((await form("/api/jobs", { skill: "research-company", input: "{" })).status).toBe(422);
  });

  it("refuses a form sent from another site", async () => {
    expect((await form("/api/chat", { text: "hi" }, "https://evil.example")).status).toBe(403);
    expect(deps.jobs.list()).toHaveLength(0);
  });

  it("asks, answers, follows up and closes a question", async () => {
    await form("/api/chat", { text: "who fits best?" });
    const q = deps.jobs.list()[0] as Job;
    expect(q).toMatchObject({ skill: "chat", status: "queued" });
    await json("POST", `/api/jobs/${q.id}/reply`, { text: "Acme", session: "s1" });
    expect(deps.jobs.get(q.id)).toMatchObject({ status: "done", session: "s1", thread: [{ from: "agent", text: "Acme" }] });
    await form(`/api/jobs/${q.id}/ask`, { text: "why?" });
    expect(nextRun(deps.jobs.get(q.id) as Job)).toEqual({ prompt: "why?", session: "s1" });
  });

  it("keeps a verdict and counts how often the agent was right", async () => {
    await json("POST", "/api/jobs", { skill: "research-company", input: {} });
    await json("POST", "/api/jobs", { skill: "research-company", input: {} });
    const [a, b] = deps.jobs.list() as [Job, Job];
    expect((await form(`/api/jobs/${a.id}/feedback`, { verdict: "good" })).status).toBe(303);
    await form(`/api/jobs/${b.id}/feedback`, { verdict: "wrong", note: "too small" });
    expect((await form(`/api/jobs/${b.id}/feedback`, { verdict: "maybe" })).status).toBe(422);
    expect(agreement(deps.jobs.list())).toEqual({ good: 1, rated: 2, pct: 50 });
    expect(deps.jobs.get(b.id)?.feedback?.note).toBe("too small");
  });

  it("serves the CRM to the agent's routes and renders the page", async () => {
    deps.crm?.upsert({ domain: "acme.com", name: "Acme <b>", status: "fit" });
    expect(await (await json("GET", "/api/crm/companies/acme.com")).json()).toMatchObject({ company: { name: "Acme <b>" }, notes: [] });
    expect((await json("GET", "/api/crm/companies/nope.com")).status).toBe(404);
    expect(await (await json("GET", "/api/crm/companies?status=fit")).json()).toHaveLength(1);
    expect((await json("GET", "/api/crm/companies?status=hot")).status).toBe(422);
    const html = await (await json("GET", "/")).text();
    expect(html).toContain("Acme &lt;b&gt;");
    expect(html).toContain("0 / 50");
  });
});
