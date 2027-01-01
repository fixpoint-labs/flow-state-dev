/** The answers a page keeps for its plugins' screens, so a screen that is opened again shows the last one at once (`useAnswer` in `data.ts`). What a view answers is kept by `useView` itself. */
import type { Client } from "@flow-state-dev/client";

/** How many answers a page keeps; past it, the one set longest ago goes. */
const MOST_KEPT = 200;

/** One question's last answer, and how its asking stands. */
export interface Kept {
  readonly value?: unknown;
  /** When `value` was read. */
  readonly at?: number;
  readonly failed?: string;
  readonly busy?: boolean;
  /** When it was last asked, a failed try too, so that one isn't repeated at once. */
  readonly triedAt?: number;
  /** The `when` it was last asked for. */
  readonly when?: string;
}
const NONE: Kept = {};

/** One client's answers, by what was asked. */
class Answers {
  private readonly all = new Map<string, Kept>();
  private readonly watching = new Set<() => void>();
  readonly get = (key: string): Kept => this.all.get(key) ?? NONE;
  readonly set = (key: string, next: Partial<Kept>): void => {
    const now = { ...this.get(key), ...next };
    this.all.delete(key);
    this.all.set(key, now);
    if (this.all.size > MOST_KEPT) this.all.delete(this.all.keys().next().value!);
    for (const changed of this.watching) changed();
  };
  readonly watch = (changed: () => void) => {
    this.watching.add(changed);
    return () => void this.watching.delete(changed);
  };
}

const byClient = new WeakMap<Client, Answers>();

/** What was read through `client`. A client acts for one user, so what one read is never shown to another. */
export function answersOf(client: Client): Answers {
  let answers = byClient.get(client);
  if (answers === undefined) byClient.set(client, (answers = new Answers()));
  return answers;
}
