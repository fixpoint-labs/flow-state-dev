/**
 * The GitHub kit: GitHub's events for workforce's conversations.
 *
 * An app lists `github({ provider })` beside `workforce(…)`. It fills workforce's `flows` slot with
 * GitHub's service flow, which takes GitHub's webhook at
 * `/<base>/github-service/webhooks/github`, polls when told to, and delivers each event to the
 * conversations that follow it. The app hands the same provider to workforce's `routines.providers`,
 * and the coding kit its follower and its replies, itself.
 */
import { defineKit } from "@flow-state-dev/core";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { z } from "zod";
import type { GitHubSubscriptionProvider } from "./provider";
import { githubServiceFlow, type GitHubServiceFlowOptions } from "./service-flow";

/** The GitHub kit's config: {@link githubServiceFlow}'s options, but for the installation, which workforce hands it. */
export type GitHubConfig = Omit<GitHubServiceFlowOptions, "installation">;

const configSchema: z.ZodType<GitHubConfig, z.ZodTypeDef, GitHubConfig> = z
  .object({
    provider: z.custom<GitHubSubscriptionProvider>((value) => typeof value === "object" && value !== null, {
      message: "`provider` is GitHub's provider: `operatorGitHub(…)` or `githubSubscriptionProvider(…)`",
    }),
    kind: z.string().min(1).optional(),
    trustedBots: z.array(z.string()).readonly().optional(),
    capPerHour: z.number().optional(),
    maxOwnerRuns: z.number().optional(),
    poll: z.boolean().optional(),
    forwards: z.object({ kinds: z.array(z.string()).readonly() }).strict().optional(),
  })
  .strict();

/**
 * GitHub, as a kit. Requires workforce.
 *
 * @example
 *   const provider = operatorGitHub({ operator: userId, token });
 *   createFlowState({
 *     kits: [workforce({ agent: { model }, routines: { providers: [provider] } }), github({ provider })],
 *   });
 */
export const github = defineKit({
  name: "github",
  requires: [workforce],
  config: configSchema,
  contributes: ({ config }) => ({
    [workforce.slots.flows]: { github: (installation: WorkerInstallation) => [githubServiceFlow({ ...config, installation })] },
  }),
  install: () => ({ flows: [] }),
});
