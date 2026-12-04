/**
 * `commandCheck`: a mode's run is done only when the project's own checks pass.
 *
 * A wrapper over a {@link ModeSpec}, not a stage beside it. The mode's own
 * done check runs first; only when it says done do the commands run, in the
 * run's checkout (`@flow-state-dev/workspace`'s `runCheckoutCommands`). Any red
 * command makes the run *not done*, and the verdict's `reason` names each
 * failure with the end of its output, which the manager adds to the not-done
 * message the board hands the next attempt as `feedback`. Every result goes on
 * the run record; on a done run, on the review's `data` too.
 *
 * The check is evidence for a person, not a grader the agent can't reach: it
 * runs the repository's own scripts, which the agent may have edited.
 *
 * ```ts
 * const mode = commandCheck(
 *   { name: "default", instructions, doneWhen: { check: ({ stopReport }) => stopReport === "finished" } },
 *   { commands: ["pnpm typecheck", "pnpm --filter web test"], timeoutMs: 10 * 60_000 },
 * );
 * ```
 *
 * With `screenshots`, a done run whose changed files match a command's paths
 * is then photographed before and after by the project's own command
 * (`./screenshots`): evidence on the verdict and the review's data, never a
 * reason the run is not done.
 *
 * `harnessSessionFlow`'s `verify` takes the checks' options only (no
 * `screenshots`), and records the results on the turn, without failing it.
 */
import {
  checkoutCommandPassed,
  runCheckoutCommands,
  type CheckoutCommandResult,
} from "@flow-state-dev/workspace";
import { z } from "zod";
import { assertScreenshotOptions, captureScreenshots, type ScreenshotOptions } from "./screenshots";
import { NETWORK_CALL_TIMEOUT_MS } from "./timeouts";
import type { CompletionRunContext, ModeDoneVerdict, ModeSpec, PromptRunContext } from "./manager";

/** One check's result, as it is recorded: the command, how it ended, and the end of its output. */
export const commandCheckResultSchema = z.object({
  command: z.string(),
  exitCode: z.number().nullable(),
  timedOut: z.boolean(),
  skipped: z.boolean(),
  durationMs: z.number(),
  tail: z.string(),
});
export type CommandCheckResult = CheckoutCommandResult;

/**
 * The commands to run: a list, or a resolver the run's context is handed (`projectChecks()`).
 * With `inBrief`, a resolver is also called when the brief is built, where `stopReport`,
 * `answer` and `baseCommit` are `null`: it must not read them to leave a check out.
 */
export type CommandCheckCommands<TContext> =
  | readonly string[]
  | ((context: TContext) => readonly string[] | Promise<readonly string[]>);

/** The reason a check gives when its time was up before its commands could start. */
const CHECK_TIME_UP = "The completion check ran out of time before its commands could run.";

/** Options for {@link commandCheck} and `harnessSessionFlow`'s `verify`. */
export interface CommandCheckOptions<TContext = CompletionRunContext> {
  /** The commands, in order. An empty list runs nothing and passes. */
  commands: CommandCheckCommands<TContext>;
  /** The wall clock for all of them together, in milliseconds. */
  timeoutMs: number;
  /** Variables to set for the commands. They never inherit the host's whole environment: only `PATH`, `HOME`, locale, proxy and CA settings are passed. */
  env?: Record<string, string>;
  /**
   * Name the commands in the brief too: `commandCheck` adds a section to the
   * mode's instructions, and `harnessSessionFlow` to each turn's, saying these run
   * after the agent and asking it to run them first and report each with its
   * result. Read from the same `commands`, so the brief names exactly what
   * runs. A resolver is then also handed the prompt's context, before the run:
   * for `commandCheck`, the run's context with `stopReport`, `answer` and
   * `baseCommit` all `null`. A resolver must not read them to leave a check
   * out of the brief, or the brief names fewer checks than run.
   * Off by default: the prompt is the mode's own.
   */
  inBrief?: boolean;
}

/**
 * The brief's section naming `commands`, or `undefined` for none. `decides`
 * says a red one keeps the task from being done (`commandCheck`); without it
 * the results are recorded for a person (`harnessSessionFlow`'s `verify`).
 * @internal
 */
export function commandChecksBriefSection(commands: readonly string[], decides: boolean): string | undefined {
  if (commands.length === 0) return undefined;
  return [
    "# The checks",
    "",
    decides
      ? "When you finish, these commands run where you work, and they decide whether the task is done:"
      : "When you finish, these commands run where you work, and their results are recorded as the check of your work:",
    "",
    ...commands.map((command) => `- \`${command}\``),
    "",
    "If you change code, run each of them first and fix what they show. In your report, name each by its command, with its result.",
  ].join("\n");
}

/** Whether every check passed. An empty list passes. */
export function commandChecksPassed(results: readonly CommandCheckResult[]): boolean {
  return results.every(checkoutCommandPassed);
}

/** "Checks 2/3 passed": how many of `results` passed. */
export function commandChecksSummary(results: readonly CommandCheckResult[]): string {
  return `Checks ${results.filter(checkoutCommandPassed).length}/${results.length} passed`;
}

/** Why a result is red, in a few words. */
function failureOf(result: CommandCheckResult): string {
  if (result.skipped) return "was skipped: the checks ran out of time before it";
  if (result.timedOut) return `ran out of time after ${result.durationMs}ms and was stopped`;
  if (result.exitCode === null) return "was not run";
  return `exited ${result.exitCode}`;
}

/**
 * The next attempt's words for the red checks: each command, why it is red,
 * and the end of its output. `undefined` when all passed.
 */
export function commandChecksFailure(results: readonly CommandCheckResult[]): string | undefined {
  const red = results.filter((result) => !checkoutCommandPassed(result));
  if (red.length === 0) return undefined;
  const lines = [`${commandChecksSummary(results)}.`];
  for (const result of red) {
    lines.push("", `\`${result.command}\` ${failureOf(result)}.`);
    if (result.tail.trim() !== "") lines.push("```", result.tail.trimEnd(), "```");
  }
  return lines.join("\n");
}

/** Check the options once, at construction, so a typo fails the host and not a task. @internal */
export function assertCommandCheckOptions(options: CommandCheckOptions<unknown>, who: string): void {
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs <= 0) {
    throw new Error(`[harness-manager] ${who}'s timeoutMs must be a positive whole number of milliseconds; got ${options.timeoutMs}.`);
  }
  if (typeof options.commands !== "function" && !Array.isArray(options.commands)) {
    throw new Error(`[harness-manager] ${who}'s commands must be a list of commands or a function that answers one.`);
  }
}

/**
 * Run the checks `options` names in `cwd`, resolving the commands from `context`.
 *
 * Shared by {@link commandCheck} and `harnessSessionFlow`'s `verify`, so the
 * two run commands one way.
 */
export async function runCommandChecks<TContext>(
  options: CommandCheckOptions<TContext>,
  cwd: string,
  context: TContext,
  signal?: AbortSignal,
): Promise<CommandCheckResult[]> {
  const commands = typeof options.commands === "function" ? await options.commands(context) : options.commands;
  if (commands.length === 0) return [];
  return runCheckoutCommands({
    cwd,
    commands,
    timeoutMs: options.timeoutMs,
    ...(options.env !== undefined ? { env: options.env } : {}),
    ...(signal !== undefined ? { signal } : {}),
  });
}

/** {@link commandCheck}'s options: the checks, and the screenshots a done run's changes are photographed with. */
export interface CommandCheckModeOptions extends CommandCheckOptions {
  /**
   * After the commands pass, photograph the screens a run's changes touch,
   * before (at its base) and after (at its head), with the project's own
   * command. Only when a changed file matches a command's `paths`. Its own
   * `timeoutMs` is added to the check's bound. Absent: no capture.
   */
  screenshots?: ScreenshotOptions;
}

/**
 * The mode, done only when its own check and then `options.commands` pass.
 *
 * Sets the mode's `doneWhen.timeoutMs` to its own bound plus `timeoutMs` (plus
 * `screenshots.timeoutMs`), so the manager waits long enough. Pass the same
 * number to `harnessDrainBudgetMs({ doneTimeoutMs })` so a shutdown waits for
 * it too.
 *
 * @throws At construction, on a `timeoutMs` that isn't a positive whole number.
 */
export function commandCheck(mode: ModeSpec, options: CommandCheckModeOptions): ModeSpec {
  assertCommandCheckOptions(options as CommandCheckOptions<unknown>, "commandCheck");
  if (options.screenshots !== undefined) assertScreenshotOptions(options.screenshots as ScreenshotOptions<unknown>, "commandCheck");
  const own = mode.doneWhen.timeoutMs ?? NETWORK_CALL_TIMEOUT_MS;
  return {
    ...mode,
    ...(options.inBrief === true
      ? {
          instructions: async (run: PromptRunContext): Promise<string> => {
            const prompt = await mode.instructions(run);
            // Before the run: no report, answer or base yet, so a resolver that reads them names its whole list.
            const context: CompletionRunContext = { ...run, stopReport: null, answer: null, baseCommit: null };
            const commands = typeof options.commands === "function" ? await options.commands(context) : options.commands;
            const section = commandChecksBriefSection(commands, true);
            return section === undefined ? prompt : `${prompt}\n\n${section}`;
          },
        }
      : {}),
    doneWhen: {
      ...mode.doneWhen,
      timeoutMs: own + options.timeoutMs + (options.screenshots?.timeoutMs ?? 0),
      check: async (run: CompletionRunContext): Promise<ModeDoneVerdict> => {
        const before = readVerdict(await mode.doneWhen.check(run));
        if (!before.done) return before;
        // The manager aborts the signal when the check's time is up, then lets
        // the checkout go: a check that is late starts nothing, and a running
        // command is stopped (skipped / timed out, so the run is not done).
        if (run.signal?.aborted === true) return { done: false, reason: CHECK_TIME_UP };
        const results = await runCommandChecks(options, run.workspacePath, run, run.signal);
        const checks = [...(before.checks ?? []), ...results];
        const failure = commandChecksFailure(results);
        if (failure !== undefined) return { done: false, reason: before.reason === undefined ? failure : `${before.reason}\n\n${failure}`, checks };
        // Only once the checks passed, so a run sent back is never photographed.
        const screenshots = options.screenshots === undefined ? undefined : await captureScreenshots(options.screenshots, run);
        return { ...before, checks, ...(screenshots === undefined ? {} : { screenshots }) };
      },
    },
  };
}

/** A mode's done check's answer, as the manager reads it: a boolean is a verdict with no reason. */
export function readVerdict(answer: boolean | ModeDoneVerdict): ModeDoneVerdict {
  return typeof answer === "boolean" ? { done: answer } : answer;
}
