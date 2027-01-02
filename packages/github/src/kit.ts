/**
 * The GitHub kit: GitHub's events for workforce's conversations.
 *
 * An app lists `github({ provider })` beside `workforce(…)` and `workItems()`. It fills workforce's `flows` slot with
 * GitHub's service flow, which takes GitHub's webhook at
 * `/<base>/github-service/webhooks/github`, polls when told to, and delivers each event to the
 * conversations that follow it, and the flow that watches a repository your tasks work in. It fills the work items kit's `types` slot with `pull-request`, so
 * each pull request a task records has one shared record. The app hands the same provider to workforce's `routines.providers`,
 * and the coding kit its follower and its replies, itself.
 */
import { defineKit, slot } from "@flow-state-dev/core";
import type { BlockDefinition } from "@flow-state-dev/core/types";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { workItems } from "@flow-state-dev/work-items";
import { z } from "zod";
import type { GitHubSubscriptionProvider } from "./provider";
import { PULL_REQUEST_ITEM } from "./pull-request-facts";
import { pullRequestType } from "./pull-request-item";
import type { CodingWorkers } from "./pull-request-steps";
import { githubWatchFlow } from "./watch-repository";
import { githubServiceFlow, type GitHubServiceFlowOptions } from "./service-flow";

/** The GitHub kit's config: {@link githubServiceFlow}'s options, but for the installation, which workforce hands it. */
export type GitHubConfig = Omit<GitHubServiceFlowOptions, "installation"> & {
  /** How the app's coders are found: the worker flow they run on. With it, a user can have a new coding task fix what a review found when none is left to. */
  readonly coding?: CodingWorkers;
};

const configSchema: z.ZodType<GitHubConfig, z.ZodTypeDef, GitHubConfig> = z
  .object({
    provider: z.custom<GitHubSubscriptionProvider>((value) => typeof (value as { call?: unknown } | null | undefined)?.call === "function", {
      message: "`provider` is GitHub's provider: `operatorGitHub(…)` or `githubSubscriptionProvider(…)`",
    }),
    kind: z.string().min(1).optional(),
    trustedBots: z.array(z.string()).readonly().optional(),
    capPerHour: z.number().optional(),
    maxOwnerRuns: z.number().optional(),
    poll: z.boolean().optional(),
    forwards: z.object({ kinds: z.array(z.string()).readonly() }).strict().optional(),
    coding: z.object({ flow: z.string().min(1) }).strict().optional(),
  })
  .strict();

/**
 * GitHub, as a kit. Requires workforce and the work items kit.
 *
 * @example
 *   const provider = operatorGitHub({ operator: userId, token });
 *   createFlowState({
 *     kits: [workforce({ agent: { model }, routines: { providers: [provider] } }), workItems(), github({ provider })],
 *   });
 */
export const github = defineKit({
  name: "github",
  requires: [workforce, workItems],
  config: configSchema,
  slots: {
    /**
     * Who reviews each commit of a pull request your tasks open: one block under the name a review calls
     * it, `pullRequestDiffSchema` in and `pullRequestReviewSchema` out. It only judges: this kit reads
     * the diff, and posts one review for all of them. With none, nothing is reviewed.
     */
    reviewers: slot.keyed(z.custom<BlockDefinition<any, any>>((value) => typeof (value as { kind?: unknown } | null | undefined)?.kind === "string", { message: "a reviewer is a block" })),
  },
  contributes: ({ config: { coding, ...config }, slots }) => {
    const type = pullRequestType({ provider: config.provider, reviewers: slots.reviewers, ...(coding === undefined ? {} : { coding }) });
    return {
      [workforce.slots.flows]: {
        github: (installation: WorkerInstallation) => [githubServiceFlow({ ...config, installation }), githubWatchFlow(config.provider, installation, type)],
      },
      [workItems.slots.types]: { [PULL_REQUEST_ITEM]: type },
    };
  },
  install: () => ({ flows: [] }),
});
