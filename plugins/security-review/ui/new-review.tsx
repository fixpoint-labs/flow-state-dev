/** What a new review reads and which models read it, all on screen before the press that sends the code. */
import { useId, useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import type { Held } from "./api";
import { Areas } from "./areas";
import { isIn, type Models, MOST, reviewsOf, sameChoices, type Size } from "./rules";
import { count, modelName, tokens } from "./words";

/** The last choice, kept in this browser. Empty: the team's model, and no second one. */
interface Choice {
  readonly reader: string;
  readonly compare: string;
}
const KEPT = "security-review.models";
const NONE: Choice = { reader: "", compare: "" };
function kept(): Choice {
  try {
    const { reader, compare } = JSON.parse(localStorage.getItem(KEPT) ?? "{}") as Partial<Choice>;
    return { reader: typeof reader === "string" ? reader : "", compare: typeof compare === "string" ? compare : "" };
  } catch {
    return NONE;
  }
}
function keep(choice: Choice) {
  try {
    localStorage.setItem(KEPT, JSON.stringify(choice));
  } catch {
    // Only the next visit forgets it.
  }
}

const usable = ({ enabled }: Held) => enabled.filter((one) => one.available).map((one) => one.id);
export const canRead = (held: Held): boolean => held.models !== null || usable(held).length > 0;
/** Who reads, from a choice that may name a model turned off since. */
function modelsOf(held: Held, { reader, compare }: Choice): { models: Models; choice: Choice } {
  const can = usable(held);
  const chosen = can.includes(reader) ? reader : held.models === null ? can[0]! : "";
  const first = chosen === "" ? held.models!.reader : chosen;
  const other = can.includes(compare) && compare !== first ? compare : "";
  return { choice: { reader: chosen, compare: other }, models: other === "" ? { reader: first, second: held.models?.second ?? first, compare: false } : { reader: first, second: other, compare: true } };
}

/** What a review costs, never too low: neighbours of a file go along with it. */
function costWords({ files, chars, requests }: Size, compare: boolean): string {
  const by = compare ? 2 : 1;
  return `${count(files, "file")} in ${count(requests * by, "request")}, up to about ${tokens(chars * by)} tokens of code. ${compare ? "Each finding that only one of them reports takes one more request." : "Each finding takes one more request."}`;
}

export function NewReview({ held, first = false, onStarted }: { held: Held; first?: boolean; onStarted?: () => void }) {
  const { project, models: team, enabled } = held;
  const { review: last, areas: choices } = held.register;
  // One that was cut off goes on as it began.
  const [note, setNote] = useState(last !== null && last.ended === null ? last.note : "");
  const before = reviewsOf(held.register).find((review) => review.note !== "")?.note;
  const none = project.areas.length > 0 && !project.areas.some((area) => isIn(area, choices));
  // The numbers on screen are the ones the press agrees to.
  const counting = !none && !sameChoices(project.choices, choices);
  const [wanted, setWanted] = useState(kept);
  const [all, setAll] = useState(false);
  const name = useId();
  const everything = !first && (all || project.next.files === 0);
  const { models, choice } = modelsOf(held, wanted);
  const choose = (next: Partial<Choice>) => {
    const now = { ...choice, ...next };
    setWanted(now);
    keep(now);
  };
  const size = everything ? project.all : project.next;
  const options = (skip: string | undefined) =>
    enabled
      .filter(({ id }) => id !== skip)
      .map(({ id, available, reason }) => (
        <option key={id} value={id} disabled={!available}>
          {modelName(id)}
          {available ? "" : ` (${reason ?? "can’t be reached"})`}
        </option>
      ));
  const [one, two] = [modelName(models.reader), modelName(models.second)];
  return (
    <div className="sr-new">
      <Areas held={held} everything={everything} />
      {first ? null : (
        <fieldset>
          <legend>Read</legend>
          <label className="sr-check">
            <input type="radio" name={name} checked={!everything} disabled={project.next.files === 0} onChange={() => setAll(false)} />
            {project.next.files === 0 ? "What changed: nothing since the last review" : `${count(project.next.files, "file")}: changed, using what changed, or not read yet`}
          </label>
          <label className="sr-check">
            <input type="radio" name={name} checked={everything} onChange={() => setAll(true)} />
            {project.all.files < project.files ? `The ${count(project.all.files, "most exposed file")} of ${project.files.toLocaleString("en-US")} again` : `All ${count(project.files, "file")} again`}
          </label>
        </fieldset>
      )}
      <div className="sr-note-field">
        <label htmlFor={`${name}-note`}>Special instructions, for this review only</label>
        <textarea
          id={`${name}-note`}
          className="wsp-field"
          rows={3}
          maxLength={MOST.note}
          value={note}
          placeholder="Look hardest at file uploads. The pages under /status are meant to be public."
          aria-describedby={`${name}-note-help`}
          onChange={(event) => setNote(event.target.value)}
        />
        <span id={`${name}-note-help`} className="sr-quiet">
          They can point the review somewhere. They can’t add other checks, confirm a finding or send a request.
          {before === undefined || before === note ? null : (
            <>
              {" "}
              <button type="button" className="sr-link" onClick={() => setNote(before)}>
                Use the last ones
              </button>
            </>
          )}
        </span>
      </div>
      <div className="sr-models">
        <label>
          Model
          <select className="wsp-field" value={choice.reader} onChange={(event) => choose({ reader: event.target.value })}>
            {team === null ? null : <option value="">{modelName(team.reader)}, the team’s model</option>}
            {options(team?.reader)}
          </select>
        </label>
        <label>
          Compare with
          <select className="wsp-field" value={choice.compare} onChange={(event) => choose({ compare: event.target.value })}>
            <option value="">No other model</option>
            {options(models.reader)}
          </select>
        </label>
      </div>
      <p className="sr-reader">
        {models.compare
          ? `Your code is sent to ${one} and to ${two}. Each reads it on its own, then says what it thinks of what only the other found.`
          : `Your code is sent to ${one}${models.second === models.reader ? ", which also tries to knock down what it found" : `, then to ${two}, which tries to knock down what it found`}.`}{" "}
        Keys are hidden first, and .env files are never opened. The models are the ones enabled in Settings.
      </p>
      <p aria-live="polite">
        {none ? (
          "Every area is left out. Tick at least one."
        ) : counting ? (
          "Counting the files…"
        ) : size.files === 0 ? (
          "There is nothing to read in these areas."
        ) : (
          <>
            <strong>{project.folder}</strong>: {costWords(size, models.compare)}
            {size.files === MOST.files && size.files < (everything ? project.files : project.unreadCount + project.changedCount) ? ` One review reads ${MOST.files} files, the most exposed first. ${everything ? "" : "The next one goes on from there."}` : ""}
          </>
        )}
      </p>
      <div>
        <Button
          look="primary"
          aria-disabled={none || counting || size.files === 0 || undefined}
          onClick={() => {
            if (none || counting || size.files === 0) return;
            held.review(everything, models, note.trim());
            onStarted?.();
          }}
        >
          {first ? `Review ${project.folder}` : "Start review"}
        </Button>
      </div>
    </div>
  );
}
