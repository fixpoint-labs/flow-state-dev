/** Answers kept while the page is open, so a tab that is opened again shows the last one at once. Nothing in it is about Linear. */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useClient } from "@flow-state-dev/react";
import { errorText, useRun } from "@flow-state-dev/workstation/plugin-ui";

/** How often an open screen looks whether its answer has gone stale. */
const LOOK_MS = 5_000;
/** The answers kept for one page; past it, the one touched longest ago goes. */
const MOST = 60;

interface Kept {
  readonly value?: unknown;
  /** When `value` was read. */
  readonly at?: number;
  readonly failed?: string;
  readonly busy: boolean;
  /** When it was last asked, a failed try too, so that it isn't repeated at once. */
  readonly triedAt?: number;
  /** The `when` it was last asked for. */
  readonly when?: string;
}
const NONE: Kept = { busy: false };

/** One page's answers, by what was asked. */
class Answers {
  private readonly all = new Map<string, Kept>();
  private readonly watching = new Set<() => void>();
  readonly get = (key: string) => this.all.get(key) ?? NONE;
  readonly set = (key: string, next: Partial<Kept>) => {
    const now = { ...this.get(key), ...next };
    this.all.delete(key);
    this.all.set(key, now);
    if (this.all.size > MOST) this.all.delete(this.all.keys().next().value!);
    for (const changed of this.watching) changed();
  };
  readonly watch = (changed: () => void) => {
    this.watching.add(changed);
    return () => void this.watching.delete(changed);
  };
}
/** Kept per client, so what one user read is never shown to another. */
const pages = new WeakMap<object, Answers>();
function useAnswers(): Answers {
  const client = useClient() as object;
  const found = pages.get(client) ?? new Answers();
  pages.set(client, found);
  return found;
}

/**
 * What action `action` of flow `flow` answers to `input`. The last answer shows at once, and is read again in
 * the background once it is `staleAfter` milliseconds old, or when `when` changes. Screens that ask the same
 * share one read, and an answer that lands after its screen closed is kept. `failed` says why the last read
 * failed, `at` is when `value` was read, and `again` reads it now.
 */
export function useAsk<T>(flow: string, action: string, input: Record<string, unknown>, { staleAfter = 60_000, when = "" }: { staleAfter?: number; when?: string } = {}) {
  const answers = useAnswers();
  const run = useRun(flow);
  const body = JSON.stringify(input);
  const key = JSON.stringify([flow, action, body]);
  const kept = useSyncExternalStore(answers.watch, () => answers.get(key));
  const again = useCallback(() => {
    const triedAt = Date.now();
    answers.set(key, { triedAt, when, busy: true, failed: undefined });
    // Of two reads on their way, only the later one may answer.
    const settle = (next: Partial<Kept>) => void (answers.get(key).triedAt === triedAt && answers.get(key).when === when && answers.set(key, { ...next, busy: false }));
    run<T>(action, JSON.parse(body) as Record<string, unknown>).then((value) => settle({ value, at: Date.now() }), (error: unknown) => settle({ failed: errorText(error) }));
  }, [answers, run, key, action, body, when]);
  useEffect(() => {
    const look = () => {
      const now = answers.get(key);
      if (!now.busy && !document.hidden && Date.now() - (now.triedAt ?? 0) >= staleAfter) again();
    };
    // `when` is compared once, not at each look: two screens with a different one would take turns reading.
    const first = answers.get(key);
    if (first.triedAt === undefined || first.when !== when) again();
    else look();
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [answers, key, when, staleAfter, again]);
  return { value: kept.value as T | undefined, failed: kept.failed, busy: kept.busy || kept.triedAt === undefined, at: kept.at, again };
}

/** `value`, or while it is missing the last one seen under `key`. */
export function useLast<T>(key: string, value: T | undefined): T | undefined {
  const answers = useAnswers();
  useEffect(() => {
    if (value !== undefined) answers.set(key, { value });
  }, [answers, key, value]);
  return value ?? (answers.get(key).value as T | undefined);
}
