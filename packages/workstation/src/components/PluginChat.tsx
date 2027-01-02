/**
 * The conversation a plugin's screen draws (`Chat` of `@flow-state-dev/workstation/plugin-ui`):
 * Workstation's own `ConversationBody`, over a session the plugin names. The page hands it down with
 * {@link PluginChatProvider}, so a plugin's screen has the page's team and its one client.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { FileContent } from "@flow-state-dev/core/items";
import type { RendererRegistry } from "@flow-state-dev/react";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { MarkdownText } from "@flow-state-dev/ui/components/message-response.tsx";
import { LineContext, type LineContextValue } from "@flow-state-dev/ui/components/conversation-lines.tsx";
import { ConnectionBanner } from "@flow-state-dev/ui/components/connection-banner.tsx";
import { PageChat, type ChatPerson, type ChatProps, type ChatSpeakerProps } from "../../plugin-ui/chat";
import { AppProvider, ConversationFollower, useAppClient, useConversation } from "../app";
import type { Look } from "../lib/looks";
import { displayName } from "../lib/roster";
import { answeringStep } from "../lib/status";
import { Avatar } from "./Avatar";
import { SaidAt, SaidTime } from "./LineTime";
import { useFillLinks } from "./fill-links";
import { drawsLine, Line, useLineRenderers, useLinesNames } from "./lines";
import { StepWords } from "./step-words";
import { ConversationBody } from "./ConversationBody";
import { UseItemButton } from "./UseInConversation";
import { WorkingDots } from "./WorkingDots";

interface Team {
  readonly workers: readonly RosterEntry[];
  readonly nameOf: (id: string) => string;
  readonly lookOf: (id: string) => Look;
  readonly isCoding: (id: string) => boolean;
}
const PageTeam = createContext<Team>({ workers: [], nameOf: (id) => id, lookOf: () => { throw new Error("No team on this page."); }, isCoding: () => false });
const PARTS = { Chat: PluginChat, Speaker, Face, Time: SaidTime, UseInConversation: UseItemButton };

/** Hands `team` and Workstation's chat to every plugin's screen under it. */
export function PluginChatProvider({ workers, nameOf, lookOf, isCoding, children }: Team & { children?: ReactNode }) {
  const team = useMemo(() => ({ workers, nameOf, lookOf, isCoding }), [workers, nameOf, lookOf, isCoding]);
  return (
    <PageTeam.Provider value={team}>
      <PageChat.Provider value={PARTS}>{children}</PageChat.Provider>
    </PageTeam.Provider>
  );
}

function Face({ who }: { who: ChatPerson }) {
  return <Avatar look={useContext(PageTeam).lookOf(who.teammate ?? who.id)} size="sm" />;
}

/**
 * Follows its session in a store of its own: the same session can be open as a conversation too, and
 * the store has room for one follower of each.
 */
function PluginChat(props: ChatProps) {
  const { client, connection, pollIntervalMs } = useAppClient();
  const page = useLineRenderers();
  const { cards, sessionId } = props;
  const renderers = useMemo(() => (cards === undefined ? page : ({ ...page, data: { ...page.data, ...cards } } as RendererRegistry)), [page, cards]);
  const worker = useContext(PageTeam).workers.find(({ id }) => id === props.worker);
  if (worker === undefined) return <p className="p-4 text-sm text-text-3">This teammate isn't on your team.</p>;
  return (
    <AppProvider client={client} connection={connection} pollIntervalMs={pollIntervalMs}>
      {sessionId === undefined ? null : <ConversationFollower key={sessionId} sessionId={sessionId} renderers={renderers} />}
      <StepWords.Provider value={props.toolWords ?? NO_WORDS}>
        <Followed {...props} teammate={worker} renderers={renderers} />
      </StepWords.Provider>
    </AppProvider>
  );
}

function Followed({
  teammate, renderers, sessionId, draftId, reply, name, placeholder, empty, onSend, readSent, about, tools, files, prefill, onLines, onBusy, people, children, busy = false, onStop, notes,
}: ChatProps & { teammate: RosterEntry; renderers: RendererRegistry }) {
  const team = useContext(PageTeam);
  const links = useFillLinks();
  const followed = useConversation(sessionId);
  const follow = followed?.follow;
  const called = name ?? displayName(teammate);

  // The first reply began before its conversation was followed.
  const early = useRef<Response>(undefined);
  const following = useRef(follow);
  useEffect(() => {
    following.current = follow;
    if (follow === undefined || early.current === undefined) return;
    follow(early.current);
    early.current = undefined;
  }, [follow]);
  const send = async (text: string, files: FileContent[], originals: File[]) => {
    const response = await onSend!(text, files, originals);
    if (!response) return;
    if (!response.ok) throw new Error("It wasn't taken. Try again in a moment.");
    take(response);
  };
  const take = (response: Response) => {
    if (!response.headers.get("content-type")?.includes("text/event-stream")) return;
    if (following.current === undefined) early.current = response;
    else following.current(response);
  };

  const taken = useRef<Response>(undefined);
  useEffect(() => {
    if (reply === undefined || reply === taken.current) return;
    taken.current = reply;
    take(reply);
  }, [reply]);

  const lines = followed?.view?.lines;
  const hear = useRef(onLines);
  useLayoutEffect(() => {
    hear.current = onLines;
  });
  useLayoutEffect(() => {
    if (lines !== undefined) hear.current?.(lines);
  }, [lines]);

  const running = (followed?.view?.running ?? false) || busy;
  const tell = useRef(onBusy);
  useEffect(() => {
    tell.current = onBusy;
  });
  useEffect(() => tell.current?.(running), [running]);

  const openTask = useCallback((taskId: string) => sessionId !== undefined && links.openTask({ sessionId, taskId }), [links, sessionId]);
  const mentioned = useMemo(() => people?.map(({ id, name: word, teammate: of }) => ({ id, name: word, face: <Face who={{ id, name: word, teammate: of }} /> })), [people]);
  const offered = useMemo(() => (mentioned === undefined || mentioned.length < 2 ? mentioned : [...mentioned, EVERYONE]), [mentioned]);
  const flow = useFlowOf(sessionId);
  const loading = sessionId !== undefined && followed?.view === undefined;
  return (
    <section aria-label={called} className="wsp-chat flex h-full min-h-0 flex-1 flex-col bg-card text-foreground">
      {sessionId === undefined || followed === undefined ? null : <ConnectionBanner feed={{ state: followed.connection }} onRetry={() => window.location.reload()} />}
      <ConversationBody
        beside
        worker={teammate}
        sessionId={sessionId}
        flow={flow}
        {...team}
        name={called}
        log={`Conversation with ${called}`}
        people={offered}
        renderers={renderers}
        openTask={openTask}
        readSent={readSent}
        busy={busy}
        onStop={onStop}
        onSend={onSend === undefined ? undefined : send}
        empty={loading || running ? (loading ? <p role="status" className="text-sm text-text-3">Loading the conversation</p> : null) : empty === undefined ? null : <div className="m-auto py-10 text-center text-sm text-text-3">{empty}</div>}
        composer={{ draft: draftId, label: `Message to ${called}`, placeholder: placeholder ?? `Message ${called}…`, about, tools, files, notes, prefill }}
      >
        {children}
      </ConversationBody>
    </section>
  );
}
/** The flow `sessionId` runs on, which can be the plugin's own: an approval is answered there. Absent until it is read. */
function useFlowOf(sessionId: string | undefined): string | undefined {
  const { client } = useAppClient();
  const [read, setRead] = useState<{ session: string; flow: string }>();
  useEffect(() => {
    if (sessionId === undefined) return;
    let live = true;
    client.sessions.get(sessionId).then(
      (session) => live && setRead({ session: sessionId, flow: session.flowId ?? session.flowKind }),
      () => {}, // The feed says what is wrong with the conversation.
    );
    return () => {
      live = false;
    };
  }, [client, sessionId]);
  return read?.session === sessionId ? read?.flow : undefined;
}

const NO_WORDS = {};
const EVERYONE = { id: "everyone", name: "everyone" };

/** What one of several said, or how their turn goes, under their face and name. */
function Speaker({ who, note, text, lines, working = false, children }: ChatSpeakerProps) {
  const { nameOf, lookOf, isCoding } = useContext(PageTeam);
  const names = useLinesNames(nameOf, lookOf, isCoding);
  const screen = useMemo<LineContextValue>(() => ({ who: who.name, ...names, canAnswer: true }), [who.name, names]);
  const drawn = useMemo(() => (lines ?? []).filter(drawsLine), [lines]);
  // Nothing once its words show: they say it.
  const step = working === false ? undefined : answeringStep(drawn, nameOf);
  return (
    <article aria-label={who.name} className="wsp-chat flex w-full gap-2.5" data-speaker={who.id}>
      <span className="pt-0.5">
        <Face who={who} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <header className="flex items-baseline gap-2 text-sm">
          <strong className="font-semibold">{who.name}</strong>
          {note === undefined ? null : <small className="truncate text-xs text-text-3">{note}</small>}
          <SaidTime className={note === undefined ? undefined : "before:mr-2 before:content-['·']"} />
        </header>
        {text === undefined || text === "" ? null : (
          <div data-entry="assistant" className="text-base leading-[1.6]">
            <MarkdownText text={text} />
          </div>
        )}
        {drawn.length === 0 ? null : (
          <LineContext.Provider value={screen}>
            {/* The time beside the name is for all of it. */}
            <SaidAt.Provider value={undefined}>
              {drawn.map((line) => (
                <div key={line.id} className="empty:hidden">
                  <Line line={line} />
                </div>
              ))}
            </SaidAt.Provider>
          </LineContext.Provider>
        )}
        {children}
        {step === undefined || step.needsYou ? null : (
          <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
            <WorkingDots move={step.move} />
            {typeof working === "string" ? working : step.text}
          </p>
        )}
      </div>
    </article>
  );
}
