/**
 * The projection's vocabulary: where files live, what owns them, and what a
 * flush decided about each one.
 *
 * A projection moves file content between **resource collections** — the
 * durable store — and a **place**, which is wherever an agent actually works.
 * The two consumers today are a bash sandbox and a host directory a coding run
 * is pointed at; neither of them appears in these types, which is the point.
 */
import type { JsonValue, ResourceCollectionRef } from "@flow-state-dev/core/types";

/**
 * What a projection needs from wherever it puts files. Three operations, and
 * deliberately **not** a `Sandbox`: the projection never executes a command,
 * so a place that cannot run one is a first-class place rather than a
 * degraded one.
 *
 * `list` is the operation that decides whether a flush may proceed at all, so
 * its failure mode is load-bearing: **an unreadable place must throw, never
 * return an empty list.** A flush that reads "no files" from a broken place
 * and believes it would delete the collection's entire contents — which is
 * precisely how the machinery this replaces lost data.
 */
export interface Place {
  /** The content at `path`, or `null` if the place does not hold it. */
  read(path: string): Promise<string | null>;
  /** Put `content` at `path`, creating any intermediate structure. */
  write(path: string, content: string): Promise<void>;
  /**
   * Every path the place currently holds under any of `prefixes`.
   *
   * Throws if the place cannot be read. Returning `[]` asserts the place is
   * readable and empty, which a flush acts on by deleting.
   */
  list(prefixes: readonly string[]): Promise<readonly string[]>;
}

/**
 * The state a projected file carries in its collection. File content lives in
 * the entry's content, not here.
 *
 * A type alias, not an interface, so it satisfies the `JsonObject` index
 * signature a `ResourceCollectionRef` requires.
 */
export type ProjectedEntryState = {
  /** Path relative to the mount, e.g. `"src/index.ts"`. */
  path: string;
  /** Content hash, for diffing at flush. */
  hash: string;
  /** ISO timestamp of the last sync. */
  updatedAt: string;
  [key: string]: string;
};

/**
 * Fields a mount may add when the projection commits an entry.
 *
 * `path`, `hash`, and `updatedAt` belong to the projection. A function that
 * returns them does not type-check, and a value that arrives anyway is
 * ignored: the projection's own values are what the collection stores.
 */
export type ProjectedEntryExtra = Record<string, JsonValue> & {
  path?: never;
  hash?: never;
  updatedAt?: never;
};

/** One collection, projected at one prefix inside the place. */
export interface Mount {
  /**
   * Where this collection's entries appear in the place, e.g. `"artifacts"`.
   *
   * Derived from the collection's pattern by the caller rather than
   * configured here — `discoverMounts` in the bash tool already computes it
   * the same way.
   */
  prefix: string;
  /** The durable side. */
  collection: ResourceCollectionRef<ProjectedEntryState>;
  /**
   * What this mount's collection IS, durably — the same string for two runs
   * addressing the same rows, a different one for two that only spell their
   * paths alike.
   *
   * Arbitration is per durable row, and the path cannot name one.
   * `artifacts/report.md` is a naming convention, so two sessions writing it
   * are writing two rows and neither contests the other; one collection
   * mounted under two prefixes is one row under two paths and both writers
   * must see each other. Neither case comes out right from a path.
   *
   * Required rather than defaulted, because every default is wrong for one of
   * those two: omit the scope and unrelated tenants refuse each other's
   * writes, use the collection object and two runs in one session stop
   * arbitrating at all. Derive it from the collection's scope, the resolved id
   * for that scope, and its pattern.
   */
  collectionId: string;
  /**
   * Narrow the mount to one key prefix of its collection: `"a"` addresses the
   * keys under `a/…` and nothing else.
   *
   * Inside the place the scope does not appear — the collection's `a/notes.md`
   * sits at `<prefix>/notes.md` — so the agent sees one owner's files as if
   * they were the whole collection. Every list, read, write and delete the
   * projection makes through this mount is keyed under the scope, and the
   * listing is filtered by the collection itself rather than after the fact:
   * a mount that listed every key and dropped the rest would still have read
   * every owner's rows.
   *
   * A key prefix, not a path: no leading or trailing `/`, no empty, `.` or
   * `..` segment. Omit it and the mount addresses the whole collection, as
   * before.
   */
  scope?: string;
  /**
   * Whether a flush may write back. A read-only mount is hydrated and then
   * left alone — its paths are skipped, never reported as orphans.
   */
  writable: boolean;
  /**
   * Extra state to stamp on an entry this projection commits, keyed by the
   * entry's own key.
   *
   * The projection sets `path`, `hash`, and `updatedAt` because it needs them
   * to do its job, and those values win. Anything else an application shows
   * about a file — a title, an author — is the application's to add.
   */
  entryState?: (key: string) => ProjectedEntryExtra;
}

/**
 * What a flush decided about one path.
 *
 * **A conflict is not an error.** It is an outcome of a flush that succeeded:
 * everything uncontested still landed, and the contested path was left exactly
 * as both writers left it, with the three hashes needed to say why.
 */
export type FlushOutcome =
  /** Local content matches the baseline — the run never touched it. */
  | { kind: "unchanged"; path: string }
  /** We hold no baseline and the collection holds nothing: a clean create. */
  | { kind: "created"; path: string }
  /** The collection still holds what we last put there: a clean write. */
  | { kind: "written"; path: string }
  /**
   * The collection already holds exactly what we would have written. Nothing
   * is written, and the baseline still advances — see `Projection.flush`.
   */
  | { kind: "converged"; path: string }
  /** We held a baseline, the place no longer holds the path, nobody else touched it. */
  | { kind: "deleted"; path: string }
  /**
   * A write landed under no writable mount. Reported rather than guessed into
   * a default collection, and never silently dropped.
   *
   * Comes from `put`, where the caller names a path the projection then finds
   * no home for — which is how the tools that write one file at a time reach
   * it. A **flush** sees this only for a path inside a mount prefix that
   * nothing owns: it lists the place BY prefix, so a file the run dropped
   * outside every prefix is never walked and never reported. If you need those
   * seen, the place has to be listed wider than the mounts.
   */
  | { kind: "orphan"; path: string }
  /**
   * The path is under a read-only mount, so nothing was saved and nothing ever
   * will be.
   *
   * **Only `put` produces this**, because only `put` was handed one path and
   * asked to persist it; a flush keeps no baseline on a read-only mount and so
   * cannot tell an edit from what it laid down itself.
   *
   * Unlike `contested` and `conflict` it never clears on a retry, and a caller
   * relaying it should say so rather than inviting the write again.
   */
  | { kind: "readonly"; path: string; prefix: string }
  /**
   * Another live projection is writing this path, so this one did not.
   *
   * Distinct from `conflict`, and the difference is who the other writer is.
   * A conflict is somebody who already wrote — the evidence is in the
   * collection, and three hashes describe it. A contested path is somebody
   * writing *now*: there is nothing to compare yet, only a claim held
   * elsewhere. Merging the two would report "the collection changed" about a
   * collection that has not.
   */
  | { kind: "contested"; path: string }
  /**
   * Two writers, and we cannot tell which is wanted. `ours: null` is the
   * delete half — the path left the place while somebody else changed it.
   */
  | {
      kind: "conflict";
      path: string;
      /** What we last committed, or `null` if we never laid this path down. */
      base: string | null;
      /** What the collection holds now, or `null` if it holds nothing: a hash, or `file:<media type>` for an entry whose content is a file. */
      theirs: string | null;
      /** What the place holds now, or `null` if the path was deleted. */
      ours: string | null;
    };

/** Everything one flush decided. */
export interface FlushReport {
  /** Every path the flush reached, in the order it reached them. */
  outcomes: readonly FlushOutcome[];
  /** The conflicted subset, so a caller need not filter to find the bad news. */
  conflicts: readonly Extract<FlushOutcome, { kind: "conflict" }>[];
  /** Paths another live projection is writing. See the `contested` outcome. */
  contested: readonly Extract<FlushOutcome, { kind: "contested" }>[];
}

/**
 * The place could not be listed, so the flush decided nothing.
 *
 * The one failure a flush can reject with that a caller may safely swallow:
 * nothing was read, nothing was written, and the run's files are still where
 * the run left them. Every other rejection — a collection read, a write, a
 * delete — means the opposite, that work did not reach the store, and a caller
 * catching both alike reports success for a run whose files went nowhere.
 *
 * Thrown only by `flush`, and only for `Place.list`.
 */
export class PlaceUnreadableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PlaceUnreadableError";
  }
}
