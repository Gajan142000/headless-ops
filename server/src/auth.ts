// Who is calling, and what that caller may do. Cloudflare Access stands in front of the server, and the server
// checks the Access JWT again: the edge is not the only gate.
import { createRemoteJWKSet, jwtVerify } from "jose";

import type { Config } from "./config.ts";

export type Principal = { role: "person"; email: string } | { role: "edge" } | { role: "agent" };

/** The claims of a verified Access JWT. A person has `email`. A service token has `common_name`, its client id. */
export interface Claims {
  email?: unknown;
  common_name?: unknown;
}

export type Verify = (jwt: string) => Promise<Claims>;

export function accessVerifier(teamDomain: string, aud: string): Verify {
  const issuer = `https://${teamDomain}`;
  const keys = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
  return async (jwt) => (await jwtVerify(jwt, keys, { issuer, audience: aud })).payload as Claims;
}

/** Null when the caller has no valid login. The identity comes from the verified claims only, never from a header. */
export async function identify(jwt: string | undefined, config: Config, verify: Verify): Promise<Principal | null> {
  if (config.accessMode === "off") return { role: "person", email: "local" };
  if (!jwt) return null;
  let claims: Claims;
  try {
    claims = await verify(jwt);
  } catch {
    return null;
  }
  if (typeof claims.email === "string" && claims.email) return { role: "person", email: claims.email };
  if (typeof claims.common_name !== "string" || !claims.common_name) return null;
  if (claims.common_name === config.edgeClientId) return { role: "edge" };
  if (claims.common_name === config.agentClientId) return { role: "agent" };
  // A service token that is on the Access policy and in neither setting.
  return null;
}

/** The only routes the agent may call. It reads one job, reports one result, and reads the local CRM. */
const AGENT_ROUTES: ReadonlyArray<[string, RegExp]> = [
  ["GET", /^\/api\/jobs\/[^/]+$/],
  ["POST", /^\/api\/jobs\/[^/]+\/complete$/],
  ["GET", /^\/api\/crm\/companies$/],
  ["GET", /^\/api\/crm\/companies\/[^/]+$/],
];

export function allowed(who: Principal, method: string, path: string): boolean {
  const isHook = path.startsWith("/hooks/");
  switch (who.role) {
    case "edge":
      return isHook && method === "POST";
    case "agent":
      return AGENT_ROUTES.some(([m, p]) => m === method && p.test(path));
    case "person":
      // With Access on, a webhook body comes only from the Worker that checked its sender.
      return !isHook || who.email === "local";
  }
}
