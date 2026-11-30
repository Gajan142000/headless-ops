# Security

An agent that reads text from strangers will, one day, read text that tells it what to do. A booking note, a sign-up name, a web page: each is a place for a prompt injection. You cannot filter them all out. So the design goal is that a fooled agent can do little.

## Who holds what

| Part | Runs as | Holds | Can do |
|---|---|---|---|
| The Worker | Cloudflare | The webhook secrets. One Access service token | Post a checked body to `/hooks/<source>`. Nothing else |
| The server | `ops` | The CRM key. Its own Slack app's token | Make jobs, post to one channel, make the writes on its list |
| The bridge | `ops` | The agent's Slack app tokens | Start the agent, post its reply |
| The tools | `ops`, through sudo | One key each | One fixed host each. The CRM tool and the Slack tool only read. Root owns the files |
| The agent | `agent` | Its Claude login. No other key | Run the tools. Call two server routes |

## The rules that do the work

**The agent has no `.env`.** One file holds every key of the server, the bridge and the tools: `/etc/headless-ops/env`, owned by `ops`, mode 0600. Three secrets live elsewhere: the webhook secrets are in the Worker, the tunnel token is in `/etc/headless-ops/tunnel.env` (also `ops`, 0600), and the agent's Claude login is in the agent's home. The agent is another Unix user. When it runs `exa-api`, a shim calls `sudo -u ops` on a script root owns. That script reads its key, calls one fixed host, and prints the answer. The agent gets the answer and never the key. It cannot change the script, pick the host, or pass curl an argument.

**The agent reads, the server writes.** `attio-api` and `slack-api` are read only. Each checks the method and the path before it reads its key. `attio-api` sends a GET, or a POST to a path that ends in `/query`. `slack-api` calls four read methods. So a fooled agent cannot change a deal, delete a note or post as the bot. For a second wall, give the Attio key read scopes only, and use another key for the server's writes.

**Only a checked sender reaches the box.** No vendor can reach the server. A vendor posts to the Worker, the Worker checks the signature, and only then does the body go through Access to the server. The server has no public path. An unsigned request stops at the edge and costs you nothing.

**Every caller has a role, and the server checks it twice.** Cloudflare Access checks the login at the edge. The server checks the Access JWT again, and takes the caller's identity from the verified claims only. The Worker's token may post a webhook. The agent's token may read a job and report a result. A person may do the rest. A call from inside the box with no JWT gets 401, so the agent cannot go round Access through `localhost`.

**The prompt holds only text the server wrote.** The tag that starts a run is `/<skill> <job id>`. A stranger's name or note is never in it. The agent reads those from the job, where the skill treats them as data. The label a person sees above the tag sits in a Slack block, and the bridge reads the message text only.

**Only people on a list start a run.** The bridge answers a tag from the Slack users in `WAKE_USERS` and from the server's own bot, in the channels on its list. A guest, another bot, or another channel gets no answer.

**The reply can tag nobody.** The agent quotes what strangers wrote. The bridge takes `<@` and `<!` out of every reply before it posts, so a booking note cannot notify a person or a channel.

**The agent asks, the server writes.** The agent names a write in its result. The server checks the type against a short list, bounds each field, and makes the write with its own key. An unknown type refuses the whole result. A job takes one result.

**Nothing reaches a prospect.** No code path sends an email or a message to someone outside. The agent drafts and a person sends.

## What this does not stop

Be honest with yourself about these.

- **The agent can read the web, so it can send data to the web.** It has no key to leak, but a fooled agent could put what it read into a search query or a URL: a job, a CRM record, or a message in a Slack channel its app is in. The CRM key decides what it can read in the CRM. The invite decides what it can read in Slack: invite the agent's app only to the channels it needs. To close this, give the box an egress firewall that allows only the hosts you name, and log every URL a tool fetches.
- **The agent holds its own Claude login.** A fooled agent could misuse it. It could not use it to write to your CRM.
- **A person on the wake list is trusted.** If they paste a stranger's text after the tag, that text is the prompt.
- **`ops` holds everything.** One user runs the server, the bridge and the tools, to keep the setup small. We run each on its own box: the server's keys on one, the agent on another, with no network path between them. Split them the same way when the keys are worth it.
- **`--dangerously-skip-permissions` is on.** A headless run cannot ask a person. The Unix user is the sandbox, not Claude's permission prompts.
- **A hook with no signature has a replay window.** cal.com signs the body and no send time. The server drops a repeat by its `key`, so give every hook a key.
