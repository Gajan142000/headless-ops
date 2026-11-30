// The server's own Slack app. It posts, and it tags the agent. It never holds the agent's token.
import type { Config } from "./config.ts";
import type { Job } from "./jobs.ts";

export interface Post {
  text: string;
  threadTs?: string;
  blocks?: Array<Record<string, unknown>>;
}

/** Slack answered, and the answer was no. The message is not in the channel. */
export class SlackRefused extends Error {}

export interface Slack {
  /**
   * Returns the message ts. Null in a dry run, or with no token or channel set. Throws `SlackRefused` when Slack
   * says no. Any other error means the request broke, and the message can be in the channel.
   */
  post(post: Post): Promise<string | null>;
}

export function slackClient(config: Config, fetcher: typeof fetch = fetch): Slack {
  return {
    async post({ text, threadTs, blocks }) {
      if (config.dryRun || !config.slackToken || !config.slackChannel) {
        console.log(`[slack, not sent] ${text}`);
        return null;
      }
      const res = await fetcher("https://slack.com/api/chat.postMessage", {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8", authorization: `Bearer ${config.slackToken}` },
        body: JSON.stringify({ channel: config.slackChannel, text, thread_ts: threadTs, blocks, unfurl_links: false }),
      });
      const body = (await res.json()) as { ok: boolean; ts?: string; error?: string };
      if (!body.ok) throw new SlackRefused(`slack chat.postMessage: ${body.error ?? "no reason given"}`);
      if (!body.ts) throw new Error("slack chat.postMessage: no ts");
      return body.ts;
    },
  };
}

const LABEL_MAX = 80;

/** Slack reads `&`, `<` and `>` as markup. One line, cut to length. */
export function slackLine(text: string, max: number): string {
  const line = text.replace(/\s+/g, " ").trim().slice(0, max);
  return line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/**
 * The tag that starts the agent's run. What follows the tag is the prompt, so it holds only text the server
 * wrote: a skill name and a job id. The label is for people. It goes in a block, and the bridge reads `text` only.
 */
export function wakeMessage(job: Job, agentUserId: string): Post {
  const text = `<@${agentUserId}> /${job.skill} ${job.id}`;
  const label = job.label ? slackLine(job.label, LABEL_MAX) : "";
  if (!label) return { text };
  return {
    text,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `*${label}*` } },
      { type: "section", text: { type: "mrkdwn", text } },
    ],
  };
}
