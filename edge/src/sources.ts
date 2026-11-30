import { verifyHmac, verifyStandard, verifyToken } from "./verify.ts";

/**
 * One line per webhook source. To add one: add a line here, set its secret with
 * `wrangler secret put <SECRET>`, and add `server/src/hooks/<name>.ts`.
 *
 * `secret` names the Worker secret. A source whose secret is not set refuses every delivery.
 */
export type Source =
  | { scheme: "hmac"; secret: string; header: string; prefix?: string }
  | { scheme: "standard"; secret: string }
  | { scheme: "token"; secret: string; header: string };

export const SOURCES: Record<string, Source> = {
  cal: { scheme: "hmac", secret: "CAL_WEBHOOK_SECRET", header: "x-cal-signature-256" },
  signup: { scheme: "token", secret: "SIGNUP_WEBHOOK_SECRET", header: "x-webhook-token" },
  // Set `header` to the one your visitor tool signs with.
  visit: { scheme: "hmac", secret: "VISIT_WEBHOOK_SECRET", header: "x-webhook-signature" },
  linkedin: { scheme: "token", secret: "LINKEDIN_WEBHOOK_SECRET", header: "x-webhook-token" },
  // github: { scheme: "hmac", secret: "GITHUB_WEBHOOK_SECRET", header: "x-hub-signature-256", prefix: "sha256=" },
  // posthog: { scheme: "standard", secret: "POSTHOG_WEBHOOK_SECRET" },
};

export type Secrets = Record<string, string | undefined>;

async function checkWith(source: Source, key: string, request: Request, raw: string, nowMs: number): Promise<boolean> {
  switch (source.scheme) {
    case "hmac":
      return verifyHmac(key, raw, request.headers.get(source.header), source.prefix);
    case "token":
      return verifyToken(key, request.headers.get(source.header));
    case "standard":
      return verifyStandard(
        key,
        raw,
        {
          id: request.headers.get("webhook-id"),
          timestamp: request.headers.get("webhook-timestamp"),
          signature: request.headers.get("webhook-signature"),
        },
        nowMs,
      );
  }
}

/**
 * True when the current key or the previous one passes. To rotate a secret: put the old value in
 * `<SECRET>_PREVIOUS`, the new value in `<SECRET>`, change it at the vendor, then delete `<SECRET>_PREVIOUS`.
 */
export async function verify(source: Source, env: Secrets, request: Request, raw: string, nowMs: number): Promise<boolean> {
  const [now, before] = await Promise.all(
    [env[source.secret], env[`${source.secret}_PREVIOUS`]].map((key) => checkWith(source, key ?? "", request, raw, nowMs)),
  );
  return now === true || before === true;
}
