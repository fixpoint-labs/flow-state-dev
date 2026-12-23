/** What turns looking into deciding: checking a version against the brief, and the choice with its reason, to copy or hand over. */
import { useId, useState } from "react";
import { type Held, useCopy } from "./api";
import { BUILDERS, builderOf, called, decision, handOver, type Idea, LONGEST, type Mark, met, type Version } from "./rules";
import { errorText, messageTeammate, usePageClient, useTeam } from "./shared/page";
import { Button, Problem } from "./shared/parts";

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
  const [why, setWhy] = useState<string>();
  const field = useId();
  const { said, copy } = useCopy();
  const text = decision(held.wall, idea);
  const save = () => {
    if (why === undefined || why.trim() === version.reason) return setWhy(undefined);
    void held.edit([{ do: "pick", id: version.id, on: true, reason: why }]).then((stored) => stored && setWhy(undefined));
  };
  return (
    <section className="pw-decision" aria-label="Decision">
      <h3>
        Chosen: {called(version)} <small>by {builderOf(version.by).name}</small>
      </h3>
      <Score version={version} />
      <label htmlFor={field}>Why this one?</label>
      <textarea id={field} className="pw-field" rows={2} maxLength={LONGEST.reason} placeholder="What decided it, for whoever reads this later" value={why ?? version.reason} onChange={(event) => setWhy(event.target.value)} onBlur={save} />
      <div className="pw-decision-acts">
        <Button onClick={() => void copy(text)}>{said === "yes" ? "Decision copied" : "Copy decision"}</Button>
        {held.sample ? null : <Hand held={held} idea={idea} version={version} />}
      </div>
      {said === "no" ? <ByHand text={text} what="decision" /> : null}
    </section>
  );
}

/** Give the decision to a teammate, as a message the user reads, may change, and sends. */
function Hand({ held, idea, version }: { held: Held; idea: Idea; version: Version }) {
  const client = usePageClient();
  const team = (useTeam() ?? []).filter((one, at, all) => all.findIndex((other) => other.id === one.id) === at && !BUILDERS.some((builder) => builder.worker === one.id));
  const [to, setTo] = useState("");
  const [words, setWords] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const field = useId();
  const nameOf = (one: { id: string; name: string | null }) => one.name ?? one.id;
  const one = team.find((other) => other.id === to);
  const message = words ?? handOver(held.wall, idea, version);
  const send = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      await messageTeammate(client, to, message);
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
      <select className="pw-field" aria-label="Hand over to" value={to} disabled={busy} onChange={(event) => setTo(event.target.value)}>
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
          <textarea id={field} className="pw-field" rows={9} disabled={busy} value={message} onChange={(event) => setWords(event.target.value)} />
          <Button look="primary" disabled={busy || message.trim() === ""} onClick={() => void send()}>
            {busy ? "Sending" : "Send"}
          </Button>
        </div>
      )}
      {version.handed === "" ? null : (
        <p className="pw-quiet" role="status">
          Handed over to {version.handed}. The answer is in that conversation.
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
    <textarea className="pw-field" readOnly rows={4} value={text} onFocus={(event) => event.target.select()} />
  </label>
);
