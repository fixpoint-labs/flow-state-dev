/**
 * What each plugin adds, as its kit's own `contributes` gives it at start: to the left rail a
 * sidebar (`workstation.sidebars`) or a page (`workstation.pages`), and a connector
 * (`connectors.connectors`), each by key, title and icon. The
 * fills view lists a slot's fills without the kit that gave them, so the Plugins screen reads this
 * instead, through {@link pluginAddsFlow}'s view (`plugin-adds-ref.ts`). Recorded from the call the
 * start makes, never a second one. The flow answers each plugin's icon too, which its teammates wear
 * (`src/lib/looks.ts`).
 */
import { defineFlow, defineView, handler, type KitInstance } from "@flow-state-dev/core";
import { connectors } from "@flow-state-dev/tools/connectors";
import { z } from "zod";
import { workstation } from "../kit.mts";
import { PLUGIN_ADDS_FLOW } from "./plugin-adds-ref.ts";

/** One thing a plugin adds: to the rail, or a connector. */
export interface PluginAdd {
  readonly kind: "sidebar" | "page" | "connector";
  readonly key: string;
  readonly title: string;
  /** The rail icon it names, by name. */
  readonly icon?: string;
}

/** Each plugin's adds, by plugin name: filled as the start plans the kits, read by the context view after. */
export type PluginAdds = Record<string, PluginAdd[]>;

const SLOTS = { [`${workstation.kitName}.sidebars`]: "sidebar", [`${workstation.kitName}.pages`]: "page", [`${connectors.kitName}.connectors`]: "connector" } as const;

/** `kit`, plugin `name`'s, with what its `contributes` gives those slots written to `adds`. A kit that contributes nothing is returned as it is. */
export function recordingAdds(kit: KitInstance, name: string, adds: PluginAdds): KitInstance {
  const { contributes } = kit.definition;
  if (contributes === undefined) return kit;
  return {
    ...kit,
    definition: {
      ...kit.definition,
      contributes: (input: Parameters<typeof contributes>[0]) => {
        const given = contributes(input);
        adds[name] = Object.entries(given).flatMap(([slot, value]) => {
          const kind = SLOTS[slot as keyof typeof SLOTS];
          if (kind === undefined || typeof value !== "object" || value === null) return [];
          return Object.entries(value as Record<string, unknown>).map(([key, fill]) => {
            const { title, icon } = (fill ?? {}) as { title?: unknown; icon?: unknown };
            return { kind, key, title: typeof title === "string" ? title : key, ...(typeof icon === "string" ? { icon } : {}) };
          });
        });
        return given;
      },
    },
  };
}

const pluginAddsSchema = z.record(z.string(), z.array(z.object({ kind: z.enum(["sidebar", "page", "connector"]), key: z.string(), title: z.string(), icon: z.string().optional() })));

/** The view of `adds`, as the start recorded them: the same for every caller, and read from no resource. */
const pluginAddsViewOf = (adds: PluginAdds) =>
  defineView({
    scope: "user",
    block: handler({
      name: "plugin-adds",
      description: "What each plugin adds, by plugin name: its sidebars, pages and connectors, each by key, title and icon.",
      inputSchema: z.object({}),
      outputSchema: pluginAddsSchema,
      execute: () => adds,
    }),
  });

/** The view of `icons`, each plugin's icon as a `data:` address, by plugin name: read once at start, so a page needs no timer on it. */
const pluginIconsViewOf = (icons: Readonly<Record<string, string>>) =>
  defineView({
    scope: "user",
    block: handler({
      name: "plugin-icons",
      description: "Each plugin's icon, by plugin name, as a data: address. A plugin with none is absent.",
      inputSchema: z.object({}),
      outputSchema: z.record(z.string(), z.string()),
      execute: () => ({ ...icons }),
    }),
  });

/** The views, for the page's refs (a type import: the page holds no block). */
export type PluginAddsView = ReturnType<typeof pluginAddsViewOf>;
export type PluginIconsView = ReturnType<typeof pluginIconsViewOf>;

/** The flow that serves `adds` as its `adds` view and `icons` as its `icons` view. Register what it returns. */
export const pluginAddsFlow = (adds: PluginAdds, icons: Readonly<Record<string, string>>) =>
  defineFlow({ kind: PLUGIN_ADDS_FLOW, actions: {}, views: { adds: pluginAddsViewOf(adds), icons: pluginIconsViewOf(icons) } })({ id: PLUGIN_ADDS_FLOW });
