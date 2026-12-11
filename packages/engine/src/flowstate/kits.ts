/**
 * How `createFlowState({ kits })` installs kits.
 *
 * Two halves, split by when they can run:
 *
 * - {@link planKits}, at construction and synchronous: order the kits by
 *   `requires` (any listed order), resolve each kit's folder, and merge every
 *   slot from what the kits that require its owner contribute, then from the
 *   app's own `fill`. Contributions run dependents first, so a kit's
 *   `contributes` reads its own slots already filled. Everything wrong here throws one
 *   `FlowStateConfigError` naming each problem, as a duplicate flow id does.
 * - {@link installKits}, at start-up: fill every slot that names `files` from
 *   the host's folders through the shared walk (`../folder/fill`), merge those
 *   fills in again, check every `required` slot, read every kit's folder
 *   through the claim pass, and refuse the app if anything failed (every
 *   problem named, all at once). Then run each install in order, find each
 *   hook fill none of its kit's flows runs, print the install report, and
 *   refuse the app for every such fill given in code or required by its
 *   plugin, all at once.
 *
 * Every contribution is merged before any install runs, so a kit's install
 * receives its own slots fully filled by the kits that require it, as its
 * `contributes` did.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  FlowInstance,
  HooksSlot,
  HookSlotFill,
  KitInstallation,
  KitInstance,
  KitStartedHost,
  KitUserCell,
  SlotDeclaration,
} from "@flow-state-dev/core";
import { parseHookSlotKey, REQUEST_FINISHED, REQUEST_STARTED } from "@flow-state-dev/core/internal";
import { resolveSharedUserCellKey } from "../stores/scope-keys";
import type { StoreRegistry } from "../stores/types";
import { FlowStateConfigError } from "../errors/flow-error";
import { openKitFolder } from "../folder/claim";
import { deadHookLine, fillFromFiles, formatInstallReport, type FileFill, type FileSlot, type FolderSources, type InstallReport } from "../folder/fill";

/** What construction settled about the kits, for start-up to install. */
export interface KitPlan {
  /** The kits in install order: each after every kit it requires, ties in listed order. */
  readonly order: readonly KitInstance[];
  /** Each declared slot's merged entries, by slot key. */
  readonly slots: ReadonlyMap<string, unknown>;
  /** Each folder-owning kit's folder, by kit name, spelled as given (absolute or against the working directory). */
  readonly folders: ReadonlyMap<string, string>;
  /** The app's own `fill`, kept to merge again once files have filled the slots. */
  readonly appFill: Readonly<Record<string, unknown>> | undefined;
}

/** A slot's fills read from files, ready to merge: who gave each, what, and for a hook fill the file's origin and whether its plugin requires it. */
type FileContributions = Map<string, ({ readonly from: string; readonly value: unknown } & Partial<Pick<FileFill, "origin" | "required">>)[]>;

/** A hook fill from a file that never runs. */
type DeadHookFill = InstallReport["deadHookFills"][number];

/** What `check` returns for an entry its slot's schema refused. */
const NOT_PARSED = Symbol("not parsed");

/** The app's root as a directory path, spelled as given: a path, or a URL such as `import.meta.url`. */
export function rootPath(root: string | URL | undefined): string {
  if (root === undefined) return process.cwd();
  if (root instanceof URL || root.startsWith("file:")) return fileURLToPath(new URL(".", root));
  // As written: a `..` in it reaches the root check unnormalized.
  return root;
}

/** Names as a message lists them: `"a", "b"`. */
const quoted = (names: Iterable<string>): string => [...names].map((name) => `"${name}"`).join(", ");

function refuse(problems: readonly string[]): never {
  throw new FlowStateConfigError(
    problems.length === 1
      ? `createFlowState: ${problems[0]}`
      : `createFlowState: the kits can't be installed:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`,
  );
}

/** Order kits so each installs after the kits it requires; ties keep the app's order. */
function orderKits(kits: readonly KitInstance[]): KitInstance[] {
  const problems: string[] = [];
  const names = new Set<string>();
  for (const kit of kits) {
    if (names.has(kit.kitName)) problems.push(`kit "${kit.kitName}" is listed twice; a kit installs once per app.`);
    names.add(kit.kitName);
  }
  for (const kit of kits) {
    for (const needed of kit.definition.requires ?? []) {
      if (!names.has(needed.kitName)) {
        problems.push(`kit "${kit.kitName}" requires kit "${needed.kitName}", which is not installed.`);
      }
    }
  }
  if (problems.length > 0) refuse(problems);

  const ordered: KitInstance[] = [];
  const placed = new Set<string>();
  const pending = [...kits];
  while (pending.length > 0) {
    const next = pending.findIndex((kit) => (kit.definition.requires ?? []).every((needed) => placed.has(needed.kitName)));
    if (next < 0) {
      refuse([`kits require each other: ${pending.map((kit) => `"${kit.kitName}"`).join(", ")}.`]);
    }
    const [kit] = pending.splice(next, 1);
    ordered.push(kit!);
    placed.add(kit!.kitName);
  }
  return ordered;
}

/** Every kit `kit` requires, directly or through another. */
function requiredBy(kit: KitInstance, byName: ReadonlyMap<string, KitInstance>): Set<string> {
  const reached = new Set<string>();
  const visit = (current: KitInstance) => {
    for (const needed of current.definition.requires ?? []) {
      if (reached.has(needed.kitName)) continue;
      reached.add(needed.kitName);
      const next = byName.get(needed.kitName);
      if (next !== undefined) visit(next);
    }
  };
  visit(kit);
  return reached;
}

/**
 * Merge every slot from what the kits that require its owner contribute, the
 * files that fill it, and the app's own `fill`, dependents first, so a kit's
 * `contributes` reads its own slots already filled. Runs at construction with
 * no files, and again at start-up once the walk has read them.
 */
function settleSlots(
  order: readonly KitInstance[],
  appFill: Readonly<Record<string, unknown>> | undefined,
  fileFills: FileContributions,
): { slots: Map<string, unknown>; problems: string[] } {
  const byName = new Map(order.map((kit) => [kit.kitName, kit]));
  const problems: string[] = [];

  const declared = new Map<string, { owner: string; slot: SlotDeclaration }>();
  for (const kit of order) {
    for (const [name, declaration] of Object.entries((kit.definition.slots ?? {}) as Record<string, SlotDeclaration>)) {
      declared.set(`${kit.kitName}.${name}`, { owner: kit.kitName, slot: declaration });
    }
  }

  /** One contribution waiting for its slot's owner: who gave it, where they install, what they gave. */
  interface Pending {
    from: string;
    rank: number;
    value: unknown;
    /** Keys of a keyed slot the app dropped from this contribution. */
    dropped: ReadonlySet<string>;
    /** On a hooks slot: the point filled, and the declaring block `.at()` named. */
    point?: string;
    at?: string;
    /** On a hooks slot, for a fill from a file: where the walk found it, and whether its plugin requires it. */
    origin?: FileFill["origin"];
    required?: boolean;
  }
  const pending = new Map<string, Pending[]>();

  /** Record a contribution, refusing one to an undeclared slot or from a kit that doesn't require its owner. */
  const record = (given: string, contribution: Pending, requires: Set<string> | null) => {
    let key = given;
    let target = declared.get(key);
    // A hooks slot is filled one point at a time: `<kit>.<slot>.<point>`, or `.at(name)` before the point.
    const hookKey = target === undefined ? parseHookSlotKey(given) : undefined;
    if (hookKey !== undefined && declared.get(hookKey.slot)?.slot.kind === "hooks") {
      key = hookKey.slot;
      target = declared.get(key)!;
      const points = (target.slot as HooksSlot).points;
      if (!Object.hasOwn(points, hookKey.point)) {
        problems.push(`${contribution.from} fills "${hookKey.point}" on hooks slot "${key}", which takes ${quoted(Object.keys(points))}.`);
        return;
      }
      contribution = { ...contribution, point: hookKey.point, ...(hookKey.at !== undefined ? { at: hookKey.at } : {}) };
    } else if (target?.slot.kind === "hooks") {
      problems.push(`${contribution.from} fills hooks slot "${key}" whole; fill one of its points (\`${key}.<point>\`).`);
      return;
    }
    if (target === undefined) {
      problems.push(`${contribution.from} fills slot "${key}", which no installed kit declares.`);
      return;
    }
    if (requires !== null && !requires.has(target.owner)) {
      problems.push(`${contribution.from} fills slot "${key}", but does not require kit "${target.owner}", which declares it.`);
      return;
    }
    const list = pending.get(key) ?? [];
    list.push(contribution);
    pending.set(key, list);
  };

  /** Merge every contribution to one slot, in install order, the app's last. */
  const merge = (key: string): unknown => {
    const { slot } = declared.get(key)!;
    const given = [...(pending.get(key) ?? [])].sort((a, b) => a.rank - b.rank);
    /** The entry as the slot's schema parsed it (defaults, coercions), or `NOT_PARSED`. */
    const check = (entry: unknown, from: string, label: string): unknown => {
      const parsed = slot.schema.safeParse(entry);
      if (parsed.success) return parsed.data;
      problems.push(`slot "${key}": ${from} gave ${label} its schema refuses: ${parsed.error.issues.map((issue) => issue.message).join("; ")}.`);
      return NOT_PARSED;
    };
    if (slot.kind === "hooks") {
      const fills: HookSlotFill[] = [];
      for (const { from, value, point, at, origin, required } of given) {
        for (const entry of Array.isArray(value) ? value : [value]) {
          const parsed = check(entry, from, `a fill of "${point}"`);
          if (parsed === NOT_PARSED) continue;
          const block = parsed as HookSlotFill["block"];
          // A fill in code must run; a file's, when its plugin requires it.
          fills.push({ hook: slot.points[point!]!, ...(at !== undefined ? { at } : {}), block, ...(origin !== undefined ? { origin } : {}), from, required: required ?? true });
        }
      }
      return fills;
    }
    if (slot.kind === "list") {
      const list: unknown[] = [];
      for (const { from, value } of given) {
        for (const entry of Array.isArray(value) ? value : [value]) {
          const parsed = check(entry, from, "an entry");
          if (parsed !== NOT_PARSED) list.push(parsed);
        }
      }
      return list;
    }
    // No prototype: an entry keyed `__proto__` must be an own key, not a
    // call to the inherited setter that drops it from `Object.keys`.
    const into: Record<string, unknown> = Object.create(null);
    const keyedBy = new Map<string, string>();
    for (const { from, value, dropped } of given) {
      // A record gives its keys; a list of entries is keyed by each entry's `id`.
      let entries: [string, unknown][];
      if (Array.isArray(value)) {
        const unkeyed = value.filter((entry) => typeof (entry as { id?: unknown } | null)?.id !== "string");
        if (unkeyed.length > 0) {
          problems.push(`slot "${key}" is keyed, but ${from} gave it an entry with no string \`id\` to key it by.`);
          continue;
        }
        entries = value.map((entry) => [(entry as { id: string }).id, entry]);
      } else if (typeof value === "object" && value !== null) {
        entries = Object.entries(value);
      } else {
        problems.push(`slot "${key}" is keyed, but ${from} gave it something other than a record or a list of entries.`);
        continue;
      }
      for (const [entryKey, entry] of entries) {
        if (dropped.has(entryKey)) continue;
        const earlier = keyedBy.get(entryKey);
        if (earlier !== undefined) {
          problems.push(`slot "${key}": the key "${entryKey}" is filled by ${earlier} and by ${from}.`);
          continue;
        }
        const parsed = check(entry, from, `the entry "${entryKey}"`);
        if (parsed === NOT_PARSED) continue;
        keyedBy.set(entryKey, from);
        into[entryKey] = parsed;
      }
    }
    return into;
  };

  for (const [key, value] of Object.entries(appFill ?? {})) {
    record(key, { from: "the app", rank: Number.POSITIVE_INFINITY, value, dropped: new Set() }, null);
  }
  // Files fill after every kit and before the app, as one more contributor.
  for (const [key, given] of fileFills) {
    for (const { from, value, origin, required } of given) {
      record(key, { from, rank: order.length, value, dropped: new Set(), ...(origin !== undefined ? { origin, required } : {}) }, null);
    }
  }

  // Dependents first: a kit's slots are filled only by kits that require it,
  // which install after it, so walking the install order backwards finishes
  // each kit's slots before its own `contributes` reads them.
  const slots = new Map<string, unknown>();
  for (let rank = order.length - 1; rank >= 0; rank--) {
    const kit = order[rank]!;
    const own: Record<string, unknown> = Object.create(null);
    for (const name of Object.keys(kit.definition.slots ?? {})) {
      const key = `${kit.kitName}.${name}`;
      const merged = merge(key);
      slots.set(key, merged);
      own[name] = merged;
    }
    if (kit.definition.contributes === undefined) continue;
    const requires = requiredBy(kit, byName);
    const given = kit.definition.contributes({ config: kit.config, slots: own as never });
    for (const [key, value] of Object.entries(given)) {
      const withheld = kit.withheld.filter((entry) => entry.slot === key);
      if (withheld.some((entry) => entry.key === undefined)) continue;
      const dropped = new Set(withheld.map((entry) => entry.key!));
      record(key, { from: `kit "${kit.kitName}"`, rank, value, dropped }, requires);
    }
  }

  return { slots, problems };
}

/**
 * Settle what can be settled before start-up. Throws `FlowStateConfigError`
 * naming every problem with the list or its slots.
 */
export function planKits(
  kits: readonly KitInstance[],
  appFill: Readonly<Record<string, unknown>> | undefined,
  root: string | URL | undefined,
): KitPlan {
  const order = orderKits(kits);
  const { slots, problems } = settleSlots(order, appFill, new Map());

  const base = rootPath(root);
  const folders = new Map<string, string>();
  const folderOwner = new Map<string, string>();
  for (const kit of order) {
    const directory = kit.definition.directory;
    if (directory === undefined) continue;
    // The kit's default reads against the app's root; a path the app typed
    // into config reads as any path a user gives does, against the working
    // directory.
    // `spelled` keeps the path as written for the root check, which refuses a
    // `..` stepping back through an earlier segment (a linked one would send
    // the kernel elsewhere); `absolute` is normalized only to compare folders.
    const spelled =
      kit.directory !== undefined
        ? kit.directory
        : path.isAbsolute(directory.path)
          ? directory.path
          : `${base}${path.sep}${directory.path}`;
    const absolute = path.resolve(spelled);
    const other = folderOwner.get(absolute);
    if (other !== undefined) {
      problems.push(`kits "${other}" and "${kit.kitName}" both read the folder "${absolute}"; each kit owns its own.`);
      continue;
    }
    folderOwner.set(absolute, kit.kitName);
    folders.set(kit.kitName, spelled);
  }

  if (problems.length > 0) refuse(problems);
  return { order, slots, folders, appFill };
}

/** The report when there is nothing to say: no folders were handed over, or every file filled a slot. */
const EMPTY_REPORT: InstallReport = { skipped: [], notTrusted: [], notEnabled: [], deadHookFills: [] };

/**
 * Keyed fills from files, ready to merge: two files in one scope giving one
 * key is a problem naming both, and across scopes the later scope's wins.
 * List fills pass through in the order the walk read them. A hooks slot's
 * file gives blocks by point, each under its point's key; a point the slot
 * doesn't take goes to `dead`.
 */
function fileContributions(
  plan: KitPlan,
  fills: ReadonlyMap<string, readonly FileFill[]>,
  problems: string[],
  dead: (fill: DeadHookFill, given: FileFill, problems: string[]) => void,
): FileContributions {
  const contributions: FileContributions = new Map();
  const kits = new Map(plan.order.map((kit) => [kit.kitName, kit]));
  for (const [key, given] of fills) {
    const [kitName, name] = key.split(".") as [string, string];
    const declaration = (kits.get(kitName)!.definition.slots as Record<string, SlotDeclaration>)[name]!;
    if (declaration.kind === "hooks") {
      const points = new Set(Object.keys(declaration.points));
      for (const fill of given) {
        const { from, value, origin, required } = fill;
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
          problems.push(`slot "${key}" is a hooks slot, but the reader of ${from} returned something other than blocks by point.`);
          continue;
        }
        for (const [point, blocks] of Object.entries(value)) {
          // Known before any install, so refused (if required) with the slots' problems.
          if (!points.has(point)) {
            dead({ slot: key, point, from, reason: `which takes ${quoted(points)}` }, fill, problems);
            continue;
          }
          const pointKey = `${key}.${point}`;
          const list = contributions.get(pointKey) ?? [];
          list.push({ from, value: blocks, origin, required });
          contributions.set(pointKey, list);
        }
      }
      continue;
    }
    if (declaration.kind !== "keyed") {
      contributions.set(key, given.map(({ from, value }) => ({ from, value })));
      continue;
    }
    const winners = new Map<string, { from: string; scopeIndex: number; entry: unknown }>();
    for (const { from, scopeIndex, value } of given) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        problems.push(`slot "${key}" is keyed, but the reader of ${from} returned something other than a record of entries.`);
        continue;
      }
      for (const [entryKey, entry] of Object.entries(value)) {
        const earlier = winners.get(entryKey);
        if (earlier !== undefined && earlier.scopeIndex === scopeIndex) {
          problems.push(`slot "${key}": the key "${entryKey}" is filled by ${earlier.from} and by ${from}; withhold one of them.`);
          continue;
        }
        winners.set(entryKey, { from, scopeIndex, entry });
      }
    }
    const byFile = new Map<string, Record<string, unknown>>();
    for (const [entryKey, { from, entry }] of winners) {
      const record = byFile.get(from) ?? Object.create(null);
      record[entryKey] = entry;
      byFile.set(from, record);
    }
    contributions.set(key, [...byFile].map(([from, value]) => ({ from, value })));
  }
  return contributions;
}

/**
 * Fill every slot that names `files` from `folders`, check every `required`
 * slot, read every kit's folder, then install every kit, in order. Rejects
 * with one `FlowStateConfigError` naming every problem, across every kit,
 * before any install runs. Once every install has run, rejects again,
 * naming each hook fill no flow of its kit runs that was given in code or
 * that its plugin requires: only the flows say what joined.
 * The install report prints either way.
 *
 * @param folders The host's scopes and its answers about them. Omitted: no
 *   slot is filled from files, and nothing is walked.
 */
export async function installKits(plan: KitPlan, folders?: FolderSources): Promise<InstalledKits> {
  const fillProblems: string[] = [];
  let slots: ReadonlyMap<string, unknown> = plan.slots;
  let report = EMPTY_REPORT;
  /** Each hook fill from a file that never runs, for the report. */
  const deadHookFills: DeadHookFill[] = [];
  /** A hook fill that never runs: a file's is a report line; a required one (every fill in code) is one of `problems`. */
  const dead = (fill: DeadHookFill, given: Pick<HookSlotFill, "origin" | "required">, problems: string[]): void => {
    if (given.origin !== undefined) deadHookFills.push(fill);
    if (given.required) problems.push(given.origin === undefined ? `${deadHookLine(fill)}.` : `${deadHookLine(fill)}, and its plugin requires that file.`);
  };
  if (folders !== undefined) {
    const fileSlots: FileSlot[] = plan.order.flatMap((kit) =>
      Object.entries((kit.definition.slots ?? {}) as Record<string, SlotDeclaration>).flatMap(([name, declaration]) =>
        declaration.files !== undefined ? [{ key: `${kit.kitName}.${name}`, files: declaration.files as FileSlot["files"] }] : [],
      ),
    );
    const walked = await fillFromFiles(fileSlots, folders);
    report = walked.report;
    fillProblems.push(...walked.problems);
    const settled = settleSlots(plan.order, plan.appFill, fileContributions(plan, walked.fills, fillProblems, dead));
    fillProblems.push(...settled.problems);
    slots = settled.slots;
  }
  for (const kit of plan.order) {
    for (const [name, declaration] of Object.entries((kit.definition.slots ?? {}) as Record<string, SlotDeclaration>)) {
      if (declaration.kind === "hooks" || declaration.required !== true) continue;
      const key = `${kit.kitName}.${name}`;
      const merged = slots.get(key);
      const filled = Array.isArray(merged) ? merged.length > 0 : Object.keys(merged ?? {}).length > 0;
      if (filled) continue;
      const files = declaration.files === undefined ? "" : `no file matches "${declaration.files.pattern}", and `;
      fillProblems.push(`slot "${key}" is required, and nothing fills it: ${files}no kit or the app fills it.`);
    }
  }

  const read = new Map<string, unknown>();
  const problems: string[] = [];
  for (const kit of plan.order) {
    const folder = plan.folders.get(kit.kitName);
    if (folder === undefined) continue;
    const what = `folder of kit "${kit.kitName}"`;
    try {
      const opened = await openKitFolder(folder, what);
      read.set(kit.kitName, await kit.definition.directory!.read(opened.folder, { config: kit.config }));
      for (const refused of await opened.unclaimed()) {
        problems.push(`kit "${kit.kitName}": ${refused.error.message} (${folder})`);
      }
    } catch (err) {
      problems.push(`kit "${kit.kitName}": ${(err as Error).message}`);
    }
  }

  const flows: FlowInstance<any, any>[] = [];
  const started: InstalledKits["started"][number][] = [];
  /** The required hook fills no flow of their kit joined, refused together after the last install (D1). */
  const unrun: string[] = [];
  try {
    if (problems.length > 0 || fillProblems.length > 0) {
      throw new FlowStateConfigError(
        (fillProblems.length > 0
          ? `createFlowState: the app can't start; the kits' slots can't be filled:\n`
          : `createFlowState: the app can't start; a kit's folder was refused:\n`) +
          [...fillProblems, ...problems].map((problem) => `  - ${problem}`).join("\n"),
      );
    }
    for (const kit of plan.order) {
      const own = Object.fromEntries(
        Object.keys(kit.definition.slots ?? {}).map((name) => [name, slots.get(`${kit.kitName}.${name}`)]),
      );
      const installed = await kit.definition.install({ config: kit.config, folder: read.get(kit.kitName), slots: own as never });
      flows.push(...installed.flows);
      if (installed.onStarted !== undefined) started.push({ kitName: kit.kitName, onStarted: installed.onStarted });
      // A hook fill runs only where one of this kit's flows joined it, as each flow's resolver says.
      const joined = new Set(installed.flows.flatMap((flow) => [...(flow.joinedKitFills ?? [])]));
      // For the refusal: the points its flows declare (a request point, in any of them).
      const declared = new Set(
        installed.flows.flatMap((flow) => [...(flow.hookFills?.values() ?? [])].flatMap((byDeclaration) => [...byDeclaration.keys()].map(({ hook }) => hook))),
      );
      if (installed.flows.length > 0) declared.add(REQUEST_STARTED.hook).add(REQUEST_FINISHED.hook);
      for (const [name, declaration] of Object.entries((kit.definition.slots ?? {}) as Record<string, SlotDeclaration>)) {
        if (declaration.kind !== "hooks") continue;
        const points = Object.entries(declaration.points);
        const live = quoted(points.filter(([, hook]) => declared.has(hook)).map(([point]) => point)) || "none";
        const reason = `which no flow kit "${kit.kitName}" installed declares; its flows declare ${live}`;
        for (const [point, hook] of points) {
          for (const fill of own[name] as readonly HookSlotFill[]) {
            if (fill.hook !== hook || joined.has(fill)) continue;
            const block = fill.origin === undefined ? { block: fill.block.name } : {};
            dead({ slot: `${kit.kitName}.${name}`, point, from: fill.from!, ...block, reason }, fill, unrun);
          }
        }
      }
    }
    // Reached only once every install ran, so it never hides an install's own error.
    if (unrun.length > 0) {
      throw new FlowStateConfigError(`createFlowState: the app can't start; hook fills no flow runs:\n${unrun.map((problem) => `  - ${problem}`).join("\n")}`);
    }
  } finally {
    // Printed with or without a terminal, and whether or not the app starts:
    // stderr, which `fsdev run` and CI keep, and stdout stays the data stream.
    report = { ...report, deadHookFills };
    const printed = formatInstallReport(report);
    // eslint-disable-next-line no-console
    if (printed !== undefined) console.error(printed);
  }
  return { flows, started, report };
}

/** What {@link installKits} hands back: the kits' flows, each kit's start-up hook in install order, and the install report. */
export interface InstalledKits {
  readonly flows: FlowInstance<any, any>[];
  readonly report: InstallReport;
  readonly started: ReadonlyArray<{ readonly kitName: string; readonly onStarted: NonNullable<KitInstallation["onStarted"]> }>;
}

/**
 * What a kit's `onStarted` reads the store through. A user cell is a user
 * record (its id is the cell key), paired with the organization it is kept
 * in: each user named by a record, in each organization, wherever the
 * derived cell key is a record's. Keys are compared, never parsed.
 */
export function kitStartedHost(stores: Pick<StoreRegistry, "user" | "org" | "resourceState">): KitStartedHost {
  return {
    async userCells() {
      const [users, orgs] = await Promise.all([stores.user.list(), stores.org.list()]);
      const recorded = new Set(users.map((user) => user.id));
      const cells: KitUserCell[] = [];
      for (const userId of new Set(users.map((user) => user.userId))) {
        for (const orgId of new Set(orgs.map((org) => org.orgId))) {
          let cell: string;
          try {
            cell = resolveSharedUserCellKey(userId, orgId, "kit-start");
          } catch {
            continue; // An organization id no cell can be derived from holds no user's state.
          }
          if (recorded.has(cell)) cells.push({ userId, orgId, cell });
        }
      }
      return cells;
    },
    readUserResources: (cell, keyPrefix) => stores.resourceState.getByPrefix("user", cell, keyPrefix),
  };
}
