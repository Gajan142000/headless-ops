// A small CRM in one SQLite file on this machine: companies and notes. It costs nothing and sends nothing.
// The agent reads it through two server routes. Only the server writes it, from a job's result.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const STATUSES = ["new", "fit", "no-fit", "contacted", "replied", "meeting", "won", "lost"] as const;
export type Status = (typeof STATUSES)[number];

export interface Company {
  domain: string;
  name: string | null;
  status: Status;
  icp: string | null;
  score: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface Note {
  id: number;
  domain: string;
  title: string;
  body: string;
  createdAt: string;
}

export interface CompanyUpdate {
  domain: string;
  name?: string;
  status?: Status;
  icp?: string;
  score?: number;
}

type Row = Record<string, unknown>;

const toCompany = (r: Row): Company => ({
  domain: String(r.domain),
  name: r.name === null ? null : String(r.name),
  status: String(r.status) as Status,
  icp: r.icp === null ? null : String(r.icp),
  score: r.score === null ? null : Number(r.score),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});

const toNote = (r: Row): Note => ({
  id: Number(r.id),
  domain: String(r.domain),
  title: String(r.title),
  body: String(r.body),
  createdAt: String(r.created_at),
});

export class Crm {
  private readonly db: DatabaseSync;

  /** `dataDir` is a folder, or ":memory:" for a test. */
  constructor(dataDir: string) {
    this.db = new DatabaseSync(dataDir === ":memory:" ? ":memory:" : join(dataDir, "crm.db"));
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS companies (
        domain TEXT PRIMARY KEY, name TEXT, status TEXT NOT NULL DEFAULT 'new', icp TEXT, score REAL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT, domain TEXT NOT NULL REFERENCES companies(domain),
        title TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS notes_domain ON notes(domain);`);
  }

  /** Makes the company, or changes only the fields given. */
  upsert(u: CompanyUpdate): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO companies (domain, name, status, icp, score, created_at, updated_at)
         VALUES (?, ?, COALESCE(?, 'new'), ?, ?, ?, ?)
         ON CONFLICT(domain) DO UPDATE SET
           name = COALESCE(excluded.name, name), status = COALESCE(?, status),
           icp = COALESCE(excluded.icp, icp), score = COALESCE(excluded.score, score), updated_at = excluded.updated_at`,
      )
      .run(u.domain, u.name ?? null, u.status ?? null, u.icp ?? null, u.score ?? null, now, now, u.status ?? null);
  }

  addNote(domain: string, title: string, body: string): void {
    this.upsert({ domain });
    this.db.prepare("INSERT INTO notes (domain, title, body, created_at) VALUES (?, ?, ?, ?)").run(domain, title, body, new Date().toISOString());
  }

  get(domain: string): { company: Company; notes: Note[] } | null {
    const row = this.db.prepare("SELECT * FROM companies WHERE domain = ?").get(domain) as Row | undefined;
    if (!row) return null;
    const notes = (this.db.prepare("SELECT * FROM notes WHERE domain = ? ORDER BY id DESC LIMIT 20").all(domain) as Row[]).map(toNote);
    return { company: toCompany(row), notes };
  }

  /** Newest change first. */
  list(status?: Status, limit = 200): Company[] {
    const rows = status
      ? this.db.prepare("SELECT * FROM companies WHERE status = ? ORDER BY updated_at DESC LIMIT ?").all(status, limit)
      : this.db.prepare("SELECT * FROM companies ORDER BY updated_at DESC LIMIT ?").all(limit);
    return (rows as Row[]).map(toCompany);
  }

  counts(): Record<string, number> {
    const rows = this.db.prepare("SELECT status, COUNT(*) AS n FROM companies GROUP BY status").all() as Row[];
    return Object.fromEntries(rows.map((r) => [String(r.status), Number(r.n)]));
  }
}
