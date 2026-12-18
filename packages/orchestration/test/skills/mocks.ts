/**
 * Shared test helpers — a minimal mock `ResourceCollectionRef` good enough
 * for the skills package. State is just a JSON object; content is a string
 * or null. Pattern matching is approximated (the skills code only ever
 * walks names ending in `/SKILL.md`).
 */
import { vi } from "vitest";
import type {
  ResourceCollectionRef,
  ResourceRef,
} from "@flow-state-dev/core/types";

interface MockEntry {
  name: string;
  state: Record<string, unknown>;
  content: string | null;
}

export function createMockSkillsCollection(
  pattern = "skills/**",
): ResourceCollectionRef & { _store: Map<string, MockEntry> } {
  const store = new Map<string, MockEntry>();

  const makeRef = (entry: MockEntry): ResourceRef => ({
    path: entry.name,
    scope: "org" as const,
    uri: `org/${entry.name}`,
    state: entry.state as never,
    patchState: vi.fn(async (updates: Record<string, unknown>) => {
      entry.state = { ...entry.state, ...updates };
    }) as never,
    setState: vi.fn(async (next: Record<string, unknown>) => {
      entry.state = { ...next };
    }) as never,
    updateState: vi.fn(async (updater: (s: Record<string, unknown>) => Record<string, unknown>) => {
      entry.state = await updater(entry.state);
    }) as never,
    readContent: vi.fn(async () => entry.content),
    readContentRaw: vi.fn(async () => entry.content),
    writeContent: vi.fn(async (content: string) => {
      entry.content = content;
    }),
    config: { stateSchema: {} as never },
  } as unknown as ResourceRef);

  const ref: ResourceCollectionRef & { _store: Map<string, MockEntry> } = {
    pattern,
    scope: "org" as const,
    async get(key) {
      const k = typeof key === "string" ? key : "";
      const entry = store.get(prefixed(pattern, k));
      if (!entry) throw new Error(`Not found: ${k}`);
      return makeRef(entry);
    },
    async getOptional(key) {
      const k = typeof key === "string" ? key : "";
      const entry = store.get(prefixed(pattern, k));
      return entry ? makeRef(entry) : undefined;
    },
    create: vi.fn(async (key, initial, opts?: { replace?: boolean }) => {
      const k = typeof key === "string" ? key : "";
      const full = prefixed(pattern, k);
      const replace = opts?.replace === true;
      if (store.has(full) && !replace) throw new Error(`Already exists: ${full}`);
      const existing = store.get(full);
      const entry: MockEntry = {
        name: full,
        state: { ...(initial as Record<string, unknown> | undefined) },
        // Preserve content across replace — matches the real impl, which
        // only touches state on a replace; content is managed separately.
        content: existing?.content ?? null,
      };
      store.set(full, entry);
      return makeRef(entry);
    }) as never,
    getOrCreate: vi.fn(async (key, initial) => {
      const k = typeof key === "string" ? key : "";
      const full = prefixed(pattern, k);
      let entry = store.get(full);
      if (!entry) {
        entry = {
          name: full,
          state: { ...(initial as Record<string, unknown> | undefined) },
          content: null,
        };
        store.set(full, entry);
      }
      return makeRef(entry);
    }) as never,
    findBy: async () => {
      throw new Error("findBy is not used by the skills runtime");
    },
    findPage: async () => {
      throw new Error("findPage is not used by the skills runtime");
    },
    upsert: vi.fn(async (key, update, createOnly) => {
      const k = typeof key === "string" ? key : "";
      const full = prefixed(pattern, k);
      const existing = store.get(full);
      if (existing !== undefined) {
        existing.state = { ...existing.state, ...(update as Record<string, unknown>) };
        return makeRef(existing);
      }
      const merged = {
        ...((createOnly as Record<string, unknown> | undefined) ?? {}),
        ...(update as Record<string, unknown>),
      };
      const entry: MockEntry = { name: full, state: merged, content: null };
      store.set(full, entry);
      return makeRef(entry);
    }) as never,
    // `prefix` is relative to the collection's own prefix and filters, as the
    // real registry's does. Honoured here rather than ignored because a caller
    // that lists ONE skill's folder in order to delete what is no longer in it
    // would otherwise be handed the whole collection — `_meta` and every other
    // skill included — and a mock that hands back too much turns a destructive
    // bug into a passing test.
    async list(prefix?: string) {
      const full = prefix === undefined ? undefined : prefixed(pattern, prefix);
      return Array.from(store.values())
        .filter((entry) => full === undefined || entry.name.startsWith(full))
        .map(makeRef);
    },
    delete: vi.fn(async (key) => {
      const k = typeof key === "string" ? key : "";
      store.delete(prefixed(pattern, k));
    }) as never,
    async count() {
      return store.size;
    },
    config: { pattern, stateSchema: {} as never } as never,
    _store: store,
  };

  return ref;
}

function prefixed(pattern: string, key: string): string {
  // pattern like "skills/**" → prefix is "skills"
  const prefix = pattern.replace(/\/\*\*$/, "");
  if (key.startsWith(prefix + "/")) return key;
  return `${prefix}/${key}`;
}
