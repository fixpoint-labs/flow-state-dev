/** The lab's server, from package pieces: the README's "The host" says what each piece is for and what each option sets. */
import type { GitHubAccount, Harness } from "@flow-state-dev/core/harness";
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { KitInstance } from "@flow-state-dev/core";
import { buildUiFills, serveUiFills } from "@flow-state-dev/app/host";
import type { ModelResolver, PrincipalResolutionContext } from "@flow-state-dev/core/types";
import { createFlowState } from "@flow-state-dev/engine";
import { ASK_MARKER_IGNORED, scriptedHarness, type ScreenshotCommand } from "@flow-state-dev/harness-manager";
import { codingDrainBudgetMs, harnesses } from "@flow-state-dev/harness-manager/kit";
import { system } from "@flow-state-dev/memory";
import { sqliteScheduleIndex, sqliteStores } from "@flow-state-dev/store-sqlite";
import { fetch, search } from "@flow-state-dev/tools";
import { githubTrustedReviewers, operatorGitHub, projectSourceTools, type OperatorGitHubTokenRead, type WorkerInstallation } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { readWorkforceFolder } from "@flow-state-dev/workforce/loader";
import { checkCommandsFrom, localRepoWorkspaceHost, remoteDefaultBranch, type WorkspaceHost, type WorkspaceSetup } from "@flow-state-dev/workspace";
import { z } from "zod";
import { inventoryWriterFlow, openAppInventory } from "./flows/inventory.mts";
import { appContextFlow, gitHubProblem } from "./flows/lab-context.mts";
import { codingAgents } from "./src/lib/coding-harnesses.ts";
import { errorText } from "@flow-state-dev/core/helpers";
import { packageRoot } from "./server/package-root.ts";
import { teammates, teammatesSidebar } from "./kit.mts";

/** The evaluation model the trusted reviewers' edit check reads the operator's message on. */
export const REVIEWERS_EDIT_MODEL = "typesafe-ai/jev";
/** The model helper calls run on unless the host names another. */
export const UTILITY_MODEL = "openai/gpt-6-luna";
/** The one organization every request of the lab is taken under, and its worker inventory is written in. */
const LAB_ORG = "teammates-lab";
/** Who the inventory is written as: never the user, whose own sessions stay the ones they opened. */
const INVENTORY_WRITER = "teammates-inventory";

/** What {@link openTeammates} builds the host from; the README's "The host" says what each sets. */
export interface TeammatesOptions {
  store: string;
  model: string;
  models?: readonly string[];
  userId: string; user?: (context: PrincipalResolutionContext) => string | undefined;
  workdir: string;
  runsRoot: string;
  /** The app's data root (`.flow-state/data/teammates/`), handed to the runtime. Unset: the runtime's own default. */
  dataRoot?: string;
  /** Settings a `TEAMMATES_*` variable pins, for the Settings screen to show as pinned. */
  pinned?: readonly { setting: string; variable: string; value: unknown }[];
  tree?: string;
  runTimeoutMs?: number;
  harness?: string;
  setup?: WorkspaceSetup;
  checks?: readonly string[];
  screenshots?: ScreenshotCommand;
  scriptedHarnessStepMs?: number;
  /** Harnesses beside the lab's own: a check's, such as a scripted plan harness. */
  moreHarnesses?: readonly Harness[];
  staleThresholdMs?: number;
  modelResolver?: ModelResolver;
  github?: OperatorGitHubTokenRead;
  /** The model helper calls run on (a consult, a title). Default `openai/gpt-6-luna`. */
  utilityModel?: string;
  /** The evaluation model the trusted reviewers' edit check runs on. Default the gateway's `typesafe-ai/jev`. */
  judgeModel?: string;
  githubApiUrl?: string;
  agentGitHub?: GitHubAccount;
  /** Flows served beside the lab's own: an app folder's admin flow. */
  flows?: NonNullable<Parameters<typeof createFlowState>[0]["flows"]>;
  /** Routes served beside the flows, as transport adapters: an app folder's keys route. */
  adapters?: Parameters<typeof createFlowState>[0]["adapters"];
  /** Kits installed beside the lab's own, such as a plugin's that fills the `teammates` kit's slots. */
  kits?: readonly KitInstance[];
  /** The sidebar's built-in tabs. Default `teammatesSidebar()`; `teammatesSidebar().without(teammates.slots.tabs, key)` withholds one. */
  sidebar?: KitInstance;
  /** Where the UI slots' fills are built at start, emptied first. Default `ui-fills` beside `runsRoot`. */
  uiFillsDir?: string;
}

/** The working folder: an existing git checkout, as an absolute path, never a fallback. @throws When it is missing or not a checkout. */
export function workingFolder(workdir: string): string {
  const folder = resolve(workdir);
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Error(`teammates: the working folder ${folder} is not a folder on this machine.`);
  if (!existsSync(join(folder, ".git"))) throw new Error(`teammates: the working folder ${folder} is not a git checkout.`);
  return folder;
}

/**
 * `TEAMMATES_SCREENSHOTS` and `TEAMMATES_SCREENSHOT_PATHS`: the command that photographs the working folder's
 * screens, and the `,`-separated paths (globs) whose change runs it; `undefined` when the command is blank.
 * @throws On a shell operator in the command, or a command with no paths.
 */
export function screenshotCommand(command: string | undefined, paths: string | undefined) {
  const [named] = checkCommandsFrom(command, "TEAMMATES_SCREENSHOTS") ?? [];
  if (named === undefined) return undefined;
  const globs = (paths ?? "").split(",").map((path) => path.trim()).filter((path) => path !== "");
  if (globs.length === 0) throw new Error("TEAMMATES_SCREENSHOT_PATHS: name the paths whose change runs TEAMMATES_SCREENSHOTS, such as packages/teammates/src/**.");
  return { command: named, paths: globs };
}

/**
 * `host`, with each run cut from the working folder's pinned remote's default branch (`remoteDefaultBranch`), asked
 * when a run's source is, not at start: a checkout whose `origin` can't be reached still opens. While the remote
 * can't answer the source rejects, naming it, rather than cut from `HEAD` (a preview branch, say); the next ask
 * tries again, and the first answer is kept. `HEAD` only for a folder that pins no remote.
 */
export function cutFromOriginDefault(host: WorkspaceHost, runsRoot: string, workdir: string): WorkspaceHost {
  let base: Promise<string | undefined> | undefined;
  return {
    ...host,
    source: async (ctx) => {
      const answer = await host.source(ctx);
      if (answer.kind !== "repo") return answer;
      base ??= remoteDefaultBranch(runsRoot, workdir).catch((error: unknown) => {
        base = undefined;
        throw error;
      });
      return { ...answer, baseRef: (await base) ?? "HEAD" };
    },
  };
}

/** The lab's host. @throws When the working folder is missing or not a checkout, or the workers' tree doesn't load. */
export async function openTeammates(options: TeammatesOptions) {
  const workdir = workingFolder(options.workdir);
  const tree = options.tree ?? join(packageRoot(import.meta.url), "workforce");
  // Who each worker hands work to, and who picks the reviewers' tool: a read of the tree the kit installs, claiming nothing.
  const declared = (await readWorkforceFolder({ path: tree, claim: () => undefined })).workers.map((w) => [w.id, w.declared.delegates, w.declared.capabilities] as const);
  const delegates = Object.fromEntries(declared.filter(([, d]) => d === "all" || Array.isArray(d)).map(([id, d]) => [id, d])) as Record<string, "all" | string[]>;
  const mem = system({ model: options.model, working: { capacity: 7 }, episodic: true, semantic: true });
  const agents = codingAgents(options.agentGitHub);
  const workspace = cutFromOriginDefault(localRepoWorkspaceHost({ root: options.runsRoot, repo: workdir, ...(options.setup === undefined ? {} : { setup: options.setup }), ...agents.workspace }), options.runsRoot, workdir);
  const runTimeoutMs = options.runTimeoutMs; // Unset: no lab cap; harness-manager's idle window and default cap govern.
  const checks = { commands: options.checks ?? [], timeoutMs: 10 * 60_000 };
  const harness = options.harness ?? "cursor";
  const models = [...new Set([options.model, ...(options.models ?? [])])];
  const folderProblem = workspace.checkRepository!(workdir, { ignored: ASK_MARKER_IGNORED }).then(
    (answer) => (answer.usable ? null : answer.problem),
    (error: unknown) => `couldn't check the folder: ${errorText(error)}`,
  );
  void folderProblem.then((problem) => problem !== null && console.warn(`teammates: ${problem}`));
  const scripted = options.scriptedHarnessStepMs;
  // Each scripted coder lists two models and says in its answer which id, model and access it ran with: what a goal reads.
  const stubModels = (id: string) => [1, 2].map((n) => ({ id: `${id}-m${n}`, label: `${id} m${n}`, isDefault: n === 1 }));
  const stub = (id: string, label: string): Harness => ({ id, label, agent: scriptedHarness({ stepEveryMs: scripted!, reportsAs: id }).slot, readiness: async () => ({ ready: true }), pass: [], models: async () => ({ status: "models", models: stubModels(id) }) });
  const beside = (index: string) => options.store.replace(/(\.[^./\\]+)?$/, `-${index}$1`);
  const reviewers = githubTrustedReviewers({ operator: options.userId, judgeModel: options.judgeModel ?? REVIEWERS_EDIT_MODEL, holders: declared.filter(([, , c]) => Object.hasOwn((c ?? {}) as object, "githubReviewers")).map(([id]) => id) });
  const githubProblem = gitHubProblem(options.github, options.githubApiUrl === undefined ? {} : { apiUrl: options.githubApiUrl });
  const github = operatorGitHub({ operator: options.userId, token: options.github?.token, reviewers, ...agents.github, ...(options.githubApiUrl === undefined ? {} : { apiUrl: options.githubApiUrl }) });
  let installation: WorkerInstallation | undefined;
  const kits = [
    workforce({
      directory: tree,
      agent: {
        settings: { icon: z.string().optional(), color: z.string().optional() },
        showSettings: ["icon", "color", "model"],
        retiredSettings: ["harness"],
        model: options.model,
        catalog: { ...projectSourceTools(workspace), search: search(), fetch: fetch() },
        uses: [mem.capability.with({ recall: false, connect: false, semantic: true, episodic: true }), reviewers.capability],
        maxSteps: 100,
      },
      routines: { index: sqliteScheduleIndex({ filename: beside("clock") }), providers: [github], poll: { index: sqliteScheduleIndex({ filename: beside("poll") }) } },
      hire: { models },
      github: { provider: github, poll: true },
    }),
    harnesses({
      workspace,
      defaultHarness: harness,
      review: true,
      checks,
      // The screenshot command reaches a pre-installed browser the way the goals do; nothing else of the host's environment.
      ...(options.screenshots === undefined
        ? {}
        : { screenshots: { commands: [options.screenshots], ...(process.env.PLAYWRIGHT_BROWSERS_PATH === undefined ? {} : { env: { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH } }) } }),
      ...(runTimeoutMs === undefined ? {} : { runTimeoutMs }),
      branchPrefix: "teammates/",
      logReadiness: true,
      exposeAccount: options.user === undefined,
      onPullRequestRecorded: reviewers.follow(github),
    }),
    teammates(),
    options.sidebar ?? teammatesSidebar(),
    ...(options.kits ?? []),
  ];
  // Project skills only; search pre-approval permits paths outside the checkout, as the existing Bash tool already does.
  const fill = { [workforce.slots.flows]: { inventory: (on: WorkerInstallation) => ((installation = on), [inventoryWriterFlow]) }, [harnesses.slots.harnesses]: [...(scripted === undefined ? agents.harnesses() : [stub("claude-code", "Claude Code"), stub("codex", "Codex"), stub("cursor", "Cursor")]), ...(options.moreHarnesses ?? [])] };
  // Every UI slot's fills (the sidebar's tabs, items and sheets), built now and listed to the page by a view: a plugin's draws after a restart, with no page build.
  const ui = serveUiFills(await buildUiFills(kits, options.uiFillsDir ?? join(dirname(options.runsRoot), "ui-fills"), { fill }));
  const state = createFlowState({
    kits: [...kits, ui.kit],
    fill,
    flows: [appContextFlow(async () => ({ folder: workdir, folderProblem: await folderProblem, githubProblem: await githubProblem, setup: options.setup?.command.join(" ") ?? null, checks: [...checks.commands], model: options.model, models, harness, delegates, pinned: [...(options.pinned ?? [])] })), ...(options.flows ?? [])],
    stores: { default: { primary: sqliteStores({ filename: options.store }) } },
    durable: true,
    ...(options.dataRoot === undefined ? {} : { dataRoot: options.dataRoot }),
    dispatchDrainTimeoutMs: codingDrainBudgetMs({ ...(runTimeoutMs === undefined ? {} : { runTimeoutMs }), checks, ...(options.screenshots === undefined ? {} : { screenshots: { commands: [options.screenshots] } }) }),
    ...(options.staleThresholdMs === undefined ? {} : { staleSweepThresholdMs: options.staleThresholdMs }),
    resolvePrincipal: (context) => ({ userId: options.user?.(context) ?? options.userId, orgId: LAB_ORG }),
    devtool: { userId: options.userId },
    models: { default: options.model, intents: { utility: [options.utilityModel ?? UTILITY_MODEL] } },
    ...(options.modelResolver === undefined ? {} : { modelResolver: options.modelResolver }),
    adapters: [ui.adapter, ...(options.adapters ?? [])],
  });
  // Each worker's door, where the page reads it: a message that carries a *Code with* pick is sent only to a door listed as taking one.
  await openAppInventory(state, () => installation, { userId: INVENTORY_WRITER, orgId: LAB_ORG });
  return state;
}
