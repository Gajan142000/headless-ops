// What the agent may ask the server to write. The agent holds no CRM key: it names a write in its result,
// and the server bounds the write and makes it. Add a write type here.
//
// `crm.note` and `crm.company` go to the local SQLite CRM (crm.ts). It is on this machine, so they are made in a
// dry run too. `attio.note` goes to Attio when ATTIO_API_KEY is set, and to the local CRM when it is not.
import type { Config } from "./config.ts";
import { type Crm, type Status, STATUSES } from "./crm.ts";

export type Write =
  | { type: "attio.note" | "crm.note"; domain: string; title: string; body: string }
  | { type: "crm.company"; domain: string; name?: string; status?: Status; icp?: string; score?: number };

const DOMAIN = /^([a-z0-9-]{1,63}\.){1,4}[a-z]{2,24}$/;
const TITLE_MAX = 200;
const BODY_MAX = 20_000;
const NAME_MAX = 200;
const ICP_MAX = 100;

/** Throws on a write the server does not know or will not make. */
export function parseWrites(value: unknown): Write[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 40) throw new Error("writes: an array of at most 40");
  return value.map((item: unknown): Write => {
    const w = (item ?? {}) as Record<string, unknown>;
    const type = w.type;
    if (type !== "attio.note" && type !== "crm.note" && type !== "crm.company") throw new Error(`writes: unknown type ${String(type)}`);
    const domain = String(w.domain ?? "").toLowerCase();
    if (!DOMAIN.test(domain)) throw new Error(`${type}: domain is not a domain`);
    if (type === "crm.company") {
      const out: Write = { type, domain };
      if (w.name !== undefined) {
        if (typeof w.name !== "string") throw new Error("crm.company: name is text");
        out.name = w.name.slice(0, NAME_MAX);
      }
      if (w.status !== undefined) {
        if (!STATUSES.includes(w.status as Status)) throw new Error(`crm.company: status is one of ${STATUSES.join(", ")}`);
        out.status = w.status as Status;
      }
      if (w.icp !== undefined) {
        if (typeof w.icp !== "string") throw new Error("crm.company: icp is text");
        out.icp = w.icp.slice(0, ICP_MAX);
      }
      if (w.score !== undefined) {
        if (typeof w.score !== "number" || !Number.isFinite(w.score) || w.score < 0 || w.score > 100) throw new Error("crm.company: score is 0 to 100");
        out.score = w.score;
      }
      return out;
    }
    if (typeof w.title !== "string" || typeof w.body !== "string") throw new Error(`${type}: title and body are text`);
    return { type, domain, title: w.title.slice(0, TITLE_MAX), body: w.body.slice(0, BODY_MAX) };
  });
}

const ATTIO = "https://api.attio.com/v2";

/** Finds or makes the company by domain, then adds the note to it. */
async function attioNote(w: { domain: string; title: string; body: string }, key: string, fetcher: typeof fetch): Promise<void> {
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

/** Returns how many writes it made. A write with nowhere to go is logged and skipped. */
export async function applyWrites(writes: Write[], config: Config, fetcher: typeof fetch = fetch, crm?: Crm): Promise<number> {
  let made = 0;
  for (const w of writes) {
    if (w.type === "attio.note" && config.attioKey) {
      if (config.dryRun) {
        console.log(`[write, not made: DRY_RUN] ${w.type} ${w.domain}: ${w.title}`);
        continue;
      }
      await attioNote(w, config.attioKey, fetcher);
      made++;
      continue;
    }
    if (!crm) {
      console.log(`[write, not made: no CRM] ${w.type} ${w.domain}`);
      continue;
    }
    if (w.type === "crm.company") crm.upsert(w);
    else crm.addNote(w.domain, w.title, w.body);
    made++;
  }
  return made;
}
