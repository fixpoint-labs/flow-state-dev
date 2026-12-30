/**
 * The conversation the jobs are filed in: one of the list's own with Job Checker, beside the one the user can have with
 * it. An answer read there may hold anything, so all the checker can do there is read and sign off. The screens file and
 * call off tasks themselves, which this leaves alone.
 */
import { type Client, viewRef } from "@flow-state-dev/client";

export const CHECKER = "night-shift.checker";
const ROSTER = "workforce-roster";
/** Tells it apart from the checker's other conversations: the same name opens the same one. */
const NAME = "night-shift/jobs";
/** Tools the checker goes without there, for as long as it lives. */
const DISABLED_TOOLS = ["askSession", "askUser", "createTask", "tell", "updateTask"];

type Listed = { id: string; flow: string; name: string | null; standard: boolean };
type Conversation = { flow: string; sessionId: string };

/** Teammate `worker` as the team lists them now. */
export async function teammateOf(client: Client, worker: string): Promise<Listed> {
  const roster = (await client.view(viewRef(ROSTER, "roster"))).value as Listed[];
  const found = roster.find((entry) => entry.id === worker && !entry.standard) ?? roster.find((entry) => entry.id === worker);
  if (found === undefined) throw new Error("That teammate isn't on your team any more.");
  return found;
}

/** Its id: worked out from whose it is, so every window opens the same one. */
async function conversationId(userId: string, orgId: string, flow: string): Promise<string> {
  // A page served over plain HTTP from another machine has no `subtle`, and Workstation can't open a conversation there either.
  if (crypto.subtle === undefined) throw new Error("Workstation can only reach a teammate from here over HTTPS, or on the computer it runs on.");
  const text = JSON.stringify(["worker-session/1", userId, orgId, flow, [["worker", CHECKER], ["own", NAME]]]);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  // Not `wks_`: that is for the one conversation Workstation works out itself, and the server takes no other under it.
  return `own_${Array.from(digest.subarray(0, 20), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

async function open(client: Client): Promise<Conversation> {
  const [{ flow }, { orgId }] = await Promise.all([teammateOf(client, CHECKER), client.flow(ROSTER).identity()]);
  const sessionId = await conversationId(client.userId, orgId, flow);
  await client
    .flow(flow)
    .createSession({ sessionId, state: { workerId: CHECKER, disabledTools: DISABLED_TOOLS } })
    .catch((error: { status?: number }) => {
      if (error.status !== 409) throw error; // 409: the conversation is already there.
    });
  return { flow, sessionId };
}

const opened = new Map<string, Promise<Conversation>>();
/** The jobs' conversation, opened when there is none yet. Asked for once per page. */
export function jobsConversation(client: Client): Promise<Conversation> {
  const known = opened.get(client.userId) ?? open(client);
  opened.set(client.userId, known);
  known.catch(() => opened.delete(client.userId));
  return known;
}
