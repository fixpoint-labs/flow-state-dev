/**
 * A slot of the `workstation` kit as Workstation draws its plugins' fills: in order, lowest `order`
 * first and the unordered ones last in install order, without the ones keyed as one of
 * Workstation's own (each reported once on the console). The left rail's plugin sidebars and the
 * right panel's plugin tabs read their slots through it.
 */
import { useEffect, useMemo } from "react";
import { useUiSlot, type UiSlotFill } from "@flow-state-dev/app/react";

/** The kit whose slots Workstation draws, as `kit.mts` declares it. */
export const WORKSTATION_KIT = "workstation";

/** A fill's place: its `order`, unordered ones after every ordered one. */
const orderOf = (fill: UiSlotFill) => (typeof fill.fields?.order === "number" ? fill.fields.order : Number.POSITIVE_INFINITY);

/** The fills, in order: lowest first, a tie (and the unordered) in install order. */
export function inOrder(fills: readonly UiSlotFill[]): UiSlotFill[] {
  return fills.map((fill, at) => ({ fill, at })).sort((a, b) => orderOf(a.fill) - orderOf(b.fill) || a.at - b.at).map(({ fill }) => fill);
}

/**
 * `slot`'s fills, in order, but those keyed as one of `reserved`, Workstation's own keys: each of
 * those is reported once as `a plugin's <noun> is keyed "<key>", <whose>`. `settled` is whether
 * the fills view has answered yet.
 */
export function usePluginFills(slot: string, reserved: readonly string[], noun: string, whose: string): { settled: boolean; fills: UiSlotFill[] } {
  const listed = useUiSlot(WORKSTATION_KIT, slot);
  const clashes = listed.fills.filter((fill) => reserved.includes(fill.key)).map((fill) => fill.key).join(" ");
  useEffect(() => {
    for (const key of clashes.split(" ").filter(Boolean)) console.warn(`workstation: a plugin's ${noun} is keyed "${key}", ${whose}, so it isn't drawn.`);
  }, [clashes, noun, whose]);
  const fills = useMemo(() => inOrder(listed.fills.filter((fill) => !reserved.includes(fill.key))), [listed.fills, reserved]);
  return { settled: listed.settled, fills };
}
