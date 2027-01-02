/**
 * The slots an app's kits declare, as a reader that plans a plugin reads them: each slot's key, the
 * kit that declares it, how it is filled (keyed, list or hooks; the files that fill it; whether it
 * must be), whether the page draws its fills, the shape a fill takes, and what fills it now. Read
 * off the same merge `createFlowState({ kits, fill })` makes, so a plugin's own slots are listed
 * beside the app's.
 */
import type { HookSlotFill, KitInstance, SlotDeclaration } from "@flow-state-dev/core";
import { inlinedJsonSchema } from "@flow-state-dev/core/internal";
import { planKits } from "@flow-state-dev/engine/internal";
import { isUiSlotValue } from "../ui/slot-value";

/** One slot, as {@link listSlots} lists it. */
export interface ListedSlot {
  /** The key a fill goes under: `<kit>.<slot>`. */
  readonly slot: string;
  /** The kit that declares it. */
  readonly kit: string;
  readonly kind: SlotDeclaration["kind"];
  /** Whether the page draws its fills: a `uiSlotValue` slot, whose fill names a module to bundle. */
  readonly ui: boolean;
  /** Whether the app refuses to start unless something fills it. */
  readonly required: boolean;
  /** The glob, under each scope's folder and each enabled plugin, of the files that fill it; `null` for none. */
  readonly files: string | null;
  /** A hooks slot's points, each the key a fill goes under (`<kit>.<slot>.<point>`); `null` for another slot. */
  readonly points: readonly string[] | null;
  /** The shape one fill takes, as JSON Schema; `null` for a hooks slot, whose fill is a block. */
  readonly schema: Record<string, unknown> | null;
  /**
   * Whether `schema` says all a fill must be. `false` when part of it is code JSON Schema can't
   * describe (a function, a block, a flow, a `z.custom` check): that part reads as any value, and
   * only the declaring kit's source says what it takes.
   */
  readonly complete: boolean;
  /** What fills it in code now: a keyed slot's keys, a list slot's entry count, a hooks slot's fill count per point. */
  readonly filled: { readonly keys: readonly string[] } | { readonly entries: number } | { readonly points: Readonly<Record<string, number>> };
}

/**
 * Every slot `kits` declare, in install order, with what fills it once `fill` (the app's own) is
 * merged. Files that fill a slot are read when the app installs, so `filled` counts code alone.
 *
 * @throws What `createFlowState` would refuse at construction, such as two fills under one key.
 */
export function listSlots(kits: readonly KitInstance[], fill?: Readonly<Record<string, unknown>>): ListedSlot[] {
  const plan = planKits(kits, fill);
  const listed: ListedSlot[] = [];
  for (const kit of plan.order) {
    for (const [name, declaration] of Object.entries((kit.definition.slots ?? {}) as Record<string, SlotDeclaration>)) {
      const slot = `${kit.kitName}.${name}`;
      const merged = plan.slots.get(slot);
      const hooks = declaration.kind === "hooks";
      const schema = hooks ? null : inlinedJsonSchema(declaration.schema);
      listed.push({
        slot,
        kit: kit.kitName,
        kind: declaration.kind,
        ui: !hooks && isUiSlotValue(declaration.schema),
        required: !hooks && declaration.required === true,
        files: declaration.files?.pattern ?? null,
        points: hooks ? Object.keys(declaration.points).map((point) => `${slot}.${point}`) : null,
        schema,
        complete: schema !== null && described(schema),
        filled: filledBy(slot, declaration, merged),
      });
    }
  }
  return listed;
}

/**
 * What fills `slot` (`<kit>.<slot>`) in code, each kit's and the app's own `fill` merged, or
 * `undefined` when no kit declares it: for an app that serves a slot's values itself.
 *
 * @throws What `createFlowState` would refuse at construction, such as two fills under one key.
 */
export function slotFills(kits: readonly KitInstance[], slot: string, fill?: Readonly<Record<string, unknown>>): unknown {
  return planKits(kits, fill).slots.get(slot);
}

/** What fills a slot, from its merged value. */
function filledBy(slot: string, declaration: SlotDeclaration, merged: unknown): ListedSlot["filled"] {
  if (declaration.kind === "keyed") return { keys: Object.keys((merged ?? {}) as Record<string, unknown>) };
  if (declaration.kind === "list") return { entries: ((merged ?? []) as readonly unknown[]).length };
  const fills = (merged ?? []) as readonly HookSlotFill[];
  return { points: Object.fromEntries(Object.entries(declaration.points).map(([key, point]) => [`${slot}.${key}`, fills.filter((each) => each.hook === point).length])) };
}

/** The keywords that constrain a JSON Schema node: one with none of them takes any value. */
const CONSTRAINING = ["type", "enum", "const", "anyOf", "oneOf", "allOf", "not", "$ref"];

/** Whether every node of `node` constrains what it takes: no part of it is code JSON Schema left as "any value". */
function described(node: unknown): boolean {
  if (typeof node !== "object" || node === null) return true;
  const json = node as Record<string, unknown>;
  if (!CONSTRAINING.some((keyword) => keyword in json)) return false;
  const children = [
    ...Object.values((json.properties ?? {}) as Record<string, unknown>),
    ...(Array.isArray(json.items) ? json.items : json.items === undefined ? [] : [json.items]),
    ...(typeof json.additionalProperties === "object" ? [json.additionalProperties] : []),
    ...(["anyOf", "oneOf", "allOf"] as const).flatMap((keyword) => (Array.isArray(json[keyword]) ? (json[keyword] as unknown[]) : [])),
  ];
  return children.every(described);
}
