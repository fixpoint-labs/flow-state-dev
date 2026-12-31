/** Who can be in a chat: teammates a message reaches, as Workforce's own list has them. */
import type { BlockContext } from "@flow-state-dev/core/types";
import { rosterDisplayName, type RosterWorker, workerRecipients, type WorkerInstallation } from "@flow-state-dev/workforce";
import { type Group, Refused, teammateOf } from "../ui/rules";
import { HOST } from "./names";

export interface Person {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}
/** One of a chat: `id` is the one it has there, and `name` what it is called there. */
export interface Seated extends Person {
  /** What its teammate is called everywhere. */
  readonly usual: string;
  /** What the user told it for this chat. */
  readonly instructions: string;
}
const person = (worker: RosterWorker): Person => ({ id: worker.id, name: rosterDisplayName(worker), description: worker.description ?? "" });

/** Every worker a message reaches. The list Workforce gives a model stops at 25, so this takes the whole roster without those it lists as reached by task only. */
async function reached(ctx: BlockContext, installation: WorkerInstallation): Promise<readonly RosterWorker[]> {
  const { taskOnly } = await workerRecipients(ctx, installation, HOST);
  return (await installation.roster(ctx)).filter((worker) => worker.id !== HOST && worker.problem === undefined && !taskOnly.some(({ id }) => id === worker.id));
}

/** Everyone a chat can have. A teammate that keeps no conversation with the user (`userSession: none`) is left out, unless the user names it: a message still reaches it. */
export async function everyone(ctx: BlockContext, installation: WorkerInstallation): Promise<readonly Person[]> {
  return (await reached(ctx, installation)).filter(({ id }) => installation.standardWorker(id)?.declared.userSession !== "none").map(person);
}

/** Those `ids` name in a chat, in that order. One who has left the roster is skipped. */
export async function peopleOf(ctx: BlockContext, installation: WorkerInstallation, { setup }: Pick<Group, "setup">, ids: readonly string[]): Promise<readonly Seated[]> {
  const all = (await reached(ctx, installation)).map(person);
  return ids.flatMap((id) => all.filter((one) => one.id === teammateOf(id)).map((one) => ({ ...one, id, name: setup[id]?.name || one.name, usual: one.name, instructions: setup[id]?.instructions ?? "" })));
}

/** Refuse any teammate a message can't reach, by id. */
export async function checkReachable(ctx: BlockContext, installation: WorkerInstallation, teammates: readonly string[]): Promise<void> {
  const found = await reached(ctx, installation);
  const missing = teammates.filter((id) => !found.some((one) => one.id === id));
  if (missing.length > 0) throw new Refused(`${missing.join(", ")} can't be in a group chat: no message reaches them.`);
}
