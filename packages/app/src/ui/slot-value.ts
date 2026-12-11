/**
 * The value of a UI slot, and the one UI slot the kit declares itself: item
 * renderers. A UI slot is an ordinary keyed kit slot whose entries are
 * {@link uiSlotValue}s (`slot.keyed(uiSlotValue)`): no new slot kind, and the
 * kit has no client runtime. The host builds each fill and a view lists it.
 */
import { defineKit, slot } from "@flow-state-dev/core";
import { z } from "zod";
import { ITEM_RENDERERS_KIT } from "./contract";

/**
 * One fill of a UI slot: `entry`, the module that default-exports its
 * component (absolute, a `file:` URL, or relative to the app's root), and an
 * optional `title` for the app to label it with.
 */
export const uiSlotValue = z
  .object({
    entry: z.string().min(1),
    title: z.string().min(1).optional(),
  })
  .strict();

/** One fill of a UI slot, as a kit contributes it. */
export type UiSlotValue = z.infer<typeof uiSlotValue>;

/** A field a UI slot's value can add: what the view lists as it is. */
type UiSlotField = z.ZodType<string | number | boolean | undefined>;

/** The value schemas {@link uiSlotValueWith} made: each one declares a UI slot too. */
const extended = new WeakSet<z.ZodTypeAny>();

/**
 * A UI slot's value with fields of the app's own beside `entry`, such as a
 * tab's `order`, or `title` made required: `slot.keyed(uiSlotValueWith({ order:
 * z.number().optional() }))` is a UI slot like `slot.keyed(uiSlotValue)`. The
 * view lists each fill's fields with it (`fields`), so the page lays its fills
 * out by them. A field is a string, a number or a boolean.
 *
 * @throws When `shape` redefines `entry`, or a field isn't a string, number or boolean.
 */
export function uiSlotValueWith<Shape extends Record<string, UiSlotField>>(shape: Shape) {
  if ("entry" in shape) throw new Error("uiSlotValueWith: `entry` is the fill's module and can't be redefined.");
  const unlisted = Object.entries(shape).filter(([, field]) => !isScalar(field)).map(([name]) => name);
  if (unlisted.length > 0) throw new Error(`uiSlotValueWith: ${unlisted.join(", ")} must be a string, a number or a boolean: the view lists a fill's fields as they are.`);
  const schema = uiSlotValue.extend(shape).strict();
  extended.add(schema);
  return schema;
}

/** Whether `schema` is a UI slot's value: {@link uiSlotValue}, or one {@link uiSlotValueWith} made. */
export function isUiSlotValue(schema: unknown): boolean {
  return schema === uiSlotValue || (typeof schema === "object" && schema !== null && extended.has(schema as z.ZodTypeAny));
}

/** A string, number or boolean field, optional or defaulted or not. */
function isScalar(field: z.ZodTypeAny): boolean {
  const inner = field instanceof z.ZodOptional || field instanceof z.ZodDefault ? (field._def.innerType as z.ZodTypeAny) : field;
  return inner instanceof z.ZodString || inner instanceof z.ZodNumber || inner instanceof z.ZodBoolean || inner instanceof z.ZodLiteral || inner instanceof z.ZodEnum;
}

/**
 * The kit that takes renderer fills: install it, and a kit that requires it
 * fills `itemRenderers.slots.renderers` keyed by registry path (`message`,
 * `data:<dataType>`, `container:<component>`, `component:<name>`). The page's
 * `UiRenderers` turns the slot into the `RendererRegistry` `FlowProvider` takes.
 */
export const itemRenderers = defineKit({
  name: ITEM_RENDERERS_KIT,
  // `renderers` is ITEM_RENDERERS_SLOT, spelled here so the factory types its key.
  slots: { renderers: slot.keyed(uiSlotValue) },
  install: () => ({ flows: [] }),
});
