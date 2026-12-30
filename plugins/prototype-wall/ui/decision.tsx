/** What turns looking into deciding: checking a version against the brief, and the choice with its reason, to copy or hand over. */
import { useContext, useEffect, useId, useState } from "react";
import { Button, Problem, errorText, useTeam } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { handTo, type Held, OpenTeammate, useCopy } from "./api";
import { BUILDERS, builderOf, called, decision, handOver, type Idea, LONGEST, type Mark, met, type Version, writersOf } from "./rules";
import { TooLong } from "./too-long";

/** How a version does against the brief, in a few words. Only what the user marked counts. */
export function Score({ version }: { version: Version }) {
  const open = version.marks.filter((one) => one === "").length;
  if (version.marks.length === 0) return null;
  return (
    <span className="pw-score">
      {open === version.marks.length ? "Not checked yet" : `Does ${met(version)} of ${version.marks.length}`}
      {open > 0 && open < version.marks.length ? `, ${open} to check` : ""}
    </span>
  );
}

/** The brief's lines with a yes and a no each, for the user to mark while trying the version. */
export function Checks({ held, idea, version }: { held: Held; idea: Idea; version: Version }) {
  if (idea.needs.length === 0) return null;
  const mark = (need: number, as: Mark) => void held.edit([{ do: "mark", id: version.id, need, as: version.marks[need] === as ? "" : as }]);
  return (
    <section className="pw-checks" aria-label={`Does ${called(version)} do it?`}>
      <h3>Does it do this?</h3>
      <ul>
        {idea.needs.map((need, at) => (
          <li key={need + at} data-mark={version.marks[at] || undefined}>
            <span>{need}</span>
            {(["yes", "no"] as const).map((as) => (
              <button key={as} type="button" data-as={as} aria-pressed={version.marks[at] === as} aria-label={`${as === "yes" ? "Yes" : "No"}: ${need}`} onClick={() => mark(at, as)}>
                {as === "yes" ? "Yes" : "No"}
              </button>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The chosen version, why, and what to do with it. */
export function Decision({ held, idea, version }: { held: Held; idea: Idea; version: Version }) {
  // Kept in the browser until it is stored, so a reload while typing loses nothing.
  const key = `prototype-wall.reason.${version.id}`;
  const [why, setKept] = useState<string | undefined>(() => localStorage.getItem(key) ?? undefined);
  const setWhy = (next: string | undefined) => {
    if (next === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, next);
    setKept(next);
  };
  const field = useId();
  // With the reason as typed, stored or not: what is copied or sent must say what the field says.
  const now: Version = { ...version, reason: (why ?? version.reason).trim() };
  const wall = { ...held.wall, versions: held.wall.versions.map((one) => (one.id === now.id ? now : one)) };
  const text = decision(wall, idea);
  const { said, copy } = useCopy(text);
  const save = () => {
    if (why === undefined || why.trim() === version.reason) return setWhy(undefined);
    if (why.trim().length > LONGEST.reason) return; // Said under the field.
    void held.edit([{ do: "pick", id: version.id, on: true, reason: why }]).then((stored) => stored && setWhy(undefined));
  };
  // What a reload interrupted is stored now: nobody will leave the field again to do it.
  useEffect(save, []);
  return (
    <section className="pw-decision" aria-label="Decision">
      <h3>
        Chosen: {called(version)} <small>by {builderOf(version.by).name}</small>
      </h3>
      <Score version={version} />
      <label htmlFor={field}>Why this one?</label>
      <textarea id={field} className="wsp-field" rows={2} placeholder="What decided it, for whoever reads this later" value={why ?? version.reason} onChange={(event) => setWhy(event.target.value)} onBlur={save} />
      <TooLong text={why ?? ""} most={LONGEST.reason} />
      <div className="pw-decision-acts">
        <Button onClick={() => void copy()}>{said === "yes" ? "Decision copied" : "Copy decision"}</Button>
        {held.sample ? null : <Hand held={held} idea={idea} version={now} />}
      </div>
      {said === "no" ? <ByHand text={text} what="decision" /> : null}
    </section>
  );
}

/** The flow of a worker that takes coding tasks. Workstation keeps it off the team list: it has no conversation to write to. */
const CODER_FLOW = "coder";

/** Give the decision to a teammate, as a message the user reads, may change, and sends. */
function Hand({ held, idea, version }: { held: Held; idea: Idea; version: Version }) {
  const client = useClient();
  const team = (useTeam() ?? []).filter((one, at, all) => all.findIndex((other) => other.id === one.id) === at && !BUILDERS.some((builder) => builder.worker === one.id) && one.flow !== CODER_FLOW);
  const [to, setTo] = useState("");
  const [words, setWords] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const field = useId();
  const nameOf = (one: { id: string; name: string | null }) => one.name ?? one.id;
  const one = team.find((other) => other.id === to);
  const openTeammate = useContext(OpenTeammate);
  const handed = team.find((other) => nameOf(other) === version.handed);
  const writers = writersOf(held.wall, idea, version);
  const [read, setRead] = useState(false);
  const message = words ?? handOver(held.wall, idea, version);
  const send = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      await handTo(client, to, message);
      await held.edit([{ do: "hand", id: version.id, to: nameOf(one!).slice(0, 80) }]);
      setTo("");
      setWords(undefined);
    } catch (error) {
      setProblem(`${nameOf(one!)} didn’t get it. ${errorText(error)}`);
    }
    setBusy(false);
  };
  if (team.length === 0) return null;
  return (
    <>
      <select className="wsp-field" aria-label="Hand over to" value={to} disabled={busy} onChange={(event) => setTo(event.target.value)}>
        <option value="">Hand over to…</option>
        {team.map((other) => (
          <option key={other.id} value={other.id}>
            {nameOf(other)}
          </option>
        ))}
      </select>
      {one === undefined ? null : (
        <div className="pw-hand">
          <label htmlFor={field}>Your message to {nameOf(one)}</label>
          <textarea id={field} className="wsp-field" rows={14} disabled={busy} value={message} onChange={(event) => setWords(event.target.value)} />
          {writers.length === 0 ? null : (
            <label className="pw-confirm">
              <input type="checkbox" checked={read} disabled={busy} onChange={(event) => setRead(event.target.checked)} />
              {writers.map((id) => builderOf(id).name).join(" and ")} worded part of this from your conversation. I have read it, and it says what I want.
            </label>
          )}
          <Button look="primary" disabled={busy || message.trim() === "" || (writers.length > 0 && !read)} onClick={() => void send()}>
            {busy ? "Sending" : "Send"}
          </Button>
        </div>
      )}
      {version.handed === "" ? null : (
        <p className="pw-quiet" role="status">
          Sent to {version.handed}. The answer comes in that conversation.{" "}
          {handed === undefined ? null : (
            <button type="button" className="pw-link" onClick={() => openTeammate(handed.id)}>
              Open it
            </button>
          )}
        </p>
      )}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </>
  );
}

/** For a browser that doesn't allow copying. */
export const ByHand = ({ text, what }: { text: string; what: string }) => (
  <label className="pw-code">
    This browser didn’t allow copying. Select the {what} here:
    <textarea className="wsp-field" readOnly rows={4} value={text} onFocus={(event) => event.target.select()} />
  </label>
);
