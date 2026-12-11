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
