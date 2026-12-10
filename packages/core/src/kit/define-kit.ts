/**
 * `defineKit`: the installable unit above a flow.
 *
 * A kit packages a feature so an app installs it with one config object:
 * `createFlowState({ kits: [workforce({ model }), harnesses({})] })`. It
 * declares what it needs (`config`, the kits it `requires`), the typed places
 * other kits fill (`slots`), what it fills in the kits it requires
 * (`contributes`), an optional folder it owns in the app (`directory`), and an
 * `install` that returns the flows it serves. It composes existing pieces:
 * resources, views and capabilities ride on the flows the install returns.
 *
 * This module only defines. Ordering kits by `requires`, merging slots, reading
 * folders and registering flows are the engine's (`createFlowState({ kits })`),
 * so nothing here imports Node: a kit's definition is safe to import anywhere,
 * and only its folder reader, which a kit's server entry supplies, touches the
 * file system.
 */
import { z } from "zod";
import type { FlowInstance } from "../types/flow";
import type { BlockDefinition } from "../types/block";
import type { HookDefinition } from "../hooks/define-hook";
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
}

/**
 * A slot that holds a list. Contributions append in install order (each
 * kit's `requires` first, ties in the app's listed order), the app's last.
 */
export interface ListSlot<T = unknown> {
  readonly kind: "list";
  /** Every entry contributed is checked against it. */
  readonly schema: z.ZodType<T, z.ZodTypeDef, unknown>;
}

/**
 * A slot of hook fills: blocks other kits and the app put on the points the
 * kit names, each point a list in install order, the app's last. A
 * contribution goes under one point's key (`workforce.slots.hooks.taskSettled`),
 * or under `.at("<block>")` to fill only the one declaring block with that
 * name (`workforce.slots.hooks.at("review").taskSettled`).
 */
export interface HooksSlot<P extends Readonly<Record<string, HookDefinition>> = Readonly<Record<string, HookDefinition>>> {
  readonly kind: "hooks";
  /** Every entry contributed is checked against it: a block. */
  readonly schema: z.ZodType<BlockDefinition<any, any>, z.ZodTypeDef, unknown>;
  /** The points the slot takes fills for, by the key a contribution names. */
  readonly points: P;
}

/** A slot a kit declares: keyed, list, or hooks. */
export type SlotDeclaration<T = unknown> = KeyedSlot<T> | ListSlot<T> | HooksSlot;

/** One fill a hooks slot merged: the point it fills, the declaring block it names (if any), and the block. */
export interface HookSlotFill {
  readonly hook: HookDefinition;
  /** Set when the contribution named one declaring block with `.at(name)`. */
  readonly at?: string;
  readonly block: BlockDefinition<any, any>;
}

/** What a kit's `install` receives for one slot: the merged entries. */
export type SlotValue<S> =
  S extends KeyedSlot<infer T>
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

/** The slot shapes, each with the schema its entries are checked against. */
export const slot = {
  /** A slot of entries by key; a key given twice is refused, naming both contributors. */
  keyed<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>): KeyedSlot<T> {
    return { kind: "keyed", schema };
  },
  /** A slot of entries in a list, appended in install order, the app's last. */
  list<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>): ListSlot<T> {
    return { kind: "list", schema };
  },
  /**
   * A slot of hook fills for `points`, keyed by the name a contribution uses.
   * Only points no capability consumer sits under belong here: the request
   * points and a kit's own.
   */
  hooks<const P extends Readonly<Record<string, HookDefinition>>>(points: P): HooksSlot<P> {
    return { kind: "hooks", schema: blockSchema, points };
  },
} as const;

/**
 * The keys a hooks slot is filled under: one per point, and `.at(name)` for
 * the same points narrowed to the one declaring block named `name`.
 *
 * `.at()` sits before the point name because a key is a string, and a
 * string's own `.at()` would answer `slots.hooks.taskSettled.at("x")` with a
 * character.
 */
export type HookSlotKeys<P extends Readonly<Record<string, HookDefinition>>> = { readonly [K in keyof P]: SlotKey } & {
  /**
   * The same points, filling only the declaring block named `block`. Refused
   * as the flow is built unless exactly one block in it declares the point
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

/**
 * The folder a kit owns, as its reader sees it.
 *
 * Every entry in it is used or refused: the reader claims what it consumed,
 * and anything left unclaimed (except the names that never mean anything,
 * such as `.DS_Store`) stops the app starting, each named. The engine builds
 * this; a kit's reader only reads `path` and calls `claim`.
 */
export interface KitFolder {
  /** The folder's absolute path. */
  readonly path: string;
  /**
   * Mark a file or directory as used, by its slash-separated path relative to
   * the folder (`"teams"`, `"teams/eng/team.md"`). Claiming a directory claims
   * everything under it; `"."` claims the whole folder. A symlink is refused
   * wherever it is, claimed or not.
   */
  claim(relativePath: string): void;
}

/** The config a kit's factory takes: its schema's input, or nothing. */
type ConfigInput<C> = C extends z.ZodTypeAny ? z.input<C> : { readonly [key: string]: never };
/** The factory argument: the config, plus the app's `directory` for the kit's folder. */
type FactoryInput<C> = C extends z.ZodTypeAny ? z.input<C> & { readonly directory?: string } : { readonly directory?: string };
/** The config a kit's own functions receive: its schema's output, or `{}`. */
type ConfigOutput<C> = C extends z.ZodTypeAny ? z.output<C> : Record<string, never>;

/** What an `install` returns: the flows the kit serves, and what it does once the app serves them. */
export interface KitInstallation {
  readonly flows: readonly FlowInstance<any, any>[];
  /**
   * Runs once per process, once the app serves: its router is built, or a
   * job-queue worker starts processing. Never in a process that only resolves
   * the runtime (`fsdev run`, chat). Not awaited by start-up: a rejection is
   * logged with the kit's name, and the next start runs it again.
   * Disposal gives outstanding start-up work up to five seconds before closing stores.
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
  /** Every user cell the app's store holds, each user in each organization they have state in. */
  userCells(): Promise<readonly KitUserCell[]>;
  /** One user cell's stored resources whose key starts with `keyPrefix`, by full storage key. */
  readUserResources(cell: string, keyPrefix: string): Promise<Readonly<Record<string, { readonly state: unknown }>>>;
}

/** What a kit's `install` is handed. */
export interface KitInstallInput<Config, Folder, Slots> {
  /** The kit's config, as its schema parsed it. */
  readonly config: Config;
  /** What the kit's `directory.read` returned; `undefined` when it owns no folder. */
  readonly folder: Folder;
  /** Each declared slot's merged entries. */
  readonly slots: { readonly [K in keyof Slots]: SlotValue<Slots[K]> };
}

/** The definition `defineKit` takes. */
export interface KitDefinition<
  Name extends string = string,
  ConfigSchema extends z.ZodTypeAny | undefined = z.ZodTypeAny | undefined,
  Slots extends Record<string, SlotDeclaration> = Record<string, SlotDeclaration>,
  Folder = unknown,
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
   */
  readonly contributes?: (input: {
    readonly config: ConfigOutput<ConfigSchema>;
    readonly slots: { readonly [K in keyof Slots]: SlotValue<Slots[K]> };
  }) => Readonly<Record<string, unknown>>;
  /**
   * The folder this kit owns in the app. `path` is its default, read against
   * the app's root; an app overrides it with `directory` in the kit's config,
   * read against the working directory. `read` is the kit's reader, and runs
   * on the server at start-up.
   */
  readonly directory?: {
    readonly path: string;
    readonly read: (folder: KitFolder, input: { readonly config: ConfigOutput<ConfigSchema> }) => Folder | Promise<Folder>;
  };
  /** Builds the flows the kit serves, from its config, its folder and its slots. */
  readonly install: (
    input: KitInstallInput<ConfigOutput<ConfigSchema>, Folder, Slots>,
  ) => KitInstallation | Promise<KitInstallation>;
}

/** One installed kit, as `createFlowState({ kits })` takes it: a factory called with its config. */
export interface KitInstance {
  /** The kit's name. */
  readonly kitName: string;
  /** The definition the factory was made from. */
  readonly definition: KitDefinition<string, any, any, any>;
  /** The config, as the kit's schema parsed it. */
  readonly config: unknown;
  /** The folder path the app gave in config, read against the working directory; `undefined` for the kit's default. */
  readonly directory: string | undefined;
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

/**
 * A kit's factory: call it with the kit's config to install it. The config
 * may also carry `directory`, the app's path for the kit's folder, read
 * against the working directory; a kit that owns no folder refuses it.
 */
export type KitFactory<
  Name extends string = string,
  ConfigSchema extends z.ZodTypeAny | undefined = z.ZodTypeAny | undefined,
  Slots extends Record<string, SlotDeclaration> = Record<string, SlotDeclaration>,
> = ((
  ...config: {} extends ConfigInput<ConfigSchema>
    ? [config?: FactoryInput<ConfigSchema>]
    : [config: FactoryInput<ConfigSchema>]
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
};

/** Any kit factory, for `requires`. */
export type AnyKitFactory = { readonly kitName: string; readonly slots: Readonly<Record<string, unknown>> };

/** A hooks slot's keys: each point's, and `.at(name)`, which names one declaring block. */
function hookSlotKeysOf(slotKey: string, declaration: HooksSlot): HookSlotKeys<Readonly<Record<string, HookDefinition>>> {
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
 * schema or names a `directory` for a kit that owns no folder.
 */
export function defineKit<
  const Name extends string,
  ConfigSchema extends z.ZodTypeAny | undefined = undefined,
  Slots extends Record<string, SlotDeclaration> = {},
  Folder = undefined,
>(
  definition: KitDefinition<Name, ConfigSchema, Slots, Folder>,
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

  const instance = (config: unknown, directory: string | undefined, withheld: readonly KitWithheld[]): KitInstance => ({
    kitName: definition.name,
    definition: definition as KitDefinition<string, any, any, any>,
    config,
    directory,
    withheld,
    without: (slotKey, key) => instance(config, directory, [...withheld, key === undefined ? { slot: slotKey } : { slot: slotKey, key }]),
  });

  const factory = (given?: Record<string, unknown>): KitInstance => {
    const { directory, ...rest } = given ?? {};
    if (directory !== undefined && definition.directory === undefined) {
      throw new Error(`kit "${definition.name}": \`directory\` is set, but this kit owns no folder.`);
    }
    if (directory !== undefined && typeof directory !== "string") {
      throw new Error(`kit "${definition.name}": \`directory\` must be a path.`);
    }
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
    return instance(config, directory, []);
  };

  return Object.assign(factory, {
    kitName: definition.name,
    configSchema: definition.config,
    slots: keys,
  }) as never;
}
