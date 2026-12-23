import { useEffect, useMemo, useState } from "react";
import { viewRef } from "@flow-state-dev/client";
import { ApprovalRenderer, conversationLines, FlowProvider, isSendKey, ItemsRenderer, QuestionRenderer, SchemaFormRenderer, SelectionRenderer, suspensionShape, useDraftSend, useFlowContext, useJumpToLatest, useSessionFeed, useInterruptKeys, useView } from "@flow-state-dev/react";
import { usePageClient } from "./use-client";

const WAITS = { approval: ApprovalRenderer, question: QuestionRenderer, selection: SelectionRenderer, form: SchemaFormRenderer } as const;
const Wait = (props: any) => { const Card = WAITS[suspensionShape(props.item) as keyof typeof WAITS] as any; return <Card {...props} />; };
type Turn = { id: string; status: string; startedAt: number; retryable?: boolean };
const TURNS = viewRef("workforce-roster", "sessionTurns");

export default function Thread({ item }: { item?: string }) {
  return item === undefined ? null : <Talk sessionId={item} />;
}
function Talk({ sessionId }: { sessionId: string }) {
  const client = usePageClient();
  const [kind, setKind] = useState<string>();
  useEffect(() => { void client.sessions.get(sessionId).then((s) => setKind(s.flowId ?? s.flowKind)); }, [sessionId]);
  
  // Teammates' own renderers, inherited by the sheet from the page.
  const page = useFlowContext();
  // The page's card only answers in the main conversation, so the thread uses react's own, which answer anywhere.
  const renderers = useMemo(() => ({ ...page.renderers, suspension: Wait }), [page.renderers]);
  const feed = useSessionFeed(sessionId, { client });
  const turns = (useView(TURNS, { sessionId } as never, { client, pollIntervalMs: 1_500 } as never).value ?? []) as Turn[];
  const lines = useMemo(() => conversationLines(feed?.items ?? [], turns, { renderers }), [feed?.items, turns, renderers]);
  const running = turns.filter((t) => t.status === "in_progress");
  const draft = useDraftSend("threads-poc", sessionId);
  const [stopError, setStopError] = useState<string>();
  const flowOf = async () => { const s = await client.sessions.get(sessionId); return client.flow(s.flowId ?? s.flowKind); };
  const send = () => void draft.submit(async (message) => {
    const res = (await (await flowOf()).send("respond", { message }, { sessionId, stream: true })) as unknown as Response;
    if (!res.ok) throw new Error(`refused ${res.status}`);
    feed?.followResponse(res);
  });
  const stop = async () => { const flow = await flowOf(); await Promise.all(running.map((t) => flow.request(t.id).abort())).catch((e) => setStopError(String(e))); };
  const keys = useInterruptKeys({ enabled: running.length > 0, onInterrupt: () => void stop() });
  return (
    <div onKeyDown={(e) => { if (e.key !== "." || !(e.ctrlKey || e.metaKey)) return; keys.onKeyDown(e as never); e.preventDefault(); e.stopPropagation(); }} data-poc="thread" data-session={sessionId} data-feed={feed?.state} style={{ display: "flex", flexDirection: "column", minHeight: "100%", gap: 12 }}>
      <div data-poc="lines" style={{ flex: 1, display: "flex", flexDirection: "column", gap: 12 }}>{kind === undefined ? null : <FlowProvider userId={page.userId} baseUrl={page.baseUrl} apiPath={page.apiPath} fetcher={page.fetcher} flowKind={kind} renderers={renderers}><ItemsRenderer lines={lines} /></FlowProvider>}</div>
      <div style={{ position: "sticky", bottom: -16, background: "var(--card)", padding: "8px 0 16px" }}>
        <textarea aria-label="Message in thread" value={draft.text} onChange={(e) => draft.setText(e.target.value)} rows={2}
          onKeyDown={(e) => { if (isSendKey(e as never, { enterSends: true })) { e.preventDefault(); send(); } }}
          style={{ width: "100%", border: "1px solid var(--line2)", borderRadius: 8, padding: 8, background: "var(--bg)", color: "var(--ink)" }} />
        <button type="button" data-poc="send" disabled={!draft.canSend || draft.sending} onClick={send}>Send</button>
        {running.length > 0 ? <button type="button" data-poc="stop" onClick={() => void stop()} style={{ marginLeft: 8 }}>Stop</button> : null}
        {draft.failure ?? stopError ? <p role="alert">{draft.failure ?? stopError}</p> : null}
      </div>
    </div>
  );
}
