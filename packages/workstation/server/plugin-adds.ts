/**
 * What each plugin adds to the left rail, as its kit's own `contributes` gives it at start: a
 * sidebar (`workstation.sidebars`) or a page (`workstation.pages`), each by key, title and icon. The
 * fills view lists a slot's fills without the kit that gave them, so the Plugins screen reads this
 * instead. Recorded from the call the start makes, never a second one.
 */
import type { KitInstance } from "@flow-state-dev/core";
import { workstation } from "../kit.mts";

/** One thing a plugin adds to the rail. */
export interface PluginAdd {
  readonly kind: "sidebar" | "page";
  readonly key: string;
  readonly title: string;
  /** The rail icon it names, by name. */
  readonly icon?: string;
}

/** Each plugin's adds, by plugin name: filled as the start plans the kits, read by the context view after. */
export type PluginAdds = Record<string, PluginAdd[]>;

const SLOTS = { [`${workstation.kitName}.sidebars`]: "sidebar", [`${workstation.kitName}.pages`]: "page" } as const;

/** `kit`, plugin `name`'s, with what its `contributes` gives the rail's slots written to `adds`. A kit that contributes nothing is returned as it is. */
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
