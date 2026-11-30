import { describe, expect, it } from "vitest";

import { type Env, handle } from "../edge/src/index.ts";
import { hmacHex } from "../edge/src/verify.ts";

const env: Env = {
  SERVER_URL: "https://ops.example.com",
  ACCESS_CLIENT_ID: "edge.access",
  ACCESS_CLIENT_SECRET: "edge-secret",
  CAL_WEBHOOK_SECRET: "cal-secret",
  SIGNUP_WEBHOOK_SECRET: "signup-token",
};
const BODY = JSON.stringify({ triggerEvent: "BOOKING_CREATED" });

function post(path: string, headers: Record<string, string>, body = BODY): Request {
  return new Request(`https://hooks.example.com${path}`, { method: "POST", headers, body });
}

/** A server that answers `status` and keeps what it got. */
function server(status: number) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response("{}", { status });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}

describe("the edge Worker", () => {
  it("passes a signed body to the server with its Access token", async () => {
    const { calls, fetcher } = server(200);
    const res = await handle(post("/webhooks/cal", { "x-cal-signature-256": await hmacHex("cal-secret", BODY) }), env, fetcher);
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://ops.example.com/hooks/cal");
    expect(calls[0]!.init.body).toBe(BODY);
    const sent = calls[0]!.init.headers as Record<string, string>;
    expect(sent["CF-Access-Client-Id"]).toBe("edge.access");
    expect(sent["CF-Access-Client-Secret"]).toBe("edge-secret");
  });

  it("refuses a wrong signature and never calls the server", async () => {
    const { calls, fetcher } = server(200);
    const res = await handle(post("/webhooks/cal", { "x-cal-signature-256": await hmacHex("wrong", BODY) }), env, fetcher);
    expect(res.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("refuses a signature made for another body", async () => {
    const { fetcher } = server(200);
    const sig = await hmacHex("cal-secret", "{}");
    expect((await handle(post("/webhooks/cal", { "x-cal-signature-256": sig }), env, fetcher)).status).toBe(401);
  });

  it("refuses every delivery of a source whose secret is not set", async () => {
    const { fetcher } = server(200);
    const bare = { ...env, CAL_WEBHOOK_SECRET: undefined };
    const res = await handle(post("/webhooks/cal", { "x-cal-signature-256": await hmacHex("cal-secret", BODY) }), bare, fetcher);
    expect(res.status).toBe(401);
  });

  it("takes the previous secret while a rotation is in progress", async () => {
    const { fetcher } = server(200);
    const rotating = { ...env, CAL_WEBHOOK_SECRET: "new", CAL_WEBHOOK_SECRET_PREVIOUS: "cal-secret" };
    const res = await handle(post("/webhooks/cal", { "x-cal-signature-256": await hmacHex("cal-secret", BODY) }), rotating, fetcher);
    expect(res.status).toBe(200);
  });

  it("checks a shared token in its header", async () => {
    const { fetcher } = server(200);
    expect((await handle(post("/webhooks/signup", { "x-webhook-token": "signup-token" }), env, fetcher)).status).toBe(200);
    expect((await handle(post("/webhooks/signup", { "x-webhook-token": "signup-toke" }), env, fetcher)).status).toBe(401);
    expect((await handle(post("/webhooks/signup?token=signup-token", {}), env, fetcher)).status).toBe(401);
  });

  it("answers 404 for a source it does not list, and for every other path", async () => {
    const { fetcher } = server(200);
    for (const path of ["/webhooks/nope", "/webhooks/constructor", "/", "/hooks/cal", "/api/jobs"])
      expect((await handle(post(path, {}), env, fetcher)).status).toBe(404);
  });

  it("refuses a body over 1 MB before it checks the sender", async () => {
    const { calls, fetcher } = server(200);
    const res = await handle(post("/webhooks/cal", {}, "x".repeat(1_000_001)), env, fetcher);
    expect(res.status).toBe(413);
    expect(calls).toHaveLength(0);
  });

  it("stops reading a body with no length once it passes 1 MB", async () => {
    const { calls, fetcher } = server(200);
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(300_000));
      },
    });
    const request = new Request("https://hooks.example.com/webhooks/cal", { method: "POST", body, duplex: "half" } as RequestInit);
    expect((await handle(request, env, fetcher)).status).toBe(413);
    expect(calls).toHaveLength(0);
    expect(pulled).toBeLessThan(10);
  });

  it("asks the vendor to retry when the server is down or refuses the Worker", async () => {
    const sig = { "x-cal-signature-256": await hmacHex("cal-secret", BODY) };
    for (const status of [302, 401, 500]) expect((await handle(post("/webhooks/cal", sig), env, server(status).fetcher)).status).toBe(502);
    const down = (async () => { throw new Error("no route"); }) as unknown as typeof fetch;
    expect((await handle(post("/webhooks/cal", sig), env, down)).status).toBe(502);
  });

  it("passes on the server's verdict on the body, so the vendor does not retry", async () => {
    const sig = { "x-cal-signature-256": await hmacHex("cal-secret", BODY) };
    expect((await handle(post("/webhooks/cal", sig), env, server(422).fetcher)).status).toBe(422);
  });
});
