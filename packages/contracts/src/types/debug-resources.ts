/**
 * The wire contract of the privileged debug resource endpoints: the resource
 * tree (`DebugResourcesResponse`) and one collection's paginated listing
 * (`DebugCollectionResourcesResponse`). Declared once here, a zero-dependency
 * leaf, so the engine that produces them and the client that reads them share
 * one meaning; `@flow-state-dev/client` re-exports it.
 */

/**
 * Per-entry projection result: the same shape `client.data` would have
 * emitted, or a typed reason it didn't. `null` when there is no state to
 * project.
 */
export type DebugClientView =
  | { ok: true; value: unknown }
  | {
      ok: false;
      reason: "no_client_data" | "state_read_false" | "threw";
      error?: string;
    }
  | null;

/** Snapshot of a resource's `client.*` config the panel renders next to each entry. */
export type DebugResourceClientConfig = {
  hasClient: boolean;
  data: boolean;
  stateRead: boolean;
  contentRead: boolean;
  prefetchWindow: number | null;
};

/**
 * One row in the debug resource tree. Dual-registered aliases collapse into
 * one entry; `aliases` carries every accessor name pointing at the same config.
 */
export type DebugResourceEntry = {
  definitionId: string;
  aliases: string[];
  primaryName: string;
  scope: "session" | "user" | "org";
  isCollection: boolean;
  // Single resource fields:
  state?: Record<string, unknown> | null;
  clientView?: DebugClientView;
  hasContent?: boolean;
  contentByteLength?: number;
  contentType?: string;
  contentVisibleToClient?: boolean;
  // Collection fields:
  collectionPattern?: string;
  itemCount?: number;
  itemCountTruncated?: boolean;
  storagePrefix?: string;
  clientConfig: DebugResourceClientConfig;
  /**
   * Whether the store will accept a write to this resource's state or content.
   * **Absent when nothing makes it unwritable, and absent means writable** —
   * the framework's default. A server that predates this sends neither this
   * nor `llmWritable`, so treat absence as "not reported" rather than as
   * `false`. A projected collection, which declares no `writable` and is
   * refused every mutator, reports `false`.
   *
   * **`false` is narrower than "immutable".** It refuses state and content
   * writes through this definition. A collection still permits `create`,
   * `getOrCreate` and `delete`, and another flow holding its own definition of
   * a shared org or user resource can still write the same underlying cell.
   */
  writable?: boolean;
  /**
   * Whether a model is offered a write tool for the resource. A different
   * question from `writable`, and **opt-in** — most mutable resources leave it
   * unset — so it never stands in for it. Absent when undeclared.
   */
  llmWritable?: boolean;
  /** Whether users may be offered it (`userVisible`); `false` when undeclared. A server that predates this sends nothing. */
  userVisible?: boolean;
};

/** The debug resource tree for one session. */
export type DebugResourcesResponse = {
  sessionId: string;
  flowKind: string;
  generatedAt: string;
  resources: DebugResourceEntry[];
};

/** One resource in a collection's paginated debug listing. */
export type DebugCollectionResource = {
  topic: string;
  storageKey: string;
  state: Record<string, unknown> | null;
  clientView: DebugClientView;
  hasContent: boolean;
  contentByteLength?: number;
  contentType?: string;
  contentVisibleToClient: boolean;
};

/** One page of a collection's debug listing: its resources (under `items`, the wire field) and the next cursor. */
export type DebugCollectionResourcesResponse = {
  items: DebugCollectionResource[];
  nextCursor: string | null;
};

/**
 * One user or org resource, or collection, as the store holds it for the
 * caller, found with no session. Flows that share one stored resource give one
 * entry; `flow` and `ref` address it in the record and content reads.
 */
export type DebugStoredResource = {
  /** The declaring flow that addresses this entry: the first one the caller may use. */
  flow: string;
  /** The name `flow` gives the resource. */
  ref: string;
  scope: "user" | "org";
  /** A single resource's storage key, or a collection's pattern. */
  key: string;
  isCollection: boolean;
  /** Every flow that declares it, `flow` included. */
  declaredBy: string[];
  /** Whether `flow` keeps its own copy, apart from other flows' (`flowIsolation`). */
  isolated: boolean;
  /** The collection reads the app's own store, so nothing is counted or listed here. */
  projected?: true;
  /** How many records are stored: 0 or 1 for a single resource. */
  recordCount: number;
  /** Bytes the store holds for the records: their state as JSON plus their text. A file's own bytes are not counted. */
  bytes: number;
  /** Fields the definition marks secret. No read sends their values. */
  secret: string[];
  /** Whether users may be offered it (`userVisible`): true only when every flow in `declaredBy` says so. */
  userVisible: boolean;
  writable?: boolean;
  llmWritable?: boolean;
};

/** One record in a stored resource's listing: its name and size. Its value is a read of its own. */
export type DebugStoredRecord = {
  topic: string;
  storageKey: string;
  /** Bytes the store holds for it: its state as JSON plus its text. A file's own bytes are kept elsewhere and not counted; opening the record gives its size. */
  bytes: number;
};

/** One page of a stored resource's records, in key order. */
export type DebugStoredRecordsResponse = {
  items: DebugStoredRecord[];
  nextCursor: string | null;
};

/** A stored record no running flow declares, such as a removed plugin's. Its value isn't sent: nothing says which fields are secret. */
export type DebugUndeclaredRecord = {
  scope: "user" | "org";
  storageKey: string;
  bytes: number;
};

/** Every user and org resource the caller has here, and the records nothing declares. */
export type DebugStoredResourcesResponse = {
  generatedAt: string;
  resources: DebugStoredResource[];
  /** Sorted by scope, then key. Cut at the host's count limit; `undeclaredCount` is the whole number. */
  undeclared: DebugUndeclaredRecord[];
  undeclaredCount: number;
};
