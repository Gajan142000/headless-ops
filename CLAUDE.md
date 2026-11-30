# headless-ops

Webhooks and crons make jobs. An agent on a box does them with Claude Code. People watch and steer in Slack. `README.md` has the picture and `docs/security.md` has the rules.

## Layout

```
edge/      the Cloudflare Worker: checks a webhook's sender, sends the body to the server
server/    the Hono server: hooks, crons, jobs, Slack posts, CRM writes. It runs no model
bridge/    Slack Socket Mode: a tag of the agent starts a run, the reply goes in the thread
agent/     the folder the agent works in: its CLAUDE.md, its skills, the ICP cards
tools/     shell scripts that hold one key each. The agent runs them through sudo
deploy/    install.sh, the systemd units, the setup steps
slack/     the two Slack app manifests
test/      vitest. No network and no keys
```

## How a job runs

1. `POST /webhooks/<source>` reaches the Worker. `edge/src/sources.ts` says how to check the sender.
2. The Worker posts the body to `POST /hooks/<source>` on the server. `server/src/hooks/<source>.ts` calls `ctx.run`.
3. `ctx.run` makes a job (`data/jobs/<id>.json`) and posts the tag `<@agent> /<skill> <job id>` in Slack.
4. The bridge runs `claude -p "/<skill> <job id>"` as the `agent` user, in the `agent/` folder.
5. The skill reads the job with `ops-api GET /api/jobs/<id>` and reports with `ops-api POST /api/jobs/<id>/complete`.
6. The server makes the writes in the result. The bridge posts the agent's last message in the thread.

A cron (`server/src/crons/*.ts`) starts at step 3.

## Rules

- The agent holds no key. A new vendor call is a new script in `tools/`, with a fixed host. A tool that reaches the CRM or Slack only reads: the server makes each write. Never give the agent an env var with a secret in it.
- The tag that starts a run holds only text the server wrote. Text from outside goes in a job's `input`, or in `label`.
- A new route is for a person unless you add it to `AGENT_ROUTES` in `server/src/auth.ts`. Add one only when a skill needs it.
- A write to the outside goes through `server/src/writes.ts`, with a bound on each field. Nothing sends to a prospect.
- Every hook gives `ctx.run` a `key`, so a webhook retry makes no second job.
- Fail closed. A source with no secret refuses every delivery. A server with no Access settings does not start.
- Few dependencies. Small files. A comment says why, never what changed.
- Prose: short sentences, active voice, one idea per sentence.

## Commands

```sh
pnpm dev                       # the server, with reload. .env: DRY_RUN=1, ACCESS_MODE=off
pnpm bridge                    # the Slack bridge
pnpm test && pnpm typecheck    # both must pass before a PR
pnpm edge:deploy               # deploy the Worker
```

To add a webhook or a cron, use `/add-webhook` or `/add-cron`.
