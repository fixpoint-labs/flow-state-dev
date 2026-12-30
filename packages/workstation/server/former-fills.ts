/**
 * A plugin written before Workstation had its name requires the `teammates` kit and fills
 * `teammates.<slot>`. Its fills go to the same slots under the `workstation` kit, so it installs
 * unchanged, and still says who gave each fill.
 */
import type { KitInstance } from "@flow-state-dev/core";
import { workstation } from "../kit.mts";
import { FORMER } from "./kit.ts";

const OLD = `${FORMER.name}.`;
const NEW = `${workstation.kitName}.`;

/** `kit`, with what it requires of and fills in the kit under its old name read as the new one's. A kit that names only the new one is returned as it is. */
export function fillsUnderNewName(kit: KitInstance): KitInstance {
  const { requires = [], contributes } = kit.definition;
  if (!requires.some((needed) => needed.kitName === FORMER.name)) return kit;
  return {
    ...kit,
    definition: {
      ...kit.definition,
      requires: requires.map((needed) => (needed.kitName === FORMER.name ? workstation : needed)),
      ...(contributes === undefined
        ? {}
        : {
            contributes: (input: Parameters<typeof contributes>[0]) => {
              const renamed = (key: string) => (key.startsWith(OLD) ? `${NEW}${key.slice(OLD.length)}` : key);
              const given = contributes({ ...input, hasSlot: (key) => input.hasSlot(renamed(key)) });
              return Object.fromEntries(Object.entries(given).map(([key, value]) => [renamed(key), value]));
            },
          }),
    },
  };
}
