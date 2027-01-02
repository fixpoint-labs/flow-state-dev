/** One line opened: its proof, what it leans on, and what you can do about it. */
import { type FormEvent, type ReactNode, useId, useRef, useState } from "react";
import { Button, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import type { Held } from "./api";
import { isHeading, jobOf, type Line, LONGEST, numbers, stampOf, type Verdict } from "./rules";
import { ago } from "./words";
import { LEAD } from "./work";

export function Details({ held, line, verdict, sample, onRemove, onCheck, onStart, openTask, openTeammate }: { held: Held; line: Line; verdict: Verdict; sample: boolean; onRemove: () => void; onCheck?: () => void; /** Have a coder change the project for it. */ onStart?: () => void } & /* The sample has none. */ Partial<Pick<WorkstationLinks, "openTeammate" | "openTask">>) {
  const { spec, seen, edit } = held;
  const { check } = verdict;
  const [vouching, setVouching] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const number = numbers(spec);
  const fact = check === null ? undefined : seen.checks[check.id];
  const job = jobOf(line, held.tasks);
  const owner = job === null ? undefined : held.tasks[job.task]?.ownerSessionId;
  const others = spec.lines.filter((one) => one.id !== line.id && !isHeading(one.text));
  const leaning = others.filter((one) => line.leans.includes(one.id));
  const rest = verdict.why === "reworded" || verdict.why === "leaned";
  const shut = () => {
    setVouching(false);
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
  };
  return (
    <div className="ls-details">
      {check === null ? (
        <p>A line is proven when text in one of the project’s files shows that it is true. A finished task alone isn’t proof.</p>
      ) : (
        <>
          {check.note === "" ? null : <Fact name={rest ? "Its last proof" : check.says === "yes" ? "The proof" : "What was found"}>{check.note}</Fact>}
          {check.path === "" ? null : (
            <Fact name={fact?.holds === false ? "Was in the file" : "In the file"}>
              <code className="ls-path">{check.path}</code>
              <pre data-gone={fact?.holds === false || undefined}>{check.quote}</pre>
              {fact?.changed === undefined ? null : <small>The file last changed {ago(fact.changed)}. {fact.holds ? "The text is still there." : ""}</small>}
            </Fact>
          )}
          {verdict.why === "reworded" ? (
            <Fact name="Proven when it said">
              “{check.words}”{" "}
              <Button look="quiet" className="ls-inline" onClick={() => edit([{ do: "reword", id: line.id, text: check.words, from: line.text }], { said: `Line ${number.get(line.id)} says what it said before.`, from: line.id, edits: [{ do: "reword", id: line.id, text: line.text, from: check.words }] })}>
                Put these words back
              </Button>
            </Fact>
          ) : null}
          <Fact name="Checked">
            By {check.by === "You" ? "you" : check.by}, {ago(check.at)}.{" "}
            {check.by === "You" ? "" : check.path === "" || verdict.state !== "proven" ? "" : `Living Spec keeps checking that the text is there. That it proves the line was ${check.by}’s call.`}
          </Fact>
        </>
      )}
      {job === null ? null : (
        <Fact name="Its task">
          {{ going: "A coder is on it.", waiting: "The coder needs you to look over its change.", merging: "Its change is in a pull request. Once that is merged, pull it into your folder.", done: "The coder finished.", failed: `It failed. ${held.tasks[job.task]?.error ?? ""}` }[job.status]}{" "}
          {openTask !== undefined && owner !== undefined ? (
            <Button look="quiet" onClick={() => openTask({ sessionId: owner, taskId: job.task })}>
              Open the task
            </Button>
          ) : openTeammate === undefined ? null : (
            <Button look="quiet" onClick={() => openTeammate(LEAD)}>
              Open Chief of Staff’s conversation
            </Button>
          )}
        </Fact>
      )}
      <Fact name="Depends on">
        {choosing ? (
          <fieldset className="ls-leans">
            <legend className="wsp-hidden">The lines this one depends on</legend>
            {others.map((one) => (
              <label key={one.id}>
                <input type="checkbox" checked={line.leans.includes(one.id)} onChange={(event) => edit([{ do: "lean", id: line.id, on: one.id, is: event.target.checked }])} />
                <span>{number.get(one.id)}</span>
                <span>{one.text}</span>
              </label>
            ))}
          </fieldset>
        ) : leaning.length === 0 ? (
          "No other line. "
        ) : (
          <ul>
            {leaning.map((one) => (
              <li key={one.id}>
                <span>{number.get(one.id)}</span> {one.text}
              </li>
            ))}
          </ul>
        )}
        {others.length === 0 ? null : (
          <Button look="quiet" className="ls-inline" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
            {choosing ? "Done" : "Change"}
          </Button>
        )}
        {choosing || leaning.length > 0 ? <small>If a line it depends on changes, this one has to be proven again.</small> : null}
      </Fact>
      {vouching ? (
        <Vouch held={held} line={line} onDone={shut} />
      ) : (
        <div className="ls-acts">
          {sample ? null : (
            <button ref={opener} type="button" className="wsp-btn" onClick={() => setVouching(true)}>
              Add proof
            </button>
          )}
          {onStart === undefined ? null : <Button disabled={held.early} onClick={onStart}>Have a coder change the project</Button>}
          {onCheck === undefined ? null : <Button disabled={held.early} onClick={onCheck}>Have Spec Checker check it</Button>}
          <Button look="quiet" className={sample && onCheck === undefined ? "ls-inline" : undefined} onClick={onRemove}>
            Remove line
          </Button>
        </div>
      )}
    </div>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="ls-fact">
    <span>{name}</span>
    <div>{children}</div>
  </div>
);

/** The user's own check: text in a file, which keeps being looked at, or their word. */
function Vouch({ held, line, onDone }: { held: Held; line: Line; onDone: () => void }) {
  const [how, setHow] = useState<"file" | "word">("file");
  const [path, setPath] = useState("");
  const [quote, setQuote] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  // The words that were read. If another window changes them meanwhile, this check is refused.
  const [stamp] = useState(() => stampOf(held.spec, line));
  const id = useId();
  const ready = how === "file" ? path.trim() !== "" && quote.trim() !== "" : note.trim() !== "";
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setProblem(undefined);
    const refused = await held.send([{ do: "check", id: line.id, stamp, says: "yes", note, path: how === "file" ? path : "", quote: how === "file" ? quote : "" }]);
    setBusy(false);
    if (refused === undefined) onDone();
    else setProblem(refused);
  };
  return (
    <form className="ls-vouch" onSubmit={(event) => void save(event)}>
      <div className="ls-choice" role="radiogroup" aria-label="How do you know?">
        {([["file", "A file shows it"], ["word", "I checked it myself"]] as const).map(([value, label]) => (
          <label key={value}>
            <input type="radio" name={`${id}-how`} checked={how === value} onChange={() => setHow(value)} autoFocus={value === "file"} />
            {label}
          </label>
        ))}
      </div>
      {how === "file" ? (
        <>
          <label htmlFor={`${id}-path`}>The file, from the project’s top folder</label>
          <input id={`${id}-path`} className="wsp-field ls-mono" placeholder="src/export/limits.ts" value={path} maxLength={LONGEST.path} spellCheck={false} onChange={(event) => setPath(event.target.value)} />
          <label htmlFor={`${id}-quote`}>The text in it that shows the line is true</label>
          <textarea id={`${id}-quote`} className="wsp-field ls-mono" rows={2} placeholder="MAX_ROWS = 10_000" value={quote} maxLength={LONGEST.quote} spellCheck={false} onChange={(event) => setQuote(event.target.value)} />
          <small>Choose text that has to change if the line stops being true. The line shows as broken as soon as it leaves the file.</small>
        </>
      ) : (
        <>
          <label htmlFor={`${id}-note`}>What did you try, and what did you see?</label>
          <input id={`${id}-note`} className="wsp-field" value={note} maxLength={LONGEST.note} onChange={(event) => setNote(event.target.value)} />
          <small>This shows as “Your word”. Nothing watches it, so it stays until the line’s words change.</small>
        </>
      )}
      {problem === undefined ? null : (
        <p role="alert" className="ls-wrong">
          {problem}
        </p>
      )}
      <div className="ls-acts">
        <Button type="submit" disabled={!ready || busy}>
          {busy ? "Looking in the file" : "Save proof"}
        </Button>
        <Button look="quiet" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
