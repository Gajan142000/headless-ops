// What the agent may ask the server to write. The agent holds no CRM key: it names a write in its result,
// and the server bounds the write and makes it. Add a write type here.
import type { Config } from "./config.ts";

export type Write = { type: "attio.note"; domain: string; title: string; body: string };

const DOMAIN = /^([a-z0-9-]{1,63}\.){1,4}[a-z]{2,24}$/;
const TITLE_MAX = 200;
const BODY_MAX = 20_000;

/** Throws on a write the server does not know or will not make. */
export function parseWrites(value: unknown): Write[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 5) throw new Error("writes: an array of at most 5");
  return value.map((item: unknown) => {
    const w = (item ?? {}) as Record<string, unknown>;
    if (w.type !== "attio.note") throw new Error(`writes: unknown type ${String(w.type)}`);
    const domain = String(w.domain ?? "").toLowerCase();
    if (!DOMAIN.test(domain)) throw new Error("attio.note: domain is not a domain");
    if (typeof w.title !== "string" || typeof w.body !== "string") throw new Error("attio.note: title and body are text");
    return { type: "attio.note", domain, title: w.title.slice(0, TITLE_MAX), body: w.body.slice(0, BODY_MAX) };
  });
}

const ATTIO = "https://api.attio.com/v2";

/** Finds or makes the company by domain, then adds the note to it. */
async function attioNote(w: Write, key: string, fetcher: typeof fetch): Promise<void> {
  const call = async (method: string, path: string, body: unknown): Promise<unknown> => {
    const res = await fetcher(`${ATTIO}${path}`, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`attio ${method} ${path}: ${res.status} ${await res.text()}`);
    return res.json();
  };
  const company = (await call("PUT", "/objects/companies/records?matching_attribute=domains", {
    data: { values: { domains: [{ domain: w.domain }] } },
  })) as { data: { id: { record_id: string } } };
  await call("POST", "/notes", {
    data: { parent_object: "companies", parent_record_id: company.data.id.record_id, title: w.title, format: "markdown", content: w.body },
  });
}

/** Returns how many writes it made. A CRM is optional: with no key, or in a dry run, it logs each write and makes none. */
export async function applyWrites(writes: Write[], config: Config, fetcher: typeof fetch = fetch): Promise<number> {
  let made = 0;
  for (const w of writes) {
    if (config.dryRun || !config.attioKey) {
      console.log(`[write, not made: ${config.dryRun ? "DRY_RUN" : "no ATTIO_API_KEY"}] ${w.type} ${w.domain}: ${w.title}`);
      continue;
    }
    await attioNote(w, config.attioKey, fetcher);
    made++;
  }
  return made;
}
