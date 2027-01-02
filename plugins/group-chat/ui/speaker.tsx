/** The teammate who has the word: what it did and said so far, and anything it needs the user to allow. */
import { conversationLines, FlowProvider, type ItemLine, useFlowContext, useRequestStream, useSessionFeed } from "@flow-state-dev/react";
import { ChatSpeaker } from "@flow-state-dev/workstation/plugin-ui";
import { useEffect, useMemo, useRef } from "react";
import { HOST, type Person } from "./api";
import { member } from "./parts";
import type { Turn } from "./rules";

/** What is drawn of a turn. It also stops for another teammate's reply and goes on by itself: that is nothing for the user to answer. */
const drawn = (line: ItemLine) => (line.kind === "suspension" ? line.item.reason === "user_approval" || line.item.reason === "user_input" : line.kind === "assistant" ? !("streaming" in line) : line.kind === "steps");
/** Its steps in one line, where nothing it said stands between them. */
const joined = (lines: readonly ItemLine[]) =>
  lines.reduce<ItemLine[]>((all, line) => {
    const last = all.at(-1);
    return line.kind === "steps" && last?.kind === "steps" ? [...all.slice(0, -1), { ...last, items: [...last.items, ...line.items] }] : [...all, line];
  }, []);

type Sent = { readonly dataType?: string; readonly value?: { readonly to?: unknown; readonly wait?: { readonly status: string } } };
/** The teammate it put a question to and still waits for. This plugin's own answers at once. */
function waitsFor(items: readonly unknown[]): string | undefined {
  const to = (items as readonly Sent[]).findLast(({ dataType, value }) => dataType === "workforce:sent" && value?.wait?.status === "waiting")?.value?.to;
  return typeof to === "string" && to !== HOST ? to : undefined;
}

/** `named` is what a teammate, by its own id, is called in the chat. `onSaid` hears that its answer is done while its request still runs, as it does while the app saves its memory of it. */
export function Speaker({ turn, who, named, onSaid }: { turn: Turn; who: Person; named: (teammate: string) => string; onSaid: (message: string) => void }) {
  const page = useFlowContext();
  const sent = turn.request !== "" && who.flow !== "";
  // The stream ends when the turn stops, for the user or for a teammate, and starts again once it goes on: the conversation says when.
  const feed = useSessionFeed(sent ? turn.session : undefined, { itemTypes: ["suspension_resume"] });
  const stream = useRequestStream({ flowKind: who.flow, source: { requestId: turn.request }, enabled: sent, reconnect: true, reconnectToken: feed?.items?.length ?? 0 });
  const { renderers } = page;
  // Words come to a page as they are written only where the page itself started the turn. The server
  // started this one, so what is still being written has no words here yet.
  const lines = useMemo(() => joined(conversationLines(stream.items, [{ id: turn.request, status: stream.status }] as never, { renderers }).filter(drawn)), [stream.items, stream.status, turn.request, renderers]);
  const stopped = stream.status === "suspended";
  const needsUser = stopped && lines.some((line) => line.kind === "suspension" && line.resolution === undefined);
  const teammate = stopped && !needsUser ? waitsFor(stream.items) : undefined;
  const wrote = lines.at(-1)?.kind === "assistant";
  // The chat hears of a task it started only at the end of its request. The task itself is in the stream before its answer is done.
  const said = stream.isFinishing && !(stream.items as readonly Sent[]).some(({ dataType }) => dataType === "workforce:task");
  const tell = useRef(onSaid);
  tell.current = onSaid;
  useEffect(() => {
    if (said) tell.current(turn.message);
  }, [said, turn.message]);
  return (
    <FlowProvider userId={page.userId} baseUrl={page.baseUrl} apiPath={page.apiPath} fetcher={page.fetcher} flowKind={who.flow} renderers={renderers}>
      <ChatSpeaker who={member(who)} note={needsUser ? "needs you" : undefined} lines={lines} working={!wrote && !needsUser && (teammate === undefined || `waiting for ${named(teammate)}`)} />
    </FlowProvider>
  );
}
