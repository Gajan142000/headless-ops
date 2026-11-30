# Deploy

One Linux box, one Cloudflare account, one Slack workspace. About an hour the first time.

The box needs no public IP and no open port. A $5 VM works. So does a Mac mini in the office, if you make the two users by hand.

```
vendor ──▶ Worker (hooks.yourco.com) ──▶ Access ──▶ tunnel ──▶ server (127.0.0.1:5005)
you    ──▶ browser SSO ─────────────────▶ Access ──▶ tunnel ──▶ server
```

## 1. Slack

Make the two apps and the channel: [`slack/README.md`](../slack/README.md).

## 2. The tunnel and Access

In the Cloudflare dashboard, under **Zero Trust**:

1. **Networks > Tunnels > Create a tunnel** (cloudflared). Name it `headless-ops`. Copy the token.
2. Add a public hostname to the tunnel: `ops.yourco.com` to `http://localhost:5005`.
3. **Access > Applications > Add an application > Self-hosted**, for `ops.yourco.com`. Add one policy that allows your team's emails. Give the hostname no bypass rule and no public path.
4. Copy the application's **AUD tag** to `ACCESS_AUD`. Put your team domain in `ACCESS_TEAM_DOMAIN`.
5. **Access > Service Auth > Create Service Token**, twice: `headless-ops-edge` and `headless-ops-agent`. Copy each client id and secret. Cloudflare shows a secret once.
6. Add a second policy to the application, with the action **Service Auth**, that includes the two tokens.

| Value | Goes in |
|---|---|
| The tunnel token | `/etc/headless-ops/tunnel.env` on the box, as `TUNNEL_TOKEN=...` |
| The edge token's client id | `EDGE_ACCESS_CLIENT_ID` in the env file |
| The edge token's id and secret | The Worker: `ACCESS_CLIENT_ID`, `ACCESS_CLIENT_SECRET` (step 5) |
| The agent token's id and secret | `AGENT_ACCESS_CLIENT_ID`, `AGENT_ACCESS_CLIENT_SECRET` in the env file |

## 3. The box

As root, on Debian or Ubuntu, with Node 22.12 or later, pnpm and [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) installed:

```sh
git clone https://github.com/asteroidai/headless-ops /opt/headless-ops
sh /opt/headless-ops/deploy/install.sh       # the first run writes /etc/headless-ops/env and stops
nano /etc/headless-ops/env                   # fill it in. Set PUBLIC_URL=https://ops.yourco.com
printf 'TUNNEL_TOKEN=%s\n' '<the tunnel token>' > /etc/headless-ops/tunnel.env
sh /opt/headless-ops/deploy/install.sh
```

The script makes the `ops` and `agent` users, installs the tools and the sudo rules, copies `agent/` to the agent's home, and starts three units: `headless-ops-server`, `headless-ops-bridge`, `headless-ops-tunnel`. It refuses to finish if the agent can read the env file.

To deploy a change: `git -C /opt/headless-ops pull && sh /opt/headless-ops/deploy/install.sh`.

## 4. Claude, for the agent user

```sh
sudo -iu agent
curl -fsSL https://claude.ai/install.sh | bash     # installs ~/.local/bin/claude
claude setup-token                                 # a long-lived token for a subscription
printf 'CLAUDE_CODE_OAUTH_TOKEN=%s\n' '<the token>' > ~/.config/headless-ops/claude.env
chmod 600 ~/.config/headless-ops/claude.env
```

An API key works too: write `ANTHROPIC_API_KEY=...` in that file. Check Anthropic's terms for the way you use a subscription.

For `RUNNER=t3`, install [T3 Code](https://github.com/pingdotgg/t3code) for the agent user too, sign it in, and set `T3_PROJECT` to the agent's `workspace` folder.

## 5. The Worker

On your laptop, in the checkout. Edit `edge/wrangler.jsonc` first: set `SERVER_URL`, and a custom domain if you have one.

```sh
pnpm install
pnpm exec wrangler secret put ACCESS_CLIENT_ID -c edge/wrangler.jsonc       # the edge token's id
pnpm exec wrangler secret put ACCESS_CLIENT_SECRET -c edge/wrangler.jsonc
pnpm exec wrangler secret put CAL_WEBHOOK_SECRET -c edge/wrangler.jsonc     # any long random string
pnpm edge:deploy
```

In cal.com: **Settings > Developer > Webhooks > New**. The URL is `https://<the worker>/webhooks/cal`, the trigger is "Booking created", the secret is your `CAL_WEBHOOK_SECRET`.

The other three sources are off until you set their secret in the same way:

| Source | Secret | Set it up |
|---|---|---|
| `signup` | `SIGNUP_WEBHOOK_SECRET` | Your app posts `{"email", "name"?, "company"?}` to `/webhooks/signup`, with the secret in the `x-webhook-token` header |
| `linkedin` | `LINKEDIN_WEBHOOK_SECRET` | Your LinkedIn tool posts `{"id", "name", "text", "companyDomain"?, "thread"?}` to `/webhooks/linkedin`, with the secret in the `x-webhook-token` header |
| `visit` | `VISIT_WEBHOOK_SECRET` | Your visitor tool posts `{"domain", "name"?, "pages"?}` to `/webhooks/visit`, and signs the body. Set `header` in `edge/src/sources.ts` to the header it signs with |

## 6. Check

```sh
curl -s -o /dev/null -w '%{http_code}\n' https://ops.yourco.com/                             # 302: Access asks for a login
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://ops.yourco.com/hooks/cal            # 302: nobody posts a webhook to the server
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<the worker>/webhooks/cal           # 401, from the Worker: no signature
curl -s -o /dev/null -w '%{http_code}\n' https://<the worker>/                               # 404, from the Worker
sudo -u agent cat /etc/headless-ops/env                                                      # Permission denied
sudo -u agent /home/agent/.local/bin/ops-api GET /api/jobs                                   # 403: not one of the agent's routes
```

Then tag the agent in the channel: `@Ops Agent /research-company stripe.com`. It reacts with :eyes: and replies in the thread.

The env file starts with `DRY_RUN=1`: the server logs each Slack post and CRM write and makes none. Book a test slot in cal.com and read `journalctl -u headless-ops-server`: it shows the tag the server would post. When it looks right, set `DRY_RUN=0` and run `systemctl restart headless-ops-server`. Book again. The server posts the booking and tags the agent, and the brief lands in the thread.
