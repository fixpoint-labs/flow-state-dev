/** One turn of the app under test, and what its session says about it. */
import { actingAs, messageText, type CapturedItem } from "../../../lib/index.mts";
import { buildHost, type HostOptions } from "./host.mts";

export interface Turn {
  success: boolean;
  text: string;
  /** What the stored answer says it moved on from, as `account: reason`. */
  moved: string[];
  /** The gateway the stored answer names, or `undefined` for the maker's own key. */
  answeredBy?: string;
  error?: string;
}

/** One turn on a fresh host, read back from its session. `flow` is the app's own, or the kit's. */
export async function turn({ message = "Look up the word.", flow: kind = "asks", ...options }: HostOptions & { message?: string; flow?: "asks" | "plugged" }): Promise<Turn> {
  const http = actingAs(buildHost(options) as never, "goal-user");
  const flow = http.client.flow(kind);
  const sessionId = (await flow.createSession({ state: {} })).id;
  const sent = await flow.send("ask" as never, { message } as never, { sessionId } as never);
  await (sent as { wait(o: object): Promise<unknown> }).wait({ pollMs: 20, timeoutMs: 60_000 }).catch(() => undefined);
  const [request] = (await http.client.sessions.requests(sessionId, { includeItems: true, limit: 1 })) as unknown as Array<{ status: string; items?: CapturedItem[] }>;
  const items = request?.items ?? [];
  const answer = items.filter((i) => i.type === "message" && i.role === "assistant").at(-1) as (CapturedItem & { model?: { gateway?: string; fellBackFrom?: Array<{ via?: string; reason: string }> } }) | undefined;
  return {
    success: request?.status === "completed",
    text: answer === undefined ? "" : messageText(answer),
    moved: (answer?.model?.fellBackFrom ?? []).map((f) => `${f.via}: ${f.reason}`),
    answeredBy: answer?.model?.gateway,
    error: (items.find((i) => i.type === "error") as { message?: string } | undefined)?.message,
  };
}
