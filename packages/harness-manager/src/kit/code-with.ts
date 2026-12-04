// FIX-2879; epic FIX-2876 ER-5.
/**
 * *Code with*: the coder a user picks for their conversation's coding work,
 * held on the conversation as the harness kit's `codeWith` session field
 * (workforce's `sessionFields` slot, `written: "turn"`). Each of the user's
 * turns may write it beside the message; `setSessionFields` writes it too. It
 * is never carried to another session: a session the conversation's work
 * opened reads the conversation's current pick.
 *
 * Its shape is a coding task's run settings: `harness`, `model?` and `plan?`.
 * `plan` is stored and inert: nothing reads it yet.
 *
 * Checked where it is written: a harness the app didn't fill, or a model its
 * harness doesn't list (its whole selection, a variant's params included), is
 * refused, and the whole request with it. A harness's own `defaultModel` is
 * taken unchecked, so a harness whose list failed still offers its default.
 *
 * Also here: each harness's model list, read once and kept, which the write's
 * check and the harnesses flow's `models` view share.
 */
import { defineView, handler, type ViewDefinition } from "@flow-state-dev/core";
import { deepEqual, withTimeout } from "@flow-state-dev/core/helpers";
import { harnessModelLabel, harnessModelSchema, type Harness, type HarnessModel, type HarnessModelList } from "@flow-state-dev/core/harness";
import type { BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import type { SessionField } from "@flow-state-dev/workforce";
import { conversationOf, serverFieldOf, TASK_FLOW_STATE_KEY } from "@flow-state-dev/workforce/internal";
import { TaskWriteRefusedError } from "@flow-state-dev/orchestration/tasks";
import { z } from "zod";
import { CODER_FLOW } from "../coder-flow-name";
import { singleFlight } from "../single-flight";
import { NETWORK_CALL_TIMEOUT_MS } from "../timeouts";
import { listsModel } from "./model-check";
import { quotedList } from "./quoted-list";

/** The session field's name. */
export const CODE_WITH_FIELD = "codeWith";

/** A *Code with* pick: the harness, by id, and optionally one of its models and the plan setting. */
export const codeWithSchema = z
  .object({
    harness: z.string().min(1),
    model: harnessModelSchema.optional(),
    plan: z.boolean().optional(),
  })
  .strict();

/** A *Code with* pick, as stored on the conversation. */
export type CodeWith = z.infer<typeof codeWithSchema>;

// FIX-2879 D3 step 2; BP-031.
/** The session field that holds a coding run's settings, on its own session and each session below it. */
export const CODING_RUN_FIELD = "codingRun";

/**
 * The `codingRun` session field: the settings (`harness`, `model?`, `plan?`)
 * a coding run runs with, a frozen pick, not a copy of `codeWith`. The coder
 * flow writes it on its own session when a run starts (`written: "server"`,
 * so no request can set it), and each task filed below the run carries it,
 * through tasks that code nothing, so a filing below the run reads it.
 */
export function codingRunField(): SessionField {
  return { written: "server", schema: codeWithSchema };
}

/**
 * The run settings of the coding run `ctx`'s session runs, or the task its
 * request works was filed below ({@link codingRunField}); `undefined` for none.
 */
export async function carriedRun(ctx: BlockContext): Promise<CodeWith | undefined> {
  const parsed = codeWithSchema.safeParse(await serverFieldOf(ctx, CODING_RUN_FIELD));
  return parsed.success ? parsed.data : undefined;
}

/**
 * The *Code with* pick a filing outside any coding run reads: the current
 * pick of the user's conversation the filing session's work traces to
 * (`conversationOf`), the session itself when it is that conversation. Never
 * a copy: nothing carries `codeWith` down. `undefined` for no pick, or a
 * stored value that no longer parses, and the filing takes the
 * server's default.
 *
 * Two kinds of session still take the default, as they did before a pick
 * existed: one below a coding run whose task holds none of its settings
 * (filed before tasks carried them, {@link carriedRun}; a session walked
 * through runs on the coder flow), and one born with no filing link (a
 * workstream lead's, a project coordinator's).
 *
 * @throws TaskWriteRefusedError `no_root` when a filing link no longer reaches
 *   its conversation: nothing is filed, and no default stands in.
 */
export async function conversationPick(ctx: BlockContext): Promise<CodeWith | undefined> {
  const trace = await conversationOf(ctx);
  if (trace.kind === "unresolved") {
    throw new TaskWriteRefusedError("no_root", `this filing traces to no conversation of yours: ${trace.why}. Nothing was filed.`);
  }
  // FIX-2879: pending the spec gate's call on these two (see the PR): today's default, unchanged.
  if (trace.kind === "unlinked" || trace.through.some((state) => state[TASK_FLOW_STATE_KEY] === CODER_FLOW)) return undefined;
  const parsed = codeWithSchema.safeParse(trace.state[CODE_WITH_FIELD]);
  return parsed.success ? parsed.data : undefined;
}

/**
 * The pick the coordinator's context names for a turn in `ctx`'s session:
 * the coding run's above it ({@link carriedRun}), else
 * {@link conversationPick}'s, and none where a filing would be refused as
 * `no_root`, since nothing would run there, whatever runs above.
 */
export async function instructedPick(ctx: BlockContext): Promise<CodeWith | undefined> {
  try {
    const picked = await conversationPick(ctx);
    return (await carriedRun(ctx)) ?? picked;
  } catch (error: unknown) {
    if (error instanceof TaskWriteRefusedError && error.code === "no_root") return undefined;
    throw error;
  }
}

/** Each filled harness's model list, read once and kept; a failed read is asked again next time. */
export interface HarnessModelLists {
  /** `harness`'s list: the kept one, or a fresh read when none is kept or `refresh` is set. */
  list(harness: string, options?: { refresh?: boolean }): Promise<HarnessModelList>;
}

/** Keep the model lists of `filled` (see {@link HarnessModelLists}). Never throws. */
export function harnessModelLists(filled: Readonly<Record<string, Harness>>): HarnessModelLists {
  const kept = new Map<string, HarnessModelList>();
  const once = singleFlight<HarnessModelList>();
  const read = (harness: Harness): Promise<HarnessModelList> =>
    harness.models === undefined
      ? Promise.resolve({ status: "failed", reason: `harness ${harness.id} lists no models` })
      : withTimeout(harness.models(), NETWORK_CALL_TIMEOUT_MS, `${harness.id}'s model list`).catch((error: unknown) => ({
          status: "failed" as const,
          reason: error instanceof Error ? error.message : String(error),
        }));
  return {
    async list(id, options = {}) {
      const known = kept.get(id);
      if (known !== undefined && options.refresh !== true) return known;
      return once(id, async () => {
        const list = await read(filled[id]!);
        if (list.status === "models") kept.set(id, list);
        return list;
      });
    },
  };
}

/**
 * The `codeWith` session field for the harnesses `filled`: a turn field whose
 * value names a filled harness and, when it names a model, one that harness's
 * own default or its list holds.
 */
export function codeWithField(filled: Readonly<Record<string, Harness>>, lists: HarnessModelLists): SessionField {
  const ids = Object.keys(filled);
  return {
    written: "turn",
    schema: codeWithSchema.superRefine(async (pick, issues) => {
      const harness = Object.hasOwn(filled, pick.harness) ? filled[pick.harness]! : undefined;
      if (harness === undefined) {
        issues.addIssue({ code: z.ZodIssueCode.custom, path: ["harness"], message: `harness "${pick.harness}" isn't one this app has; its harnesses are ${quotedList(ids)}` });
        return;
      }
      if (pick.model === undefined || deepEqual(pick.model, harness.defaultModel)) return;
      const list = await lists.list(harness.id);
      const why = list.status !== "models" ? `couldn't list its models (${list.reason})` : listsModel(list.models, pick.model) ? undefined : "doesn't list it";
      if (why !== undefined) {
        issues.addIssue({ code: z.ZodIssueCode.custom, path: ["model"], message: `model ${harnessModelLabel(pick.model)} can't be picked: harness ${harness.id} ${why}` });
      }
    }),
  };
}

/** What the models view takes: the harness, and `refresh: true` to read its list again. */
const modelsViewInputSchema = z.object({ harness: z.string().min(1), refresh: z.boolean().optional() });

/** What the models view answers: the harness's list, or why there is none, and its own default model. */
const modelsViewOutputSchema = z.object({
  harness: z.string(),
  /** The model a run takes when none is picked, as the harness names it; `null` when it names none. */
  defaultModel: harnessModelSchema.nullable(),
  list: z.union([
    z.object({
      status: z.literal("models"),
      models: z.array(z.object({ id: z.string(), label: z.string(), description: z.string().optional(), isDefault: z.boolean() }).passthrough()),
    }),
    z.object({ status: z.literal("failed"), reason: z.string() }),
  ]),
});

/** One harness's models, as the models view answers them. */
export type HarnessModelsView = z.infer<typeof modelsViewOutputSchema>;

/** The models view, as {@link harnessModelsView} builds it. Import as a type in client code. */
export type HarnessModelsViewDefinition = ViewDefinition<BlockDefinition<typeof modelsViewInputSchema, typeof modelsViewOutputSchema>, "user">;

/**
 * The models a picker offers for one harness, as a user-scope view beside
 * readiness on the harnesses flow: `{ harness }` answers its list (the kept
 * one; `refresh: true` reads it again) and its own default. A harness whose
 * list failed offers only its default. A harness the app didn't fill is refused.
 */
export function harnessModelsView(filled: Readonly<Record<string, Harness>>, lists: HarnessModelLists): HarnessModelsViewDefinition {
  return defineView({
    scope: "user",
    description: "The models one coding harness lists, and its own default, for a picker. `refresh: true` reads the list again.",
    block: handler({
      name: "harness-models",
      inputSchema: modelsViewInputSchema,
      outputSchema: modelsViewOutputSchema,
      execute: async (input) => {
        if (!Object.hasOwn(filled, input.harness)) {
          throw new Error(`harness "${input.harness}" isn't one this app has; its harnesses are ${quotedList(Object.keys(filled))}.`);
        }
        const harness = filled[input.harness]!;
        const list = await lists.list(harness.id, { refresh: input.refresh === true });
        return { harness: harness.id, defaultModel: (harness.defaultModel ?? null) as HarnessModel | null, list };
      },
    }),
  }) as HarnessModelsViewDefinition;
}
