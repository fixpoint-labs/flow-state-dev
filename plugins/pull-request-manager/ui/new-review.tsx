/** Which models review a pull request, and what they are told, all on screen before the press that sends the change. */
import { useId, useState } from "react";
import { useAct, useModels } from "./api";
import { MOST, type Pull } from "./rules";
import { Button, Loading, Problem } from "./shared/parts";
import { newId } from "./shared/page";
import { count, modelName, modelNames } from "./words";

const KEPT = "pull-request-manager.models";
/** The last choice, kept in this browser. */
function kept(): string[] {
  try {
    const all = JSON.parse(localStorage.getItem(KEPT) ?? "[]") as unknown;
    return Array.isArray(all) ? all.filter((one): one is string => typeof one === "string") : [];
  } catch {
    return [];
  }
}

export function NewReview({ pull, onStarted }: { pull: Pull; onStarted: () => void }) {
  const known = useModels();
  const [wanted, setWanted] = useState(kept);
  const [note, setNote] = useState("");
  const { act, busy, problem } = useAct();
  const [starting, setStarting] = useState(false);
  const field = useId();
  if (known === undefined) return <Loading label="Loading the models" />;
  const { models, team } = known;
  const can = models.filter((one) => one.available).map((one) => one.id);
  if (team !== null && !can.includes(team)) can.unshift(team);
  const first = team ?? can[0];
  // One that was turned off since isn't chosen any more.
  const still = wanted.filter((id) => can.includes(id)).slice(0, MOST.models);
  const chosen = still.length > 0 || first === undefined ? still : [first];
  const listed = [...can.map((id) => ({ id, available: true, reason: undefined as string | undefined })), ...models.filter((one) => !can.includes(one.id))];
  const tick = (id: string, on: boolean) => {
    const next = on ? [...chosen, id] : chosen.filter((one) => one !== id);
    if (next.length === 0) return;
    setWanted(next);
    try {
      localStorage.setItem(KEPT, JSON.stringify(next));
    } catch {
      // Only the next visit forgets it.
    }
  };
  const start = () => {
    setStarting(true);
    // It answers once the review is over. The page follows it through what is kept.
    const shown = setTimeout(onStarted, 60_000);
    void act("review", { n: pull.n, run: newId("review"), models: chosen, accounts: Object.fromEntries(models.flatMap(({ id, via }) => (chosen.includes(id) && via !== undefined ? [[id, via]] : []))), note: note.trim() }).then((ok) => {
      clearTimeout(shown);
      setStarting(false);
      if (ok) onStarted();
    });
  };
  if (can.length === 0) return <p className="prm-empty">No model can be reached. Add a key in Settings, then come back.</p>;
  return (
    <div className="prm-new">
      <fieldset disabled={starting}>
        <legend>Models, up to {MOST.models}. Choose more than one to compare them.</legend>
        <div className="prm-models">
          {listed.map(({ id, available, reason }) => (
            <label key={id} data-off={!available || undefined}>
              <input type="checkbox" checked={chosen.includes(id)} disabled={!available || (!chosen.includes(id) && chosen.length >= MOST.models)} onChange={(event) => tick(id, event.target.checked)} />
              <span>
                {modelName(id)}
                {id === team ? <small>the team’s model</small> : null}
                {available ? null : <small>{reason ?? "can’t be reached"}</small>}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor={`${field}-note`}>Special instructions, for this review only</label>
        <textarea id={`${field}-note`} className="prm-field" rows={2} maxLength={MOST.note} value={note} disabled={starting} placeholder="Look hardest at what happens when two windows save at once." onChange={(event) => setNote(event.target.value)} />
      </div>
      <p className="prm-quiet">
        The title, the description and the changed files ({count(pull.files, "file")}, {count(pull.added + pull.removed, "line")}) are sent to {modelNames(chosen)}.{" "}
        {chosen.length > 1 ? "Each reads them on its own, then checks what only the others found." : "It reads them, then goes through its own findings again and tries to knock them down."} Nothing is posted on GitHub.
      </p>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <div>
        <Button look="primary" disabled={busy || starting} onClick={start}>
          {starting ? "Reading the change…" : chosen.length > 1 ? `Review with ${chosen.length} models` : "Review"}
        </Button>
      </div>
    </div>
  );
}
