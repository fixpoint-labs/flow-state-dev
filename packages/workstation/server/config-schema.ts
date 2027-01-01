/**
 * The `workstation` kit's `config` (`kit.mts`): Workstation's settings, `.flow-state/settings.json` →
 * `workstation`. The fields that run a command on this machine, choose who runs it, or hand
 * a run the server's keys (`user`, `coding`, `setup`, `checks`, `pass`,
 * `claudeUserSettings`, `codexSandbox`, `codingWorkIn`, `codingLandOn`, `codingModels`) are `trustedOnly`:
 * a folder nobody trusted can't set them.
 */
import { trustedOnly } from "@flow-state-dev/app/kit";
import { parseHarnessPass } from "@flow-state-dev/core/harness";
import { workDestinationSchema } from "@flow-state-dev/harness-manager/kit";
import { checkoutCommandProblem } from "@flow-state-dev/workspace";
import { z } from "zod";
import { CODING_HARNESSES } from "../src/lib/harness-name.ts";
import { MODEL_ID, MODEL_ID_PROBLEM, MODEL_NAME, ROUTES } from "./work-models.ts";

/** What the removed `harness` setting and `WORKSTATION_HARNESS` are refused with. */
export const HARNESS_SETTING_GONE = "is gone: each teammate has a *Preferred coder*, set in *Edit teammate*. Remove this setting.";

/** A line a coding run starts with no shell: one command, refused when it is read, where it was written. */
const command = z
  .string()
  .trim()
  .min(1)
  .superRefine((line, ctx) => {
    const problem = checkoutCommandProblem(line);
    if (problem !== undefined) ctx.addIssue({ code: "custom", message: problem });
  });

/** The names of the server's variables every coding run is handed: each a variable name and none a key for direct model calls, refused where it was written. */
const pass = z
  .array(z.string())
  .superRefine((names, ctx) => {
    const { invalid, direct } = parseHarnessPass(names);
    if (invalid.length > 0) ctx.addIssue({ code: "custom", message: `${invalid.map((name) => JSON.stringify(name)).join(", ")} ${invalid.length === 1 ? "is not a variable name" : "are not variable names"}.` });
    if (direct.length > 0) ctx.addIssue({ code: "custom", message: `${direct.join(", ")} ${direct.length === 1 ? "is a key" : "are keys"} for direct model calls, which no coding agent is handed. Remove ${direct.length === 1 ? "it" : "them"}: a coding agent runs on its own sign-in or its own key, set in Settings under Harnesses.` });
  })
  .transform((names) => [...parseHarnessPass(names).names]);

/** One model, by its id. An `intent/…` or a bare name is refused here: the server refuses to start on it. */
const workModel = z.string().trim().regex(MODEL_ID, MODEL_ID_PROBLEM);

/** A model by its name alone: the maker, then the model, and no account. */
const modelName = z.string().trim().regex(MODEL_NAME, "write each as maker/model, such as openai/gpt-6.1-sol");

/** A model as a coding agent lists it (`claude-sonnet-5-6`): its own id, with no maker in front. */
const agentModel = z.string().trim().min(1);

/**
 * `settings.json` → `workstation`. Every key is optional: an empty object is a working folder. Unknown
 * keys are refused by name, so a misspelled setting never reads as unset.
 */
export const configSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional().describe("The team's name on the sign-in page."),
    address: trustedOnly(z.string().trim().url().startsWith("https://", "starts with https://")).optional().describe("Workstation's own web address, such as `https://team.example.com`, where a browser signing in to an outside service is sent back to. Needed only when you open it from another machine."),
    model: z.string().trim().min(1).optional().describe("The model the team answers on."),
    models: z.array(z.string().trim().min(1)).optional().describe("The models to start from, in place of the ones Workstation ships, each as `maker/model`. An account in front (`openrouter:…`) is dropped: `routeOrder` and `routeFirst` choose it. Unset: the shipped ones, which each release updates."),
    modelsOff: z.array(modelName).optional().describe("Models of that list this install turned off, each as `maker/model`. One that is off is offered nowhere and never called, by a teammate, a plugin or as a backup; a type of work set to it, helper calls included, runs on `model`. The team's own `model` is always on. Settings writes it."),
    modelsAdded: z.array(modelName).optional().describe("Models offered and allowed beside that list, each as `maker/model`. A model on neither is refused. Settings writes it."),
    routeOrder: z
      .array(z.enum(ROUTES))
      .min(1)
      .refine((order) => new Set(order).size === order.length, "names the same one twice")
      .optional()
      .describe("Who is asked to serve a model, in order: `direct` (your own key with the model's maker), `openrouter`, `vercel`. One left out is never asked. Default all three, in that order."),
    routeFirst: z
      .record(modelName, z.enum(ROUTES))
      .optional()
      .describe("Who is asked first for one model, by `maker/model`: a name `routeOrder` takes. The rest of `routeOrder` follows. One that `routeOrder` leaves out is still never asked."),
    backupModels: z
      .array(modelName)
      .optional()
      .describe("Models to answer with when nobody in `routeOrder` can serve the one asked for, in order, each as `maker/model`."),
    utilityModel: workModel.optional().describe("The model for small helper jobs (`intent/utility`). Unset: a small model on the first account in `routeOrder` that has a key, else `model`."),
    planModel: workModel.optional().describe("The model for planning (`intent/plan`). Unset: `model`."),
    synthesizeModel: workModel.optional().describe("The model for combining several texts into one (`intent/synthesize`). Unset: `model`."),
    codeModel: workModel.optional().describe("The model for code written outside a coding task (`intent/code`). Unset: `model`."),
    reasonModel: workModel.optional().describe("The model for hard questions (`intent/reason`). Unset: `model`."),
    coding: trustedOnly(z.boolean()).optional().describe("Whether the team codes: coding agents, worktrees and coding tasks. Off, the team still talks, researches and writes. Default on."),
    harness: z.undefined({ invalid_type_error: `\`harness\` ${HARNESS_SETTING_GONE}` }),
    setup: trustedOnly(command).optional().describe("A command each fresh coding worktree runs first, such as `pnpm install --frozen-lockfile`."),
    checks: trustedOnly(z.array(command)).optional().describe("The commands a coding run must pass before its task is done."),
    pass: trustedOnly(pass).optional().describe("The server's keys every coding run is handed by name, beyond its coding agent's own, such as `LINEAR_API_KEY`."),
    claudeUserSettings: trustedOnly(z.boolean()).optional().describe("Whether Claude Code coding runs also load the operator's own Claude Code settings (`~/.claude`: their CLAUDE.md, skills, agents, plugins, MCP servers), as `claude` does in a terminal. Their hooks stay off. Default off."),
    codexSandbox: trustedOnly(z.boolean()).optional().describe("Whether Codex coding runs are sandboxed: they can read everything but write only their checkout, its git directories and temp folders. The network stays open. Default off: they reach what the server's user can, as Claude Code runs do."),
    githubReads: trustedOnly(z.boolean()).optional().describe("Whether Claude Code's read-only turns, which have no shell, can read GitHub: one GET-only tool for pull requests, issues, checks and Actions runs, and their reviews, comments, files and jobs. It reads as the agents' GitHub account when one is set (`WORKSTATION_AGENT_GITHUB_TOKEN`), else as the operator. It can change nothing on GitHub, and the token never reaches the run, but it reads any repository that account or token can. Default off."),
    codingWorkIn: trustedOnly(workDestinationSchema.shape.workIn).optional().describe("Where a coding task works when it doesn't say: `worktree`, a checkout and branch of its own, or `current-branch`, this folder's own checkout on the branch you have checked out, one task at a time and never over uncommitted changes. Default `worktree`."),
    codingLandOn: trustedOnly(workDestinationSchema.shape.landOn).optional().describe("Where a worktree task's commits go when it doesn't say: `pull-request`, opened when it finishes, or `local-branch`, which stays on this machine. Default `pull-request`."),
    codingModels: trustedOnly(z.record(z.enum(CODING_HARNESSES), z.object({ default: agentModel, simple: agentModel, complex: agentModel }).partial().strict()))
      .optional()
      .describe("The model each coding agent (`claude-code`, `codex`, `cursor`) runs a task on when the task names none: `default`, and `simple` and `complex` for a task its teammate filed as one, each an id that agent lists. `simple` or `complex` left out runs `default`; that left out runs the agent's own default."),
    runTimeoutMs: z.number().int().positive().optional().describe("The wall-clock cap on one coding run, in milliseconds. Unset: a run stops after 20 quiet minutes or 4 hours."),
    user: trustedOnly(z.string().trim().min(1)).optional().describe("Who the page acts as: the folder's operator."),
    devtool: z.boolean().optional().describe("Whether the DevTool has a tab: every session, request, trace and resource of this server, and the actions it takes. Its Resources and Suspensions views, which read past what a page may see, open only where nobody but this machine reaches the server. Default off; a change applies on the next restart."),
    pluginManager: z.boolean().optional().describe("Plugin Manager on the team, the teammate that changes Workstation by writing plugins you apply. Default on; a change applies on the next restart."),
  })
  .strict();
