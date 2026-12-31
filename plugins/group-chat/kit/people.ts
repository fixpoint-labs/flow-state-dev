/** Who can be in a chat: teammates a message reaches, as Workforce's own list has them. */
import type { BlockContext } from "@flow-state-dev/core/types";
import { rosterDisplayName, type RosterWorker, workerRecipients, type WorkerInstallation } from "@flow-state-dev/workforce";
import { Refused } from "../ui/rules";
import { HOST } from "./names";

export interface Person {
  readonly id: string;
  readonly name: string;
  readonly description: string;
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

/** The people `ids` name, in that order. One who has left the roster is skipped. */
export async function peopleOf(ctx: BlockContext, installation: WorkerInstallation, ids: readonly string[]): Promise<readonly Person[]> {
  const all = await reached(ctx, installation);
  return ids.flatMap((id) => all.filter((worker) => worker.id === id).map(person));
}

/** Refuse anyone a message can't reach, by name. */
export async function checkReachable(ctx: BlockContext, installation: WorkerInstallation, ids: readonly string[]): Promise<void> {
  const found = await peopleOf(ctx, installation, ids);
  const missing = ids.filter((id) => !found.some((one) => one.id === id));
  if (missing.length > 0) throw new Refused(`${missing.join(", ")} can't be in a group chat: no message reaches them.`);
}
