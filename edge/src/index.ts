// The only public door. It takes a vendor's webhook, checks the sender, and sends a valid body to the server
// through Cloudflare Access. It holds the webhook secrets and one Access service token. It holds no API key
// and keeps no state.
import { type Secrets, SOURCES, verify } from "./sources.ts";

const MAX_BODY_BYTES = 1_000_000;
const FORWARD_TIMEOUT_MS = 25_000;
const PATH = /^\/webhooks\/([a-z0-9-]{1,32})$/;
/** The server's verdicts on the body itself. The same body gets the same answer on a retry. */
const BODY_REFUSALS = new Set([400, 413, 422]);

export interface Env extends Secrets {
  /** The server's Access-gated origin, with no trailing slash. */
  SERVER_URL: string;
  ACCESS_CLIENT_ID: string;
  ACCESS_CLIENT_SECRET: string;
}

const json = (status: number, body: Record<string, unknown>): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** One line per delivery. Never a body, a header or a token. */
function record(source: string, outcome: string, status: number): void {
  console.log(JSON.stringify({ source, outcome, status }));
}

/** Null when the body is over the limit. It stops reading there, so a sender cannot make the Worker hold a large body. */
async function readCapped(request: Request, maxBytes: number): Promise<string | null> {
  if (Number(request.headers.get("content-length") ?? "0") > maxBytes) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** Null when the server did not answer. */
async function forward(env: Env, source: string, raw: string, fetcher: typeof fetch): Promise<number | null> {
  try {
    const res = await fetcher(`${env.SERVER_URL}/hooks/${source}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "CF-Access-Client-Id": env.ACCESS_CLIENT_ID,
        "CF-Access-Client-Secret": env.ACCESS_CLIENT_SECRET,
      },
      body: raw,
      // Access answers a refused token with a redirect to its login page. Do not follow it.
      redirect: "manual",
      signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
    });
    await res.body?.cancel().catch(() => undefined);
    return res.status;
  } catch {
    return null;
  }
}

export async function handle(request: Request, env: Env, fetcher: typeof fetch = fetch, nowMs = Date.now()): Promise<Response> {
  const name = PATH.exec(new URL(request.url).pathname)?.[1];
  // Object.hasOwn: a path such as /webhooks/constructor must find nothing.
  const source = name !== undefined && Object.hasOwn(SOURCES, name) ? SOURCES[name] : undefined;
  if (name === undefined || !source) return json(404, { ok: false, error: "not found" });
  if (request.method !== "POST") return json(405, { ok: false, error: "method not allowed" });

  const raw = await readCapped(request, MAX_BODY_BYTES).catch(() => null);
  if (raw === null) {
    record(name, "too-large", 413);
    return json(413, { ok: false, error: "body too large" });
  }
  if (!(await verify(source, env, request, raw, nowMs))) {
    record(name, "unauthorised", 401);
    return json(401, { ok: false, error: "unauthorized" });
  }

  const status = await forward(env, name, raw, fetcher);
  if (status !== null && status >= 200 && status < 300) {
    record(name, "accepted", 200);
    return json(200, { ok: true });
  }
  if (status !== null && BODY_REFUSALS.has(status)) {
    record(name, "bad-request", status);
    return json(status, { ok: false, error: "bad request" });
  }
  // Every other answer is ours to fix: the server is down, or it refused this Worker's token.
  // 502 asks the vendor to send the event again.
  record(name, status === null ? "server-down" : `server-${status}`, 502);
  return json(502, { ok: false, error: "try again" });
}

export default { fetch: (request: Request, env: Env): Promise<Response> => handle(request, env) };
