/**
 * The Settings screen, over the app kit's admin flow: the folder's settings (`.flow-state/settings.json`
 * → `workstation`) and the folder's keys (`.flow-state/.env`, the kit's `keyFile`), changed in place. Each group saves
 * on its own *Save*, writing only what changed: a field emptied goes back to its default. Each key sits
 * under the one job it does: *Direct API* (model calls, its rows the order accounts are tried in),
 * *Harnesses* (the coding agents, each on its own key or sign-in) and *Other services*. A setting a
 * variable pins (`WORKSTATION_*` where Workstation was started) is shown but not offered, naming the
 * variable. A key is shown as set or not, where from, by its last four characters and with the tokens
 * you used of it, never its whole value; one set where Workstation was
 * started, or in a `--dotenv` file, wins over the folder's file, so the screen says so instead of
 * offering to change it. Every change applies on a restart (`AppScreen`'s banner). Behind
 * the kit's sign-in it also offers Sign out. Its Plugins section is the app kit's `PluginManager`, over
 * the same read: an approved plugin change ends in the screen's restart.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useView } from "@flow-state-dev/react";
import { APP_ADMIN_KEYS_PATH, PluginManager, SettingsStatus, signInMeta, useAppSettings, type KeysAnswer, type ListedKey, type SaveAnswer } from "@flow-state-dev/app/react";
import { errorText, modelKey } from "@flow-state-dev/core/helpers";
import { harnessReadinessViewRef } from "@flow-state-dev/harness-manager/browser";
import { tokenCount } from "@flow-state-dev/ui/components/spend.tsx";
import { workerUsageView } from "@flow-state-dev/workforce/browser";
import { ArrowDownIcon, ArrowUpIcon, GripVerticalIcon } from "lucide-react";
import { useAppClient } from "../app";
import type { AppConnection } from "../lib/files";
import { appContextView } from "../../flows/lab-context-ref.mts";
import { adminKeysView } from "../../server/admin-ref.ts";
import { canReply, enabledModels, modelName, namesModel, startingModels } from "../../server/model-list.ts";
import { DEFAULT_MODEL, MODEL_NAME, ROUTES, routeOfKey, WORK_MODELS, type WorkModelSetting } from "../../server/work-models.ts";
import { clearPluginsRequest, pluginsRequest } from "../lib/address";
import { HARNESS_STATUS_WORDS, harnessCredentialWords, harnessState } from "../lib/harness";
import { cn } from "../lib/utils";
import { ScreenFrame, ScreenSection, useRestart, useSaveSettings } from "./AppScreen";
import { BackupModels, EnabledModels, ModelSelect, ROUTE_LABELS } from "./ModelFields";
import { Field, field, plain, primary } from "./TeammateForms";

/** `settings.json` → `workstation` in this folder, as saved. */
type Saved = Record<string, unknown>;
/** What the screen shows a pinned setting as, from the server's context. */
type Context = NonNullable<ReturnType<typeof useView<typeof appContextView>>["value"]>;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const listText = (value: unknown) => (Array.isArray(value) ? value.join("\n") : "");

/** A list of models as text, one per line. `NO_MODELS` is a list saved empty, which a list left unset (`""`) is not: that one takes the user settings'. */
const NO_MODELS = "\n";
const modelsText = (value: unknown) => (Array.isArray(value) ? value.join("\n") || NO_MODELS : "");
const modelsOf = (input: string) => input.split("\n").filter((id) => id !== "");
/** `routeFirst` as text, one `model account` per line. */
const routesText = (value: unknown) => (isRecord(value) ? Object.entries(value).map((entry) => entry.join(" ")).join("\n") : "");
const routesOf = (input: string) => (input === "" ? "" : (Object.fromEntries(input.split("\n").map((line) => line.split(" "))) as Record<string, string>));
const writeModels = (input: string) => (input === "" ? "" : modelsOf(input));

/** The form's fields, as text; how each reads back into the settings. */
const FIELDS = {
  name: { label: "Team name", hint: "On the sign-in page.", read: (v: Saved) => text(v.name), write: (input: string) => input.trim() },
  model: { label: "Model", hint: "The model the team answers on.", read: (v: Saved) => text(v.model), write: (input: string) => input.trim() },
  // Read, never written here: the list the next three change.
  models: { label: "Models", hint: "", read: (v: Saved) => modelsText(v.models), write: writeModels },
  // All three drawn as one list (`EnabledModels`), under the first one's label.
  modelsOff: { label: "Enabled models", hint: "The only models that run. One that is off is offered nowhere, and refused if a plugin or a teammate saved with it asks for it. Each is asked of the accounts in the Direct API order, unless you choose who to try first.", read: (v: Saved) => modelsText(v.modelsOff), write: writeModels },
  modelsAdded: { label: "Added models", hint: "", read: (v: Saved) => modelsText(v.modelsAdded), write: writeModels },
  routeFirst: { label: "Try first", hint: "", read: (v: Saved) => routesText(v.routeFirst), write: routesOf },
  // Drawn as the Direct API section's rows (`RouteOrder`).
  routeOrder: { label: "Order", hint: "", read: (v: Saved) => listText(v.routeOrder), write: lines },
  backupModels: { label: "Backup models", hint: "They answer, in this order, when no account above can serve the model asked for.", read: (v: Saved) => modelsText(v.backupModels), write: writeModels },
  utilityModel: { label: "Small helper jobs", hint: "Titles, labels and short lookups (intent/utility).", read: (v: Saved) => text(v.utilityModel), write: (input: string) => input.trim() },
  planModel: { label: "Planning", hint: "Working out the steps of a job (intent/plan).", read: (v: Saved) => text(v.planModel), write: (input: string) => input.trim() },
  synthesizeModel: { label: "Combining sources", hint: "Turning several texts into one answer (intent/synthesize).", read: (v: Saved) => text(v.synthesizeModel), write: (input: string) => input.trim() },
  codeModel: { label: "Writing code", hint: "Code a plugin writes itself (intent/code). Coding tasks run on a coding agent instead.", read: (v: Saved) => text(v.codeModel), write: (input: string) => input.trim() },
  reasonModel: { label: "Hard questions", hint: "Work that needs careful reasoning (intent/reason).", read: (v: Saved) => text(v.reasonModel), write: (input: string) => input.trim() },
  setup: { label: "Setup command", hint: "Run first in each new coding worktree, such as pnpm install --frozen-lockfile.", read: (v: Saved) => text(v.setup), write: (input: string) => input.trim() },
  checks: { label: "Checks", hint: "One command per line. A coding task is done only when each passes.", read: (v: Saved) => listText(v.checks), write: lines },
  claudeUserSettings: { label: "Load my own Claude Code settings", hint: "Claude Code runs also load ~/.claude on this machine, as claude does in a terminal: your CLAUDE.md, skills, agents, plugins and MCP servers. Your hooks stay off.", read: (v: Saved) => (typeof v.claudeUserSettings === "boolean" ? String(v.claudeUserSettings) : ""), write: (input: string) => (input === "" ? "" : input === "true") },
  codexSandbox: { label: "Sandbox Codex", hint: "Codex runs can change only their own checkout, its git data and temp files. They can still read your files and use the network. Off, they can do whatever your account can, as Claude Code runs do.", read: (v: Saved) => (typeof v.codexSandbox === "boolean" ? String(v.codexSandbox) : ""), write: (input: string) => (input === "" ? "" : input === "true") },
  codingWorkIn: { label: "Where a coding task works", hint: "Used when the task doesn't say. In your current branch, one task works at a time, never over uncommitted changes, and its commits land on that branch.", read: (v: Saved) => text(v.codingWorkIn), write: (input: string) => input },
  codingLandOn: { label: "Where its work goes", hint: "For a task in its own worktree that doesn't say. A task can also work on an open pull request.", read: (v: Saved) => text(v.codingLandOn), write: (input: string) => input },
  devtool: { label: "Show the DevTool", hint: "A tab on the left for looking under the hood: every conversation's requests, traces and stored data. It can also run actions. Its Resources and Suspensions views open only on this computer, without a sign-in.", read: (v: Saved) => (typeof v.devtool === "boolean" ? String(v.devtool) : ""), write: (input: string) => (input === "" ? "" : input === "true") },
  runTimeoutMs: { label: "Run time limit (minutes)", hint: "Empty: a run stops after 20 quiet minutes or 4 hours.", read: (v: Saved) => (typeof v.runTimeoutMs === "number" ? String(Math.round(v.runTimeoutMs / 60_000)) : ""), write: (input: string) => (input.trim() === "" ? "" : Number(input) * 60_000) },
} as const;
type FieldName = keyof typeof FIELDS;
/** The settings that take one of a few values, each with its words; the first is Workstation's default. */
const CHOICES = {
  codingWorkIn: [["worktree", "Its own worktree"], ["current-branch", "Your current branch"]],
  codingLandOn: [["pull-request", "A new pull request"], ["local-branch", "A local branch"]],
} as const;
const isChoice = (name: FieldName): name is keyof typeof CHOICES => name in CHOICES;

function lines(text: string): string[] | "" {
  const list = text.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  return list.length === 0 ? "" : list;
}

interface Group {
  readonly title: string;
  readonly description: ReactNode;
  readonly fields: readonly FieldName[];
}
const TEAM: Group = { title: "Team", description: "What the team is called and what it answers on.", fields: ["name", "model", "modelsOff", "modelsAdded", "routeFirst"] };
const DIRECT_API = { title: "Direct API", fields: ["routeOrder", "backupModels"] } as const;
const GROUPS: readonly Group[] = [
  {
    title: "Models by type of work",
    description: "Plugins and helper calls can ask for a type of work instead of a model. A type whose model has no key uses the team's model.",
    fields: Object.keys(WORK_MODELS) as WorkModelSetting[],
  },
  { title: "Coding", description: "How a coding task runs in this folder's repository, and how it is checked.", fields: ["codingWorkIn", "codingLandOn", "setup", "checks", "claudeUserSettings", "codexSandbox", "runTimeoutMs"] },
  { title: "Developer", description: "For seeing how the team works inside. It applies on the next restart.", fields: ["devtool"] },
];

const isRecord = (value: unknown): value is Saved => typeof value === "object" && value !== null && !Array.isArray(value);

export function SettingsScreen() {
  const { client, pollIntervalMs } = useAppClient();
  // One read of the app kit's settings view: the groups, the keys and the status line all refresh it.
  const settings = useAppSettings();
  const restart = useRestart();
  // Read once, purely (StrictMode runs an initializer twice); the request leaves the address after the first commit.
  const [pluginsWanted] = useState(pluginsRequest);
  useEffect(() => {
    if (pluginsWanted !== undefined) clearPluginsRequest();
  }, [pluginsWanted]);
  // `plugins=open` brings the section into view once, when it first draws; later renders and the
  // view's polls leave the user's scrolling alone.
  const scrolledToPlugins = useRef(false);
  const pluginsSection = useCallback(
    (section: HTMLElement | null) => {
      if (section === null || pluginsWanted !== "open" || scrolledToPlugins.current) return;
      scrolledToPlugins.current = true;
      section.scrollIntoView({ block: "start" });
    },
    [pluginsWanted],
  );
  const context = useView(appContextView, {}, { client, pollIntervalMs }).value;
  const app = settings.app;
  const group = (each: Group) => ({ group: each, saved: isRecord(app?.folder) ? app.folder : {}, inherited: isRecord(app?.user) ? app.user : {}, context: context!, onSaved: settings.refresh });
  const status = <SettingsStatus changed={settings.changed} lastFailure={settings.lastFailure} onCleared={settings.refresh} onRestart={restart} />;
  return (
    <ScreenFrame title="Settings" status={status} description={settings.folderSettingsFile === undefined ? undefined : <span>Saved in <code className="font-mono text-xs">{settings.folderSettingsFile}</code></span>}>
      {app === undefined || context === undefined ? (
        <p className="text-sm text-text-3">{settings.failure !== undefined ? `The settings didn't load: ${settings.failure}` : "Loading…"}</p>
      ) : (
        <>
          <Accounts coding={context.coding.on} onSaved={settings.refresh}>
            {(accounts) => (
              <>
                <SettingsGroup {...group(TEAM)} keysSet={accounts.keysSet} />
                <SettingsGroup {...group({ ...DIRECT_API, description: accounts.description })}>
                  {(order) => <RouteOrder {...order} keyEntries={accounts.keyEntries} />}
                </SettingsGroup>
              </>
            )}
          </Accounts>
          {GROUPS.map((each) => (
            <SettingsGroup key={each.title} {...group(each)} />
          ))}
          <ScreenSection ref={pluginsSection} title="Plugins" description="What extends this team, from this folder and your own. A change applies on the restart you approve.">
            <PluginManager settings={settings} onRestart={restart} openPreview={pluginsWanted === "preview"} appName="Workstation" />
          </ScreenSection>
          {behindSignIn() ? <SignOut /> : null}
        </>
      )}
    </ScreenFrame>
  );
}

/** The order a {@link SettingsGroup} holds, for the rows that draw it. */
interface OrderDraft {
  readonly order: readonly string[];
  /** Absent where the order can't be changed here. */
  readonly onOrder?: (next: readonly string[]) => void;
}

/** One group of settings, saved together. `children` draws the group's `routeOrder` over its form, since each key's row is a form of its own. */
function SettingsGroup({ group, saved: folder, inherited, context, onSaved, keysSet, children }: { group: Group; /** The names of the keys that are set, once read: the Team group's models say which they lack. */ keysSet?: ReadonlySet<string>; saved: Saved; inherited: Saved; context: Context; onSaved: () => void; children?: (order: OrderDraft) => ReactNode }) {
  const saveSettings = useSaveSettings();
  const saved = useMemo(() => Object.fromEntries(group.fields.map((name) => [name, FIELDS[name].read(folder)])) as Record<FieldName, string>, [group, folder]);
  const [draft, setDraft] = useState(saved);
  // A save of this group, here or anywhere, lands as the new starting point; a change elsewhere (a key, another group) leaves an edit here alone.
  // Compared while rendering, not in an effect: an effect also runs on mount, after the fields are on
  // the page, and would write the mounted values over anything typed before it ran.
  const savedText = JSON.stringify(saved);
  const [draftFrom, setDraftFrom] = useState(savedText);
  if (draftFrom !== savedText) {
    setDraftFrom(savedText);
    setDraft(saved);
  }
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState<SaveAnswer>();
  const pinned = new Map((context.pinned ?? []).map((p) => [p.setting, p]));
  const changed = group.fields.filter((name) => draft[name] !== saved[name]);

  /** A setting as it stands: what a variable pins, else this form's edit or the folder's, else the user settings'. */
  const standing = (name: "model" | "models" | "modelsOff" | "modelsAdded" | "backupModels") => {
    const spec = FIELDS[name];
    const pin = pinned.get(name);
    return pin !== undefined ? spec.read({ [name]: pin.value }) : (draft[name] ?? spec.read(folder)) || spec.read(inherited);
  };
  const teamModel = standing("model") || DEFAULT_MODEL;
  const off = modelsOf(standing("modelsOff"));
  const added = modelsOf(standing("modelsAdded"));
  const models = standing("models");
  const starting = startingModels(models === "" ? undefined : modelsOf(models));
  const inheritedFirst = isRecord(inherited.routeFirst) ? (inherited.routeFirst as Record<string, string>) : {};
  // The user settings' choices stay under the folder's, as the server merges them.
  const first = { ...inheritedFirst, ...(routesOf(draft.routeFirst ?? "") || {}) };
  const enabled = enabledModels({ model: teamModel, models: starting, off, added }).filter(canReply);
  /** A list of models as the draft holds it: emptied, it is saved empty only where the user settings' would come back. */
  const listDraft = (name: "modelsOff" | "modelsAdded" | "backupModels", ids: readonly string[]) => ids.join("\n") || (modelsOf(FIELDS[name].read(inherited)).length > 0 ? NO_MODELS : "");

  /** A team's model on neither list is enabled only by being it, so picking another keeps the one it replaces in the list. */
  const pickTeamModel = (model: string) => {
    const listed = namesModel([...starting, ...added], teamModel);
    setDraft((before) => ({ ...before, model, ...(listed ? {} : { modelsAdded: listDraft("modelsAdded", [...added, modelKey(teamModel)]) }) }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(undefined);
    setDone(undefined);
    // The whole key is saved: this group's changes over what the folder holds now.
    const next: Saved = { ...folder };
    for (const name of changed) {
      const value = FIELDS[name].write(draft[name]);
      if (value === "") delete next[name];
      else next[name] = value;
    }
    try {
      setDone(await saveSettings({ scope: "folder", value: next }));
      onSaved();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  // The order a folder that saved none runs on: the user settings', else Workstation's own.
  const unsavedOrder = Array.isArray(inherited.routeOrder) ? (inherited.routeOrder as string[]) : [...ROUTES];
  const savedOrder = Array.isArray(folder.routeOrder) ? (folder.routeOrder as string[]) : unsavedOrder;
  const order: OrderDraft = {
    order: draft.routeOrder ? draft.routeOrder.split("\n") : unsavedOrder,
    ...(busy ? {} : { onOrder: (next) => setDraft((before) => ({ ...before, routeOrder: saved.routeOrder === "" && next.join() === unsavedOrder.join() ? "" : next.join("\n") })) }),
  };
  return (
    <ScreenSection title={group.title} description={group.description}>
      {children?.(order)}
      <form aria-label={group.title} onSubmit={(e) => void submit(e)} className="flex flex-col gap-4 text-sm">
        {group.fields.filter((name) => name !== "routeOrder" && name !== "modelsAdded" && name !== "routeFirst").map((name) => {
          const spec = FIELDS[name];
          const pin = pinned.get(name);
          const variable = pin?.variable;
          const hint = variable === undefined ? spec.hint : `Set by ${variable} where Workstation was started; change it there.`;
          const shown = pin === undefined ? draft[name] : spec.read({ [name]: pin.value });
          const set = (text: string) => setDraft((before) => ({ ...before, [name]: text }));
          const common = { "aria-label": spec.label, disabled: variable !== undefined || busy, className: cn(field, "w-full disabled:opacity-60") };
          const models = { label: spec.label, disabled: common.disabled, routes: context.models };
          if (name === "modelsOff" || name === "backupModels") {
            return (
              // Not a label: a click on its words would press the first control in the list.
              <div key={name} role="group" aria-label={spec.label} className="flex flex-col gap-1">
                <span className="text-xs font-medium text-text-2">{spec.label}</span>
                {name === "modelsOff" ? (
                  <EnabledModels {...models} teamModel={teamModel} starting={starting} off={off} added={added} first={first} inheritedFirst={inheritedFirst} order={savedOrder} keysSet={keysSet} onChange={(next) => setDraft((before) => ({ ...before, ...(next.off && { modelsOff: listDraft("modelsOff", next.off) }), ...(next.added && { modelsAdded: listDraft("modelsAdded", next.added) }), ...(next.first && { routeFirst: routesText(next.first) }) }))} />
                ) : (
                  <BackupModels {...models} enabled={enabled.filter((id) => MODEL_NAME.test(id))} ids={modelsOf(standing(name))} onChange={(ids) => set(listDraft(name, ids))} />
                )}
                <span className="text-xs text-text-3">{hint}</span>
              </div>
            );
          }
          const isModel = name === "model" || name in WORK_MODELS;
          const own = isModel ? text(inherited[name]) : "";
          const unset = own !== "" ? `${modelName(own)} · from your user settings` : name === "model" ? `${modelName(DEFAULT_MODEL)} · the default` : name === "utilityModel" ? "Automatic: a small model from the first account with a key" : `The team's model · ${modelName(teamModel)}`;
          return (
            <Field key={name} label={spec.label} hint={hint}>
              {isModel ? (
                <ModelSelect {...models} enabled={enabled} value={shown} unset={unset} onChange={name === "model" ? pickTeamModel : set} />
              ) : isChoice(name) ? (
                // Unset in the folder, it shows what applies: the user settings' value, else the default.
                <select {...common} value={shown || text(inherited[name]) || CHOICES[name][0][0]} onChange={(e) => set(e.target.value)}>
                  {CHOICES[name].map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              ) : name === "claudeUserSettings" || name === "codexSandbox" || name === "devtool" ? (
                // Unset in the folder, the box shows the user settings' value; a change saves the folder's own true or false, so unchecking overrides a user-level opt-in.
                <input {...common} type="checkbox" checked={shown === "" ? inherited[name] === true : shown === "true"} onChange={(e) => set(String(e.target.checked))} className="size-4 disabled:opacity-60" />
              ) : name === "checks" ? (
                <textarea {...common} rows={3} value={shown} onChange={(e) => set(e.target.value)} className={cn(common.className, "font-mono text-xs")} />
              ) : (
                <input
                  {...common}
                  value={shown}
                  inputMode={name === "runTimeoutMs" ? "numeric" : undefined}
                  placeholder={name === "name" ? "Workstation" : undefined}
                  onChange={(e) => set(e.target.value)}
                  className={cn(common.className, name === "setup" && "font-mono text-xs")}
                />
              )}
            </Field>
          );
        })}
        <div className="flex items-center justify-end gap-3">
          {problem === undefined ? null : (
            <p role="alert" className="mr-auto text-sm whitespace-pre-wrap text-destructive">
              {problem}
            </p>
          )}
          {done !== undefined && changed.length === 0 && problem === undefined ? (
            <span role="status" className="mr-auto text-xs text-text-3">
              {done.needsInit ? "Saved. The setup, checks, where a coding task works and lands, Claude Code settings, turning Codex's sandbox off, and user apply once you confirm them with flow-state init." : "Saved."}
            </span>
          ) : null}
          <button type="button" className={plain} disabled={busy || changed.length === 0} onClick={() => setDraft(saved)}>
            Reset
          </button>
          <button type="submit" className={primary} disabled={busy || changed.length === 0}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </ScreenSection>
  );
}

/** What the screen calls each key; one it doesn't name goes by its variable. */
const KEY_LABELS: Readonly<Record<string, string>> = {
  OPENAI_API_KEY: "OpenAI",
  ANTHROPIC_API_KEY: "Anthropic",
  GOOGLE_GENERATIVE_AI_API_KEY: "Google",
  AI_GATEWAY_API_KEY: "Vercel AI Gateway",
  OPENROUTER_API_KEY: "OpenRouter",
  CLAUDE_CODE_API_KEY: "Claude Code",
  CODEX_API_KEY: "Codex",
  CURSOR_API_KEY: "Cursor",
  GITHUB_TOKEN: "GitHub",
};
const labelOf = (name: string) => KEY_LABELS[name] ?? name;

/** The harness kit's readiness view: which coding agents can run, and what each signs in with. */
const READINESS_VIEW = harnessReadinessViewRef("harnesses");

/** Each coding agent's own key, by the agent it belongs to. */
const HARNESS_OF_KEY: Readonly<Record<string, string>> = { CLAUDE_CODE_API_KEY: "claude-code", CODEX_API_KEY: "codex", CURSOR_API_KEY: "cursor" };

/** Who a model call made with each key is asked of, as a usage record names them. */
const PROVIDER_OF_KEY: Readonly<Record<string, string>> = { OPENAI_API_KEY: "openai", ANTHROPIC_API_KEY: "anthropic", GOOGLE_GENERATIVE_AI_API_KEY: "google", AI_GATEWAY_API_KEY: "vercel", OPENROUTER_API_KEY: "openrouter" };

/** How far back the tokens beside each key go, in UTC days ending today. */
const USAGE_DAYS = 30;

/** What each account was used for, as the usage view answers it. */
type AccountUsage = NonNullable<ReturnType<typeof useView<typeof workerUsageView>>["value"]>["accounts"][number];

const tokensOf = (used: readonly AccountUsage[]) => used.reduce((sum, { tokens }) => sum + tokens.input + tokens.output, 0);
/** `used` in words. Runs that reported no tokens are said, so an unknown count never reads as none. */
const usedText = (used: readonly AccountUsage[]) => {
  const tokens = tokensOf(used);
  const unreported = used.some((each) => each.unreported > 0);
  return tokens === 0 && unreported ? "tokens not reported" : `${tokenCount(tokens)} tokens${unreported ? ", some runs not reported" : ""}`;
};

/**
 * What one key's row says was used: `now`, by the key set today (or a coding agent's sign-in when none
 * is), and `earlier`, one line per other key or sign-in that was used in the period.
 */
function usageOf(entry: ListedKey, accounts: readonly AccountUsage[]): { now: string; earlier: string[] } {
  const harness = HARNESS_OF_KEY[entry.name];
  const provider = PROVIDER_OF_KEY[entry.name];
  const mine = accounts.filter((each) => (harness === undefined ? each.harness === null && provider !== undefined && each.provider === provider : each.harness === harness));
  /** A coding agent's runs with no key named: on its sign-in, unless it said they were billed to a key. */
  const signedIn = (each: AccountUsage) => harness !== undefined && each.key === null && each.billing !== "api-key";
  const current = (each: AccountUsage) => each.key === entry.ending && (entry.from === null ? signedIn(each) : !signedIn(each));
  const now = mine.filter(current);
  const named = entry.ending === null ? "" : `…${entry.ending}`;
  const paidBy = (each: AccountUsage) => (each.key !== null ? `…${each.key}, another key` : signedIn(each) ? "Its sign-in" : "Key not known");
  const others = mine.filter((each) => !current(each));
  const earlier = [...new Set(others.map(paidBy))].map((by) => `${by} · ${usedText(others.filter((each) => paidBy(each) === by))}`);
  const counted = now.length > 0 ? usedText(now) : entry.from !== null ? "0 tokens" : "";
  return { now: [named, counted].filter(Boolean).join(" · "), earlier };
}

/** Draws the key rows of one account in the order, or says why it has none. */
type KeyEntries = (route: string) => ReactNode;

/**
 * The install's keys, each under the one job it does: `children` draws the Team section, whose
 * models say which key they lack, and the Direct API section, which holds the keys model calls use; then the coding agents, each on its own sign-in or key; then the rest.
 */
function Accounts({ coding, onSaved, children }: { coding: boolean; onSaved: () => void; children: (accounts: { description: ReactNode; keyEntries: KeyEntries; /** The names of the keys that are set, once read. */ keysSet: ReadonlySet<string> | undefined }) => ReactNode }) {
  const { client, pollIntervalMs } = useAppClient();
  const read = useView(adminKeysView, {} as never, { client, pollIntervalMs });
  // Coding off serves no such view.
  const agents = useView(READINESS_VIEW, {}, { client, pollIntervalMs, enabled: coding }).value;
  const answer = read.value as KeysAnswer | undefined;
  const file = answer?.keyFile;
  // Undefined until read, so a key shows no count rather than none used.
  const used = useView(workerUsageView, { days: USAGE_DAYS }, { client, pollIntervalMs }).value?.accounts;
  const unknown = used?.filter((each) => each.harness === null && each.provider === null && tokensOf([each]) > 0) ?? [];
  const changed = () => {
    read.refresh();
    onSaved();
  };
  const entries = (wanted: (name: string) => boolean, more?: (entry: ListedKey) => { signIn?: string; note?: string }) =>
    answer === undefined ? (
      <p className="text-sm text-text-3">{read.stale ? `The keys didn't load: ${read.failure?.message ?? "no answer"}` : "Loading…"}</p>
    ) : (
      <ul className="flex flex-col divide-y divide-border">
        {answer.keys.filter((key) => wanted(key.name)).map((key) => (
          <KeyRow key={key.name} entry={key} {...more?.(key)} {...(used === undefined || routeOfKey(key.name) === undefined && !(key.name in HARNESS_OF_KEY) ? {} : { usage: usageOf(key, used) })} onSaved={changed} />
        ))}
      </ul>
    );
  /** What an agent with no key of its own here runs on, and what to do when it can't run. */
  const signInOf = ({ name, from }: ListedKey): { signIn?: string; note?: string } => {
    if (from !== null) return {};
    if (!coding) return { signIn: "Coding is off" };
    const agent = agents?.find((entry) => entry.harness === HARNESS_OF_KEY[name]);
    if (agent === undefined) return { signIn: agents === undefined ? "Checking…" : undefined };
    if (agent.ready) return { signIn: harnessCredentialWords(agent) ?? HARNESS_STATUS_WORDS.ready };
    return harnessState(agent) === "unknown" ? { signIn: HARNESS_STATUS_WORDS.unknown } : { signIn: "Not set up", note: [agent.reason, agent.remedy].filter(Boolean).join(". ") };
  };
  return (
    <>
      {children({
        description: (
          <>
            The keys your teammates' replies and other model calls use. Accounts are tried from the top: when one is out of budget, the next is asked for the same model. Keys are saved in this folder's key file{file ? <>, <code className="font-mono text-xs">{file}</code>,</> : null} which every app opened on this folder shares. Workstation shows only the last four characters of a saved key. Beside each is what you used of it in the last {USAGE_DAYS} days.{unknown.length === 0 ? null : ` Another ${usedText(unknown)} can't be placed on a key: they were used before Workstation kept count by key, or in a run that was cut off.`}
          </>
        ),
        keyEntries: (route) => entries((name) => routeOfKey(name) === route),
        keysSet: answer === undefined ? undefined : new Set(answer.keys.filter((key) => key.from !== null).map((key) => key.name)),
      })}
      <ScreenSection title="Harnesses" description={`The coding agents. Each runs on its own key when one is set here, else on its own sign-in on this machine. None ever uses a key from Direct API. Beside each is what you used of it in the last ${USAGE_DAYS} days.`}>
        {entries((name) => name in HARNESS_OF_KEY, signInOf)}
      </ScreenSection>
      <ScreenSection title="Other services" description="Keys that no model call uses.">
        {entries((name) => routeOfKey(name) === undefined && !(name in HARNESS_OF_KEY))}
      </ScreenSection>
    </>
  );
}

/**
 * The accounts model calls go to, in the order they are tried, each with its keys. Drag one by its
 * heading, or use its arrows. One taken out is never asked; the last one in the order stays.
 */
function RouteOrder({ order, onOrder, keyEntries }: OrderDraft & { keyEntries: KeyEntries }) {
  const [dragged, setDragged] = useState<string>();
  const move = (route: string, to: number) => {
    const next = order.filter((each) => each !== route);
    next.splice(to, 0, route);
    onOrder?.(next);
  };
  const out = ROUTES.filter((route) => !order.includes(route));
  const labelOfRoute = (route: string) => ROUTE_LABELS[route] ?? route;
  const small = cn(plain, "text-xs disabled:opacity-40");
  return (
    <div className="flex flex-col gap-3">
      <ol aria-label="Order" className="flex flex-col gap-3">
        {order.map((route, at) => (
          <li
            key={route}
            data-route={route}
            className={cn("rounded-md border border-border p-3", dragged === route && "opacity-50")}
            onDragOver={(e) => {
              if (dragged !== undefined) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragged !== undefined && dragged !== route) move(dragged, at);
              setDragged(undefined);
            }}
          >
            {/* Only the heading drags: a draggable ancestor would take text selection from the key fields. */}
            <div draggable={onOrder !== undefined} onDragStart={(e) => (e.dataTransfer?.setData("text/plain", route), setDragged(route))} onDragEnd={() => setDragged(undefined)} className={cn("flex items-center gap-2", onOrder !== undefined && "cursor-grab")}>
              <GripVerticalIcon aria-hidden className="size-4 text-text-3" />
              <span className="font-mono text-xs text-text-3">{at + 1}</span>
              <h3 className="min-w-0 flex-1 text-sm font-medium text-foreground">{labelOfRoute(route)}</h3>
              <button type="button" className={small} disabled={onOrder === undefined || at === 0} onClick={() => move(route, at - 1)} aria-label={`Move ${labelOfRoute(route)} up`}>
                <ArrowUpIcon aria-hidden className="size-3.5" />
              </button>
              <button type="button" className={small} disabled={onOrder === undefined || at === order.length - 1} onClick={() => move(route, at + 1)} aria-label={`Move ${labelOfRoute(route)} down`}>
                <ArrowDownIcon aria-hidden className="size-3.5" />
              </button>
              <button type="button" className={small} disabled={onOrder === undefined || order.length === 1} onClick={() => onOrder?.(order.filter((each) => each !== route))} aria-label={`Never ask ${labelOfRoute(route)}`}>
                Never ask
              </button>
            </div>
            <div className="mt-3 pl-6">{keyEntries(route)}</div>
          </li>
        ))}
      </ol>
      {out.map((route) => (
        <div key={route} data-route-out={route} className="rounded-md border border-dashed border-border p-3">
          <div className="flex items-center gap-2">
            <h3 className="min-w-0 flex-1 text-sm font-medium text-text-2">{labelOfRoute(route)}</h3>
            <span className="text-xs text-text-3">Never asked</span>
            <button type="button" className={small} disabled={onOrder === undefined} onClick={() => onOrder?.([...order, route])} aria-label={`Ask ${labelOfRoute(route)} again`}>
              Ask again
            </button>
          </div>
          <div className="mt-3 pl-6">{keyEntries(route)}</div>
        </div>
      ))}
    </div>
  );
}

/**
 * Set key `name` in the folder's key file, or remove it with `null`, through the app kit's keys
 * route: a key's value is never an action's input, which the server keeps. Rejects with the server's reason.
 */
async function writeKey({ basePath = "", fetcher = (input, init) => fetch(input, init) }: AppConnection, name: string, value: string | null): Promise<void> {
  const response = await fetcher(`${basePath.replace(/\/+$/, "")}${APP_ADMIN_KEYS_PATH}`, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ keys: { [name]: value } }),
  });
  if (response.ok) return;
  const body = (await response.json().catch(() => undefined)) as { message?: unknown } | undefined;
  throw new Error(typeof body?.message === "string" ? body.message : `The key wasn't saved (${response.status}).`);
}

/** How each source of a key reads on the screen, and whether the screen can change it there. */
const KEY_STATUS: Readonly<Record<NonNullable<ListedKey["from"]> | "none", { text: string; editable: boolean }>> = {
  environment: { text: "Set where Workstation was started", editable: false },
  dotenv: { text: "Set in a --dotenv file", editable: false },
  folder: { text: "Set", editable: true },
  none: { text: "Not set", editable: true },
};

/** One key: whether it is set, what it was used for, and its Add, Replace and Remove. `signIn` says what is used while no key is set; `note`, what to do about it. */
function KeyRow({ entry, signIn, note, usage, onSaved }: { entry: ListedKey; signIn?: string; note?: string; usage?: ReturnType<typeof usageOf>; onSaved: () => void }) {
  const { connection } = useAppClient();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const label = labelOf(entry.name);
  const status = KEY_STATUS[entry.from ?? "none"];
  const save = async (next: string | null) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await writeKey(connection, entry.name, next);
      setEditing(false);
      setText("");
      onSaved();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">{label}</p>
          <p className="font-mono text-xs text-text-3">{entry.name}</p>
          {usage === undefined || usage.now === "" ? null : (
            <span data-key-usage="now" className="block text-xs text-text-2">
              {usage.now}
            </span>
          )}
          {usage?.earlier.map((line) => (
            <span key={line} data-key-usage="other" className="block text-xs text-text-3">
              {line}
            </span>
          ))}
        </div>
        <span data-key-status={entry.from ?? "none"} className={cn("rounded-full px-2 py-0.5 text-xs", entry.from === null ? "bg-accent text-text-2" : "bg-success-soft text-success-text")}>
          {(entry.from === null ? signIn : undefined) ?? status.text}
        </span>
        {!status.editable || editing ? null : (
          <>
            <button type="button" className={cn(plain, "text-xs")} onClick={() => setEditing(true)} aria-label={`${entry.from === "folder" ? "Replace" : "Add"} ${label} key`}>
              {entry.from === "folder" ? "Replace" : "Add"}
            </button>
            {entry.from === "folder" ? (
              <button type="button" className={cn(plain, "text-xs")} disabled={busy} onClick={() => void save(null)} aria-label={`Remove ${label} key`}>
                Remove
              </button>
            ) : null}
          </>
        )}
      </div>
      {editing ? (
        <form
          aria-label={`${label} key`}
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save(text.trim());
          }}
        >
          <input type="password" autoComplete="off" autoFocus aria-label={entry.name} placeholder={entry.name} value={text} onChange={(e) => setText(e.target.value)} className={cn(field, "min-w-0 flex-1 font-mono text-xs")} />
          <button type="button" className={cn(plain, "text-xs")} onClick={() => setEditing(false)}>
            Cancel
          </button>
          <button type="submit" className={cn(primary, "text-xs")} disabled={busy || text.trim() === ""}>
            Save
          </button>
        </form>
      ) : null}
      {note ? <p className="text-xs text-text-2">{note}</p> : null}
      {problem === undefined ? null : (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </li>
  );
}

/** Whether the page was served behind the kit's sign-in, whose host writes a meta tag saying so. */
const behindSignIn = () => document.querySelector(`meta[name="${signInMeta("workstation")}"]`) !== null;

/** Sign out of this server: the sign-in's own route, which clears its cookie and shows the sign-in page. */
function SignOut() {
  return (
    <ScreenSection title="Sign-in" description="This server keeps only a hash of its password, WORKSTATION_PASSWORD_HASH, set where flow-state serve was started (never in a key file). Make one with flow-state hash-password. Sessions end when flow-state serve stops or the password changes; a restart from this screen keeps them.">
      <form method="post" action="sign-out" className="flex justify-end">
        <button type="submit" className={plain}>
          Sign out
        </button>
      </form>
    </ScreenSection>
  );
}
