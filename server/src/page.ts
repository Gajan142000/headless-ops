// The local page at 127.0.0.1:<port>. It stands in for Slack on a laptop: start a skill, ask the agent, read each
// result, say whether it was right, and see the local CRM. Plain HTML and forms, no script.
import type { CapState } from "../../bridge/src/cap.ts";
import type { Company } from "./crm.ts";
import type { Job } from "./jobs.ts";
import type { Cron } from "./plugins.ts";

const esc = (s: string): string => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export interface PageData {
  jobs: Job[];
  crons: Cron[];
  skills: string[];
  cap: CapState;
  capLimit: number;
  companies: Company[];
  counts: Record<string, number>;
}

/** Share of rated jobs a person marked good. Null with none rated. */
export function agreement(jobs: Job[]): { good: number; rated: number; pct: number | null } {
  const rated = jobs.filter((j) => j.feedback);
  const good = rated.filter((j) => j.feedback?.verdict === "good").length;
  return { good, rated: rated.length, pct: rated.length ? Math.round((good / rated.length) * 100) : null };
}

function state(j: Job): { text: string; cls: string } {
  const last = j.thread?.at(-1);
  if (!last || last.from === "you") return { text: last ? "running or waiting" : "waiting", cls: "wait" };
  if (last.error) return { text: "failed", cls: "bad" };
  if (j.feedback) return { text: j.feedback.verdict === "good" ? "marked good" : "marked wrong", cls: j.feedback.verdict === "good" ? "good" : "bad" };
  return { text: "to review", cls: "todo" };
}

function jobCard(j: Job, open: boolean): string {
  const s = state(j);
  const title = j.skill === "chat" ? `Ask: ${String((j.input as { text?: unknown })?.text ?? "").slice(0, 80)}` : (j.label ?? j.summary ?? j.id);
  const turns = (j.thread ?? [])
    .map((t) => `<div class="turn ${t.from}${t.error ? " err" : ""}"><b>${t.from === "you" ? "You" : "Agent"}</b><pre>${esc(t.text)}</pre></div>`)
    .join("");
  const fb = j.feedback?.note ? `<p class="muted">Your note: ${esc(j.feedback.note)}</p>` : "";
  return `<details class="job"${open ? " open" : ""}>
<summary><span class="pill ${s.cls}">${esc(s.text)}</span> <code>${esc(j.skill)}</code> ${esc(title)} <span class="muted">${esc(j.createdAt.slice(0, 16).replace("T", " "))} UTC · ${esc(j.source)}</span></summary>
${j.summary ? `<p><b>Result:</b> ${esc(j.summary)}</p>` : ""}${turns || '<p class="muted">No reply yet. Is <code>pnpm local</code> running?</p>'}${fb}
<form method="post" action="/api/jobs/${esc(j.id)}/feedback" class="row">
  <input name="note" placeholder="What was wrong, or why it's good (optional)">
  <button name="verdict" value="good">Right</button><button name="verdict" value="wrong">Wrong</button>
</form>
<form method="post" action="/api/jobs/${esc(j.id)}/ask" class="row">
  <input name="text" placeholder="Ask a follow-up in this thread" required><button>Send</button>
</form>
</details>`;
}

export function renderPage(d: PageData): string {
  const a = agreement(d.jobs);
  const toReview = d.jobs.filter((j) => state(j).cls === "todo").length;
  const crm = Object.entries(d.counts).map(([k, n]) => `${esc(k)} ${n}`).join(" · ") || "empty";
  const options = d.skills.map((s) => `<option>${esc(s)}</option>`).join("");
  const companies = d.companies
    .map((c) => `<tr><td>${esc(c.domain)}</td><td>${esc(c.name ?? "")}</td><td>${esc(c.status)}</td><td>${esc(c.icp ?? "")}</td><td>${c.score ?? ""}</td><td>${esc(c.updatedAt.slice(0, 10))}</td></tr>`)
    .join("");
  const clock = d.crons.map((c) => `<li><code>${esc(c.schedule)}</code> ${esc(c.name)}</li>`).join("");
  const jobs = d.jobs.slice(0, 60).map((j, i) => jobCard(j, i < 3 || state(j).cls === "todo")).join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>GTM Engine</title>
<style>
:root{--bg:#fff;--fg:#111;--muted:#666;--line:#e3e3e3;--card:#fafafa;--accent:#1f6feb;--good:#1a7f37;--bad:#cf222e;--wait:#9a6700}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--fg:#e6edf3;--muted:#8b949e;--line:#30363d;--card:#161b22;--accent:#4493f8;--good:#3fb950;--bad:#f85149;--wait:#d29922}}
body{background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,sans-serif;margin:0 auto;padding:16px;max-width:64rem}
h1{font-size:20px;margin:.2rem 0 1rem}h2{font-size:16px;margin:1.6rem 0 .6rem}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(9rem,1fr));gap:8px}
.stat{border:1px solid var(--line);border-radius:8px;padding:.6rem .8rem;background:var(--card)}.stat b{display:block;font-size:20px}
.muted{color:var(--muted)}pre{white-space:pre-wrap;word-break:break-word;font:13px/1.45 ui-monospace,monospace;margin:.3rem 0}
.job{border:1px solid var(--line);border-radius:8px;padding:.5rem .8rem;margin:.5rem 0;background:var(--card)}summary{cursor:pointer}
.turn{border-left:3px solid var(--line);padding-left:.6rem;margin:.6rem 0}.turn.agent{border-color:var(--accent)}.turn.err{border-color:var(--bad)}
.pill{font-size:12px;border-radius:99px;padding:1px 8px;border:1px solid currentColor}.good{color:var(--good)}.bad{color:var(--bad)}.wait{color:var(--wait)}.todo{color:var(--accent)}
.row{display:flex;gap:6px;margin:.4rem 0;flex-wrap:wrap}.row input{flex:1;min-width:10rem}
input,select,textarea,button{font:inherit;color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:.35rem .5rem}
button{cursor:pointer;border-color:var(--accent);color:var(--accent)}textarea{width:100%;box-sizing:border-box}
table{border-collapse:collapse;width:100%;font-size:13px}td,th{padding:.3rem .6rem .3rem 0;text-align:left;border-bottom:1px solid var(--line)}
.wrap{overflow-x:auto}
</style>
<h1>GTM Engine <span class="muted">· local</span></h1>
<div class="stats">
<div class="stat"><b>${d.cap.used} / ${d.capLimit}</b>runs today</div>
<div class="stat"><b>${a.pct === null ? "–" : `${a.pct}%`}</b>you agreed (${a.good} of ${a.rated})</div>
<div class="stat"><b>${toReview}</b>to review</div>
<div class="stat"><b>${d.companies.length}</b>companies: <span class="muted">${crm}</span></div>
</div>
<h2>Start work</h2>
<form method="post" action="/api/jobs">
<div class="row"><select name="skill">${options}</select><input name="label" placeholder="Label (optional)"></div>
<textarea name="input" rows="2" placeholder='Input as JSON, such as {"domain": "acme.com"}'>{}</textarea>
<div class="row"><button>Run skill</button></div>
</form>
<form method="post" action="/api/chat"><div class="row"><input name="text" placeholder="Ask the agent anything" required><button>Ask</button></div></form>
<h2>Jobs</h2>${jobs || '<p class="muted">No jobs yet.</p>'}
<h2>Local CRM</h2><div class="wrap"><table><tr><th>Domain</th><th>Name</th><th>Status</th><th>ICP</th><th>Score</th><th>Updated</th></tr>${companies}</table></div>
<h2>Crons (UTC)</h2><ul>${clock}</ul>
</html>`;
}
