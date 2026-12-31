/** The plugin's page (`workstation.pages`): whether Linear is connected, a way to ask, and what was changed there. */
import { useCallback, useEffect, useState } from "react";
import { useClient, useView } from "@flow-state-dev/react";
import { Button, errorText, Loading, messageTeammate, Problem, Screen, useRun, useTeam, Welcome } from "@flow-state-dev/workstation/plugin-ui";
import { inboxViewRef, type InboxViewValue } from "@flow-state-dev/workforce/browser";
import { DID, OUTCOME, useShown, type Change, type Shown } from "./api";
import { PluginIcon } from "./icon";
import "./linear.css";

const ASSISTANT = "linear.assistant";

export default function MainPage({ openTeammate }: { openTeammate: (workerId: string) => void }) {
  const { value, failed, refresh } = useShown();
  return (
    <Screen accent="iris" className="lin-page">
      {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "This didn't load." : "This may be out of date."}</Problem>}
      {value === undefined ? (
        failed === undefined ? <Loading /> : null
      ) : (
        <>
          {value.hasKey ? (
            <>
              <Account />
              <Waiting />
              <Ask openTeammate={openTeammate} />
              <Asking unasked={value.unasked} refresh={refresh} />
            </>
          ) : (
            <AddKey />
          )}
          {value.hasKey || value.changes.length > 0 ? <Changes changes={value.changes} /> : null}
        </>
      )}
    </Screen>
  );
}

function AddKey() {
  return (
    <Welcome
      icon={<PluginIcon size={64} />}
      title="Ask for anything in Linear, and approve its changes"
      actions={null}
      body={
        <ol className="lin-steps">
          <li>
            In Linear, open Settings, then <b>Security &amp; access</b>, and make a personal API key. Limit what it can do there: with a read-only key, nothing here can change Linear.
          </li>
          <li>
            In Workstation, open <b>Plugins</b> at the bottom of the left bar, then <b>Linear</b>, and add the key.
          </li>
          <li>Restart Workstation.</li>
        </ol>
      }
    >
      Linear Assistant works with your own account. It needs a key first, which is sent to mcp.linear.app and nowhere else.
    </Welcome>
  );
}

/** Whose Linear this is, asked once when the page opens. */
function Account() {
  const run = useRun("linear");
  const [found, setFound] = useState<{ name: string | null; problem: string | null }>();
  const check = useCallback(async () => {
    setFound(undefined);
    setFound(await run<{ name: string | null; problem: string | null }>("check").catch((error: unknown) => ({ name: null, problem: errorText(error) })));
  }, [run]);
  useEffect(() => void check(), [check]);
  if (found?.problem) return <Problem onRetry={() => void check()}>{found.problem}</Problem>;
  return (
    <p className="lin-account" role="status">
      <span className="lin-dot" data-on={found !== undefined} />
      {found === undefined ? "Connecting to Linear…" : `Connected to Linear as ${found.name}`}
    </p>
  );
}

function Ask({ openTeammate }: { openTeammate: (workerId: string) => void }) {
  const client = useClient();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const ask = async (message: string) => {
    if (message.trim() === "" || busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      await messageTeammate(client, ASSISTANT, message.trim());
      openTeammate(ASSISTANT);
    } catch (error) {
      setProblem(errorText(error));
      setBusy(false);
    }
  };
  return (
    <form
      className="lin-ask"
      onSubmit={(event) => {
        event.preventDefault();
        void ask(text);
      }}
    >
      <label htmlFor="lin-ask">Ask Linear Assistant</label>
      <div className="lin-row">
        <input id="lin-ask" value={text} onChange={(event) => setText(event.target.value)} placeholder="Move ENG-12 to In Progress and give it to me" autoComplete="off" />
        <Button look="primary" type="submit" disabled={busy || text.trim() === ""}>
          Ask
        </Button>
      </div>
      <div className="lin-row">
        <Button look="quiet" type="button" disabled={busy} onClick={() => void ask("What's assigned to me in Linear, most urgent first?")}>
          What's assigned to me?
        </Button>
        <span className="lin-soft">It asks you before a change, as set below.</span>
      </div>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </form>
  );
}

const KINDS = { CreateIssue: "Creating an issue", UpdateIssue: "Changing an issue: its status, assignee or anything else on it", PostComment: "Commenting on an issue" } as const;

/** Which kinds of change wait for a yes. Kept with the plugin's record, so it applies at once and no file in the folder can switch it. */
function Asking({ unasked, refresh }: { unasked: Shown["unasked"]; refresh: () => void }) {
  const run = useRun("linear");
  const [setting, setSetting] = useState<{ tool: Change["tool"]; needed: boolean }>();
  const [problem, setProblem] = useState<string>();
  // Shown as ticked until the record says so itself, here or from another window.
  const kept = unasked.join();
  useEffect(() => setSetting(undefined), [kept]);
  const set = async (tool: Change["tool"], needed: boolean) => {
    setSetting({ tool, needed });
    setProblem(undefined);
    await run("setApproval", { tool, needed }).then(refresh, (error: unknown) => {
      setProblem(errorText(error));
      setSetting(undefined);
    });
  };
  return (
    <fieldset className="lin-asking">
      <legend>Ask me before</legend>
      {(Object.keys(KINDS) as Change["tool"][]).map((tool) => (
        <label key={tool}>
          <input type="checkbox" checked={setting?.tool === tool ? setting.needed : !unasked.includes(tool)} onChange={(event) => void set(tool, event.target.checked)} />
          {KINDS[tool]}
        </label>
      ))}
      {unasked.length === 0 ? null : <p className="lin-soft">What isn't ticked is done at once, for anyone the tools were given to. Something written in an issue could then lead to a change you didn't ask for. Each one is listed below.</p>}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </fieldset>
  );
}

/** Every change waiting for a yes, wherever it was asked: a task's own card can't take the answer. */
function Waiting() {
  const client = useClient();
  const inbox = useView(inboxViewRef, {}, { client, pollIntervalMs: 2_000 });
  const [answered, setAnswered] = useState<readonly string[]>([]);
  const [problem, setProblem] = useState<string>();
  const waiting = ((inbox.value as InboxViewValue | undefined)?.items ?? [])
    .flatMap((item) => item.holds)
    .filter((hold) => hold.ask.kind === "approval" && hold.ask.title === "Linear change" && !answered.includes(hold.id));
  const answer = async (hold: (typeof waiting)[number], action: "approve" | "reject") => {
    if (hold.source.kind !== "suspension" || hold.source.flowId === null) return;
    const { flowId, requestId, suspensionId } = hold.source;
    setProblem(undefined);
    setAnswered((all) => [...all, hold.id]);
    try {
      await client.flow(flowId).request(requestId).answer({ suspensionId, action });
      inbox.refresh();
    } catch (error) {
      setAnswered((all) => all.filter((id) => id !== hold.id));
      setProblem(errorText(error));
    }
  };
  if (waiting.length === 0 && problem === undefined) return null;
  return (
    <section aria-labelledby="lin-waiting">
      <h2 id="lin-waiting">Waiting for you</h2>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <ul className="lin-list">
        {waiting.map((hold) => {
          const { asks, sent } = partsOf(hold.ask.prompt);
          return (
            <li key={hold.id} className="lin-item">
              <p>
                <b>{asks}</b>
              </p>
              <pre className="lin-sent">{sent}</pre>
              <div className="lin-row">
                <Button look="primary" onClick={() => void answer(hold, "approve")}>
                  Approve
                </Button>
                <Button onClick={() => void answer(hold, "reject")}>Don't</Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The question, and the exact text in its code block. Anything else is shown whole. */
function partsOf(prompt: string): { asks: string; sent: string } {
  const found = /^([^\n]+)\n\n(`{3,})text\n([\s\S]*)\n\2(?:\n|$)/.exec(prompt);
  return found === null ? { asks: "Change Linear?", sent: prompt } : { asks: found[1]!, sent: found[3]! };
}

const when = (at: number) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function Changes({ changes }: { changes: readonly Change[] }) {
  const team = useTeam();
  const nameOf = (id: string) => team?.find((one) => one.id === id)?.name ?? id;
  return (
    <section aria-labelledby="lin-changes">
      <h2 id="lin-changes">Changes made from here</h2>
      {changes.length === 0 ? (
        <p className="lin-soft">None yet. Each change is listed here, asked about or not.</p>
      ) : (
        <ul className="lin-list">
          {changes.map((change) => (
            <li key={change.id} className="lin-item" data-outcome={change.outcome}>
              <p>
                {DID[change.tool]}{" "}
                {change.issue === null ? null : change.url?.startsWith("https://") ? (
                  <a href={change.url} target="_blank" rel="noreferrer">
                    {change.issue}
                  </a>
                ) : (
                  change.issue
                )}{" "}
                <b>{change.title}</b>
              </p>
              {change.lines.length === 0 ? null : <p className="lin-soft">{change.lines.join(" · ")}</p>}
              {OUTCOME[change.outcome] === undefined ? null : <p className="lin-outcome">{OUTCOME[change.outcome]}</p>}
              <p className="lin-soft lin-meta">
                {when(change.at)}
                {change.approved ? "" : ", without asking"}
                {change.by === null ? "" : `, ${nameOf(change.by)}`}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
