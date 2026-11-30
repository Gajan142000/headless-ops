// A company opened your site. Your visitor tool (Snitcher, RB2B, Clearbit Reveal) posts {"domain", "name"?,
// "pages"?} to the Worker. A busy site gets hundreds of these a day, so this hook starts no run. It holds
// each company on a list, and `crons/qualify-visits.ts` hands the list to the agent in batches.
import { BadBody, type Hook, obj, str } from "../plugins.ts";

const DOMAIN = /^([a-z0-9-]{1,63}\.){1,4}[a-z]{2,24}$/;

const hook: Hook = {
  source: "visit",
  handle(body, ctx) {
    const b = obj(body);
    const company = obj(b.company);
    const domain = (str(b.domain) ?? str(company.domain))?.toLowerCase();
    if (!domain || !DOMAIN.test(domain)) throw new BadBody("domain is not a domain");
    const pages = Array.isArray(b.pages) ? b.pages.filter((p): p is string => typeof p === "string").slice(0, 5) : [];
    // The key is the domain: a company is judged once, however many times it comes back.
    ctx.hold("visits", domain, { domain, name: (str(b.name) ?? str(company.name))?.slice(0, 200), pages: pages.map((p) => p.slice(0, 200)) });
  },
};

export default hook;
