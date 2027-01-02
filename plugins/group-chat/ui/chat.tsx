/** One chat: its people, what was said, who is answering, and the message box. */
import { type ItemLine, useClient } from "@flow-state-dev/react";
import { Announce, Button, Chat, errorText, Problem, type WorkstationPageProps } from "@flow-state-dev/workstation/plugin-ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { deleteChat, FLOW, HOST, inChat, type Team, useAct } from "./api";
import { CARDS, entriesOf, GroupContext } from "./lines";
import { Faces, listed, member } from "./parts";
import { PeoplePicker, wrongWith } from "./people";
import { answering, type Chat as ChatRecord, checkText, type Group, isNew, tagOf, type Turn, whoAt } from "./rules";
import { Speaker } from "./speaker";

export function ChatScreen({ chat, team, refresh, onGone, openTask }: { chat: ChatRecord; team: Team; refresh: () => void; onGone: () => void; openTask: WorkstationPageProps["openTask"] }) {
  const client = useClient();
  const act = useAct(chat.id);
  const [lines, setLines] = useState<readonly ItemLine[]>([]);
  const entries = useMemo(() => entriesOf(lines), [lines]);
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

  const of = useMemo(() => inChat(team, chat), [team, chat]);
  const people = useMemo(() => chat.people.map(of), [chat.people, of]);
  const members = useMemo(() => people.map(member), [people]);
  const { round } = chat;
  const now = answering(chat);
  // An answer lands in the conversation a moment before the chat's record says so: it is drawn once.
  const speaking = chat.turns.filter((turn) => !entries.some((entry) => entry.kind === "reply" && entry.value.message === turn.message));
  const quiet = round.state === "done" && speaking.length === 0;
  // Someone can be asked since the user's last line, and beside the latest they said to the chat: earlier lines of theirs are settled.
  const askable = useMemo(() => {
    const since = quiet ? entries.slice(entries.findLastIndex(({ kind }) => kind === "user") + 1) : [];
    const latest = new Map(since.flatMap((entry) => (entry.kind === "reply" && entry.value.to === undefined ? [[entry.value.by, entry.id] as const] : [])));
    return new Set([...latest.values(), ...(since.at(-1)?.kind === "picked" ? [since.at(-1)!.id] : [])]);
  }, [entries, quiet]);
  const send = async (text: string, files: readonly unknown[]) => {
    setProblem(undefined);
    const response = await client.flow(FLOW).send("respond", { message: checkText(text, files.length) }, { sessionId: chat.id, stream: true });
    refresh();
    return response;
  };
  /** Its words are finished: the next one may speak. Where that fails, the end of its request does the same. */
  const over = (message: string) => void act("over", { message }).then(refresh).catch(() => undefined);
  const stop = async () => {
    if (!(await doing("stop"))) return;
    // One that ended meanwhile refuses: there is nothing left to stop.
    await Promise.all(chat.turns.map((turn: Turn) => (turn.request === "" || of(turn.worker).flow === "" ? undefined : client.flow(of(turn.worker).flow).request(turn.request).abort().catch(() => undefined))));
  };

  const said = useMemo(() => ({ of, people, quiet, askable, ask: (worker: string) => void doing("ask", { worker }), openTask }), [of, people, quiet, askable, doing, openTask]);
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
      {problem === undefined ? null : <Problem onClose={() => setProblem(undefined)}>{problem}</Problem>}
      <GroupContext.Provider value={said}>
        <Chat
          worker={HOST}
          name={chat.title || "Group chat"}
          sessionId={chat.id}
          people={members}
          cards={CARDS}
          onLines={setLines}
          onSend={send}
          busy={speaking.length > 0 || round.state === "choosing" || round.state === "answering"}
          onStop={stop}
          placeholder="Message the group, or @ someone"
          empty={quiet ? "Nothing was said yet." : null}
          notes={round.state === "choosing" ? "Choosing who answers" : round.state === "answering" && round.queue.length > 0 ? `Then ${listed(round.queue.map((id) => of(id).name))}` : undefined}
        >
          {speaking.map((turn) => (
            <Speaker key={turn.message} turn={turn} who={of(turn.worker)} named={(teammate) => of(whoAt(chat.people, teammate, tagOf(turn.worker))).name} onSaid={over} />
          ))}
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
        </Chat>
      </GroupContext.Provider>
      <Announce>{now !== undefined ? `${of(now.worker).name} is answering` : round.state === "held" ? "The group is waiting for you to say whether it goes on" : ""}</Announce>
    </div>
  );
}

function ChatBar({ chat, team, open, onOpen, doing, onDelete }: { chat: ChatRecord; team: Team; open: boolean; onOpen: (open: boolean) => void; doing: (action: string, input?: Record<string, unknown>) => Promise<boolean>; onDelete: () => Promise<void> }) {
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
