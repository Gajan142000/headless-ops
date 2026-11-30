// Your own app: POST {"email", "name"?, "company"?} to the Worker when someone signs up.
import { BadBody, type Hook, obj, str } from "../plugins.ts";

/** A sign-up from one of these says nothing about a company, so it gets no research. */
const PERSONAL = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "yahoo.com", "icloud.com", "proton.me"]);

const hook: Hook = {
  source: "signup",
  async handle(body, ctx) {
    const b = obj(body);
    const email = str(b.email)?.toLowerCase();
    const domain = email?.split("@")[1];
    if (!email || !domain) throw new BadBody("email is not set");
    if (PERSONAL.has(domain)) return;

    await ctx.run({
      skill: "research-company",
      // One job per company, however many of its people sign up.
      key: `signup:${domain}`,
      label: `Sign-up: ${email}`,
      input: { email, name: str(b.name), company: str(b.company), domain },
    });
  },
};

export default hook;
