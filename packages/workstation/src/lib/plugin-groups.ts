/** Plugins grouped by category, for the lists that draw them. */
import { PLUGIN_CATEGORIES } from "@flow-state-dev/app/react";

/** `plugins` under their categories, in the categories' own order, the ones that name none last. A category with none is left out. */
export function groupsOf<T extends { readonly category?: string }>(plugins: readonly T[]) {
  return [...Object.entries(PLUGIN_CATEGORIES), ["other", "Other"] as const].flatMap(([category, title]) => {
    const found = plugins.filter((listed) => (listed.category ?? "other") === category);
    return found.length === 0 ? [] : [{ category, title, rows: found }];
  });
}
