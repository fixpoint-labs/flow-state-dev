/**
 * How the model-failures goals drive one turn, and what each way reads:
 *
 * - **host** (`hostTurn`): an in-process host through `@flow-state-dev/client`.
 *   The live view is a client request store fed from the inline SSE response
 *   and flushed once a frame (16ms), each frame recorded; the stored view is
 *   the request's items read back through `sessions.requests`.
 * - **cli** (`cliTurn`): a real `fsdev run --capture`, its lines joined the way
 *   a reader joins them (`content_delta` appends, `content_added` starts the
 *   part over).
 */
import { bindStoreToCallbacks, createRequestStreamStore, createSSEClientFromResponse } from "@flow-state-dev/client";
import { TESTBED, messageText, startFsdev, type CapturedItem, type actingAs } from "../lib/index.mts";

type Http = ReturnType<typeof actingAs>;

/** What a host `actingAs` drives takes as its `resolvePrincipal`: the caller `x-user` names. */
export const resolvePrincipal = (context: any) => {
  const user = context.request?.headers.get("x-user");
  return typeof user === "string" ? { userId: user, orgId: "goal-org" } : null;
};

export const isAssistant = (i: { type?: unknown; role?: unknown }) => i.type === "message" && i.role === "assistant";
/** The assistant messages' text. */
export const assistant = (items: readonly CapturedItem[]) => items.filter(isAssistant).map(messageText).join("\n");

/** A session's newest request, as stored: its items and its result's output. */
export async function storedTurn(http: Http, sessionId: string): Promise<{ items: CapturedItem[]; output: unknown }> {
  const listed = await http.client.sessions.requests(sessionId, { includeItems: true, includeResultOutput: true, limit: 10 });
  const request = listed[0] as unknown as { items?: CapturedItem[]; result?: { output?: unknown } } | undefined;
  return { items: request?.items ?? [], output: request?.result?.output };
}

export interface HostTurn {
  sessionId: string;
  status: string;
  /** The assistant messages' text at each frame of the live view. */
  frames: string[];
  /** The items the client store held at the end. */
  live: CapturedItem[];
  stored: CapturedItem[];
  /** The action's stored output (an unstreamed generator's answer). */
  output: unknown;
}

/** One turn of `flow`'s `action` in a new session on an in-process host, read live and back. `onFrame` hears each frame as it lands. */
export async function hostTurn(http: Http, flow: string, action: string, onFrame?: (text: string, sessionId: string) => void): Promise<HostTurn> {
  const sessionId = await http.open(flow, {});
  const response = (await http.client.flow(flow).send(action as never, { message: `Leg ${action}: say something.` } as never, { sessionId, stream: true } as never)) as unknown as Response;
  const store = createRequestStreamStore();
  const frames: string[] = [];
  let scheduled: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    scheduled = undefined;
    store.flushDeltas();
    const text = assistant(store.getSorted() as CapturedItem[]);
    if (frames.at(-1) !== text) frames.push(text);
    onFrame?.(text, sessionId);
  };
  await new Promise<void>((resolve) => {
    createSSEClientFromResponse({
      response,
      ...bindStoreToCallbacks(store, { onChange: () => (scheduled ??= setTimeout(flush, 16)) }),
      onClose: () => resolve(),
      onError: () => resolve(),
    } as never);
  });
  if (scheduled !== undefined) clearTimeout(scheduled);
  flush();
  const { items, output } = await storedTurn(http, sessionId);
  return { sessionId, status: store.status, frames, live: store.getSorted() as CapturedItem[], stored: items, output };
}

export interface CliTurn {
  success: boolean | undefined;
  /** The assistant messages' text, joined from the lines. */
  ndjson: string;
  /** The last line's copy of each assistant message item. */
  messages: CapturedItem[];
}

/** One `fsdev run` of `flow`'s `action` with the goal's own `config`; `capture` is the file it writes. */
export async function cliTurn(config: string, flow: string, action: string, capture: string, env: Record<string, string>): Promise<CliTurn> {
  const ran = await startFsdev({ app: TESTBED, flow, action, input: { message: `Leg ${action}: say something.` }, capture, config, env, deadlineMs: 120_000 });
  if (ran.capture === undefined) return { success: undefined, ndjson: "", messages: [] };
  const messages = ran.capture.items.filter(isAssistant);
  const parts = new Map<string, string>();
  for (const line of (ran.capture.raw.events ?? []) as any[]) {
    if (line.type === "content_added" && line.content?.type === "output_text") parts.set(`${line.itemId}:${line.contentIndex}`, line.content.text ?? "");
    if (line.type === "content_delta") {
      const key = [...parts.keys()].filter((k) => k.startsWith(`${line.itemId}:`)).at(-1) ?? `${line.itemId}:0`;
      parts.set(key, (parts.get(key) ?? "") + line.delta);
    }
  }
  const ndjson = [...parts].filter(([k]) => messages.some((m) => m.id === k.split(":")[0])).map(([, v]) => v).join("\n");
  return { success: ran.capture.result.success, ndjson, messages };
}
