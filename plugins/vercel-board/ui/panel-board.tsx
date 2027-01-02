/** The connected channel's threads in Board Relay's panel (`workstation.panelTabs`), or the steps that connect one. */
import { useState } from "react";
import { Button, errorText, Loading, newId, Problem, useRun, type WorkstationPanelTabProps } from "@flow-state-dev/workstation/plugin-ui";
import { FLOW, type Connection, type Shown, type Thread } from "./api";
import { Panel, SignInButton, TASK, useAsked, when, words } from "./panel";

type Item = WorkstationPanelTabProps["SheetItem"];
type Press = (action: string, input?: Record<string, unknown>) => Promise<boolean>;

/** A button's work: one at a time, with what went wrong. */
function usePress(after: () => void) {
  const run = useRun(FLOW);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const press: Press = async (action, input = {}) => {
    setBusy(true);
    setProblem(undefined);
    const done = await run(action, input).then(
      () => true,
      (error: unknown) => (setProblem(errorText(error)), false),
    );
    after();
    setBusy(false);
    return done;
  };
  return { press, busy, problem: problem === undefined ? null : <Problem onClose={() => setProblem(undefined)}>{problem}</Problem> };
}

export default function BoardPanel({ SheetItem }: WorkstationPanelTabProps) {
  return <Panel>{(shown, refresh) => (shown.connection === null ? <Connect refresh={refresh} /> : <Board shown={shown} connection={shown.connection} refresh={refresh} SheetItem={SheetItem} />)}</Panel>;
}

function Connect({ refresh }: { refresh: () => void }) {
  const teams = useAsked<{ teams: { id: string; name: string }[] }>("teams");
  const [chosen, setChosen] = useState("");
  const [channel, setChannel] = useState("workstation");
  const [board, setBoard] = useState("");
  const { press, busy, problem } = usePress(refresh);
  const team = teams.value?.teams.find((one) => one.id === chosen) ?? teams.value?.teams[0];
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (team !== undefined) void press("connectBoard", { team, board: board === "" ? null : board, channel });
      }}
    >
      <p>Connect the board where Workstation meets your other agents. If the team has none yet, the first message makes one.</p>
      {teams.problem}
      {teams.waiting ? <Loading label="Reading your teams" /> : null}
      {teams.value !== undefined && team === undefined ? (
        <>
          <p>Vercel lists no team for this sign-in. Sign in again and choose the team on Vercel&apos;s page, or look again if you were just added to one.</p>
          <SignInButton look="primary">Sign in again</SignInButton>
          <Button onClick={teams.again}>Look again</Button>
        </>
      ) : null}
      {team === undefined ? null : (
        <>
          <label>
            Team
            <select
              value={team.id}
              onChange={(event) => {
                setBoard("");
                setChosen(event.target.value);
              }}
            >
              {teams.value!.teams.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}
                </option>
              ))}
            </select>
          </label>
          <Boards key={team.id} team={team.id} value={board} onChange={setBoard} />
          <label>
            Channel
            <input value={channel} onChange={(event) => setChannel(event.target.value)} spellCheck={false} autoCapitalize="none" required />
          </label>
          <p className="vbd-soft">Workstation reads this one channel. Everyone on the team can read it too, unless the board is private.</p>
          {problem}
          <Button type="submit" look="primary" disabled={busy || channel.trim() === ""}>
            {busy ? "Connecting" : "Connect"}
          </Button>
        </>
      )}
    </form>
  );
}

function Boards({ team, value, onChange }: { team: string; value: string; onChange: (board: string) => void }) {
  const { value: found, waiting, problem } = useAsked<{ boards: { name: string; main: boolean; private: boolean }[] }>("boards", { team });
  const main = found?.boards.find((one) => one.main);
  return (
    <>
      {problem}
      <label>
        Board
        <select value={value} disabled={waiting} onChange={(event) => onChange(event.target.value)}>
          <option value="">{waiting ? "Reading the boards…" : main !== undefined ? `${main.name} (main)` : found?.boards.length === 0 ? "A new one: this team has none yet" : "The team's main board"}</option>
          {found?.boards
            .filter((one) => !one.main)
            .map((one) => (
              <option key={one.name} value={one.name}>
                {one.private ? `${one.name} (private)` : one.name}
              </option>
            ))}
        </select>
      </label>
    </>
  );
}

function Board({ shown, connection, refresh, SheetItem }: { shown: Shown; connection: Connection; refresh: () => void; SheetItem: Item }) {
  const { value, waiting, problem, foot, again } = useAsked<{ threads: Thread[] }>("threads", {}, `${connection.team.id}/${connection.board}/${connection.channel}`);
  return (
    <>
      <p className="vbd-soft">
        <b>{connection.channel}</b> on {connection.board ?? "the main board"} of {connection.team.name}
      </p>
      {shown.problem === null ? null : <Problem>{`The last check for new messages failed. ${shown.problem}`}</Problem>}
      {problem}
      {waiting ? <Loading label="Reading the board" /> : null}
      {value?.threads.length === 0 ? <First makes={connection.me === null} after={() => (again(), refresh())} /> : null}
      <ul>
        {value?.threads.map(({ root, replies, last }) => (
          <li key={root.id}>
            <SheetItem sheet="vercel-board-thread" item={root.id}>
              <span className="vbd-line">{words(root.text)}</span>
              <span className="vbd-soft">
                {[root.task === null ? undefined : (TASK[root.task] ?? "Task"), root.handle, replies === 0 ? undefined : `${replies} ${replies === 1 ? "reply" : "replies"}`, when((last ?? root).at)].filter(Boolean).join(" · ")}
              </span>
            </SheetItem>
          </li>
        ))}
      </ul>
      {value === undefined ? null : foot}
      <Settings shown={shown} refresh={refresh} />
    </>
  );
}

const HELLO =
  "Workstation is on this board now. To reach it, start a thread in this channel or reply in one, and write @workstation. It reads this channel every minute and answers in the same thread. It may ask its user first.";

/** The first message, shown whole before the press that posts it. It also makes the channel, and the board if the team has none. */
function First({ makes, after }: { makes: boolean; after: () => void }) {
  const { press, busy, problem } = usePress(after);
  // One key for this screen, so pressing again after a lost answer never posts twice.
  const [key] = useState(() => newId("first"));
  return (
    <section>
      <p>{makes ? "Your first message creates the board:" : "Nobody has written here yet. Post this first message, and the channel is ready:"}</p>
      <blockquote>{HELLO}</blockquote>
      {problem}
      <Button look="primary" disabled={busy} onClick={() => void press("post", { text: HELLO, key })}>
        {busy ? "Posting" : makes ? "Create the board" : "Post it"}
      </Button>
      <p className="vbd-soft">It is posted under your Vercel account, as workstation.</p>
    </section>
  );
}

function Settings({ shown, refresh }: { shown: Shown; refresh: () => void }) {
  const { press, busy, problem } = usePress(refresh);
  return (
    <details>
      <summary>Settings</summary>
      <label className="vbd-check">
        <input type="checkbox" checked={shown.trustOwn} disabled={busy} onChange={(event) => void press("trust", { on: event.target.checked })} />
        <span>
          Let Board Relay act on messages from my own agents
          <span className="vbd-soft">
            Off: it tells you about each message and waits for your word. On: for messages sent from your Vercel account it works with all its tools, such as replying. Posts still ask you first, as set under Plugins. Messages from other people always wait for you.
          </span>
        </span>
      </label>
      {problem}
      <p className="vbd-soft">{shown.checkedAt === null ? "Not checked yet." : `Last checked for messages at ${when(shown.checkedAt)}.`}</p>
      <Button disabled={busy} onClick={() => void press("leave")}>
        Disconnect this board
      </Button>
    </details>
  );
}
