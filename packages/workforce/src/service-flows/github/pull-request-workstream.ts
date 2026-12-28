// FIX-3315 (epic FIX-3307 D3, ER-7).
/**
 * The Pull Request workstream: every pull request a coding task opens, reviewed to its merge.
 *
 * `pullRequestWorkstream({ reviewers, github })` is a workstream of three milestones, each named for
 * what it achieves:
 *
 * - **`reviewed`**: the app's reviewers (`reviewers`) judge the pull request's current head, side by side,
 *   and the workstream posts what they say as one GitHub review (`./pull-request-review`). Its judge passes
 *   once the app's own review is on the current head: nobody else's counts. When the review
 *   couldn't be made, or GitHub can't be read, the user is asked at once, with the reason; when the
 *   head moved while it was reviewed, it goes again.
 * - **`checksGreen`**: its judge reads the current head's required checks as a whole, on entry and
 *   on each event (what the base branch requires by classic protection and by rulesets, each by
 *   every page of the head's check runs and commit statuses): it passes only when every one has
 *   passed, waits while any runs, and on red waits for the push. A branch that requires none needs
 *   every check on the head green, and at least one: a head no check has reported on may be one
 *   whose CI hasn't started. Where what it requires can't be read it waits for the merge. One run's
 *   conclusion is never its verdict.
 * - **`merged`**: its judge waits for the merge, and the workstream is done.
 *
 * From any of them, a head the app hasn't reviewed (a push) goes back to `reviewed`, three rounds at
 * most ({@link REVIEW_ROUNDS}); past them the user is asked: one more round, or stop. A close
 * unmerged ends it not done. Every judge reads GitHub as the workstream's user, never an event's
 * words: a delivered event only says when to look again.
 *
 * The workstream tells the coding task only what GitHub can't: that the loop reached its cap and
 * the user is asked, and the user's answer. Each is a `"service"` steer, keyed, to the
 * recording session's open task, read when it is sent, so a follow-up task in that session takes
 * over. Reviews, CI and the close reach the task on its own follow.
 *
 * `followPullRequest({ workstream })` opens one per pull request, in the session that recorded it,
 * for a run that works a task. `endTaskWorkstreams` ends a failed or cancelled task's ones.
 * `pullRequestWorkstreamKit` is the workstream with the workstreams kit that serves it, for a host.
 */
import { handler, sequencer } from "@flow-state-dev/core";
import { errorText } from "@flow-state-dev/core/helpers";
import { dispatchThroughSeam, requestHostOf } from "@flow-state-dev/core/internal";
import type { BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import { tasksInSession } from "@flow-state-dev/orchestration/internal";
import { isTerminalStatus } from "@flow-state-dev/orchestration/tasks";
import {
  defineWorkstream,
  judgementSchema,
  milestoneInputSchema,
  WORKSTREAM_FLOW,
  workstreams,
  type DefinedWorkstream,
  type MilestoneInput,
  type WorkstreamAnswer,
  type WorkstreamQuestion,
} from "@flow-state-dev/workstreams";
import { z } from "zod";
import { conversationLedgerAt, conversationLedgerResources } from "../../conversation-board/ledger";
import { startOwedEventTurn } from "../../conversation-board/steer-turn-start";
import { messageReceivedEntry, messageReceivedSchema, type MessageReceived } from "../../messages/message-received-entry";
import { sha256Hex } from "../../sha256-hex";
import type { WorkerInstallation } from "../../workers/installation";
import { appReviewResources } from "../../subscriptions/app-reviews";
import { subscriptionsOf } from "../../subscriptions/rows";
import { lastPageOf, MAX_PAGES, type GitHubCall } from "./poll";
import { appReviewed, pullRequestReviewAct, readPullRequest, reviewFailed, type NamedPullRequestReviewer, type PullRequestReviewGitHub } from "./pull-request-review";
import { patientCall } from "./request";

/** The Pull Request workstream's name. */
export const PULL_REQUEST_WORKSTREAM = "pull-request";

/**
 * How many times `reviewed` may run before the user is asked. Every steer counts against the
 * task's steer limit (20), GitHub's wakes included: three rounds of a review wake and a CI wake,
 * plus the cap and the answer, stay near 10.
 */
const REVIEW_ROUNDS = 3;

/** Who the workstream's steers are from, as the task reads them. */
const STEER_SENDER = "workstream:pull-request";

/** What a Pull Request workstream is opened with: the pull request, and where its task is. Server-written by `followPullRequest`. */
const pullRequestWorkstreamInputSchema = z.object({
  owner: z.string().min(1),
  name: z.string().min(1),
  number: z.number().int().positive(),
  url: z.string(),
  /** The session that recorded the pull request: its open task is the one steered. */
  recordedIn: z.string().min(1),
  /** The session whose task board that task is on, or null when the recording run had none to name. */
  board: z.string().min(1).nullable(),
});
export type PullRequestWorkstreamInput = z.infer<typeof pullRequestWorkstreamInputSchema>;

/** What {@link pullRequestWorkstream} is built with. */
export interface PullRequestWorkstreamOptions {
  /**
   * The app's reviewers, one or more: each a block that reads a pull request's diff and returns a summary
   * and findings, and the name the review gives it. The workstream reads the diff, asks them all, posts
   * one review with what every one found and records it, so the coding task hears it once.
   */
  readonly reviewers: readonly NamedPullRequestReviewer[];
  /** GitHub, as the workstream's user: `githubSubscriptionProvider`'s or `operatorGitHub`'s. */
  readonly github: PullRequestReviewGitHub;
}

/** The pull request as a judge reads it from GitHub. */
interface PullRequestRead {
  readonly head: string;
  readonly state: "open" | "closed" | "merged";
  /** Whether the app has reviewed the current head. */
  readonly reviewedHead: boolean;
  /** The head's checks that count ({@link checksOf}), as a whole: `green` when every one passed, `running` while any runs or none has reported, `red` when one failed, `unknown` when what the base branch requires, or the head's checks, can't be read. Read only for the judge that asks (`checksGreen`). */
  readonly checks?: "green" | "running" | "red" | "unknown";
}

const list = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? value.filter((v) => typeof v === "object" && v !== null) : []);

/** The conclusions a passing check ends with. */
const PASSED = new Set(["success", "neutral", "skipped"]);

/** Read the pull request in `input` from GitHub, as the running user, its checks only `withChecks`. @throws when GitHub can't be read. */
async function readForJudge(call: GitHubCall, ctx: BlockContext, input: PullRequestWorkstreamInput, withChecks: boolean): Promise<PullRequestRead> {
  const { head, base, state } = await readPullRequest(call, ctx, input);
  const reviewedHead = await appReviewed(call, ctx, input, head);
  if (!withChecks) return { head, state, reviewedHead };
  return { head, state, reviewedHead, checks: state === "open" && head !== "" ? await checksOf(call, ctx, `/repos/${input.owner}/${input.name}`, head, base) : "running" };
}

/** Every page of the list at `path` (the body itself, or its items under `key`), or `undefined` past {@link MAX_PAGES} or when GitHub won't answer. */
async function everyPage(call: GitHubCall, ctx: BlockContext, path: string, key?: string): Promise<Array<Record<string, unknown>> | undefined> {
  const items: Array<Record<string, unknown>> = [];
  let last = 1;
  for (let page = 1; page <= last; page += 1) {
    if (page > MAX_PAGES) return undefined;
    const res = await call(ctx, page === 1 ? path : `${path}&page=${page}`);
    if (res === undefined || !res.ok) return undefined;
    const body: unknown = await res.json();
    items.push(...list(key === undefined ? body : (body as Record<string, unknown>)[key]));
    last = Math.max(last, lastPageOf(res.headers.get("link")) ?? last);
  }
  return items;
}

/** The rules that hold a merge on checks they don't name: whether those passed can't be told from the head. */
const UNNAMED_CHECK_RULES = new Set<unknown>(["workflows", "code_scanning", "code_quality", "code_coverage"]);

/** A check by name, and the id of the one app that may report it when the base branch binds it to one. */
type RequiredCheck = { name: string; app?: number };

/** A required check as either source gives it: GitHub says any app with no id, or with -1. */
const requiredCheck = (name: unknown, app: unknown): RequiredCheck => ({ name: String(name), ...(typeof app === "number" && app !== -1 ? { app } : {}) });

/**
 * The checks a merge to `base` requires, by classic protection and by every active ruleset; empty
 * when it requires none, `undefined` when either can't be read or a rule names no check. Both are
 * reads a token that is no admin's may make: the branch carries its own protection's checks.
 */
async function requiredChecks(call: GitHubCall, ctx: BlockContext, repo: string, base: string): Promise<RequiredCheck[] | undefined> {
  const branch = await call(ctx, `${repo}/branches/${encodeURIComponent(base)}`);
  if (branch?.ok !== true) return undefined;
  // `checks` and not `contexts`, the older list of the same checks: only `checks` says which app.
  const classic = ((await branch.json()) as { protection?: { required_status_checks?: { checks?: unknown } } }).protection?.required_status_checks?.checks;
  if (!Array.isArray(classic)) return undefined;
  const rules = await everyPage(call, ctx, `${repo}/rules/branches/${encodeURIComponent(base)}?per_page=100`);
  if (rules === undefined || rules.some((rule) => UNNAMED_CHECK_RULES.has(rule.type))) return undefined;
  const ruled = rules
    .filter((rule) => rule.type === "required_status_checks")
    .flatMap((rule) => list((rule.parameters as { required_status_checks?: unknown } | undefined)?.required_status_checks));
  return [...list(classic).map((check) => requiredCheck(check.context, check.app_id)), ...ruled.map((check) => requiredCheck(check.context, check.integration_id))];
}

/**
 * The head's checks as a whole: the ones {@link requiredChecks} names, or every one on the head
 * when it names none, each by every app's latest check run of its name and its commit status (a
 * check is either, and both must pass when GitHub reports both). A check bound to one app is read
 * from that app's runs, and a passing status is no proof of it: a status doesn't say whose it is.
 * `running` when no check has reported, `unknown` when a list can't be read whole or only a status
 * reports a bound check: never green on a guess.
 */
async function checksOf(call: GitHubCall, ctx: BlockContext, repo: string, head: string, base: string | undefined): Promise<PullRequestRead["checks"]> {
  const required = base === undefined ? undefined : await requiredChecks(call, ctx, repo, base);
  if (required === undefined) return "unknown";
  // Every page: a re-run past the first hundred is the latest.
  const runs = await everyPage(call, ctx, `${repo}/commits/${head}/check-runs?per_page=100`, "check_runs");
  // The combined status holds each context's latest status.
  const statuses = await everyPage(call, ctx, `${repo}/commits/${head}/status?per_page=100`, "statuses");
  if (runs === undefined || statuses === undefined) return "unknown";
  // Each app's check by its latest run: a re-run replaces the one before it, and never another app's.
  const latest = new Map<string, { name: string; app: unknown; run: Record<string, unknown> }>();
  for (const run of runs) {
    const name = typeof run.name === "string" ? run.name : "";
    const app = (run.app as { id?: unknown } | null | undefined)?.id;
    const key = JSON.stringify([name, app]);
    const was = latest.get(key);
    if (was === undefined || Number(run.id ?? 0) > Number(was.run.id ?? 0)) latest.set(key, { name, app, run });
  }
  const status = new Map(statuses.map((s) => [String(s.context), String(s.state)]));
  const reported = [...new Set([...[...latest.values()].map(({ name }) => name), ...status.keys()])];
  const checks: RequiredCheck[] = required.length > 0 ? required : reported.map((name) => ({ name }));
  let running = checks.length === 0;
  let unproven = false;
  for (const { name, app } of checks) {
    const its = [...latest.values()].filter((entry) => entry.name === name && (app === undefined || entry.app === app));
    const state = status.get(name);
    if (its.length === 0 && state === undefined) running = true;
    if (its.length === 0 && state !== undefined && app !== undefined) unproven = true;
    for (const { run } of its) {
      if (run.status !== "completed") running = true;
      else if (!PASSED.has(String(run.conclusion))) return "red";
    }
    if (state === "pending") running = true;
    else if (state !== undefined && state !== "success") return "red";
  }
  return running ? "running" : unproven ? "unknown" : "green";
}

/** The steer a question or an answer sends the task, or nothing to send. */
function steerText(input: PullRequestWorkstreamInput, told: WorkstreamQuestion | WorkstreamAnswer): string | undefined {
  const pr = `pull request #${input.number}`;
  if (!("verdict" in told)) {
    if (told.cap === undefined) return undefined;
    return `The review loop on ${pr} reached its cap of ${told.cap.maxRounds} rounds, and the user is asked: one more round, or stop. Keep the pull request as it is until they answer.`;
  }
  // The task was never told the review failed, so it isn't woken to hear that it is tried again.
  if (told.cap === undefined && told.verdict !== "stop") return undefined;
  const note = told.note === null ? "" : ` Their note: ${told.note}`;
  if (told.verdict === "stop") return `The user stopped the review of ${pr}. It stays open, and merging it is theirs.${note}`;
  return `The user asked for one more round of review on ${pr}.${note}`;
}

/** Steer the recording session's open task, keyed, read now: the task a follow-up took over, when one did. Nothing when no task is open. */
async function steerTask(ctx: BlockContext, input: PullRequestWorkstreamInput, message: string, key: string): Promise<void> {
  if (input.board === null) return;
  const ledger = await conversationLedgerAt(ctx, input.board);
  if (ledger?.steer === undefined) return;
  const open = (await tasksInSession(ledger, input.recordedIn)).filter((task) => !isTerminalStatus(task.status));
  if (open.length === 0) return;
  // The open task running in the recording session, else the latest open one in its chain, as a line there reaches it.
  const here = open.filter((task) => task.run?.sessionId === input.recordedIn);
  const task = (here.length > 0 ? here : open).reduce((latest, next) => (next.createdAt > latest.createdAt ? next : latest));
  await ledger.steer(task.id, { message, from: "service", by: STEER_SENDER, key });
  // FIX-3352: a task waiting on its pull request is woken by the steer; its turn starts in its session.
  const after = ledger.get(task.id);
  if (after?.turnOwed !== true || after.run?.sessionId === undefined) return;
  const running = await requestHostOf(ctx)?.sessions?.read(after.run.sessionId);
  if (running !== undefined) await startOwedEventTurn(ctx, after, running.flowId ?? running.flowKind);
}

/** Tell the task about a question or an answer, once: keyed by the workstream, what it says, and the prompt. */
async function tell(ctx: BlockContext, told: WorkstreamQuestion | WorkstreamAnswer): Promise<void> {
  const input = pullRequestWorkstreamInputSchema.parse(told.input);
  const message = steerText(input, told);
  if (message === undefined) return;
  const key = `pull-request-workstream:${await sha256Hex(`${ctx.session.identity.id}\n${"verdict" in told ? "answer" : "question"}\n${told.prompt}`, 12)}`;
  await steerTask(ctx, input, message, key);
}

/**
 * The Pull Request workstream: `reviewed`, `checksGreen`, `merged`, with a push back to
 * `reviewed` from any of them, {@link REVIEW_ROUNDS} rounds at most.
 */
export function pullRequestWorkstream(options: PullRequestWorkstreamOptions): DefinedWorkstream {
  const call = patientCall(options.github.call);
  type Decision<V extends string> = { verdict: V | "wait" | "ask"; reason: string };
  const judge = <const V extends readonly [string, ...string[]]>(
    name: string,
    verdicts: V,
    decide: (pr: PullRequestRead, milestone: MilestoneInput) => Decision<V[number]>,
    options: { readonly withChecks?: boolean; readonly unread?: (reason: string) => Decision<V[number]> } = {}
  ) =>
    handler({
      name: `pull-request-${name}-judge`,
      inputSchema: milestoneInputSchema,
      outputSchema: judgementSchema.extend({ verdict: z.enum([...verdicts, "wait", "ask"] as [string, ...string[]]) }),
      // The steers this workstream sends go to the task's board, which its flow then declares.
      resources: { ...conversationLedgerResources, ...appReviewResources },
      execute: async (milestone: MilestoneInput, ctx) => {
        let pr: PullRequestRead;
        try {
          pr = await readForJudge(call, ctx, pullRequestWorkstreamInputSchema.parse(milestone.input), options.withChecks === true);
        } catch (error) {
          if (options.unread === undefined) throw error;
          return options.unread(errorText(error));
        }
        return decide(pr, milestone);
      },
    });
  /** What every milestone reads first: the merge, the close, and a head with no review on it. */
  const ended = (pr: PullRequestRead) =>
    pr.state === "merged"
      ? ({ verdict: "merged", reason: "it merged" } as const)
      : pr.state === "closed"
        ? ({ verdict: "closed", reason: "it closed unmerged" } as const)
        : undefined;
  const pushed = (pr: PullRequestRead) => (pr.reviewedHead ? undefined : ({ verdict: "push", reason: `head ${pr.head.slice(0, 7)} isn't reviewed` } as const));
  /** The verdicts every milestone shares: a push back to `reviewed`, and the close or a stop ending it. */
  const shared = { push: { to: "reviewed", maxRounds: REVIEW_ROUNDS }, closed: "end", stop: "end" } as const;
  const asks = ["push", "stop"] as const;
  return defineWorkstream({
    name: PULL_REQUEST_WORKSTREAM,
    milestones: {
      reviewed: {
        act: pullRequestReviewAct(options),
        judge: judge(
          "reviewed",
          ["reviewed", "push", "merged", "closed"],
          (pr, { did }) => {
            const first = ended(pr);
            if (first !== undefined) return first;
            if (pr.reviewedHead) return { verdict: "reviewed", reason: `head ${pr.head.slice(0, 7)} is reviewed` };
            // Rounds loop with no delay, so another try now would fail the same way: the user decides.
            return reviewFailed(did) ? { verdict: "ask", reason: `The app ${did}. Try one more round of review, or stop?` } : pushed(pr)!;
          },
          // Nothing else would look again until the next event, which may never come.
          { unread: (reason) => ({ verdict: "ask", reason: `The app can't read the pull request on GitHub, so it isn't reviewed: ${reason}. Try one more round of review, or stop?` }) }
        ),
        verdicts: { reviewed: "next", merged: { to: "merged" }, ...shared },
        answers: asks,
      },
      checksGreen: {
        judge: judge("checks-green", ["green", "push", "merged", "closed"], (pr) => {
          const first = ended(pr) ?? pushed(pr);
          if (first !== undefined) return first;
          if (pr.checks === "green") return { verdict: "green", reason: "its checks passed" };
          if (pr.checks === "unknown") return { verdict: "wait", reason: "its required checks can't be read: waiting for the merge" };
          return { verdict: "wait", reason: pr.checks === "red" ? "a check failed: waiting for the push" : "a check is still running, or none has reported yet" };
        }, { withChecks: true }),
        verdicts: { green: "next", merged: { to: "merged" }, ...shared },
        answers: asks,
      },
      merged: {
        judge: judge("merged", ["merged", "push", "closed"], (pr) => ended(pr) ?? pushed(pr) ?? { verdict: "wait", reason: "not merged yet" }),
        verdicts: { merged: "done", ...shared },
        answers: asks,
      },
    },
    onQuestion: tell,
    onAnswer: tell,
  });
}

/** The event a delivered message names (its delivery's first line), or `message` for any other. */
const deliveredEventOf = (text: string): string => /^Outside content from \S+ \((\S+) on /.exec(text)?.[1] ?? "message";

/**
 * The workstreams kit's `onMessageReceived`, filled on the Workforce side: a message a
 * subscription delivers to a workstream's session runs the kit's `event` turn with the kind its
 * delivery named, and lands as no items: its words reach no judge, act or app (a judge reads GitHub). One turn
 * at a time in the session, as the kit's own actions run.
 *
 * `workstreams({ workstreams: [...], onMessageReceived: workstreamMessages(installation) })`.
 */
export function workstreamMessages(installation: WorkerInstallation) {
  return (eventTurn: BlockDefinition<any, any>) => {
    const turn = sequencer({ name: "workstream-message-turn", inputSchema: messageReceivedSchema }).step(
      (received: MessageReceived) => ({ kind: deliveredEventOf(received.text), data: { message: received.id, from: received.from } }),
      eventTurn
    );
    // Its words land nowhere: the follow hears any sender, and an act reading the session's history must not read them as the user's.
    return { ...messageReceivedEntry({ installation, flowKind: WORKSTREAM_FLOW, turn, landsWords: false }), concurrency: "queue" as const };
  };
}

/**
 * The Pull Request workstream and the workstreams kit that serves it, for a host: install `kit`
 * after the workforce kit, and pass `workstream` to `followPullRequest`. `installation` is the
 * workforce kit's, read when the kit's message entry is built.
 */
export function pullRequestWorkstreamKit(options: PullRequestWorkstreamOptions & { readonly installation: () => WorkerInstallation | undefined }) {
  const workstream = pullRequestWorkstream(options);
  const onMessageReceived = (turn: BlockDefinition<any, any>) => {
    const installation = options.installation();
    if (installation === undefined) throw new Error("the workstreams kit installs after the workforce kit");
    return workstreamMessages(installation)(turn);
  };
  return { workstream, kit: workstreams({ workstreams: [workstream], onMessageReceived }) };
}

/**
 * End, not done, every Pull Request workstream a failed or cancelled task's run opened: each the
 * session of a follow that names the task. Their questions leave the Inbox too.
 *
 * @returns How many it sent an end to.
 */
export async function endTaskWorkstreams(ctx: BlockContext, taskId: string, ending: "errored" | "cancelled"): Promise<number> {
  const sessions = new Set<string>();
  for (const ref of await subscriptionsOf(ctx).list()) {
    if (ref.state.taskId === taskId && ref.state.flow === WORKSTREAM_FLOW) sessions.add(ref.state.sessionId);
  }
  const reason = ending === "errored" ? "its task failed" : "its task was cancelled";
  for (const sessionId of sessions) {
    const outcome = await dispatchThroughSeam(ctx, {
      type: "internal",
      action: "end",
      flowKind: WORKSTREAM_FLOW,
      session: { id: sessionId },
      payload: { reason },
      from: "end-task-workstreams",
    });
    if (!outcome.ok) console.warn("[workforce] a task's workstream wasn't ended", { sessionId, refused: outcome.refused, detail: outcome.detail });
  }
  return sessions.size;
}
