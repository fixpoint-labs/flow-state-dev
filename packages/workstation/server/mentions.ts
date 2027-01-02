/**
 * What plugins offer to mention in a conversation: the `mentions` slot's fills, served to the page,
 * which draws them in its @ list and ⌘K. A fill names two views, and a view can read every resource
 * of its flow, so the start refuses a fill whose flow holds a resource that isn't `userVisible`.
 */
import { defineFlow, defineKit, defineView, handler, type KitInstance } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { planKits } from "@flow-state-dev/engine/internal";
import { z } from "zod";
import { workstation } from "../kit.mts";
import { MENTIONS_FLOW } from "./mentions-ref.ts";
import { mentionSchema } from "./slots.ts";

const SLOT = `${workstation.kitName}.mentions`;
const offeredSchema = z.record(z.string(), mentionSchema);
type Offered = z.infer<typeof offeredSchema>;

/** The view of the fills `offered`: the same for every caller, and read from no resource. */
const mentionsViewOf = (offered: Offered) =>
  defineView({
    scope: "user",
    block: handler({
      name: "offered",
      description: "What plugins offer to mention, by key: a title, the page that opens an item, and the views that find and read one.",
      inputSchema: z.object({}),
      outputSchema: offeredSchema,
      execute: () => offered,
    }),
  });
/** The view, for the page's ref (a type import: the page holds no block). */
export type MentionsView = ReturnType<typeof mentionsViewOf>;

/** `kit`, with each `mentions` key it gives noted in `givenBy` under its name. */
function noting(kit: KitInstance, givenBy: Map<string, string>): KitInstance {
  const { contributes } = kit.definition;
  if (contributes === undefined) return kit;
  return {
    ...kit,
    definition: {
      ...kit.definition,
      contributes: (input: Parameters<typeof contributes>[0]) => {
        const given = contributes(input);
        for (const key of Object.keys((given as Record<string, object | undefined>)[SLOT] ?? {})) givenBy.set(key, kit.kitName);
        return given;
      },
    },
  };
}

/**
 * The kit that serves the `mentions` fills of `kits` (with the app's own `fill`) and refuses one that
 * would offer internal records, naming the kit that gave it. Install it first: each kit's `everyFlow`
 * is handed what the ones before it added, and Workforce adds a resource of its own to every flow.
 */
export function offeredMentions(kits: readonly KitInstance[], fill: Readonly<Record<string, unknown>>): KitInstance {
  const givenBy = new Map<string, string>();
  const offered = (planKits(kits.map((kit) => noting(kit, givenBy)), fill).slots.get(SLOT) ?? {}) as Offered;
  const check = (flow: FlowInstance<any, any>) => {
    const internal = Object.entries(flow.resources ?? {}).flatMap(([name, resource]) => ((resource as { userVisible?: boolean }).userVisible === true ? [] : [`"${name}"`]));
    if (internal.length === 0) return flow;
    for (const [key, { find, read }] of Object.entries(offered)) {
      if (![find, read].some((view) => [flow.kind, flow.id].includes(view.split("/")[0]!))) continue;
      // `flow` in lower case: a start blames the owner of a `Flow "…"`, and the fault is the one that offers it.
      throw new Error(`kit "${givenBy.get(key) ?? "the app"}" offers "${key}" to mention through flow "${flow.id}", which holds ${internal.join(", ")}, not marked userVisible. Mark what users may see with userVisible: true, and keep the rest out of that flow.`);
    }
    return flow;
  };
  return defineKit({
    name: MENTIONS_FLOW,
    install: () => ({ flows: [defineFlow({ kind: MENTIONS_FLOW, actions: {}, views: { offered: mentionsViewOf(offered) } })({ id: MENTIONS_FLOW })], everyFlow: check }),
  })();
}
