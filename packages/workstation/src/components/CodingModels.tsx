/**
 * Settings → Coding's models: for each coding agent, the model its tasks run on, and one each for
 * simple and for complex tasks, picked from the models that agent lists on this machine. A list that
 * can't be read says why, and what is saved stays.
 */
import { useView } from "@flow-state-dev/react";
import { harnessModelsViewRef, type HarnessModels } from "@flow-state-dev/harness-manager/browser";
import { useAppClient } from "../app";
import { CODING_HARNESSES, harnessName } from "../lib/harness-name";
import { modelLabel } from "../lib/harness";
import { cn } from "../lib/utils";
import { field } from "./TeammateForms";

/** Which tasks a model is for, in the order they are drawn. */
const TIERS = [["default", "Default"], ["simple", "Simple tasks"], ["complex", "Complex tasks"]] as const;
type Tier = (typeof TIERS)[number][0];
/** `codingModels` as the settings hold it. */
export type CodingModelChoices = Readonly<Record<string, Readonly<Partial<Record<Tier, string>>> | undefined>>;

const LIST = harnessModelsViewRef();

/** A saved `codingModels` as text, one `agent tier model` per line in one order, so two that say the same compare equal. */
export const codingModelsText = (saved: unknown): string => {
  const choices = (saved ?? {}) as CodingModelChoices;
  return CODING_HARNESSES.flatMap((harness) => TIERS.flatMap(([tier]) => (choices[harness]?.[tier] === undefined ? [] : [`${harness} ${tier} ${choices[harness][tier]}`]))).join("\n");
};
/** {@link codingModelsText} read back; `""` for no choice. */
export const codingModelsOf = (text: string): CodingModelChoices | "" => {
  const choices: Record<string, Partial<Record<Tier, string>>> = {};
  for (const line of text.split("\n").filter((each) => each !== "")) {
    const [harness, tier, ...model] = line.split(" ") as [string, Tier, ...string[]];
    (choices[harness] ??= {})[tier] = model.join(" ");
  }
  return Object.keys(choices).length === 0 ? "" : choices;
};

/** The models of each coding agent. `inherited` is the user settings' choices, which stand where the folder makes none. */
export function CodingModels({ value, inherited, disabled, onChange }: { value: string; inherited: unknown; disabled: boolean; onChange: (text: string) => void }) {
  const { client } = useAppClient();
  // Read once as the section opens, never on a timer: each read starts every agent to ask it.
  const list = useView(LIST, {}, { client, pollIntervalMs: null });
  const own = codingModelsOf(value) || {};
  const under = codingModelsOf(codingModelsText(inherited)) || {};
  const pick = (harness: string, tier: Tier, model: string) => onChange(codingModelsText({ ...own, [harness]: { ...own[harness], [tier]: model || undefined } }));
  return (
    <div className="flex flex-col divide-y divide-border text-sm">
      {CODING_HARNESSES.map((harness) => {
        const offered = list.value?.find((entry) => entry.harness === harness);
        const problem = offered?.problem ?? (list.value === undefined ? list.failure?.message : undefined);
        const name = harnessName(harness);
        return (
          <fieldset key={harness} data-coding-models={harness} className="flex min-w-0 flex-col gap-2 py-3 first:pt-0 last:pb-0">
            <legend className="float-left font-medium text-foreground">{name}</legend>
            {problem ? <p className="text-xs text-text-3">{name}'s models can't be listed: {problem}</p> : offered === undefined ? <p className="text-xs text-text-3">Loading its models…</p> : null}
            <div className="grid gap-3 sm:grid-cols-3">
              {TIERS.map(([tier, label]) => (
                <label key={tier} className="flex min-w-0 flex-col gap-1 text-xs text-text-2">
                  {label}
                  <ModelChoice label={`${name}: ${label}`} offered={offered} value={own[harness]?.[tier] ?? ""} unset={unsetText(tier, under[harness]?.[tier], offered)} disabled={disabled} onChange={(model) => pick(harness, tier, model)} />
                </label>
              ))}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

/** An id by the name its agent gives it, or read off the id where that leaves the version out (Claude Code's `Sonnet`): a choice is of that version. */
const nameOf = (id: string, offered: HarnessModels | undefined) => {
  const label = offered?.models.find((model) => model.id === id)?.label;
  return label === undefined || (!/\d/.test(label) && /\d/.test(id)) ? modelLabel(id) : label;
};

/** What an empty choice runs on. */
function unsetText(tier: Tier, inherited: string | undefined, offered: HarnessModels | undefined): string {
  if (inherited !== undefined) return `${nameOf(inherited, offered)} · from your user settings`;
  if (tier !== "default") return "Same as the default";
  return offered?.ownDefault ? `${nameOf(offered.ownDefault, offered)} · default` : "Its own default";
}

/** One model of `offered`. A saved one the agent doesn't list stays the current choice, and says so once the list is read. */
function ModelChoice({ label, offered, value, unset, disabled, onChange }: { label: string; offered: HarnessModels | undefined; value: string; unset: string; disabled: boolean; onChange: (model: string) => void }) {
  const models = offered?.models ?? [];
  const missing = value !== "" && !models.some((model) => model.id === value);
  return (
    <select aria-label={label} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} className={cn(field, "w-full text-sm text-foreground disabled:opacity-60")}>
      <option value="">{unset}</option>
      {missing ? <option value={value}>{models.length === 0 ? modelLabel(value) : `${modelLabel(value)} · no longer listed`}</option> : null}
      {models.map(({ id }) => (
        <option key={id} value={id}>
          {nameOf(id, offered)}
        </option>
      ))}
    </select>
  );
}
