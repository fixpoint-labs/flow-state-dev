/**
 * The Settings screen's Models section: the models Teammates ships and the ones added here, by maker,
 * each with a switch and who is asked for it first. It draws what the section's one Save writes
 * (`modelsOff`, `modelsAdded`, `routeFirst`). Each model says whose key its calls start on, read from
 * the keys and the order saved, so a choice that can't be followed says why.
 */
import { useState, type FormEvent } from "react";
import { MODEL_LIST, modelKey } from "@flow-state-dev/core/helpers";
import { includesModel, keyOfRoute, ROUTES } from "../../server/work-models.ts";
import { makerOf } from "../lib/model-moves";
import { cn } from "../lib/utils";
import { field, modelName, plain } from "./TeammateForms";

/** What the screen calls each account in the order. */
export const ROUTE_LABELS: Readonly<Record<string, string>> = { direct: "Your own keys", openrouter: "OpenRouter", vercel: "Vercel AI Gateway" };

/** The Models section's settings, as its form holds them, and the saved ones its rows read. */
export interface ModelsDraft {
  /** The model the team answers on. */
  readonly teamModel: string;
  /** Who is asked to serve a model, in order. */
  readonly savedOrder: readonly string[];
  readonly models: {
    readonly off: readonly string[];
    readonly added: readonly string[];
    readonly first: Readonly<Record<string, string>>;
    /** The first accounts the user's own settings choose, which a folder can change and not clear. */
    readonly inheritedFirst: Readonly<Record<string, string>>;
  };
  /** Absent where they can't be changed now. `routeFirst` is given without the inherited ones it leaves alone. */
  readonly onModels?: (name: "modelsOff" | "modelsAdded" | "routeFirst", next: readonly string[] | Readonly<Record<string, string>>) => void;
}

const without = (models: readonly string[], id: string) => models.filter((each) => modelKey(each) !== modelKey(id));
const firstOf = (first: Readonly<Record<string, string>>, id: string) => Object.entries(first).find(([model]) => modelKey(model) === modelKey(id))?.[1];

/** What the screen calls `route` for `model`: your own key is its maker's. */
const accountFor = (route: string, model: string) => (route === "direct" ? `Your ${makerOf(model)} key` : (ROUTE_LABELS[route] ?? route));

export function ModelList({ models, onModels, teamModel, savedOrder: order, keysSet }: ModelsDraft & { keysSet: ReadonlySet<string> | undefined }) {
  const shipped = MODEL_LIST.map(({ id }) => id);
  const added = models.added.filter((model) => !includesModel(shipped, model));
  const all = [...shipped, ...added];
  const makers = [...new Set(all.map((id) => id.split("/")[0]!))];
  const setFirst = (id: string, route: string) => {
    const kept = Object.entries(models.first).filter(([model, first]) => modelKey(model) !== modelKey(id) && models.inheritedFirst[model] !== first);
    onModels?.("routeFirst", Object.fromEntries(route === "" ? kept : [...kept, [id, route]]));
  };
  const add = (id: string) => {
    if (!includesModel(all, id)) onModels?.("modelsAdded", [...models.added, id]);
    else if (includesModel(models.off, id)) onModels?.("modelsOff", without(models.off, id));
  };
  return (
    <div className="flex flex-col gap-5">
      {includesModel(all, teamModel) && !includesModel(models.off, teamModel) ? null : (
        <p role="alert" className="flex items-center gap-3 rounded-md border border-border p-3 text-sm text-foreground">
          <span className="min-w-0 flex-1">
            The team answers on <code className="font-mono text-xs break-all">{teamModel}</code>, which isn't {includesModel(all, teamModel) ? "turned on" : "on this list"}, so no teammate can answer.
          </span>
          <button type="button" className={cn(plain, "shrink-0 text-xs")} disabled={onModels === undefined} onClick={() => add(modelKey(teamModel))}>
            Allow it
          </button>
        </p>
      )}
      {makers.map((maker) => (
        <section key={maker} aria-label={makerOf(`${maker}/`)}>
          <h3 className="pb-1 text-xs font-medium text-text-2">{makerOf(`${maker}/`)}</h3>
          <ul className="flex flex-col divide-y divide-border">
            {all
              .filter((id) => id.startsWith(`${maker}/`))
              .map((id) => (
                <ModelEntry
                  key={id}
                  id={id}
                  on={!includesModel(models.off, id)}
                  first={firstOf(models.first, id)}
                  firstIsInherited={firstOf(models.inheritedFirst, id) !== undefined}
                  team={modelKey(id) === modelKey(teamModel)}
                  order={order}
                  keysSet={keysSet}
                  {...(onModels === undefined
                    ? {}
                    : {
                        onSwitch: (on: boolean) => onModels("modelsOff", on ? without(models.off, id) : [...models.off, id]),
                        onFirst: (route: string) => setFirst(id, route),
                      })}
                  {...(onModels === undefined || !added.includes(id) ? {} : { onRemove: () => onModels("modelsAdded", without(models.added, id)) })}
                />
              ))}
          </ul>
        </section>
      ))}
      <AddModel all={all} disabled={onModels === undefined} onAdd={add} />
    </div>
  );
}

/** One model: its name, whose key its calls start on, who to try first, and its switch. */
function ModelEntry({
  id,
  on,
  first,
  firstIsInherited,
  team,
  order,
  keysSet,
  onSwitch,
  onFirst,
  onRemove,
}: {
  id: string;
  on: boolean;
  first: string | undefined;
  firstIsInherited: boolean;
  /** The team answers on it. */
  team: boolean;
  order: readonly string[];
  keysSet: ReadonlySet<string> | undefined;
  onSwitch?: (on: boolean) => void;
  onFirst?: (route: string) => void;
  onRemove?: () => void;
}) {
  const name = modelName(id);
  const hasKey = (route: string) => keysSet?.has(keyOfRoute(route, id) ?? "") === true;
  const walked = first !== undefined && order.includes(first) ? [first, ...order.filter((route) => route !== first)] : order;
  const start = walked.find(hasKey);
  // A choice that can't be followed is kept, and says why.
  const skipped =
    first === undefined || keysSet === undefined
      ? undefined
      : !order.includes(first)
        ? `${ROUTE_LABELS[first] ?? first} ${first === "direct" ? "are" : "is"} out of the order above, so this model never asks there. The choice is kept.`
        : !hasKey(first)
          ? `${accountFor(first, id)} isn't set, so this model starts with the next one. The choice is kept.`
          : undefined;
  const choices = ROUTES.filter((route) => route === first || keyOfRoute(route, id) !== undefined);
  return (
    <li data-model={id} className="flex flex-col gap-1 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className={cn("min-w-40 flex-1", on ? undefined : "opacity-60")}>
          <p className="text-sm font-medium text-foreground">{name}</p>
          <p className="text-xs text-text-3">
            {!on ? "Off" : keysSet === undefined ? "Checking keys…" : start === undefined ? "No key reaches it" : accountFor(start, id)}
            {team ? " · the team's model" : MODEL_LIST.find((listed) => listed.id === id)?.evaluatorOnly ? " · checks work, and can't reply" : ""}
          </p>
        </div>
        {onRemove === undefined ? null : (
          <button type="button" className={cn(plain, "text-xs")} disabled={team} title={team ? "The team answers on it. Choose another team model first." : undefined} onClick={onRemove} aria-label={`Remove ${name}`}>
            Remove
          </button>
        )}
        <select aria-label={`Try first for ${name}`} value={first ?? ""} disabled={onFirst === undefined || !on} onChange={(e) => onFirst?.(e.target.value)} className={cn(field, "text-xs disabled:opacity-60")}>
          {firstIsInherited ? null : <option value="">In the order above</option>}
          {choices.map((route) => (
            <option key={route} value={route}>
              {accountFor(route, id)} first
            </option>
          ))}
        </select>
        {/* Off, the team couldn't answer at all. */}
        <input
          type="checkbox"
          role="switch"
          aria-label={name}
          checked={on}
          disabled={onSwitch === undefined || (team && on)}
          title={team && on ? "The team answers on it. Choose another team model first." : undefined}
          onChange={(e) => onSwitch?.(e.target.checked)}
          className="size-4 disabled:opacity-60"
        />
      </div>
      {skipped === undefined || !on ? null : <p className="text-xs text-text-2">{skipped}</p>}
    </li>
  );
}

/** Adds a model that isn't on the list, by its maker and name. */
function AddModel({ all, disabled, onAdd }: { all: readonly string[]; disabled: boolean; onAdd: (id: string) => void }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  const add = (event: FormEvent) => {
    event.preventDefault();
    const id = text.trim();
    if (!/^(?!intent\/)[\w-]+\/[^\s/]+$/.test(id)) return setProblem("Write it as maker/model, such as openai/gpt-6.1-sol.");
    if (includesModel(all, id)) return setProblem(`${modelName(id)} is already on the list.`);
    onAdd(id);
    setText("");
    setProblem(undefined);
  };
  return (
    <form aria-label="Add a model" onSubmit={add} className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <input aria-label="Model to add" placeholder="Add a model that isn't listed, as maker/model" value={text} disabled={disabled} onChange={(e) => setText(e.target.value)} className={cn(field, "min-w-0 flex-1 font-mono text-xs")} />
        <button type="submit" className={cn(plain, "text-xs")} disabled={disabled || text.trim() === ""}>
          Add
        </button>
      </div>
      {problem === undefined ? null : (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </form>
  );
}
