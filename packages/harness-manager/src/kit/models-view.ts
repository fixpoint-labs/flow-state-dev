// FIX-3520.
/**
 * The models each harness offers, as a user-scope view on the kit's own flow, so a
 * settings screen can offer them: `useView(harnessModelsViewRef())`. Every read asks
 * each harness's own list again (a process each), so read it when a screen that
 * shows it opens, and don't poll it. Reads at once share one answer.
 */
import { defineView, handler, type ViewDefinition } from "@flow-state-dev/core";
import { harnessModelLabel, type Harness } from "@flow-state-dev/core/harness";
import type { BlockDefinition } from "@flow-state-dev/core/types";
import { z } from "zod";
import { singleFlight } from "../single-flight";
import { readModels } from "./model-check";

const inputSchema = z.object({});

const harnessModelsSchema = z.object({
  /** The harness's id (`codex`). */
  harness: z.string(),
  /** What it runs when nobody chooses: its own default, never the app's. `null` when it can't tell. */
  ownDefault: z.string().nullable(),
  models: z.array(z.object({ id: z.string(), label: z.string() })),
  /** Why there is no list, for a person. `null` when there is one. */
  problem: z.string().nullable(),
});
/** One harness's models, as it lists them now. */
export type HarnessModels = z.infer<typeof harnessModelsSchema>;

const outputSchema = z.array(harnessModelsSchema);

/** The models view, as {@link harnessModelsView} builds it. */
export type HarnessModelsViewDefinition = ViewDefinition<BlockDefinition<typeof inputSchema, typeof outputSchema>, "user">;

/**
 * @param harnesses The app's harnesses as filled, so `ownDefault` is theirs.
 * @param stop The app's stop, which ends every list being read.
 */
export function harnessModelsView(harnesses: Readonly<Record<string, Harness>>, stop: AbortSignal): HarnessModelsViewDefinition {
  const once = singleFlight<HarnessModels>();
  const read = (harness: Harness) =>
    once(harness.id, async () => {
      const list = await readModels(harness, stop);
      const models = list.status === "models" ? list.models : [];
      const own = harness.defaultModel ?? models.find((model) => model.isDefault)?.id;
      return {
        harness: harness.id,
        ownDefault: own === undefined ? null : harnessModelLabel(own),
        models: models.map(({ id, label }) => ({ id, label })),
        problem: list.status === "models" ? null : list.reason,
      };
    });
  return defineView({
    scope: "user",
    key: (entry) => entry.harness,
    description: "The models each coding harness offers on this machine, and the one it runs when nobody chooses.",
    block: handler({
      name: "harness-models",
      inputSchema,
      outputSchema,
      execute: async () => Promise.all(Object.values(harnesses).map(read)),
    }),
  }) as HarnessModelsViewDefinition;
}
