// A list that a hook adds to and a cron empties: the way to do work in batches. The state is one JSON file per list.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface Held {
  /** A repeat of this key is not held again, also after the cron took the first one. */
  key: string;
  item: unknown;
}

interface State {
  pending: Held[];
  /** The keys the list has held, newest last. */
  seen: string[];
}

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const PENDING_MAX = 5_000;
const SEEN_MAX = 20_000;

export class Inbox {
  private readonly dir: string;

  constructor(dataDir: string) {
    this.dir = join(dataDir, "inbox");
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }

  private path(list: string): string {
    if (!NAME.test(list)) throw new Error(`not a list name: ${list}`);
    return join(this.dir, `${list}.json`);
  }

  private read(list: string): State {
    let text: string;
    try {
      text = readFileSync(this.path(list), "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return { pending: [], seen: [] };
      throw err;
    }
    return JSON.parse(text) as State;
  }

  private write(list: string, state: State): void {
    const path = this.path(list);
    // Write then rename, so a stop of the server leaves the old file or the new one, never half of one.
    writeFileSync(`${path}.tmp`, JSON.stringify(state), { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  }

  /** False when the list held this key before. Throws when the list is full, so the sender tries again later. */
  add(list: string, key: string, item: unknown): boolean {
    const state = this.read(list);
    if (state.seen.includes(key)) return false;
    if (state.pending.length >= PENDING_MAX) throw new Error(`the list ${list} is full`);
    state.pending.push({ key, item });
    state.seen = [...state.seen, key].slice(-SEEN_MAX);
    this.write(list, state);
    return true;
  }

  /** The oldest `n`. They stay on the list until `drop`. */
  peek(list: string, n: number): Held[] {
    return this.read(list).pending.slice(0, n);
  }

  drop(list: string, keys: string[]): void {
    const gone = new Set(keys);
    const state = this.read(list);
    this.write(list, { ...state, pending: state.pending.filter((h) => !gone.has(h.key)) });
  }
}
