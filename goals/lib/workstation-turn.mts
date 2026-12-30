/**
 * One turn with a Workstation worker over a served origin, as the page takes it: the worker's own
 * conversation (`ensureWorkerSession`), its `respond` action, then the assistant text the turn
 * added. Shared by the goals that take a turn on Workstation (the install goal, the desktop goal).
 */
import { createClient } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";

/** How long a turn may take before the leg fails on it, rather than the job's own timeout. */
const TURN_LIMIT_MS = 180_000;

type Fsd = ReturnType<typeof createClient>;

/** Everything the assistant has said in conversation `sessionId`, joined. */
export async function assistantText(fsd: Fsd, sessionId: string): Promise<string> {
  const page = (await fsd.sessions.state(sessionId, { includeItems: true, limit: 500 })) as { items?: { type: string; role?: string; content?: { text?: string }[] }[] };
  return (page.items ?? [])
    .filter((item) => item.type === "message" && item.role === "assistant")
    .map((item) => (item.content ?? []).map((part) => part.text ?? "").join(""))
    .join("\n");
}

/**
 * Say `line` to `worker` at `origin` as `userId`, and answer what the assistant said in reply
 * (only the text this turn added).
 *
 * @throws Error "the turn did not finish in N s" when it runs past `limitMs`.
 */
export async function ask(origin: string, line: string, at: { readonly userId: string; readonly worker: string; readonly limitMs?: number }): Promise<string> {
  const limitMs = at.limitMs ?? TURN_LIMIT_MS;
  const fsd = createClient({ userId: at.userId, baseUrl: origin });
  const session = await createWorkforceClient(fsd).ensureWorkerSession({ worker: at.worker });
  const before = (await assistantText(fsd, session.id)).length;
  const sent = await fsd.flow(session.flowId ?? session.flowKind).send("respond", { message: line }, { sessionId: session.id });
  try {
    await sent.wait({ timeoutMs: limitMs });
  } catch (error) {
    throw new Error(`the turn did not finish in ${limitMs / 1000} s (${String(error)})`);
  }
  return (await assistantText(fsd, session.id)).slice(before);
}
