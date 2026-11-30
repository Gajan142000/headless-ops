// Who may start a run, and what the run is told. Pure functions, so the rules have tests.

export interface Mention {
  /** The Slack user who wrote the message. A bot has a user id too. */
  user?: string;
  text: string;
  channel: string;
  ts: string;
  threadTs?: string;
}

export interface Policy {
  /** The agent's own bot user. */
  botUserId: string;
  /** The people who may tag the agent, and the server's bot user. Nobody else starts a run. */
  wakeUsers: ReadonlySet<string>;
  /** The channels the bridge answers in. */
  channels: ReadonlySet<string>;
}

export function accepts(m: Mention, p: Policy): boolean {
  if (!m.user || m.user === p.botUserId) return false;
  return p.wakeUsers.has(m.user) && p.channels.has(m.channel);
}

/** The prompt is the message with the tag taken out, so `@agent /research-company acme.com` runs that skill. */
export function promptFor(m: Mention, p: Policy): string {
  return m.text.replaceAll(`<@${p.botUserId}>`, "").trim();
}

/** One agent session per Slack thread. A reply in the thread continues it. */
export function threadKey(m: Mention): string {
  return `${m.channel}:${m.threadTs ?? m.ts}`;
}

const SLACK_TEXT_MAX = 39_000;

/**
 * The agent quotes text strangers wrote. `<@U…>` or `<!channel>` in it would notify people, so the reply
 * can tag nobody.
 */
export function replyText(text: string): string {
  const clean = text.trim().replace(/<([@!])/g, "&lt;$1") || "(the run ended with no text)";
  return clean.length <= SLACK_TEXT_MAX ? clean : `${clean.slice(0, SLACK_TEXT_MAX)}\n…cut: Slack's limit`;
}
