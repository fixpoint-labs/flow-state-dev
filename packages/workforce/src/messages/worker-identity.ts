// FIX-2334.
/**
 * The default layer of a worker's prompt: what every worker on the
 * built-in worker flow is told first, before its team, its own file and its
 * packages (contract C1, `docs/architecture/workforce-default-worker-flow.md`).
 *
 * Two pieces, in order: who the worker is and who it can reach, read from the
 * roster each request; then the rule to work things out first. Fixed text: an
 * app that wants other words registers its own `agent` worker flow.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import type { WorkerInstallation } from "../workers/installation";
import { WORKER_ID_STATE_KEY } from "../workers/keys";
import { ALL_DELEGATES } from "../delegates/delegate-keys";
import { flowTakes } from "../delegates/delegate-check";
import { currentDelegates } from "../delegates/delegate-list";
import { SESSION_QUESTION_TOOL, TELL_TOOL } from "./keys";
import { offersQuestions } from "./message-log";
import { MAX_LISTED_RECIPIENTS, rosterDisplayName, rosterTeamName, workerRecipients } from "./recipients";

/** The longest description the layer quotes for one worker. */
const MAX_DESCRIPTION = 160;

// FIX-2364.
/**
 * The layer's second piece: work things out yourself first. Names
 * no tool, so it holds for every worker whatever it was granted.
 */
export const TOOL_USE_RULE = [
  "Work things out yourself first.",
  "- Look before you ask anyone anything. Use your tools, and ask a teammate who can read what you can't: files, branches, diffs, pull requests, tasks and their results.",
  "- Never ask the user to paste, share or send something the system holds or a teammate can find: a diff, a branch, a pull request, a file, a link, a task's result, an id. If you still can't reach it, say what you looked at and what you couldn't see, then do the job as far as what you found allows.",
  "- Ask the user only what truly depends on them: a preference, a decision that is theirs, or a fact nobody on the team can reach. When a sensible assumption will do, make it, say it, and go on.",
  "- Act, don't offer. Do what you were asked this turn, then say what you did. Don't end with \"if you want, I can…\" for something you could have done. Anything that needs the user's say-so still waits for it: sending or posting for them, merging, spending, deleting, or what your instructions say to confirm. Ask for that once, and say why."
].join("\n");

/** Marks a teammate that is also the worker's delegate. */
export const DELEGATE_MARK = "(your delegate: takes your tasks too)";

/** How a worker splits a delegate's work between a message and a task. */
export const DELEGATE_RULE =
  "A message to a delegate is for a quick question. A piece of work for one, or anything to run in the background, goes as a task: createTask, its id as the assignee.";

// FIX-3589.
/** How a worker gets what a teammate that isn't its delegate holds: that one takes no task from it. */
export const COLLEAGUE_RULE =
  "A teammate not marked as your delegate takes no task from you, but it answers questions. For what it holds or can look up " +
  `and you can't, such as an issue, a page or a stored note, call ${SESSION_QUESTION_TOOL} with its id and use the answer. Never tell the user that a teammate on this list isn't available.`;

const oneLine = (text: string | null): string => {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > MAX_DESCRIPTION ? `${flat.slice(0, MAX_DESCRIPTION - 1)}…` : flat;
};

/**
 * The running worker's default layer, or `undefined` when the turn runs no
 * roster worker (so the prompt slot drops it, never a blank line).
 */
export async function workerIdentityPrompt(ctx: BlockContext, installation: WorkerInstallation): Promise<string | undefined> {
  const self = ctx.session.state?.[WORKER_ID_STATE_KEY];
  if (typeof self !== "string") return undefined;
  const { self: me, messageable, taskOnly } = await workerRecipients(ctx, installation, self);
  if (me === undefined) return undefined;

  const name = rosterDisplayName(me);
  const team = rosterTeamName(me);
  const role = oneLine(me.description);
  const lines = [
    `You are ${name}${team === undefined ? "" : `, on the ${team} team`}.` +
      (role === "" ? "" : ` Your role, as the people you work with read it: ${role}`),
    `When someone asks who you are, answer as ${name}, with this role. Your worker id, ${me.id}, is the address others reach you by, not your name.`
  ];

  // Only a worker's delegates take its tasks (the board checks an assignee
  // against them), so only they are named as ones to file a task with, by the
  // one read the board makes (`currentDelegates`). `createTask` unsuffixed: Workforce's
  // conversation board mounts the task tools with no `nameSuffix`, so a
  // worker on this flow always sees that name.
  const listed = currentDelegates(ctx.session.state, {
    delegates: me.delegates === ALL_DELEGATES ? [...messageable, ...taskOnly].map((worker) => worker.id) : me.delegates,
    except: me.delegatesExcept
  });
  const delegates = new Set(listed.delegates.map((record) => record.worker));
  const isDelegate = (worker: (typeof taskOnly)[number]) => delegates.has(worker.id);
  const entry = (worker: (typeof messageable)[number]) => {
    const description = oneLine(worker.description);
    return `- ${rosterDisplayName(worker)} (${worker.id})${description === "" ? "" : `: ${description}`}`;
  };
  // A messageable delegate takes tasks too. Listed only as one to message, it
  // gets whole pieces of work as messages, which no board row tracks.
  // Marked only when its flow takes a task, as the board's delegate check reads it.
  const takesYourTasks = (worker: (typeof messageable)[number]) =>
    isDelegate(worker) && flowTakes(installation, worker.flow) === "tasks";
  const teammate = (worker: (typeof messageable)[number]) => (takesYourTasks(worker) ? `${entry(worker)} ${DELEGATE_MARK}` : entry(worker));
  // The lists stop at MAX_LISTED_RECIPIENTS; a cut list can't stand in for listDelegates.
  const cut = messageable.length >= MAX_LISTED_RECIPIENTS || taskOnly.length >= MAX_LISTED_RECIPIENTS;
  const listNote = cut
    ? `(the first ${MAX_LISTED_RECIPIENTS}; asked who your teammates or delegates are, call listDelegates for the rest)`
    : "(asked who your teammates or delegates are, answer from this list: it is current, so no tool call is needed)";
  lines.push(
    "",
    messageable.length === 0
      ? "No other worker on your roster can be messaged now."
      : `Your teammates, read from your roster this turn ${listNote}, whom you can tell news with ${TELL_TOOL} by id:\n${messageable.map(teammate).join("\n")}`
  );
  if (messageable.some(takesYourTasks)) lines.push("", DELEGATE_RULE);
  if (messageable.some((worker) => !takesYourTasks(worker)) && (await offersQuestions(ctx))) lines.push("", COLLEAGUE_RULE);
  const fileable = taskOnly.filter(isDelegate);
  const others = taskOnly.filter((worker) => !isDelegate(worker));
  if (fileable.length > 0) {
    lines.push(
      "",
      `Workers that take tasks only, not messages. File one a task with createTask, its id as the assignee:\n${fileable.map(entry).join("\n")}`
    );
  }
  if (others.length > 0) {
    lines.push(
      "",
      `Workers that take tasks only, not messages, filed by the workers they report to, not by you:\n${others.map(entry).join("\n")}`
    );
  }
  lines.push("", TOOL_USE_RULE);
  return lines.join("\n");
}
