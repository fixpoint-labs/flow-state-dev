/**
 * `defineKit`: the installable unit above a flow.
 *
 * A kit packages a feature so an app installs it with one config object:
 * `createFlowState({ kits: [workforce({ model }), harnesses({})] })`. It
 * declares what it needs (`config`, the kits it `requires`), the typed places
 * other kits fill (`slots`), what it fills in the kits it requires
 * (`contributes`), and an `install` that returns the flows it serves. A slot
 * may name the files that fill it (`files`), wherever the app's folders are:
 * the app names those once, as scopes, and every kit reads them. It composes
 * existing pieces: resources, views and mixins ride on the flows the
 * install returns.
 *
 * This module only defines. Ordering kits by `requires`, merging slots,
 * walking folders and registering flows are the engine's
 * (`createFlowState({ kits, folders })`), so nothing here imports Node: a
 * kit's definition is safe to import anywhere.
 */
import { z } from "zod";
import type { FlowInstance } from "../types/flow";
import type { BlockDefinition } from "../types/block";
import type { HookPoint } from "../hooks/define-hook";
import { segmentNameProblem } from "../helpers/segment-name";

/**
 * A slot that holds entries by key. Each contributor gives a record of
 * entries, or entries (one, or an array) that each carry a string `id`, which
 * is then the key. Two contributors giving one key is refused, naming both.
 */
export interface KeyedSlot<T = unknown> {
  readonly kind: "keyed";
  /** Every entry contributed is checked against it. */
  readonly schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  /** The files that fill it, and their reader: one record of entries per file. */
  readonly files?: SlotFiles<Readonly<Record<string, T>>>;
  /** Set when the install fails unless something fills it, a file or code. */
  readonly required?: boolean;
}

/**
 * A slot that holds a list. Contributions append in install order (each
 * kit's `requires` first, ties in the app's listed order), the app's last.
 */
export interface ListSlot<T = unknown> {
  readonly kind: "list";
  /** Every entry contributed is checked against it. */
  readonly schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  /** The files that fill it, and their reader: an entry, or a list of them, per file. */
  readonly files?: SlotFiles<T | readonly T[]>;
  /** Set when the install fails unless something fills it, a file or code. */
  readonly required?: boolean;
  /** Set when each entry reaches the install as an {@link AuthoredEntry}, naming who gave it. */
  readonly authored?: boolean;
}

/** A list slot whose entries reach the install with their author: what `slot.list(schema, { authored: true })` declares. */
export interface AuthoredListSlot<T = unknown> extends ListSlot<T> {
  readonly authored: true;
}

/**
 * One entry of an authored list slot, and who gave it, as the slot merge
 * knows it rather than as the giver says: `kit "<name>"` for a kit's
 * `contributes`, `the app` for the app's own fill, `plugin "<name>"` for a
 * file in a plugin, and `the user folder` or `the working folder` for a file
 * in a scope's own folder.
 */
export interface AuthoredEntry<T = unknown> {
  readonly author: string;
  readonly value: T;
}

/**
 * One file a slot's `files` pattern matched, as its reader is handed it. The
 * reader is given one file at a time and never a folder: the engine's one walk
 * per scope finds the files.
 */
export interface SlotFile {
  /** Its slash-separated path, relative to the root it was found under: a scope's folder, or one plugin in it. */
  readonly path: string;
  /** The scope it was found in: the user's own folder, or the working root's. */
  readonly scope: "user" | "folder";
  /** The plugin it came from, by name; `undefined` for a file in the scope's own folder. */
  readonly plugin?: string;
  /**
   * For a file the plugin's `workingRoot` names: its path from the working root it was read
   * from (`".agents/skills/review/SKILL.md"`), hashed under the plugin's enable. `undefined`
   * for every other file.
   */
  readonly workingRoot?: string;
  /** Its text, as UTF-8. */
  readonly text: string;
  /**
   * The text of another file under the same root, by a slash-separated path
   * relative to this file's folder (`"blocks/group.ts"`). Rejects, failing
   * the install and naming the path, when the path is absolute, uses `..`,
   * meets a symlink, or is not a readable file under the root.
   */
  neighbour(relativePath: string): Promise<string>;
}

/** A slot's `files`: the pattern its files match, and the reader each one is handed to. */
export interface SlotFiles<Fill> {
  /**
   * A glob relative to each root the walk reads (`"notes/*.md"`): every
   * scope's folder, and every enabled plugin in it.
   */
  readonly pattern: string;
  /** Reads one file into what it fills; a rejection fails the install, naming the file. */
  readonly read: (file: SlotFile) => Fill | Promise<Fill>;
}

/** What `slot.keyed` and `slot.list` take beside their schema. */
export interface SlotOptions<Fill> {
  /** A glob, relative to each root the walk reads, naming the files that fill the slot. Needs `read`. */
  readonly files?: string;
  /** Reads one file `files` matched. Needs `files`. */
  readonly read?: (file: SlotFile) => Fill | Promise<Fill>;
  /** The install fails unless at least one fill, from a file or from code, lands in the slot. */
  readonly required?: boolean;
  /** A list slot only: hand each entry to the install with its author ({@link AuthoredEntry}). */
  readonly authored?: boolean;
}

/**
 * A slot of hook fills: blocks other kits and the app put on the points the
 * kit names, each point a list in install order, the app's last. A
 * contribution goes under one point's key (`workforce.slots.hooks.taskSettled`),
 * or under `.at("<block>")` to fill only the one hook block with that
 * name (`workforce.slots.hooks.at("review").taskSettled`).
 */
export interface HooksSlot<P extends Readonly<Record<string, HookPoint>> = Readonly<Record<string, HookPoint>>> {
  readonly kind: "hooks";
  /** Every entry contributed is checked against it: a block. */
  readonly schema: z.ZodType<BlockDefinition<any, any>, z.ZodTypeDef, unknown>;
  /** The points the slot takes fills for, by the key a contribution names. */
  readonly points: P;
  /** The files that fill it, and their reader: blocks by point name, per file. */
  readonly files?: SlotFiles<HookFileFill>;
}

/** What a hooks slot's reader returns for one file: a block, or a list of them, by the point it fills. */
export type HookFileFill = Readonly<Record<string, BlockDefinition<any, any> | readonly BlockDefinition<any, any>[]>>;

/** A slot a kit declares: keyed, list, or hooks. */
export type SlotDeclaration<T = unknown> = KeyedSlot<T> | ListSlot<T> | HooksSlot;

/** One fill a hooks slot merged: the point it fills, the hook block it names (if any), and the block. */
export interface HookSlotFill {
  readonly hook: HookPoint;
  /** Set when the contribution named one declaring block with `.at(name)`. */
  readonly at?: string;
  readonly block: BlockDefinition<any, any>;
  /** Set when the fill came from a file: where the walk found it. */
  readonly origin?: Pick<SlotFile, "path" | "scope" | "plugin">;
  /** Set by the slot merge: who gave the fill (`the app`, a kit, a file), for a refusal. */
  readonly from?: string;
  /** Set by the slot merge: whether the app refuses to start when no flow of the kit runs it (every fill in code; a file its plugin requires). */
  readonly required?: boolean;
}

/** What a kit's `install` receives for one slot: the merged entries. */
export type SlotValue<S> =
  S extends AuthoredListSlot<infer T>
    ? readonly AuthoredEntry<T>[]
    : S extends KeyedSlot<infer T>
    ? Readonly<Record<string, T>>
    : S extends ListSlot<infer T>
      ? readonly T[]
      : S extends HooksSlot
        ? readonly HookSlotFill[]
        : never;

/**
 * The key a contribution to one slot goes under: `<kit>.<slot>`, read from
 * the owning kit's factory (`workforce.slots.workerFlows`) rather than spelled.
 */
export type SlotKey<S extends SlotDeclaration = SlotDeclaration> = string & { readonly __slot?: S };

/** Whether `value` is a block, as a hooks slot's entries must be. */
const blockSchema = z.custom<BlockDefinition<any, any>>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    typeof (value as { name?: unknown }).name === "string" &&
    typeof (value as { kind?: unknown }).kind === "string",
  { message: "a hook fill is a block" },
);

/**
 * A slot's options, checked: `files` and `read` come together, and the
 * pattern is a relative path that cannot leave its root. Only the spelling is
 * checked here; matching is the engine's walk.
 */
function slotOptions<Fill>(options: SlotOptions<Fill> | undefined): { files?: SlotFiles<Fill>; required?: boolean } {
  if (options === undefined) return {};
  const { files, read, required } = options;
  if ((files === undefined) !== (read === undefined)) {
    throw new Error("slot: `files` and `read` go together: name the files, and the reader each one is handed to.");
  }
  if (files !== undefined) {
    if (typeof files !== "string" || files.length === 0) throw new Error("slot: `files` is a glob, as a non-empty string.");
    if (files.startsWith("/") || /^[A-Za-z]:/.test(files) || files.split(/[\\/]/).includes("..")) {
      throw new Error(`slot: \`files\` "${files}" must stay under the folder it is read in: a relative glob with no "..".`);
    }
    if (typeof read !== "function") throw new Error("slot: `read` is a function of one file.");
  }
  return {
    ...(files !== undefined ? { files: { pattern: files, read: read! } } : {}),
    ...(required === true ? { required: true } : {}),
  };
}

/** `slot.list`: with `authored: true`, a list whose entries reach the install with their author. */
function listSlot<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, options: SlotOptions<T | readonly T[]> & { readonly authored: true }): AuthoredListSlot<T>;
function listSlot<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, options?: SlotOptions<T | readonly T[]>): ListSlot<T>;
function listSlot<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, options?: SlotOptions<T | readonly T[]>): ListSlot<T> {
  return { kind: "list", schema, ...slotOptions(options), ...(options?.authored === true ? { authored: true } : {}) };
}

/** The slot shapes, each with the schema its entries are checked against. */
export const slot = {
  /**
   * A slot of entries by key; a key given twice is refused, naming both
   * contributors. With `files`, each matched file's reader returns a record
   * of entries: two files in one scope giving one key fail the install, and
   * across scopes the working root's folder wins.
   */
  keyed<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, options?: SlotOptions<Readonly<Record<string, T>>>): KeyedSlot<T> {
    if (options?.authored === true) throw new Error("slot: `authored` is for a list slot; a keyed slot's entries are named by their key.");
    return { kind: "keyed", schema, ...slotOptions(options) };
  },
  /**
   * A slot of entries in a list, appended in install order, the app's last.
   * With `files`, each matched file's reader returns an entry or a list of
   * them, appended in scope order (the user's first), then root order.
   * With `authored: true`, the install receives each entry with who gave it
   * ({@link AuthoredEntry}).
   */
  list: listSlot,

  /**
   * A slot of hook fills for `points`, keyed by the name a contribution uses.
   * Only points no mixin consumer sits under belong here: the request
   * points and a kit's own. With `files`, each matched file's reader returns
   * blocks by point name; a file's fill for a point no installed flow of the
   * kit runs is an install-report line, and fails the install only when its
   * plugin requires that file.
   */
  hooks<const P extends Readonly<Record<string, HookPoint>>>(
    points: P,
    options?: Pick<SlotOptions<HookFileFill>, "files" | "read">,
  ): HooksSlot<P> {
    const { files } = slotOptions(options);
    return { kind: "hooks", schema: blockSchema, points, ...(files !== undefined ? { files } : {}) };
  },
} as const;

/**
 * The keys a hooks slot is filled under: one per point, and `.at(name)` for
 * the same points narrowed to the one hook block named `name`.
 *
 * `.at()` sits before the point name because a key is a string, and a
 * string's own `.at()` would answer `slots.hooks.taskSettled.at("x")` with a
 * character.
 */
export type HookSlotKeys<P extends Readonly<Record<string, HookPoint>>> = { readonly [K in keyof P]: SlotKey } & {
  /**
   * The same points, filling only the hook block named `block`. Refused
   * as the flow is built unless exactly one hook block in it places the point
   * under that name.
   */
  at(block: string): { readonly [K in keyof P]: SlotKey };
};

/**
 * The key a fill of one point of a hooks slot goes under.
 *
 * The engine parses it with {@link parseHookSlotKey}; nobody spells one.
 */
function hookSlotKey(slotKey: string, point: string, at?: string): string {
  return at === undefined ? `${slotKey}.${point}` : `${slotKey}.at(${JSON.stringify(at)}).${point}`;
}

const HOOK_SLOT_KEY = /^([^.]+\.[^.]+)\.(?:at\(("(?:[^"\\]|\\.)*")\)\.)?([^.()"]+)$/;

/**
 * The slot, point and target a hooks-slot key names, or `undefined` for any
 * other key.
 *
 * @internal
 */
export function parseHookSlotKey(key: string): { readonly slot: string; readonly point: string; readonly at?: string } | undefined {
  const match = HOOK_SLOT_KEY.exec(key);
  if (match === null) return undefined;
  const [, slotKey, at, point] = match;
  return at === undefined ? { slot: slotKey!, point: point! } : { slot: slotKey!, point: point!, at: JSON.parse(at) as string };
}

/** The config a kit's factory takes: its schema's input, or nothing. */
type ConfigInput<C> = C extends z.ZodTypeAny ? z.input<C> : { readonly [key: string]: never };
/** The config a kit's own functions receive: its schema's output, or `{}`. */
type ConfigOutput<C> = C extends z.ZodTypeAny ? z.output<C> : Record<string, never>;

/** What an `install` returns: the flows the kit serves, and what it does once the app serves them. */
export interface KitInstallation {
  readonly flows: readonly FlowInstance<any, any>[];
  // FIX-3430.
  /**
   * Framework-facing, for something every request of the app must do: handed
   * each flow the app's kits install, this kit's own and every other's, once
   * all have installed, and returns the flow to serve: the one it was given,
   * or a copy under the same id with more on it. A flow the app lists in
   * `createFlowState`'s own `flows` is served as given.
   */
  readonly everyFlow?: (flow: FlowInstance<any, any>) => FlowInstance<any, any>;
  /**
   * Runs once per process, once the app serves: its router is built, or a
   * job-queue worker starts processing. Never in a process that only resolves
   * the runtime (`fsdev run`, chat). Not awaited by start-up: a rejection is
   * logged with the kit's name, and the next start runs it again.
   * Disposal first aborts `host.signal` ({@link KitStartedHost.signal}), so a
   * hook that started a process ends it, then gives outstanding start-up work
   * up to five seconds before closing stores. A host built without a `signal`
   * gives its kits no stop: their work is then only bounded by that drain.
   */
  readonly onStarted?: (host: KitStartedHost) => Promise<void> | void;
}

/** One user's cell in one organization, shared across flows: where a user-scoped collection with `flowIsolation: false` keeps its rows. */
export interface KitUserCell {
  readonly userId: string;
  readonly orgId: string;
  /** The storage cell. Opaque: pass it back, never parse it. */
  readonly cell: string;
}

/** What a kit's {@link KitInstallation.onStarted} reads the app's store through. */
export interface KitStartedHost {
  /**
   * Aborts as the app starts to stop (`dispose()`), before the five-second
   * drain of start-up work ({@link KitInstallation.onStarted}). A kit whose
   * work starts a process, or waits on one, ends it then, so it never outlives
   * the app. Optional; the engine always passes it.
   */
  readonly signal?: AbortSignal;
  /** Every user cell the app's store holds, each user in each organization they have state in. */
  userCells(): Promise<readonly KitUserCell[]>;
  /** One user cell's stored resources whose key starts with `keyPrefix`, by full storage key. */
  readUserResources(cell: string, keyPrefix: string): Promise<Readonly<Record<string, { readonly state: unknown }>>>;
}

/** What a kit's `install` is handed. */
export interface KitInstallInput<Config, Slots> {
  /** The kit's config, as its schema parsed it. */
  readonly config: Config;
  /** Each declared slot's merged entries. */
  readonly slots: { readonly [K in keyof Slots]: SlotValue<Slots[K]> };
}

/** The definition `defineKit` takes. */
export interface KitDefinition<
  Name extends string = string,
  ConfigSchema extends z.ZodTypeAny | undefined = z.ZodTypeAny | undefined,
  Slots extends Record<string, SlotDeclaration> = Record<string, SlotDeclaration>,
> {
  /** The kit's name: lowercase letters, digits and single hyphens, unique in an app. */
  readonly name: Name;
  /** The schema the factory checks its config against. Omitted: the kit takes none. */
  readonly config?: ConfigSchema;
  /** The kits this one installs after, and may fill the slots of (directly or through another). */
  readonly requires?: readonly AnyKitFactory[];
  /** The slots this kit declares, by name. Only a kit that requires it can fill them. */
  readonly slots?: Slots;
  /**
   * What this kit puts in the slots of the kits it requires, by slot key:
   * `{ [workforce.slots.workerFlows]: { coder: coderFlow(config) } }` for a
   * keyed slot (or entries carrying an `id`), an entry or an array of them for
   * a list slot.
   *
   * Runs after every kit that requires this one has contributed, so `slots`
   * holds this kit's own slots fully filled, the app's `fill` included.
   *
   * Filling a slot nothing declares is refused. `hasSlot` says whether an
   * installed kit declares one, by its key (`"workstation.pages"`), for a kit
   * that also runs beside a version of the other kit without it.
   */
  readonly contributes?: (input: {
    readonly config: ConfigOutput<ConfigSchema>;
    readonly slots: { readonly [K in keyof Slots]: SlotValue<Slots[K]> };
    readonly hasSlot: (slotKey: string) => boolean;
  }) => Readonly<Record<string, unknown>>;
  /** Builds the flows the kit serves, from its config and its slots. */
  readonly install: (
    input: KitInstallInput<ConfigOutput<ConfigSchema>, Slots>,
  ) => KitInstallation | Promise<KitInstallation>;
}

/** One installed kit, as `createFlowState({ kits })` takes it: a factory called with its config. */
export interface KitInstance {
  /** The kit's name. */
  readonly kitName: string;
  /** The definition the factory was made from. */
  readonly definition: KitDefinition<string, any, any>;
  /** The config, as the kit's schema parsed it. */
  readonly config: unknown;
  /** What this instance's contributions are withheld from: a whole slot, or one key of a keyed slot. */
  readonly withheld: readonly KitWithheld[];
  /**
   * The same kit with its contribution to `slot` dropped, or only the entry
   * under `key` when the slot is keyed (`harnesses().without(workforce.slots.workerFlows, "coder")`).
   */
  without(slot: SlotKey, key?: string): KitInstance;
}

/** One contribution an app dropped from a kit: a slot, or one key in it. */
export interface KitWithheld {
  readonly slot: string;
  /** Set when only this entry of a keyed slot is dropped. */
  readonly key?: string;
}

/** A kit's factory: call it with the kit's config to install it. */
export type KitFactory<
  Name extends string = string,
  ConfigSchema extends z.ZodTypeAny | undefined = z.ZodTypeAny | undefined,
  Slots extends Record<string, SlotDeclaration> = Record<string, SlotDeclaration>,
> = ((
  ...config: {} extends ConfigInput<ConfigSchema>
    ? [config?: ConfigInput<ConfigSchema>]
    : [config: ConfigInput<ConfigSchema>]
) => KitInstance) & {
  /** The kit's name. */
  readonly kitName: Name;
  /**
   * The schema the kit's config is checked against, read-only; `undefined` for a kit that takes
   * none. A reader of an app's settings parses `settings.json` with it, without installing the kit.
   */
  readonly configSchema: ConfigSchema;
  /** The key a contribution to each of this kit's slots goes under; a hooks slot's, one per point. */
  readonly slots: {
    readonly [K in keyof Slots]: Slots[K] extends HooksSlot<infer P> ? HookSlotKeys<P> : SlotKey<Slots[K]>;
  };
  /** The kits it `requires`, read-only, without installing it: a plugin's pack checks them against its `package.json`. */
  readonly requires: readonly AnyKitFactory[];
};

/** Any kit factory, for `requires`. */
export type AnyKitFactory = { readonly kitName: string; readonly slots: Readonly<Record<string, unknown>> };

/** A hooks slot's keys: each point's, and `.at(name)`, which names one hook block. */
function hookSlotKeysOf(slotKey: string, declaration: HooksSlot): HookSlotKeys<Readonly<Record<string, HookPoint>>> {
  const points = Object.keys(declaration.points);
  const keysFor = (at?: string) => Object.freeze(Object.fromEntries(points.map((point) => [point, hookSlotKey(slotKey, point, at)])));
  return Object.freeze({
    ...keysFor(),
    at: (block: string) => {
      if (typeof block !== "string" || block.length === 0) {
        throw new Error(`${slotKey}.at(): name the declaring block, as a non-empty string.`);
      }
      return keysFor(block);
    },
  }) as never;
}

/**
 * Define a kit. Returns its factory: the app calls it with the kit's config
 * and lists the result in `createFlowState({ kits })`, in any order.
 *
 * Throws when the name breaks the naming rule (it is half of every slot key,
 * joined with a `.`), and, from the factory, when the config fails the kit's
 * schema.
 */
export function defineKit<
  const Name extends string,
  ConfigSchema extends z.ZodTypeAny | undefined = undefined,
  Slots extends Record<string, SlotDeclaration> = {},
>(
  definition: KitDefinition<Name, ConfigSchema, Slots>,
): KitFactory<Name, ConfigSchema, Slots> {
  const problem = segmentNameProblem(definition.name);
  if (problem !== undefined) {
    throw new Error(
      `defineKit: kit name "${definition.name}" must be lowercase letters, digits and single hyphens, ` +
        `at most 64 characters and not a reserved name (${problem}): it is half of every slot key, joined with a ".".`,
    );
  }

  const keys = Object.fromEntries(
    Object.entries((definition.slots ?? {}) as Record<string, SlotDeclaration>).map(([name, declaration]) => {
      const key = `${definition.name}.${name}`;
      return [name, declaration.kind === "hooks" ? hookSlotKeysOf(key, declaration) : key];
    }),
  );

  const instance = (config: unknown, withheld: readonly KitWithheld[]): KitInstance => ({
    kitName: definition.name,
    definition: definition as KitDefinition<string, any, any>,
    config,
    withheld,
    without: (slotKey, key) => instance(config, [...withheld, key === undefined ? { slot: slotKey } : { slot: slotKey, key }]),
  });

  const factory = (given?: Record<string, unknown>): KitInstance => {
    const rest = given ?? {};
    let config: unknown = {};
    if (definition.config !== undefined) {
      const parsed = definition.config.safeParse(rest);
      if (!parsed.success) {
        const issues = parsed.error.issues
          .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "(config)"}: ${issue.message}`)
          .join("; ");
        throw new Error(`kit "${definition.name}": its config is invalid: ${issues}`);
      }
      config = parsed.data;
    } else if (Object.keys(rest).length > 0) {
      throw new Error(
        `kit "${definition.name}" takes no config, but was given ${Object.keys(rest).map((key) => `"${key}"`).join(", ")}.`,
      );
    }
    return instance(config, []);
  };

  return Object.assign(factory, {
    kitName: definition.name,
    configSchema: definition.config,
    slots: keys,
    requires: definition.requires ?? [],
  }) as never;
}
