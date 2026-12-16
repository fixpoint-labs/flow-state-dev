/**
 * The harness kit: coding harnesses for workforce's workers.
 *
 * An app lists `harnesses({ workspace })` beside `workforce(…)` and fills the
 * kit's `harnesses` slot with harness values (`codexHarness()`,
 * `cursorHarness()`; Claude Code's kit fills it itself). It contributes to
 * workforce:
 *
 * - `coder`, the one coding worker flow, to `workerFlows`: every coding
 *   worker names it in its `flow:` line and picks its harness in `harness:`.
 *   An app with a coding flow of its own switches it off
 *   (`harnesses(…).without(workforce.slots.workerFlows, "coder")`).
 * - which harnesses can run here, to `uses`, so a worker files coding work
 *   only on a ready one.
 *
 * It also forwards its own `workerFlows` slot to workforce's: a worker flow
 * that needs the app's harnesses in hand (a reviewer that runs one read-only
 * in another task's folder) is built from {@link HarnessesInHand}, since only
 * this kit sees the `harnesses` slot.
 *
 * It serves one flow of its own, `harnesses`, through workforce's `flows` slot,
 * whose `readiness` view has one entry per harness filled, read with no
 * session; `{ refresh: true }` checks them again. Its `codingBoard` view is a
 * conversation's coding board, at user scope (`codingBoardViewRef`). With `logReadiness`, it checks them once the app serves and
 * logs a table; stopping the app ends those checks.
 *
 * Only this subpath imports workforce: the package root never does.
 */
import { defineFlow, defineKit, slot } from "@flow-state-dev/core";
import { workforce } from "@flow-state-dev/workforce/kit";
import { screenshotCommandSchema } from "@flow-state-dev/workforce/internal";
import type { WorkerFlowEntry, WorkerInstallation } from "@flow-state-dev/workforce";
import { codingBoardView } from "./coding-board";
import { CODING_BOARD_VIEW, HARNESSES_FLOW, MODELS_VIEW } from "../coding-board-ref";
import type { WorkspaceHost } from "@flow-state-dev/workspace";
import { z } from "zod";
import { harnessSchema, type Harness } from "@flow-state-dev/core/harness";
import { isZodSchema } from "@flow-state-dev/core/helpers";
import {
  formatHarnessReadiness,
  harnessReadiness,
  harnessReadinessMixin,
  harnessReadinessView,
  type HarnessReadinessRead,
} from "../readiness";
import { CODE_WITH_FIELD, CODING_RUN_FIELD, codeWithField, codingRunField, harnessModelLists, instructedPick, harnessModelsView, type HarnessModelLists } from "./code-with";
import { coderWorkerFlow, codingModes, type CoderFlowOptions, type CoderWorkerExtension } from "./coder-flow";
import { CODER_FLOW } from "../coder-flow-name";
import { reviewRequestedHook } from "../manager";
import { assertBranchPrefix } from "../workspace";

/** Hook points the `harnesses` kit exposes on its `hooks` slot. */
export const HARNESS_HOOK_POINTS = {
  reviewRequested: reviewRequestedHook,
} as const;

/**
 * What a `workerFlows` entry of this kit is built from: the harnesses the app
 * filled, by id, and why one can't run here now.
 */
export interface HarnessesInHand {
  /** The app's harnesses, by id, as the `harnesses` slot holds them. */
  readonly harnesses: Readonly<Record<string, Harness>>;
  /**
   * Why `harness` can't run here, as a sentence, or `undefined` when it can:
   * the readiness read the coder's filings answer from.
   */
  refusal(harness: string): Promise<string | undefined>;
}

/** One `workerFlows` entry of this kit: a workforce worker flow, built with the harnesses in hand. */
export type HarnessWorkerFlow = (inHand: HarnessesInHand) => WorkerFlowEntry;

const harnessWorkerFlowSchema = z.custom<HarnessWorkerFlow>((value) => typeof value === "function", {
  message: "a `harnesses` `workerFlows` entry builds a worker flow from the harnesses: `({ harnesses, refusal }) => workerFlow(…)`",
});

/** The harness kit's config: where runs work, and the coding worker flow's policy. */
export type HarnessesConfig = CoderFlowOptions & {
  /**
   * Check every harness once the app serves and log the rows as a table, never
   * awaited: a missing sign-in never stops the app. Stopping the app aborts the
   * checks, and `dispose()` waits for them (the kit's start-up work). Default false.
   */
  logReadiness?: boolean;
  /**
   * Give the `readiness` view's callers who each harness is signed in as (an
   * email or plan). Default false, since every user of the app reads that
   * view; turn it on only where the one user is the machine's owner.
   */
  exposeAccount?: boolean;
};

const configSchema: z.ZodType<HarnessesConfig, z.ZodTypeDef, HarnessesConfig> = z
  .object({
    workspace: z.custom<WorkspaceHost>((value) => typeof value === "object" && value !== null, {
      message: "`workspace` is the host a run works in (`localWorkspaceHost(…)`)",
    }),
    defaultHarness: z.string().min(1).optional(),
    review: z.boolean().optional(),
    pullRequests: z.boolean().optional(),
    checks: z
      .object({ commands: z.array(z.string()).readonly(), timeoutMs: z.number().int().positive().optional() })
      .optional(),
    screenshots: z
      .object({
        commands: z.array(screenshotCommandSchema.strict()).readonly().optional(),
        timeoutMs: z.number().int().positive().optional(),
        env: z.record(z.string(), z.string()).optional(),
      })
      .strict()
      .optional(),
    project: z.boolean().optional(),
    idleTimeoutMs: z.number().int().positive().optional(),
    // `0` turns the cap off.
    runTimeoutMs: z.number().int().nonnegative().optional(),
    branchPrefix: z
      .string()
      .superRefine((prefix, refuse) => {
        try {
          assertBranchPrefix(prefix);
        } catch (refused) {
          refuse.addIssue({ code: z.ZodIssueCode.custom, message: (refused as Error).message });
        }
      })
      .optional(),
    onPullRequestRecorded: z
      .custom<HarnessesConfig["onPullRequestRecorded"]>((value) => typeof value === "function", {
        message: "`onPullRequestRecorded` builds a follower on the installation: `(installation) => followPullRequest({ providers, installation })`",
      })
      .optional(),
    replies: z
      .custom<HarnessesConfig["replies"]>((value) => typeof value === "object" && value !== null && typeof (value as { post?: unknown }).post === "function", {
        message: "`replies` is the poster a run's review replies go through: `operatorGitHub(…).reviewReplies`",
      })
      .optional(),
    // Checked in full when the coding flow is built (`codingModes`), naming the mode.
    modes: z.record(z.string(), z.object({}).passthrough()).optional(),
    defaultMode: z.string().min(1).optional(),
    approveTools: z.boolean().optional(),
    worker: z
      .object({
        settings: z.record(z.string(), z.custom<z.ZodTypeAny>(isZodSchema, { message: "a `worker.settings` entry is a zod schema" })).optional(),
        resources: z.record(z.string(), z.unknown()).optional(),
        actions: z
          .custom<NonNullable<CoderWorkerExtension["actions"]>>((value) => typeof value === "function", {
            message: "`worker.actions` builds the app's actions on the installation: `(installation) => ({ … })`",
          })
          .optional(),
      })
      .strict()
      .optional(),
    logReadiness: z.boolean().optional(),
    exposeAccount: z.boolean().optional(),
  })
  .strict() as unknown as z.ZodType<HarnessesConfig, z.ZodTypeDef, HarnessesConfig>;

/**
 * Why there is a stop at all: a real readiness check starts a process (Claude Code writes under
 * `$HOME`), and a check started by any read (the start log, the readiness view, a task's refusal)
 * must end when the app stops. So each read is built with a stop, which `onStarted` links to the
 * engine's `host.signal`.
 */
const stops = new WeakMap<HarnessReadinessRead, AbortController>();

/**
 * One readiness read per filled slot: the mixin `contributes` adds and
 * the view `install` serves read the same kept rows.
 */
const readinessOf = (() => {
  const reads = new WeakMap<object, HarnessReadinessRead>();
  return (filled: Readonly<Record<string, Harness>>): HarnessReadinessRead => {
    let read = reads.get(filled);
    if (read === undefined) {
      const stop = new AbortController();
      read = harnessReadiness(
        Object.fromEntries(
          Object.values(filled).map((harness) => [
            harness.id,
{ label: harness.label ?? harness.id, check: harness.readiness },
          ]),
        ),
        { signal: stop.signal },
      );
      stops.set(read, stop);
      reads.set(filled, read);
    }
    return read;
  };
})();

/** One model-list read per filled slot, shared as {@link readinessOf}'s rows are: the `codeWith` check and the models view. */
const modelListsOf = (() => {
  const lists = new WeakMap<object, HarnessModelLists>();
  return (filled: Readonly<Record<string, Harness>>): HarnessModelLists => {
    let kept = lists.get(filled);
    if (kept === undefined) {
      kept = harnessModelLists(filled);
      lists.set(filled, kept);
    }
    return kept;
  };
})();

/**
 * Coding harnesses, as a kit. Requires workforce.
 *
 * @example
 *   createFlowState({
 *     kits: [workforce({ agent: { model } }), harnesses({ workspace, defaultHarness: "cursor" })],
 *     fill: { [harnesses.slots.harnesses]: [codexHarness(), cursorHarness()] },
 *   });
 */
export const harnesses = defineKit({
  name: "harnesses",
  requires: [workforce],
  config: configSchema,
  slots: {
    harnesses: slot.keyed(harnessSchema),
    hooks: slot.hooks(HARNESS_HOOK_POINTS),
    workerFlows: slot.keyed(harnessWorkerFlowSchema),
  },
  contributes: ({ config, slots }) => {
    const filled = slots.harnesses;
    const readiness = readinessOf(filled);
    const models = modelListsOf(filled);
    const refusal = (id: string) => readiness.refusal(id);
    if (Object.hasOwn(slots.workerFlows, CODER_FLOW)) {
      throw new Error(`harnesses: a \`workerFlows\` entry is named "${CODER_FLOW}", the kit's own coding worker flow; name it something else.`);
    }
    const inHand: HarnessesInHand = { harnesses: filled, refusal };
    const forwarded = Object.fromEntries(Object.entries(slots.workerFlows).map(([flow, build]) => [flow, build(inHand)]));
    return {
      [workforce.slots.workerFlows]: { ...forwarded, [CODER_FLOW]: coderWorkerFlow(config, filled, refusal, slots.hooks) },
      // The turn's pick is named by its label; a session whose filings would be refused names none.
      [workforce.slots.uses]: [harnessReadinessMixin(readiness, config.defaultHarness, instructedPick)],
      // The user's *Code with* pick, written by each of their turns.
      // And a coding run's settings, which each hand-over below it carries.
      [workforce.slots.sessionFields]: { [CODE_WITH_FIELD]: codeWithField(filled, models), [CODING_RUN_FIELD]: codingRunField() },
      // Built on workforce's installation, so the coding board
      // reads the roster for a task's `harness:`.
      [workforce.slots.flows]: {
        [HARNESSES_FLOW]: (installation: WorkerInstallation) => [
          defineFlow({
            kind: HARNESSES_FLOW,
            actions: {},
            description:
              "The coding harnesses' readiness and the coding board, read as views. Nobody talks to it.",
            views: {
              readiness: harnessReadinessView(readiness, { exposeAccount: config.exposeAccount === true }),
              [MODELS_VIEW]: harnessModelsView(filled, models),
              [CODING_BOARD_VIEW]: codingBoardView(installation, codingModes(config), config.defaultHarness),
            },
          } as Parameters<typeof defineFlow>[0])({ id: HARNESSES_FLOW }),
        ],
      },
    };
  },
  install: ({ config, slots }) => {
    const readiness = readinessOf(slots.harnesses);
    const stop = stops.get(readiness)!;
    return {
      flows: [],
      // Start-up work, so `dispose()` waits for the start log.
      onStarted: async ({ signal }) => {
        if (signal !== undefined) {
          if (signal.aborted) stop.abort();
          else signal.addEventListener("abort", () => stop.abort(), { once: true });
        }
        if (config.logReadiness !== true) return;
        const entries = await readiness.read();
        if (!stop.signal.aborted) console.log(formatHarnessReadiness(entries));
      },
    };
  },
});
