# The two Slack apps

Two apps, because the server and the agent must stay two names in Slack: the bridge starts a run only for a tag from the server's app or from a person on its list. On the box, all three tokens are in the one env file that the `ops` user reads. The server and the bridge both run as `ops`. The agent's Unix user reads none of them.

| App | Manifest | Does | Tokens |
|---|---|---|---|
| Ops Server | `server-app.json` | Posts, and tags the agent to start a run | `SLACK_POST_TOKEN` (the bot token, `xoxb-`) |
| Ops Agent | `agent-app.json` | Hears a tag over Socket Mode, replies in the thread | `AGENT_SLACK_BOT_TOKEN` (`xoxb-`), `AGENT_SLACK_APP_TOKEN` (`xapp-`) |

The bridge also reads `SLACK_POST_TOKEN`, once at start, to learn the server app's bot user.

## Set up

1. Go to https://api.slack.com/apps, choose **Create New App**, then **From a manifest**. Paste `server-app.json`. Install it to the workspace. Copy the Bot User OAuth Token to `SLACK_POST_TOKEN`.
2. Do the same with `agent-app.json`. Copy its bot token to `AGENT_SLACK_BOT_TOKEN`.
3. In the agent's app, open **Basic Information**, then **App-Level Tokens**. Make a token with the scope `connections:write`. Copy it to `AGENT_SLACK_APP_TOKEN`.
4. Make one channel, such as `#ops`. Invite both apps. Put its id in `SLACK_CHANNEL`.
5. Put the agent's bot user id in `AGENT_SLACK_USER_ID`. To find it, open the app's profile in Slack and choose **Copy member ID**.
6. Put your own member id in `WAKE_USERS`.

The agent reads Slack through `tools/slack-api`, which calls four read methods and no other. It reads only the channels its app is a member of. So the invite is the control: invite the agent's app to a channel only when the agent needs to read it. A fooled agent can repeat what it read, so think before you invite it to a channel that customers are in. To give the agent no Slack reads at all, take the `history` and `read` scopes out of `agent-app.json`.
