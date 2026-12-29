/**
 * The Settings screen's model fields. The app's models are turned on and off in one list
 * (`EnabledModels`), and every other field picks from it (`ModelSelect`, `BackupModels`). A model we don't
 * ship is added there by its id, the one place an id is typed.
 */
import { useState } from "react";
import { ArrowUpIcon } from "lucide-react";
import { sameModel } from "@flow-state-dev/core/helpers";
import { modelName, namesModel, SHIPPED_MODELS } from "../../server/model-list.ts";
import { MODEL_ID, MODEL_ID_PROBLEM } from "../../server/work-models.ts";
import type { AppContext } from "../../flows/lab-context.mts";
import { cn } from "../lib/utils";
import { field, plain } from "./TeammateForms";

interface Common {
  readonly label: string;
  readonly disabled: boolean;
  /** The models as the running server sees them: where each one's calls go, or why they can't. */
  readonly routes: AppContext["models"];
}

/** Where `id`'s calls go, or nothing for a model the running server hasn't read yet. */
const routeText = (id: string, routes: Common["routes"]): string | undefined => {
  const found = routes.find((each) => sameModel(each.id, id));
  return found === undefined ? undefined : found.available ? `via ${found.via}` : found.reason;
};
const choiceText = (id: string, routes: Common["routes"]) => [modelName(id), routeText(id, routes)].filter(Boolean).join(" · ");
const select = cn(field, "w-full disabled:opacity-60");

/** One model, picked from `enabled`. `unset` says what an empty choice runs on. A saved model that isn't enabled stays the current choice. */
export function ModelSelect({ label, disabled, routes, enabled, value, unset, onChange }: Common & { enabled: readonly string[]; value: string; unset: string; onChange: (id: string) => void }) {
  const listed = enabled.find((id) => sameModel(id, value));
  return (
    <select aria-label={label} disabled={disabled} value={listed ?? value} onChange={(e) => onChange(e.target.value)} className={select}>
      <option value="">{unset}</option>
      {value === "" || listed !== undefined ? null : <option value={value}>{modelName(value)} · not an enabled model</option>}
      {enabled.map((id) => (
        <option key={id} value={id}>
          {choiceText(id, routes)}
        </option>
      ))}
    </select>
  );
}

const small = cn(plain, "px-2 py-1 text-xs disabled:opacity-40");

/** The backup models in the order they are asked, the next one picked from `enabled`. */
export function BackupModels({ label, disabled, routes, enabled, ids, onChange }: Common & { enabled: readonly string[]; ids: readonly string[]; onChange: (ids: string[]) => void }) {
  const addable = enabled.filter((id) => !namesModel(ids, id));
  const raise = (at: number) => onChange([...ids.slice(0, at - 1), ids[at]!, ids[at - 1]!, ...ids.slice(at + 1)]);
  return (
    <div className="flex flex-col gap-2">
      {ids.length === 0 ? null : (
        <ol aria-label={label} className="divide-y divide-border rounded-sm border border-border">
          {ids.map((id, at) => (
            <li key={id} className="flex items-center gap-2 px-2 py-1.5">
              <span className="min-w-0 flex-1 break-words">{choiceText(id, routes)}</span>
              {ids.length < 2 ? null : (
                <button type="button" className={small} disabled={disabled || at === 0} aria-label={`Move ${modelName(id)} up`} onClick={() => raise(at)}>
                  <ArrowUpIcon aria-hidden className="size-3.5" />
                </button>
              )}
              <button type="button" className={small} disabled={disabled} aria-label={`Remove ${modelName(id)}`} onClick={() => onChange(ids.filter((each) => each !== id))}>
                Remove
              </button>
            </li>
          ))}
        </ol>
      )}
      <select aria-label="Add a backup model" disabled={disabled || addable.length === 0} value="" onChange={(e) => onChange([...ids, e.target.value])} className={select}>
        <option value="">{addable.length === 0 ? "No other enabled model to add" : "Add a backup model…"}</option>
        {addable.map((id) => (
          <option key={id} value={id}>
            {choiceText(id, routes)}
          </option>
        ))}
      </select>
    </div>
  );
}

/** What an install changed from the list it starts from. */
export interface ModelChoices {
  readonly off: readonly string[];
  readonly added: readonly string[];
}

/** The app's models: a tick for each in the starting list and each we ship, and the ones this install added, each with a Remove. The team's own model can't be turned off. */
export function EnabledModels({ label, disabled, routes, teamModel, starting, off, added, onChange }: Common & ModelChoices & { teamModel: string; /** `startingModels`. */ starting: readonly string[]; /** Called with only the list that changed. */ onChange: (next: Partial<ModelChoices>) => void }) {
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<string>();
  const without = (ids: readonly string[], id: string) => ids.filter((each) => !sameModel(each, id));
  const once = (ids: readonly string[]) => ids.filter((id, at) => !namesModel(ids.slice(0, at), id));
  const ticked = once([...starting, ...SHIPPED_MODELS.map(({ id }) => id)]);
  const own = once([teamModel, ...added]).filter((id) => !namesModel(ticked, id));
  const isOn = (id: string) => sameModel(id, teamModel) || (!namesModel(off, id) && namesModel([...starting, ...added], id));
  const turnOn = (id: string) => onChange({ ...(namesModel(off, id) ? { off: without(off, id) } : {}), ...(namesModel([...starting, ...added, teamModel], id) ? {} : { added: [...added, id] }) });
  const turnOff = (id: string) => onChange({ ...(namesModel(starting, id) ? { off: [...off, id] } : {}), ...(namesModel(added, id) ? { added: without(added, id) } : {}) });
  const add = () => {
    const id = typed.trim();
    if (!MODEL_ID.test(id)) return setProblem(`To add a model, ${MODEL_ID_PROBLEM}.`);
    turnOn(id);
    setTyped("");
    setProblem(undefined);
  };
  const words = (id: string) => (
    <span className="min-w-0 flex-1 break-words">
      {modelName(id)} <span className="text-xs text-text-3">{sameModel(id, teamModel) ? "the team's model" : routeText(id, routes)}</span>
    </span>
  );
  return (
    <div className="flex flex-col gap-2">
      <ul aria-label={label} className="divide-y divide-border rounded-sm border border-border">
        {ticked.map((id) => (
          <li key={id}>
            <label className="flex items-center gap-2 px-2 py-1.5" title={id}>
              <input
                type="checkbox"
                aria-label={modelName(id)}
                checked={isOn(id)}
                disabled={disabled || sameModel(id, teamModel)}
                onChange={(e) => (e.target.checked ? turnOn(id) : turnOff(id))}
                className="size-4 accent-brand disabled:opacity-60"
              />
              {words(id)}
            </label>
          </li>
        ))}
        {own.map((id) => (
          <li key={id} className="flex items-center gap-2 px-2 py-1.5">
            {words(id)}
            {sameModel(id, teamModel) ? null : (
              <button type="button" className={small} disabled={disabled} aria-label={`Remove ${id}`} onClick={() => onChange({ added: without(added, id) })}>
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <input
          aria-label="Add another model"
          value={typed}
          disabled={disabled}
          placeholder="Another model, as maker/model"
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            // Enter adds the model; left alone it would save the form it sits in.
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            add();
          }}
          className={cn(field, "min-w-0 flex-1")}
        />
        <button type="button" className={plain} disabled={disabled || typed.trim() === ""} onClick={add}>
          Add
        </button>
      </div>
      {problem === undefined ? null : (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}
