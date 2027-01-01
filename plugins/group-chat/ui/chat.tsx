/** One chat: its people, what was said, who is answering, and the message box. */
import { useClient, useJumpToLatest, useSessionFeed } from "@flow-state-dev/react";
import { Announce, Button, errorText, Loading, Problem, type WorkstationPageProps } from "@flow-state-dev/workstation/plugin-ui";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { deleteChat, FLOW, inChat, type Team, useAct } from "./api";
import { Composer } from "./composer";
import { entriesOf, type Entry, Line } from "./lines";
import { Dots, Faces, listed } from "./parts";
import { PeoplePicker, wrongWith } from "./people";
import { answering, type Chat, type Group, isNew, tagOf, type Turn, whoAt } from "./rules";
import { Speaker } from "./speaker";
import { whens } from "./when";

export function ChatScreen({ chat, team, refresh, onGone, openTask }: { chat: Chat; team: Team; refresh: () => void; onGone: () => void; openTask: WorkstationPageProps["openTask"] }) {
  const client = useClient();
  const act = useAct(chat.id);
  const feed = useSessionFeed(chat.id);
  const entries = useMemo(() => entriesOf(feed?.items ?? []), [feed?.items]);
  const when = useMemo(() => whens(entries.map(({ at }) => at!)), [entries]);
  const scroll = useJumpToLatest({ resetKey: chat.id, follow: true });
  const [problem, setProblem] = useState<string>();
  const [panel, setPanel] = useState(false);
  const doing = useCallback(
    async (action: string, input?: Record<string, unknown>) => {
      setProblem(undefined);
      try {
        await act(action, input);
        refresh();
        return true;
      } catch (error) {
        setProblem(errorText(error));
        return false;
      }
    },
    [act, refresh],
  );

  // What is on the screen was seen.
  const fresh = isNew(chat);
  useEffect(() => {
    if (!fresh) return;
    const look = () => document.visibilityState === "visible" && void act("seen").catch(() => undefined);
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [fresh, chat.lastAt, act]);

  const of = inChat(team, chat);
  const people = chat.people.map(of);
  const { round } = chat;
  const now = answering(chat);
  // An answer lands in the conversation a moment before the chat's record says so: it is drawn once.
  const speaking = chat.turns.filter((turn) => !entries.some((entry) => entry.kind === "reply" && entry.value.message === turn.message));
  const quiet = round.state === "done" && speaking.length === 0;
  // Someone can be asked since the user's last line, and beside the latest they said to the chat: earlier lines of theirs are settled.
  const asking = entries.findLastIndex(({ kind }) => kind === "user");
  const latest = new Map(entries.flatMap((entry, i) => (entry.kind === "reply" && entry.value.to === undefined ? [[entry.value.by, i] as const] : [])));
  const askable = (entry: Entry, i: number) => quiet && i > asking && (entry.kind !== "reply" || latest.get(entry.value.by) === i);
  const send = async (message: string) => {
    setProblem(undefined);
    scroll.sent();
    const response = await client.flow(FLOW).send("respond", { message }, { sessionId: chat.id, stream: true });
    if (!response.ok) throw new Error("Try again in a moment.");
    feed?.followResponse(response);
    refresh();
  };
  /** Its words are finished: the next one may speak. Where that fails, the end of its request does the same. */
  const over = (message: string) => void act("over", { message }).then(refresh).catch(() => undefined);
  const stop = async () => {
    if (!(await doing("stop"))) return;
    // One that ended meanwhile refuses: there is nothing left to stop.
    await Promise.all(chat.turns.map((turn: Turn) => (turn.request === "" || of(turn.worker).flow === "" ? undefined : client.flow(of(turn.worker).flow).request(turn.request).abort().catch(() => undefined))));
  };

  return (
    <div className="gc-chat">
      <ChatBar chat={chat} team={team} open={panel} onOpen={setPanel} doing={doing} onDelete={async () => {
        try {
          await stop();
          await deleteChat(client, chat.id);
          onGone();
        } catch (error) {
          setProblem(errorText(error));
        }
      }} />
      <div className="gc-feed" ref={scroll.ref} tabIndex={0} role="log" aria-label="What was said">
        <div className="gc-column">
          {feed?.hasEarlier ? <Button look="quiet" onClick={() => void feed.loadEarlier()}>Show earlier messages</Button> : null}
          {feed?.error ? <Problem onRetry={feed.retry}>This chat couldn't be read.</Problem> : feed?.items === undefined ? <Loading label="Loading this chat" /> : null}
          {entries.map((entry, i) => (
            <Fragment key={entry.id}>
              {when[i]!.day === undefined ? null : <div className="gc-day" role="separator" aria-label={when[i]!.day}>{when[i]!.day}</div>}
              <Line entry={entry} timed={when[i]!.timed} of={of} people={people} mine={scroll.mine(entry.id)} last={i === entries.length - 1} onAsk={askable(entry, i) ? (worker) => void doing("ask", { worker }) : undefined} onTask={openTask} />
            </Fragment>
          ))}
          {speaking.map((turn) => (
            <Speaker key={turn.message} turn={turn} who={of(turn.worker)} named={(teammate) => of(whoAt(chat.people, teammate, tagOf(turn.worker))).name} onSaid={over} />
          ))}
          {feed?.items !== undefined && entries.length === 0 && quiet ? <p className="gc-quiet">Nothing was said yet.</p> : null}
        </div>
      </div>
      <div className="gc-foot">
        {scroll.atEnd ? null : (
          <Button className="gc-latest" onClick={scroll.jump}>
            Latest
          </Button>
        )}
        {problem === undefined ? null : <Problem onClose={() => setProblem(undefined)}>{problem}</Problem>}
        {round.state === "held" ? (
          <div className="gc-held" role="status">
            <span>
              <mark>Your call</mark>
              They have taken {round.given} turns on this.{round.queue.length === 0 ? "" : ` ${listed(round.queue.map((id) => of(id).name))} would go next.`}
            </span>
            <Button onClick={() => void doing("carryOn")}>Keep going</Button>
            <Button look="quiet" onClick={() => void doing("stop")}>That's enough</Button>
          </div>
        ) : null}
        <Composer key={chat.id} draft={chat.id} people={people} placeholder="Message the group, or @ someone" sendWord="Send" onSend={send}>
          {round.state === "choosing" || round.state === "answering" ? (
            <>
              <span className="gc-state">
                {round.state === "choosing" ? <><Dots /> Choosing who answers</> : round.queue.length > 0 ? `Then ${listed(round.queue.map((id) => of(id).name))}` : ""}
              </span>
              <Button onClick={() => void stop()}>Stop</Button>
            </>
          ) : null}
        </Composer>
        <Announce>{now !== undefined ? `${of(now.worker).name} is answering` : round.state === "held" ? "The group is waiting for you to say whether it goes on" : ""}</Announce>
      </div>
    </div>
  );
}

function ChatBar({ chat, team, open, onOpen, doing, onDelete }: { chat: Chat; team: Team; open: boolean; onOpen: (open: boolean) => void; doing: (action: string, input?: Record<string, unknown>) => Promise<boolean>; onDelete: () => Promise<void> }) {
  const [title, setTitle] = useState<string>();
  const [chosen, setChosen] = useState<Group>();
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const people = chat.people.map(inChat(team, chat));
  const wrong = chosen === undefined ? undefined : wrongWith(chosen, team);
  const keep = async (save: boolean) => {
    const next = title;
    setTitle(undefined);
    if (save && next !== undefined && next.trim() !== "" && next.trim() !== chat.title) await doing("rename", { title: next });
  };
  const close = () => {
    onOpen(false);
    setChosen(undefined);
    setSure(false);
  };
  return (
    <div className="gc-bar">
      <div className="gc-bar-row">
        {title === undefined ? (
          <h2>
            <button type="button" title="Rename" onClick={() => setTitle(chat.title)}>
              {chat.title || "New group chat"}
            </button>
          </h2>
        ) : (
          <input
            className="wsp-field"
            aria-label="Name of this chat"
            maxLength={80}
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => void keep(true)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void keep(true);
              if (event.key === "Escape") void keep(false);
            }}
          />
        )}
        <Button look="quiet" aria-expanded={open} aria-label={`People: ${listed(people.map(({ name }) => name))}`} onClick={() => (open ? close() : onOpen(true))}>
          <Faces people={people} />
          <span className="gc-names">{listed(people.map(({ name }) => name))}</span>
        </Button>
      </div>
      {open ? (
        <div className="gc-panel">
          <PeoplePicker team={team} group={chosen ?? chat} onChange={setChosen} busy={busy} />
          <div className="gc-panel-foot">
            <Button
              disabled={busy || chosen === undefined || wrong !== undefined}
              onClick={async () => {
                setBusy(true);
                if (await doing("people", { ...chosen })) close();
                setBusy(false);
              }}
            >
              Save people
            </Button>
            <span className="gc-quiet">{wrong}</span>
            {sure ? (
              <>
                <span className="gc-quiet">Delete this chat? Teammates may still remember what was said.</span>
                <Button look="danger" disabled={busy} onClick={async () => { setBusy(true); await onDelete(); setBusy(false); }}>Delete</Button>
                <Button look="quiet" onClick={() => setSure(false)}>Keep it</Button>
              </>
            ) : (
              <Button look="quiet" onClick={() => setSure(true)}>Delete chat</Button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
