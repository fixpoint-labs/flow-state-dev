// FIX-2624; FIX-2771.
/**
 * What the lab works on and with, as a user-scope view the page reads with no
 * session: the working folder (if any), whether coding is on and why not, and the problem a coding run's checkout of it
 * would be refused with, the setup and checks a coding worktree runs, the keys a coding run is handed (by name, set
 * on the server or not), the model, the models a teammate may reply with and
 * where each one's calls would go (`describeModelRoute`: names only, never a key), each worker's
 * declared delegates, and the plugin each came with. The page draws its context strip and first-run lines
 * from it, through `appContextView` (`lab-context-ref.mts`); the host serves
 * the flow ({@link appContextFlow}). Its answer is the host's settings, the
 * same for every caller: it reads no resource, so it names no topic.
 */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { describeModelRoute, type ModelRouteOptions } from "@flow-state-dev/core/models";
import { checkGitHubToken, type OperatorGitHubTokenRead } from "@flow-state-dev/github";
import { z } from "zod";
import { APP_CONTEXT_FLOW } from "./lab-context-ref.mts";

/** What the lab says at start and on its context strip when it has no token. */
export const GITHUB_NO_TOKEN = "GitHub polling is disabled: no token. Set GITHUB_TOKEN, or sign in with `gh auth login`, and restart.";

/** Check once at start; the context's first read waits for the same diagnosis the log reports. */
export async function gitHubProblem(github: OperatorGitHubTokenRead | undefined, options: Parameters<typeof checkGitHubToken>[1]): Promise<string | null> {
  if (github?.token === undefined) {
    console.warn(`workstation: ${GITHUB_NO_TOKEN}${github?.problem === undefined ? "" : ` (${github.problem})`}`);
    return GITHUB_NO_TOKEN;
  }
  const source = github.source ?? "the host";
  const check = await checkGitHubToken(github.token, options);
  if (check.ok) {
    console.warn(`workstation: GitHub token from ${source} works, as ${check.login}`);
    return null;
  }
  const problem = `GitHub polling will fail: GitHub refused the token from ${source} (${check.reason}).`;
  console.warn(`workstation: ${problem}`);
  return problem;
}

const appContextSchema = z.object({
  /** The working folder, as an absolute path: the repository that holds the folder Workstation opened, or `null` when none does. */
  folder: z.string().nullable(),
  /** Why a coding run's checkout of the folder would be refused, or `null` when it wouldn't (or coding is off). */
  folderProblem: z.string().nullable(),
  /** Whether coding is on, as resolved at start; off says why (`reason`, a clause) and what to do (`remedy`, a sentence). */
  coding: z.union([z.object({ on: z.literal(true) }), z.object({ on: z.literal(false), reason: z.string(), remedy: z.string() })]),
  /** Why the lab can't poll GitHub (no token at start, or one GitHub refused), or `null` when it can. */
  githubProblem: z.string().nullable(),
  /** The model the teammates answer on. */
  model: z.string(),
  /** The models a teammate may reply with (`enabledModels`, and always `model`), each with where its calls would go or why they can't. */
  models: z.array(z.object({ id: z.string(), available: z.boolean(), via: z.string().optional(), reason: z.string().optional() })),
  /** The command each fresh coding worktree runs before its run (`WORKSTATION_SETUP`), or `null` when none. Display only: its arguments joined by spaces, quoting lost, so never run it. */
  setup: z.string().nullable(),
  /** The commands a coding run's worktree must pass before its task is done (`WORKSTATION_CHECKS`). Display only, like `setup`. */
  checks: z.array(z.string()),
  /** The server's variables every coding run is handed by name (`workstation.pass`), each with whether it is set on the server, with coding on or off (off, no run is handed them). Names only, never a value. */
  pass: z.array(z.object({ name: z.string(), set: z.boolean() })),
  /** Each worker's declared delegates, by worker id: ids, or `"all"`. A worker with none is absent. */
  delegates: z.record(z.string(), z.union([z.literal("all"), z.array(z.string())])),
  /** The plugin each worker came with, by worker id. A worker from anywhere else is absent. */
  plugins: z.record(z.string(), z.string()),
  /** The plugins this start turned off, by name, because the app couldn't start with them. Absent: none. */
  pluginsTurnedOff: z.array(z.string()).optional(),
  /** The settings a `WORKSTATION_*` variable pins where Workstation was started, which the Settings screen can't change, each with the value it pins, as read. */
  pinned: z.array(z.object({ setting: z.string(), variable: z.string(), value: z.unknown() })).optional(),
});

/** What the lab works on and with, as the view answers it. */
export type AppContext = z.infer<typeof appContextSchema>;

/** What the host hands the view: the model list as ids, which the view gives routes in the order calls try them. */
export type AppContextInput = Omit<AppContext, "models"> & { models: readonly string[] } & Pick<ModelRouteOptions, "routeOrder" | "routeFirst">;

/** The host's answer with each model given its route from this server's keys, by name only. */
export function withModelRoutes({ models, routeOrder, routeFirst, ...rest }: AppContextInput, env?: Record<string, string | undefined>): AppContext {
  return { ...rest, models: models.map((id) => ({ id, ...describeModelRoute(id, env, { routeOrder, routeFirst }) })) };
}

/** The lab's context view, answering `read()`. */
export function appContextViewOf(read: () => Promise<AppContextInput>) {
  return defineView({
    scope: "user",
    block: handler({
      name: "lab-context",
      description: "What the lab works on and with: the working folder and its problem if any, the setup and checks a coding worktree runs, the model and the models a teammate may reply with (with their routes), each worker's delegates and the plugin it came with.",
      inputSchema: z.object({}),
      outputSchema: appContextSchema,
      execute: async () => withModelRoutes(await read()),
    }),
  });
}

/** The view, for the page's ref (a type import: the page holds no block). */
export type AppContextView = ReturnType<typeof appContextViewOf>;

/** The flow that serves {@link appContextViewOf} as its `context` view. Register what it returns. */
export const appContextFlow = (read: () => Promise<AppContextInput>) =>
  defineFlow({ kind: APP_CONTEXT_FLOW, actions: {}, views: { context: appContextViewOf(read) } })({ id: APP_CONTEXT_FLOW });
