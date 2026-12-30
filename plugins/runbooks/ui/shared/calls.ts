/** Calls to Workstation that need no page: opening a conversation, and saying in words what went wrong. */
import { type Client, viewRef } from "@flow-state-dev/client";

export const ROSTER = "workforce-roster";
export type Listed = { id: string; flow: string; name: string | null; description?: string | null; standard: boolean };

/** What Chrome, Firefox and Safari say when a request can't reach its server. */
const UNREACHABLE = /^(Failed to fetch|NetworkError when attempting|Load failed)/;
/** A thrown value in words. */
export function errorText(error: unknown): string {
  const text = error instanceof Error && error.message !== "" ? error.message : String(error);
  return UNREACHABLE.test(text) ? "Workstation isn't answering. Try again in a moment." : text;
}

/** The flow teammate `worker` runs on. */
export async function flowOf(client: Client, worker: string): Promise<string> {
  const roster = (await client.view(viewRef(ROSTER, "roster"))).value as Listed[];
  const found = roster.find((entry) => entry.id === worker && !entry.standard) ?? roster.find((entry) => entry.id === worker);
  if (found === undefined) throw new Error("That teammate isn't on your team any more.");
  return found.flow;
}

/** Open a conversation of its own with teammate `worker`, under `sessionId`. Opening it again changes nothing. */
export async function openConversation(client: Client, worker: string, sessionId: string): Promise<void> {
  await client
    .flow(await flowOf(client, worker))
    .createSession({ sessionId, state: { workerId: worker } })
    .catch((error: { status?: number }) => {
      if (error.status !== 409) throw error; // 409: the conversation is already there.
    });
}
