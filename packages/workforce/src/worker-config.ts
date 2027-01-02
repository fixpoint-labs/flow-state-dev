/**
 * The admission contract: the settings every hireable worker flow accepts. A flow
 * composes it with `workerConfigSchema().extend({ ... })`, its own settings beside
 * these at the top level.
 *
 * Every worker flow is probed with all of these keys before any worker is hired
 * (`worker-flow-contract.ts`). A flow that declares them by hand passes too, and one
 * missing a key is refused at boot, naming it.
 */

import { z } from "zod";
import type { BlockDefinition } from "@flow-state-dev/core";
import { ALL_DELEGATES, MAX_DELEGATES } from "./delegates/delegate-keys";
import { workerDefaultsSchema } from "./worker-default-layer";
import {
  INSTRUCTIONS_KEY,
  WORKER_ID_KEY,
  WORKER_PACKAGES_KEY,
  WORKER_SKILLS_KEY,
  WORKER_TOOLS_KEY,
  TEAM_INSTRUCTIONS_KEY
} from "./manifest";

/**
 * One skill, as it arrives in a worker's settings. Checks the shape only (a
 * hand-built roster may get it wrong); the seeder parses the contents, where a
 * failure is reported per skill.
 */
export const workerSkillSchema = z
  .object({
    name: z.string().min(1),
    skillMd: z.string(),
    files: z
      .array(z.object({ path: z.string().min(1), content: z.string() }).strict())
      .optional()
  })
  .strict();

/**
 * The settings every hireable worker flow admits. Compose it into a worker flow's
 * own schema and add that flow's settings at the top level:
 *
 * ```ts
 * configSchema: workerConfigSchema().extend({ desk: z.string().default("front") })
 * ```
 *
 * Returns a fresh schema per call. A flow need not read any of these settings.
 */
export function workerConfigSchema() {
  return z.object({
    /**
     * The worker's own instructions: its file body, or the frontmatter key. Absent,
     * not empty, when it has none.
     */
    [INSTRUCTIONS_KEY]: z.string().optional(),

    /**
     * The instructions of this worker's team, never merged with
     * {@link INSTRUCTIONS_KEY}. Imposed by the factory, never authored, and absent
     * when the team wrote none.
     */
    [TEAM_INSTRUCTIONS_KEY]: z.string().optional(),

    /**
     * The skills this worker can see: org, team (team workers only) and own folder,
     * in level order. Imposed by the factory on every record, even when empty, never
     * authored.
     */
    [WORKER_SKILLS_KEY]: z.array(workerSkillSchema).default([]),

    /**
     * The blocks this worker's `tools:` resolved to from its own folders, its team's
     * and its held packages, in the order the file named them. Imposed by the factory
     * on every record, even when empty, never authored. Names that fell through to the
     * app's catalog stay in the worker flow's own `tools` setting.
     */
    [WORKER_TOOLS_KEY]: z.array(workerToolSchema).default([]),

    /**
     * The packages this worker holds: its own folder's, then the ones its `packages:`
     * line took from its team's or the org's library. Imposed only when it holds at
     * least one, never authored. A flow that never reads this key ignores them.
     */
    [WORKER_PACKAGES_KEY]: z.array(workerPackageSchema).optional(),

    /**
     * The worker's own id, which a block inside it reads as
     * `ctx.flow.config.workerId`. Imposed by the factory on every record, never
     * authored. Optional only so a worker flow can run outside a hire (a test).
     */
    [WORKER_ID_KEY]: z.string().min(1).optional(),

    /**
     * The workers this worker hands work to, by id. Authored: the default each of its
     * sessions starts from, and a session's later changes are not written back.
     *
     * A flow that routes posts (the coordinator) posts to the ones that take a post;
     * a flow with the task tools files tasks only for the ones that take a task. A
     * standard worker may name only standard workers here.
     *
     * `all` is the whole roster, the worker itself included, read on every call. The
     * cap bounds a written list, not `all`, and no tool switches a list to `all`.
     */
    delegates: z
      .union([z.literal(ALL_DELEGATES), z.array(z.string().min(1)).max(MAX_DELEGATES)])
      .default([]),

    /**
     * The workers this worker can't hand work to, by id, whatever `delegates` or a
     * session's own list says. Read on every filing, so it holds in sessions already
     * open. An id nobody holds is accepted.
     */
    delegatesExcept: z.array(z.string().min(1)).optional(),

    /**
     * Which of the default layer's sections (`./worker-default-layer`) this worker
     * turns off: `false` for all of them, or `{ date: false }`, `{ skillsIndex: false }`.
     * Authored. Absent, every section is on; an unknown section is refused by name. A
     * flow that renders no layer accepts it and does nothing with it.
     */
    defaults: workerDefaultsSchema
  });
}

/**
 * One already-resolved block, as it arrives in a worker's settings. Shallow: the
 * value is a live `BlockDefinition`. Do not transform it, which `defineFlow`
 * refuses for a block's `flowConfigSchema`.
 */
export const workerToolSchema = z.custom<BlockDefinition<any, any>>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    typeof (value as { name?: unknown }).name === "string",
  { message: "must be a block definition" }
);

/** One held package, as it arrives in a worker's settings. */
const workerPackageSchema = z
  .object({
    /** The package's folder name. */
    name: z.string().min(1),
    /** Its address under the workforce root, e.g. `teams/support/packages/escalation`. */
    path: z.string().min(1),
    /** Its `PACKAGE.md` body. Absent when the body is empty. */
    instructions: z.string().optional(),
    /** Its blocks, in name order. Empty for an instructions-only package. */
    tools: z.array(workerToolSchema)
  })
  .strict();

/** What every hireable worker flow receives: the parsed shape of {@link workerConfigSchema}. */
export type WorkerConfig = z.infer<ReturnType<typeof workerConfigSchema>>;
