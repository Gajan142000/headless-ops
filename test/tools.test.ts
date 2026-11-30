import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

/** Each of these stops before the tool reads a key, so the test needs no env file and no network. */
function refused(tool: string, ...args: string[]): string {
  const res = spawnSync("sh", [`tools/${tool}`, ...args], { encoding: "utf8" });
  expect(res.status).toBe(2);
  return res.stderr;
}

describe("attio-api", () => {
  it("refuses every call that could write", () => {
    expect(refused("attio-api", "POST", "/v2/notes", "-d", "{}")).toContain("read only");
    expect(refused("attio-api", "PUT", "/v2/objects/companies/records", "-d", "{}")).toContain("read only");
    expect(refused("attio-api", "DELETE", "/v2/notes/1")).toContain("read only");
    expect(refused("attio-api", "PATCH", "/v2/objects/deals/records/1/query", "-d", "{}")).toContain("read only");
  });

  it("refuses a POST whose real path is not the path it checked", () => {
    expect(refused("attio-api", "POST", "/v2/notes?x=/query", "-d", "{}")).toContain("letters, digits");
    expect(refused("attio-api", "POST", "/v2/notes%2f/query", "-d", "{}")).toContain("letters, digits");
    expect(refused("attio-api", "POST", "/v2/objects/../notes/query", "-d", "{}")).toContain("..");
  });

  it("refuses a path that names another host, and a GET with a body", () => {
    expect(refused("attio-api", "GET", "@evil.example/v2/notes")).toContain("/v2/");
    expect(refused("attio-api", "GET", "/v2/notes -o /tmp/x")).toContain("character");
    expect(refused("attio-api", "GET", "/v2/notes", "-d", "{}")).toContain("no body");
  });
});

describe("slack-api", () => {
  it("refuses every method that is not one of its four reads", () => {
    for (const method of ["chat.postMessage", "chat.delete", "reactions.add", "conversations.history/../chat.postMessage"]) {
      expect(refused("slack-api", method, "channel=C1")).toContain("read only");
    }
  });

  it("refuses a query that could change the request", () => {
    for (const query of ["channel=C1 -o /tmp/x", "channel=C1#x", "channel=C1/../../x", "channel=C1@evil.example"]) {
      expect(refused("slack-api", "conversations.history", query)).toContain("character");
    }
  });
});
