/** The teammate who has the word: what it did and said so far, and anything it needs the user to allow. */
import { ApprovalRenderer, conversationLines, FlowProvider, ItemsRenderer, QuestionRenderer, type RendererRegistry, SchemaFormRenderer, SelectionRenderer, suspensionShape, useFlowContext, useRequestStream, useSessionFeed } from "@flow-state-dev/react";
import { useMemo } from "react";
import type { Person } from "./api";
import { Spoken } from "./lines";
import { Dots } from "./parts";
import type { Turn } from "./rules";

const CARDS = { approval: ApprovalRenderer, question: QuestionRenderer, selection: SelectionRenderer, form: SchemaFormRenderer } as const;
function Waiting(props: Parameters<typeof ApprovalRenderer>[0]) {
  const Card = CARDS[suspensionShape(props.item) as keyof typeof CARDS] as typeof ApprovalRenderer;
  return <Card {...props} />;
}

const plain = (tool: string) => tool.replace(/([a-z])([A-Z])/g, (_, end: string, start: string) => `${end} ${start.toLowerCase()}`).toLowerCase();
/** The tools it used so far, in one quiet line. */
function Steps({ items }: { items: readonly { type: string; blockName?: string }[] }) {
  const used = [...new Set(items.flatMap((item) => (item.type === "tool_output" && item.blockName !== undefined ? [plain(item.blockName)] : [])))];
  return used.length === 0 ? null : <p className="gc-steps">Used {used.join(", ")}</p>;
}

const KINDS = new Set(["assistant", "steps", "suspension"]);

export function Speaker({ turn, who }: { turn: Turn; who: Person }) {
  const page = useFlowContext();
  const sent = turn.request !== "" && who.flow !== "";
  // The stream ends when the turn stops for the user, and starts again once they answered: the conversation says when.
  const feed = useSessionFeed(sent ? turn.session : undefined, { itemTypes: ["suspension_resume"] });
  const stream = useRequestStream({ flowKind: who.flow, source: { requestId: turn.request }, enabled: sent, reconnect: true, reconnectToken: feed?.items?.length ?? 0 });
  const renderers = useMemo(() => ({ ...page.renderers, suspension: Waiting }) as RendererRegistry, [page.renderers]);
  // Words come to a page as they are written only where the page itself started the turn. The server
  // started this one, so what is still being written has no words here yet.
  const lines = useMemo(() => conversationLines(stream.items, [{ id: turn.request, status: stream.status }] as never, { renderers }).filter((line) => KINDS.has(line.kind) && !("streaming" in line)), [stream.items, stream.status, turn.request, renderers]);
  const waits = stream.status === "suspended";
  const wrote = lines.at(-1)?.kind === "assistant";
  return (
    <FlowProvider userId={page.userId} baseUrl={page.baseUrl} apiPath={page.apiPath} fetcher={page.fetcher} flowKind={who.flow} renderers={renderers}>
      <Spoken who={who} note={waits ? "needs you" : "is answering"}>
        <ItemsRenderer lines={lines} toolGroupRenderer={Steps as never} />
        {wrote || waits ? null : <Dots />}
      </Spoken>
    </FlowProvider>
  );
}
