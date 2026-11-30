// A lead answered you on LinkedIn. Your LinkedIn tool posts {"id", "name", "text", "profileUrl"?, "company"?,
// "companyDomain"?, "thread"?} to the Worker, and the agent drafts the answer for a person to send.
import { BadBody, type Hook, obj, str } from "../plugins.ts";

const TEXT_MAX = 3_000;
const THREAD_MAX = 10;

const hook: Hook = {
  source: "linkedin",
  async handle(body, ctx) {
    const b = obj(body);
    const id = str(b.id);
    const name = str(b.name);
    const text = str(b.text);
    if (!id || !name || !text) throw new BadBody("id, name and text are needed");
    // The earlier messages, oldest first: {"from": "us" | "them", "text"}.
    const thread = (Array.isArray(b.thread) ? b.thread : [])
      .slice(-THREAD_MAX)
      .map((m: unknown) => ({ from: str(obj(m).from) === "us" ? "us" : "them", text: (str(obj(m).text) ?? "").slice(0, TEXT_MAX) }));

    await ctx.run({
      skill: "draft-linkedin-reply",
      key: `linkedin:${id}`,
      label: `LinkedIn reply: ${name}`,
      // A stranger wrote the name, the text and their half of the thread. The skill reads them as data.
      input: {
        name,
        profileUrl: str(b.profileUrl),
        company: str(b.company),
        companyDomain: str(b.companyDomain)?.toLowerCase(),
        text: text.slice(0, TEXT_MAX),
        thread,
      },
    });
  },
};

export default hook;
