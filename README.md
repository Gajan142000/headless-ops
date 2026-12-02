# headless-ops

Run your ops on Claude Code. Webhooks and crons make jobs. An agent on a box does them. People watch and steer in Slack.

This is the small version of the system that runs go-to-market and customer success at [Asteroid](https://asteroid.ai). It is about 1,800 lines. Fork it and make it yours.

```
                    ┌──────────────── Cloudflare ────────────────┐
 cal.com, your app ─┤▶ Worker: checks the signature               │
                    │        │                                    │
 you, in a browser ─┤▶ Access: checks the login                   │
                    └────────┼────────────────────────────────────┘
                             ▼ tunnel (the box has no open port)
 ┌───────────────────────── one box ─────────────────────────────┐
 │  user: ops                          user: agent               │
 │  ┌────────┐  tags the agent  ┌────────┐ starts  ┌───────────┐ │
 │  │ server │ ───────▶ Slack ─▶│ bridge │ ───────▶│ claude -p │ │
 │  │ hooks  │                  └────────┘         │ + skills  │ │
 │  │ crons  │◀──── ops-api: read the job, report ─│           │ │
 │  │ writes │                                     └───────────┘ │
 │  └────────┘        every key is here ──▶ /etc/headless-ops/env│
 └───────────────────────────────────────────────────────────────┘
```

## The five parts

| Part | Folder | What it is |
|---|---|---|
| The edge | `edge/` | A Cloudflare Worker. The only public door. It checks who sent a webhook, then passes the body on. It holds the webhook secrets |
| The server | `server/` | A small Hono server on `127.0.0.1`. It turns a webhook or a cron into a job, tags the agent in Slack, and makes the CRM writes. It runs no model |
| The bridge | `bridge/` | Hears a tag of the agent in Slack, runs the agent, posts the reply in the thread. One Slack thread is one agent session |
| The agent | `agent/` | The folder Claude Code works in: its manual, its skills, your ICP cards. Nothing else |
| The tools | `tools/` | Small shell scripts that hold one key each. The agent runs them and never sees the key |

## How one job runs

1. Someone books a demo. cal.com posts to `https://hooks.yourco.com/webhooks/cal`.
2. The Worker checks the signature. A wrong one stops there.
3. The Worker sends the body to the server, through Cloudflare Access, with its own service token.
4. `server/src/hooks/cal.ts` makes a job and posts in Slack: `@Ops Agent /pre-demo-brief j_3f9a…`.
5. The bridge sees the tag and runs `claude -p "/pre-demo-brief j_3f9a…"` as the `agent` user.
6. The skill reads the job with `ops-api`, searches with `exa-api`, and writes the brief.
7. It reports the result. The server writes the note to the CRM. The bridge posts the brief in the thread.
8. You reply in the thread: `@Ops Agent what should I ask about their billing system?` The same session answers.

## What is in the box

Each row is a cut-down version of a job we run. Each is one small file. Keep the ones you want and delete the rest.

| When | The file | The agent runs |
|---|---|---|
| Someone books a demo (cal.com) | `hooks/cal.ts` | `/pre-demo-brief`: who booked, what the CRM holds on them, what to show, what to ask |
| Someone signs up (your app) | `hooks/signup.ts` | `/research-company`: what they do, and the fit against your ICP cards |
| A lead answers on LinkedIn | `hooks/linkedin.ts` | `/draft-linkedin-reply`: sorts the answer and drafts the next message. A person sends it |
| A company opens your site | `hooks/visit.ts` | Nothing yet. The hook holds the company on a list |
| Every hour | `crons/qualify-visits.ts` | `/qualify-leads`: one run judges up to 25 held companies, fit or no fit |
| Wednesday and Saturday, 08:30 UTC | `crons/deal-sweep.ts` | `/deal-sweep`: reads every open deal in the CRM and names the quiet ones |
| Daily, 08:41 UTC | `crons/yc-launch-scan.ts` | `/yc-launch-scan`: finds new YC launches that fit a card |
| Weekdays, 08:00 UTC | `crons/daily-digest.ts` | `/daily-digest`: the results to act on today |
| Every 15 minutes | `crons/stale-jobs.ts` | No model. Code names each job with no result |

A source whose secret is not set in the Worker refuses every delivery, so a webhook you do not use is off.

The agent has four tools. Each holds one key and reaches one host:

| Tool | Does |
|---|---|
| `ops-api` | Reads its job and reports the result |
| `exa-api` | Searches the web |
| `attio-api` | Reads the CRM. It sends no write: the agent names a write in its result, and the server makes it |
| `slack-api` | Reads the Slack channels the agent's app is a member of. It cannot post |

## Try it on a laptop (5 minutes, no accounts)

You need Node 22.12 or later, pnpm and the [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code), signed in.

```sh
git clone https://github.com/asteroidai/headless-ops && cd headless-ops
pnpm install
cp .env.example .env        # DRY_RUN=1 and ACCESS_MODE=off: nothing leaves your machine
pnpm dev
```

In a second terminal, send the recorded cal.com booking, as the Worker would:

```sh
curl -X POST localhost:5005/hooks/cal -H 'content-type: application/json' -d @test/fixtures/cal-booking.json
```

The server log shows the tag it would post: `[slack, not sent] <@…> /pre-demo-brief j_…`. Now be the bridge, and run the agent on that job:

```sh
cd agent && PATH="$PWD/../tools:$PATH" claude "/pre-demo-brief j_…"
```

Open http://localhost:5005 for the job list. Set `EXA_API_KEY` in `.env` to give the agent web search.

To add Slack: make the two apps ([`slack/README.md`](slack/README.md)), fill in the Slack lines of `.env`, set `DRY_RUN=0`, and run `pnpm bridge` in a third terminal. Then tag the agent in your channel.

On a laptop the agent runs as you, so it can read `.env`. The box is where the isolation is.

## Run it free, all on this machine

No accounts, no keys and no spend. The agent runs on your Claude plan through `claude -p`.

```sh
pnpm dev      # the server and the page: http://127.0.0.1:5005
pnpm local    # the local runner: it runs the agent on each job, in place of Slack and the bridge
```

| Paid part | The free swap |
|---|---|
| Exa search | Claude Code's own `WebSearch` and `WebFetch` |
| Attio CRM | A local CRM in `data/crm.db` (SQLite, built into Node). Writes: `crm.note`, `crm.company`. The agent reads it through `ops-api GET /api/crm/companies/<domain>` |
| Slack | The page: start a skill, ask a question, read each reply, ask a follow-up, and mark each result right or wrong. The page shows how often you agreed |
| A box and Cloudflare | Your laptop, with `ACCESS_MODE=off` |

`DAILY_RUN_CAP` (default 50) stops the agent for the day once it has run that many times. The Slack bridge counts against the same cap. Ollama is an option for bulk sorting on the Mac; nothing uses it yet.

On a laptop the agent runs as you, so it can read `.env`. The free setup puts no key there.

## Put it on a box

[`deploy/README.md`](deploy/README.md) has the six steps: Slack, the tunnel and Access, the box, Claude, the Worker, and the checks. One script sets up the box.

## Add a webhook

Two files. Or open Claude Code in the repo and type `/add-webhook`.

1. One line in `edge/src/sources.ts`, with how the vendor signs:

   ```ts
   form: { scheme: "token", secret: "FORM_WEBHOOK_SECRET", header: "x-webhook-token" },
   ```

   Three schemes cover most vendors: `hmac` (a header holds the HMAC of the body, as cal.com and GitHub do), `standard` ([Standard Webhooks](https://www.standardwebhooks.com)) and `token` (a shared token in a header, for a vendor that does not sign).

2. One file in `server/src/hooks/`:

   ```ts
   // server/src/hooks/form.ts: a "talk to us" form on your site
   import { BadBody, type Hook, obj, str } from "../plugins.ts";

   const hook: Hook = {
     source: "form",
     async handle(body, ctx) {
       const b = obj(body);
       const email = str(b.email)?.toLowerCase();
       const id = str(b.submissionId);
       const domain = email?.split("@")[1];
       if (!email || !domain || !id) throw new BadBody("email and submissionId are needed");
       await ctx.run({
         skill: "research-company",
         key: `form:${id}`,
         label: `Form: ${email}`,
         input: { email, name: str(b.name), domain },
       });
     },
   };

   export default hook;
   ```

Then `pnpm exec wrangler secret put FORM_WEBHOOK_SECRET -c edge/wrangler.jsonc` and `pnpm edge:deploy`. The server loads every file in `hooks/` at boot.

## Add a cron

One file in `server/src/crons/`. Or type `/add-cron`.

```ts
// server/src/crons/monday-pipeline.ts
import type { Cron } from "../plugins.ts";

const cron: Cron = {
  name: "monday-pipeline",
  schedule: "0 9 * * 1", // UTC
  async run(ctx) {
    const weekAgo = Date.now() - 7 * 24 * 60 * 60_000;
    const jobs = ctx
      .jobs()
      .filter((j) => j.status === "done" && Date.parse(j.doneAt ?? "") >= weekAgo)
      .map((j) => ({ skill: j.skill, source: j.source, summary: j.summary }));
    await ctx.run({ skill: "daily-digest", key: `monday-pipeline:${new Date().toISOString().slice(0, 10)}`, input: { jobs } });
  },
};

export default cron;
```

A cron gets the same `ctx` as a hook. Call `ctx.run` when the work needs judgement: the agent does it. Call `ctx.post` when it does not: no model runs. `stale-jobs.ts` is a cron of the second kind.

When one run for each event is too many runs, batch them. The hook calls `ctx.hold` to put the event on a list. A cron calls `ctx.held` to take the oldest 25, hands them to the agent in one `ctx.run`, and calls `ctx.release`. `hooks/visit.ts` and `crons/qualify-visits.ts` are the pair to copy.

## Add a skill

A skill is a markdown file: `agent/.claude/skills/<name>/SKILL.md`. It says what to do, step by step. Copy `research-company`. The agent's manual, `agent/CLAUDE.md`, holds the rules every skill follows.

A person can run any skill from Slack: `@Ops Agent /research-company acme.com`.

## Add a tool

A tool is a shell script that holds one key and calls one host. Copy `tools/exa-api`, change the host and the key name, and add its name to `AGENT_TOOLS` in `deploy/install.sh`.

Make a tool read only when you can. `tools/attio-api` and `tools/slack-api` show how: the script checks the method and the path before it reads the key, and refuses each call that could write.

## Add a write

The agent reads the CRM and never writes to it. It names a write in its result, and the server makes it. `server/src/writes.ts` has one type, `attio.note`. Add yours beside it, with a bound on each field.

## Security, in short

- The agent holds no API key. It is its own Unix user. Its tools run as another user through `sudo`, and return the answer, never the key.
- The agent reads the CRM and Slack, and writes to neither. Its tools refuse each call that could write or post.
- No vendor reaches the box. The Worker checks each sender at the edge.
- The server has no public path. Cloudflare Access checks every login, and the server checks the Access JWT again.
- The agent's service token opens two routes: read a job, report a result.
- The tag that starts a run holds only text the server wrote. Text from strangers stays in the job, as data.
- Only the Slack users on a list can start a run.
- Nothing sends to a prospect. The agent drafts and a person sends.

[`docs/security.md`](docs/security.md) has the reasons, and what this does not stop.

## T3 Code

Set `RUNNER=t3` and each Slack thread becomes a [T3 Code](https://github.com/pingdotgg/t3code) thread on the box, not a bare `claude -p` run. You can then open a run in the T3 app, read every step, and take it over. We run it this way. `bridge/src/t3.ts` is the whole adapter: `t3 thread start`, `t3 thread send`, `t3 thread show`.

## Develop

```sh
pnpm test         # the edge, the server and the bridge rules. No network, no keys
pnpm typecheck
```

## What we left out

Our own system has more: a queue and a retry for each job, one box for each role, an egress report, a deploy that pulls `main` and rolls back, a score for every lead. Each one came after a real failure. Start without them.

MIT. Built by [Asteroid](https://asteroid.ai).
