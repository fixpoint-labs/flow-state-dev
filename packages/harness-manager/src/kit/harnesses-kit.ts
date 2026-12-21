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
import type { WorkerInstallation } from "@flow-state-dev/workforce";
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
import { assertBranchPrefix } from "../workspace";

/**
 * The harness kit's config: where runs work, and the coding worker flow's policy.
 *
 * No `workspace` means coding is off: the kit serves the coding board alone (every task card reads
 * it), with no coding flow, readiness context, readiness view, *Code with* field or readiness check,
 * whatever fills the `harnesses` slot. A filled slot can't mean "on": a plugin can fill it.
 */
export type HarnessesConfig = Omit<CoderFlowOptions, "workspace"> & {
  /** Where each run works. Absent: coding is off, and the kit serves the coding board alone. */
  workspace?: CoderFlowOptions["workspace"];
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
    }).optional(),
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

/** The kit's own flow, `harnesses`, serving `views`. Nobody talks to it. */
const harnessesFlow = (views: Record<string, unknown>) =>
  defineFlow({
    kind: HARNESSES_FLOW,
    actions: {},
    description: "The coding harnesses' readiness and the coding board, read as views. Nobody talks to it.",
    views,
  } as Parameters<typeof defineFlow>[0])({ id: HARNESSES_FLOW });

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
  slots: { harnesses: slot.keyed(harnessSchema) },
  contributes: ({ config, slots }) => {
    const { workspace } = config;
    // Coding off: the board alone, which every task card reads.
    if (workspace === undefined) return { [workforce.slots.flows]: { [HARNESSES_FLOW]: (installation: WorkerInstallation) => [harnessesFlow({ [CODING_BOARD_VIEW]: codingBoardView(installation, codingModes(config), config.defaultHarness) })] } };
    const filled = slots.harnesses;
    const readiness = readinessOf(filled);
    const models = modelListsOf(filled);
    return {
      [workforce.slots.workerFlows]: { [CODER_FLOW]: coderWorkerFlow({ ...config, workspace }, filled, readiness) },
      // The turn's pick is named by its label; a session whose filings would be refused names none.
      [workforce.slots.uses]: [harnessReadinessMixin(readiness, config.defaultHarness, instructedPick)],
      // The user's *Code with* pick, written by each of their turns.
      // And a coding run's settings, which each hand-over below it carries.
      [workforce.slots.sessionFields]: { [CODE_WITH_FIELD]: codeWithField(filled, models), [CODING_RUN_FIELD]: codingRunField() },
      // Built on workforce's installation, so the coding board
      // reads the roster for a task's `harness:`.
      [workforce.slots.flows]: {
        [HARNESSES_FLOW]: (installation: WorkerInstallation) => [
          harnessesFlow({
            readiness: harnessReadinessView(readiness, { exposeAccount: config.exposeAccount === true, ...(config.defaultHarness === undefined ? {} : { defaultHarness: config.defaultHarness }) }),
            [MODELS_VIEW]: harnessModelsView(filled, models),
            [CODING_BOARD_VIEW]: codingBoardView(installation, codingModes(config), config.defaultHarness),
          }),
        ],
      },
    };
  },
  install: ({ config, slots }) => {
    // Coding off: nothing to check, so nothing to stop.
    if (config.workspace === undefined) return { flows: [] };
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
