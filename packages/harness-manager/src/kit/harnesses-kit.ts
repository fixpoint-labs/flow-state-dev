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
 * - the delete of an ended task's screenshots and, with `removeWorktrees`, of
 *   finished worktrees, to `hooks.taskSettled`.
 *
 * It serves one flow of its own, `harnesses`, through workforce's `flows` slot,
 * whose `readiness` view has one entry per harness filled, read with no
 * session; `{ refresh: true }` checks them again. Its `models` view lists the models each
 * harness offers (`harnessModelsViewRef`). Its `codingBoard` view is a
 * conversation's coding board, at user scope (`codingBoardViewRef`). With `logReadiness`, it checks them once the app serves and
 * logs a table; stopping the app ends those checks.
 *
 * Only this subpath imports workforce: the package root never does.
 */
import { defineFlow, defineKit, handler, slot } from "@flow-state-dev/core";
import { workforce } from "@flow-state-dev/workforce/kit";
import { screenshotCommandSchema } from "../screenshots";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { codingBoardView } from "./coding-board";
import { CODING_BOARD_VIEW, HARNESS_MODELS_VIEW, HARNESSES_FLOW, REFRESH_PULL_REQUESTS } from "../coding-board-ref";
import { refreshOpenPullRequests } from "../await-pull-requests";
import { NETWORK_CALL_TIMEOUT_MS } from "../timeouts";
import type { WorkspaceHost } from "@flow-state-dev/workspace";
import { z } from "zod";
import { harnessSchema, OBSERVED_PULL_REQUESTS, observedPullRequestsCollection, type Harness } from "@flow-state-dev/core/harness";
import { isZodSchema } from "@flow-state-dev/core/helpers";
import {
  formatHarnessReadiness,
  harnessReadiness,
  harnessReadinessMixin,
  harnessReadinessView,
  type HarnessReadinessRead,
} from "../readiness";
import { coderWorkerFlow, codingModes, type CoderFlowOptions, type CoderWorkerExtension } from "./coder-flow";
import { coderModelsSchema } from "./coder-models";
import { harnessModelsView } from "./models-view";
import { dropScreenshotsFill } from "./drop-screenshots";
import { removeWorktreesFill } from "./remove-worktrees";
import { CODER_FLOW } from "../coder-flow-name";
import { assertBranchPrefix } from "../workspace";
import { workDestinationSchema } from "../work-destination";

/**
 * The harness kit's config: where runs work, and the coding worker flow's policy.
 *
 * No `workspace` means coding is off: the kit serves the coding board alone (every task card reads
 * it), with no coding flow, readiness context, readiness view or readiness check,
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
    review: z.boolean().optional(),
    pullRequests: z.boolean().optional(),
    destination: workDestinationSchema.optional(),
    models: z.record(z.string(), coderModelsSchema).optional(),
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
    removeWorktrees: z.object({ afterMs: z.number().int().nonnegative() }).strict().optional(),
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
          Object.values(filled).map((harness) => [harness.id, { label: harness.label ?? harness.id, check: harness.readiness }]),
        ),
        { signal: stop.signal },
      );
      stops.set(read, stop);
      reads.set(filled, read);
    }
    return read;
  };
})();

// FIX-3442: a close the follow couldn't deliver, or one heard by nothing, leaves its entry `open` for
// good; this reads every not-ended one again. One at a time per user; a second send while one runs is refused.
const refreshPullRequestsAction = {
  inputSchema: z.object({}),
  concurrency: { policy: "reject", key: "user" },
  autoResume: false,
  block: handler({
    name: `${HARNESSES_FLOW}-refresh-pull-requests`,
    inputSchema: z.object({}),
    outputSchema: z.object({ read: z.number(), unreadable: z.number() }),
    resources: { [OBSERVED_PULL_REQUESTS]: observedPullRequestsCollection },
    // Every entry names its host and repository, and `gh` signs in per host, so any directory reads alike.
    execute: (_input, ctx) => refreshOpenPullRequests(ctx, { cwd: process.cwd(), timeoutMs: NETWORK_CALL_TIMEOUT_MS, signal: ctx.signal }),
  }),
} as const;

/** The kit's own flow, `harnesses`, serving `views` and the pull requests' refresh. No conversation runs on it. */
const harnessesFlow = (views: Record<string, unknown>) =>
  defineFlow({
    kind: HARNESSES_FLOW,
    actions: { [REFRESH_PULL_REQUESTS]: refreshPullRequestsAction },
    description: "The coding harnesses' readiness and the coding board, read as views, and the recorded pull requests' refresh.",
    views,
  } as Parameters<typeof defineFlow>[0])({ id: HARNESSES_FLOW });

/**
 * Coding harnesses, as a kit. Requires workforce.
 *
 * @example
 *   createFlowState({
 *     kits: [workforce({ agent: { model } }), harnesses({ workspace })],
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
    if (workspace === undefined) return { [workforce.slots.flows]: { [HARNESSES_FLOW]: (installation: WorkerInstallation) => [harnessesFlow({ [CODING_BOARD_VIEW]: codingBoardView(installation, codingModes(config), Object.keys(slots.harnesses), config.destination) })] } };
    const filled = slots.harnesses;
    const readiness = readinessOf(filled);
    return {
      [workforce.slots.workerFlows]: { [CODER_FLOW]: coderWorkerFlow({ ...config, workspace }, filled, readiness) },
      [workforce.slots.uses]: [harnessReadinessMixin(readiness)],
      // A task you stop has no run left to settle it, so its conversation has its screenshots deleted.
      [workforce.slots.hooks.taskSettled]: [dropScreenshotsFill, ...(config.removeWorktrees === undefined ? [] : [removeWorktreesFill])],
      // Built on workforce's installation, so the coding board
      // reads the roster for a task's `harness:`.
      [workforce.slots.flows]: {
        [HARNESSES_FLOW]: (installation: WorkerInstallation) => [
          harnessesFlow({
            readiness: harnessReadinessView(readiness, { exposeAccount: config.exposeAccount === true }),
            [HARNESS_MODELS_VIEW]: harnessModelsView(filled, stops.get(readiness)!.signal),
            [CODING_BOARD_VIEW]: codingBoardView(installation, codingModes(config), Object.keys(filled), config.destination),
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
