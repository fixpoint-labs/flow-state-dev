/** The lab's server, from package pieces: the README's "The host" says what each piece is for and what each option sets. */
import type { GitHubAccount, Harness } from "@flow-state-dev/core/harness";
import { dirname, join, resolve } from "node:path";
import { utility, type KitInstance } from "@flow-state-dev/core";
import { buildUiFills, serveUiFills } from "@flow-state-dev/app/host";
import { itemRenderers } from "@flow-state-dev/app/kit";
import type { ModelResolver, PrincipalResolutionContext } from "@flow-state-dev/core/types";
import { createFlowState } from "@flow-state-dev/engine";
import { ASK_MARKER_IGNORED, scriptedHarness, type ScreenshotCommand } from "@flow-state-dev/harness-manager";
import { CODER_FLOW, codingDrainBudgetMs, codingTaskChanges, harnesses } from "@flow-state-dev/harness-manager/kit";
import { system } from "@flow-state-dev/memory";
import { sqliteScheduleIndex, sqliteStores } from "@flow-state-dev/store-sqlite";
import { fetch, search } from "@flow-state-dev/tools";
import { connectors } from "@flow-state-dev/tools/connectors";
import { github as gitHubKit, githubTrustedReviewers, operatorGitHub, type OperatorGitHubTokenRead } from "@flow-state-dev/github";
import { runProjectLookup, type WorkerInstallation } from "@flow-state-dev/workforce";
import { projectSourceTools } from "@flow-state-dev/projects";
import { workItems } from "@flow-state-dev/work-items";
import { workforce } from "@flow-state-dev/workforce/kit";
import type { FolderSources } from "@flow-state-dev/engine/folder";
import { checkCommandsFrom, type WorkspaceSetup } from "@flow-state-dev/workspace";
import { z } from "zod";
import { appContextFlow, gitHubProblem } from "./flows/lab-context.mts";
import { codingAgents, passedKeys } from "./src/lib/coding-harnesses.ts";
import { LEAD_WORKER } from "./src/lib/roster.ts";
import { errorText, modelKey } from "@flow-state-dev/core/helpers";
import type { CodingState } from "./server/coding-state.ts";
import { codersMixin, codingPlaceOf, type CodingPlaceOptions } from "./server/coders.ts";
import { codingOffMixin, codingWorkspace } from "./server/coding-off.ts";
import { packageRoot } from "./server/package-root.ts";
import { LOOK, openBuiltInTeam, type PluginManagerHost } from "./server/built-in-team.ts";
import { offeredMentions } from "./server/mentions.ts";
import { mainSessionResolver, sessionMixins } from "./server/main-session.ts";
import { canReply, namesGateway } from "./server/model-list.ts";
import { JUDGE_MODEL, MODEL_NAME, ROUTES, UTILITY_MODEL } from "./server/work-models.ts";
import { coder, work, workstation, workstationSidebar } from "./kit.mts";

/** The one organization every request of the lab is taken under. */
const LAB_ORG = "teammates-lab"; // Stored: every conversation is kept under it, so it keeps the name it was made with.

/** What {@link openWorkstation} builds the host from; the README's "The host" says what each sets. */
export interface WorkstationOptions extends CodingPlaceOptions {
  store: string;
  model: string;
  /** The only models the app calls (`createModelResolver`'s `allow`) beside `model`, and the ones a teammate can be given with it. A function is asked each time, for a list that changes while the server runs. Unset: any is called, and a teammate can be given `model`. */
  models?: readonly string[] | (() => readonly string[]);
  userId: string; user?: (context: PrincipalResolutionContext) => string | undefined;
  /** The folder the team works in: the repository's top when one holds it, else the folder Workstation opened. */
  workdir: string;
  /** Whether coding is on, as `codingState` resolved it at start. Unset: on, in `workdir`, a checkout the caller vouches for. */
  coding?: CodingState;
  runsRoot: string;
  /** The app's data root (`.flow-state/data/workstation/`), handed to the runtime. Unset: the runtime's own default. */
  dataRoot?: string;
  /** Settings a `WORKSTATION_*` variable pins, for the Settings screen to show as pinned. */
  pinned?: readonly { setting: string; variable: string; value: unknown }[];
  tree?: string; runTimeoutMs?: number;
  setup?: WorkspaceSetup;
  checks?: readonly string[];
  screenshots?: ScreenshotCommand;
  scriptedHarnessStepMs?: number;
  /** Harnesses beside the lab's own: a check's, such as a scripted plan harness. */
  moreHarnesses?: readonly Harness[];
  staleThresholdMs?: number;
  modelResolver?: ModelResolver;
  github?: OperatorGitHubTokenRead;
  /**
   * The model each type of work runs on (`intent/<name>`), by intent: `utility` is helper calls (a consult, a
   * title), by default `openai/gpt-6-luna`. One with none, or whose model no key reaches, runs on `model`. Of several, one not on the `models` list, so also one turned off, is passed over.
   */
  workModels?: Readonly<Record<string, string | readonly string[]>>;
  /** The providers called on this server's own keys, by maker. Unset: whatever core finds by its keys. */
  providers?: Readonly<Record<string, unknown>>;
  /** The key each of `providers` was built with, by maker, so what it is used for is counted by its last four characters. */
  providerKeys?: Readonly<Record<string, string>>;
  /** Who is asked to serve a model, in order (`createModelResolver`'s `routeOrder`). Default your own keys, OpenRouter, Vercel. */
  routeOrder?: readonly string[];
  /** A model's own first account, by model (`createModelResolver`'s `routeFirst`). */
  routeFirst?: Readonly<Record<string, string>>;
  /** The models that answer when nobody in `routeOrder` can serve the one asked for. */
  backupModels?: readonly string[];
  /** The evaluation model the trusted reviewers' edit check and the outside text check run on. Default the gateway's `typesafe-ai/jev`; the team's model answers for the second when this one can't. */
  judgeModel?: string;
  githubApiUrl?: string;
  agentGitHub?: GitHubAccount; /** Names of the server's keys every coding run gets (`workstation.pass` / `WORKSTATION_PASS`). */ pass?: readonly string[];
  /** Claude Code runs also load the operator's own `~/.claude` settings (`workstation.claudeUserSettings`). Default off. */
  claudeUserSettings?: boolean; /** Claude Code's read-only runs can read GitHub, GET only, on the operator's token (`workstation.githubReads`). Default off. */ githubReads?: boolean;
  /** Codex runs write only their checkout, its git directories and temp folders (`workstation.codexSandbox`). Default off. */
  codexSandbox?: boolean; /** The app's own web address (`workstation.address`), where a connector's sign-in comes back to. */ address?: string;
  /** Opens the engine's debug reads, which show a caller everything the server holds: only for a server nobody but this machine reaches. Otherwise they are as the `FSDEV_DEBUG_*` variables of whoever started it say. */
  debugReads?: boolean;
  /** Flows served beside the lab's own: an app folder's admin flow. */
  flows?: NonNullable<Parameters<typeof createFlowState>[0]["flows"]>;
  /** Routes served beside the flows, as transport adapters: an app folder's keys route. */
  adapters?: Parameters<typeof createFlowState>[0]["adapters"];
  /** Kits installed beside the lab's own, such as a plugin's that fills the `workstation` kit's slots; and the plugins this start turned off, by name, for the page to say. */
  kits?: readonly KitInstance[]; pluginsTurnedOff?: readonly string[];
  /** The user's and the folder's `.flow-state/`, read beside the built-in team (`server/built-in-team.ts`). Unset: none. */
  folders?: FolderSources;
  /** The default sidebar's built-in sections. Default `workstationSidebar()`; `workstationSidebar().without(workstation.slots.sections, key)` withholds one. */
  sidebar?: KitInstance;
  /** The coding part of the teammate forms. Default `coder()`; `coder().without(workstation.slots.workerSettings, "coder")` leaves it out. */
  coder?: KitInstance;
  /** Where the UI slots' fills are built at start, emptied first. Default `ui-fills` beside `runsRoot`. */
  uiFillsDir?: string;
  /** Plugin Manager: on unless the setting turns it off, and the folder it writes its drafts in. */
  pluginManager?: PluginManagerHost;
}

/**
 * `WORKSTATION_SCREENSHOTS` and `WORKSTATION_SCREENSHOT_PATHS`: the command that photographs the working folder's
 * screens, and the `,`-separated paths (globs) whose change runs it; `undefined` when the command is blank.
 * @throws On a shell operator in the command, or a command with no paths.
 */
export function screenshotCommand(command: string | undefined, paths: string | undefined) {
  const [named] = checkCommandsFrom(command, "WORKSTATION_SCREENSHOTS") ?? [];
  if (named === undefined) return undefined;
  const globs = (paths ?? "").split(",").map((path) => path.trim()).filter((path) => path !== "");
  if (globs.length === 0) throw new Error("WORKSTATION_SCREENSHOT_PATHS: name the paths whose change runs WORKSTATION_SCREENSHOTS, such as packages/workstation/src/**.");
  return { command: named, paths: globs };
}

/** The lab's host. @throws When the workers' tree doesn't load, or on the retired `pullRequestReview`. */
export async function openWorkstation(options: WorkstationOptions) {
  if (Object.hasOwn(options, "pullRequestReview")) throw new Error("openWorkstation no longer takes `pullRequestReview`: the Pull Request workstream is gone. Remove it; a coding task still hears its pull request.");
  const workdir = resolve(options.workdir);
  const coding: CodingState = options.coding ?? { on: true, repository: workdir };
  const tree = options.tree ?? join(packageRoot(import.meta.url), "workforce");
  const folders: FolderSources = options.folders ?? { scopes: [] };
  const team = await openBuiltInTeam(tree, folders, { ...options.pluginManager, model: options.model }, coding);
  const mem = system({ model: options.model, working: { capacity: 7 }, episodic: true, semantic: true });
  // Coding off withholds: no agent's package loaded, no worktree cut (`server/coding-off.ts`).
  // One check for every way text from outside reaches a worker; the team's model answers when the check's own can't (no key, an outage).
  const outsideText = utility.outsideTextCheck({ model: [...new Set([options.judgeModel ?? JUDGE_MODEL, options.model])] });
  const agents = coding.on ? await codingAgents(options.agentGitHub, options.pass, { claudeUserSettings: options.claudeUserSettings === true, codexSandbox: options.codexSandbox === true, ...(options.githubReads === true ? { githubReads: { token: options.github?.token, ...(options.githubApiUrl === undefined ? {} : { apiUrl: options.githubApiUrl }) } } : {}), outsideText }) : undefined;
  const workspace = codingWorkspace(coding, { runsRoot: options.runsRoot, workdir, live: { userId: options.userId }, ...(options.setup === undefined ? {} : { setup: options.setup }), ...(agents === undefined ? {} : { agents: agents.workspace }) });
  const runTimeoutMs = options.runTimeoutMs; // Unset: no lab cap; harness-manager's idle window and default cap govern.
  const destination = codingPlaceOf(options);
  const checks = { commands: options.checks ?? [], timeoutMs: 10 * 60_000 };
  // The team's own first: Settings can save another and turn this one off, and this server answers on it until it restarts.
  const listed = () => [...new Set([options.model, ...(typeof options.models === "function" ? options.models() : (options.models ?? []))])];
  const models = () => listed().filter(canReply);
  const routeOrder = options.routeOrder ?? ROUTES;
  // Coding off: no repository check.
  const folderProblem = !coding.on ? Promise.resolve(null) : workspace.checkRepository!(workdir, { ignored: ASK_MARKER_IGNORED }).then(
    (answer) => (answer.usable ? null : answer.problem),
    (error: unknown) => `couldn't check the folder: ${errorText(error)}`,
  );
  void folderProblem.then((problem) => problem !== null && console.warn(`workstation: ${problem}`));
  const scripted = options.scriptedHarnessStepMs;
  // Each scripted coder lists two models and says in its answer which id, model and access it ran with: what a goal reads.
  const stubModels = (id: string) => [1, 2].map((n) => ({ id: `${id}-m${n}`, label: `${id} m${n}`, isDefault: n === 1 }));
  const stub = (id: string, label: string): Harness => ({ id, label, agent: scriptedHarness({ stepEveryMs: scripted!, reportsAs: id }).slot, readiness: async () => ({ ready: true }), pass: [], models: async () => ({ status: "models", models: stubModels(id) }) });
  const beside = (index: string) => options.store.replace(/(\.[^./\\]+)?$/, `-${index}$1`);
  const reviewers = githubTrustedReviewers({ operator: options.userId, judgeModel: options.judgeModel ?? JUDGE_MODEL, holders: team.holders("githubReviewers") });
  const githubProblem = gitHubProblem(options.github, options.githubApiUrl === undefined ? {} : { apiUrl: options.githubApiUrl });
  const github = operatorGitHub({ operator: options.userId, token: options.github?.token, reviewers, outsideText, ...agents?.github, ...(options.githubApiUrl === undefined ? {} : { apiUrl: options.githubApiUrl }) });
  let installation: WorkerInstallation | undefined;
  const kits = [
    workforce({
      agent: {
        settings: { ...LOOK, suggestions: z.array(z.string().trim().min(1)).max(3).optional(), preferredCoder: z.string().trim().min(1).nullable().optional() },
        showSettings: ["icon", "color", "avatar", "model", "suggestions", "preferredCoder"],
        retiredSettings: ["harness", { name: "model", drops: namesGateway }],
        model: options.model,
        catalog: { ...projectSourceTools(runProjectLookup, workspace), search: search({ outsideText }), fetch: fetch({ outsideText }) },
        uses: [mem.mixin.with({ recall: false, connect: false, semantic: true, episodic: true }), reviewers.mixin, ...sessionMixins, ...(coding.on ? [codersMixin(() => installation, destination, options.codingModels)] : [codingOffMixin(coding)])],
        maxSteps: 100,
      },
      routines: { index: sqliteScheduleIndex({ filename: beside("clock") }), providers: [github], poll: { index: sqliteScheduleIndex({ filename: beside("poll") }) } },
      hire: { models, routeOrder, routeFirst: options.routeFirst }, messages: { resolveSession: mainSessionResolver(() => installation) },
    }),
    workItems({ judgeModel: options.judgeModel ?? JUDGE_MODEL, contact: LEAD_WORKER, ...(coding.on ? { coding: { flow: CODER_FLOW, changes: codingTaskChanges() } } : {}) }),
    gitHubKit({ provider: github, poll: true, ...(coding.on ? { coding: { flow: CODER_FLOW } } : {}) }),
    harnesses({
      ...(coding.on ? { workspace } : {}),
      review: true,
      destination, models: options.codingModels,
      checks,
      // The screenshot command reaches a pre-installed browser the way the goals do; nothing else of the host's environment.
      ...(options.screenshots === undefined ? {} : { screenshots: { commands: [options.screenshots], ...(process.env.PLAYWRIGHT_BROWSERS_PATH === undefined ? {} : { env: { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH } }) } }),
      ...(runTimeoutMs === undefined ? {} : { runTimeoutMs }),
      branchPrefix: "workstation/",
      removeWorktrees: { afterMs: 24 * 60 * 60_000 }, // A day: a plugin reads a task's files as it ends, and you may still open them.
      logReadiness: coding.on,
      exposeAccount: options.user === undefined,
      onPullRequestRecorded: reviewers.follow(github, { unlisted: LEAD_WORKER }),
    }),
    workstation(), options.sidebar ?? workstationSidebar(), options.coder ?? coder(), work(),
    itemRenderers(), connectors(options.address === undefined ? {} : { address: options.address }), // a plugin's card for its own data type (`PluginCards`), and its outside service's tools
    ...(options.kits ?? []),
  ];
  // Adds no flow: how the coders' line reads the roster is the installation the kit hands a `flows` fill.
  // Project skills only; search pre-approval permits paths outside the checkout, as the existing Bash tool already does.
  const fill = { ...team.fill, [workforce.slots.flows]: { installation: (on: WorkerInstallation) => ((installation = on), []) }, ...(agents === undefined ? {} : { [harnesses.slots.harnesses]: [...(scripted === undefined ? agents.harnesses() : [stub("claude-code", "Claude Code"), stub("codex", "Codex"), stub("cursor", "Cursor")]), ...(options.moreHarnesses ?? [])] }) };
  // Every UI slot's fills (the sidebar's tabs, items and sheets), built now and listed to the page by a view: a plugin's draws after a restart, with no page build.
  const ui = serveUiFills(await buildUiFills(kits, options.uiFillsDir ?? join(dirname(options.runsRoot), "ui-fills"), { fill }));
  team.listSlots(kits, fill, options.kits ?? []); // what Plugin Manager's slot tools list
  const state = createFlowState({
    kits: [offeredMentions(kits, fill), ...kits, ui.kit], // first: see there
    folders,
    fill,
    flows: [appContextFlow(async () => ({ folder: coding.repository === null ? null : workdir, folderProblem: await folderProblem, coding: coding.on ? { on: true } : { on: false, reason: coding.reason, remedy: coding.remedy }, githubProblem: await githubProblem, setup: options.setup?.command.join(" ") ?? null, checks: [...checks.commands], pass: passedKeys(options.pass), model: options.model, models: models(), routeOrder, routeFirst: options.routeFirst, delegates: team.delegates, plugins: team.plugins, pluginsTurnedOff: [...(options.pluginsTurnedOff ?? [])], pinned: [...(options.pinned ?? [])] })), ...(options.flows ?? [])],
    stores: { default: { primary: sqliteStores({ filename: options.store }) } },
    durable: true,
    ...(options.dataRoot === undefined ? {} : { dataRoot: options.dataRoot }),
    dispatchDrainTimeoutMs: codingDrainBudgetMs({ ...(runTimeoutMs === undefined ? {} : { runTimeoutMs }), checks, ...(options.screenshots === undefined ? {} : { screenshots: { commands: [options.screenshots] } }) }),
    ...(options.staleThresholdMs === undefined ? {} : { staleSweepThresholdMs: options.staleThresholdMs }),
    resolvePrincipal: (context) => ({ userId: options.user?.(context) ?? options.userId, orgId: LAB_ORG }),
    devtool: { userId: options.userId },
    ...(options.debugReads === true ? { debugEndpointsEnabled: true, debugAllowAnonymousLocal: true } : {}), // a page's own GETs carry no Origin
    // What a flow with no model of its own names, a plugin's included: `intent/chat` is the team's model, the rest are the types of work in Settings.
    models: { default: options.model, routeOrder: [...routeOrder], backupModels: [...(options.backupModels ?? [])], routeFirst: { ...options.routeFirst }, ...(options.models === undefined ? {} : { allow: () => listed().map(modelKey).filter((id) => MODEL_NAME.test(id)) }), ...(options.providers === undefined ? {} : { providers: options.providers }), ...(options.providerKeys === undefined ? {} : { keys: { ...options.providerKeys } }), intents: Object.fromEntries(Object.entries({ utility: UTILITY_MODEL, ...options.workModels, chat: options.model }).map(([intent, model]) => [intent, [model].flat()])) },
    ...(options.modelResolver === undefined ? {} : { modelResolver: options.modelResolver }),
    adapters: [ui.adapter, ...(options.adapters ?? [])],
  });
  await state.getRuntime(); // A folder or plugin the install refuses stops the start, naming it, rather than answering 500.
  return state;
}
