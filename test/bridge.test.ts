import { describe, expect, it } from "vitest";

import { accepts, type Mention, type Policy, promptFor, replyText, threadKey } from "../bridge/src/policy.ts";

const policy: Policy = { botUserId: "UAGENT", wakeUsers: new Set(["UJOE", "USERVER"]), channels: new Set(["C1"]) };
const mention = (over: Partial<Mention> = {}): Mention => ({ user: "UJOE", text: "<@UAGENT> /research-company acme.com", channel: "C1", ts: "10.0", ...over });

describe("the bridge", () => {
  it("starts a run for a person on the list, and for the server's bot", () => {
    expect(accepts(mention(), policy)).toBe(true);
    expect(accepts(mention({ user: "USERVER" }), policy)).toBe(true);
  });

  it("starts no run for anyone else, in another channel, or for its own post", () => {
    expect(accepts(mention({ user: "UGUEST" }), policy)).toBe(false);
    expect(accepts(mention({ user: undefined }), policy)).toBe(false);
    expect(accepts(mention({ channel: "C2" }), policy)).toBe(false);
    expect(accepts(mention({ user: "UAGENT" }), policy)).toBe(false);
  });

  it("takes the tag out, so a skill name starts the prompt", () => {
    expect(promptFor(mention(), policy)).toBe("/research-company acme.com");
    expect(promptFor(mention({ text: "<@UAGENT> /pre-demo-brief j_0123456789abcdef" }), policy)).toBe("/pre-demo-brief j_0123456789abcdef");
  });

  it("keeps one session for a thread", () => {
    expect(threadKey(mention())).toBe("C1:10.0");
    expect(threadKey(mention({ ts: "11.0", threadTs: "10.0" }))).toBe("C1:10.0");
  });

  it("cuts a reply to Slack's limit and says so", () => {
    expect(replyText("  ")).toContain("no text");
    const cut = replyText("x".repeat(50_000));
    expect(cut.length).toBeLessThan(40_000);
    expect(cut).toContain("cut: Slack's limit");
  });

  it("lets a reply tag nobody", () => {
    expect(replyText("Notes: <@U999> <!channel> <https://ok.example|link>")).toBe("Notes: &lt;@U999> &lt;!channel> <https://ok.example|link>");
  });
});
