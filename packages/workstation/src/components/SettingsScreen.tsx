/**
 * The Settings screen, over the app kit's admin flow: the folder's settings (`.flow-state/settings.json`
 * → `workstation`) and the folder's keys (`.flow-state/.env`, the kit's `keyFile`), changed in place.
 * One section is shown at a time, picked from the list on its left: Team, Models, Accounts, Coding,
 * Conversations, Sidebar, Developer. Every setting changed, in any section, is one draft: each changed row says Changed, and
 * one bar at the foot counts them and saves them together (*Save changes*), writing only what changed:
 * a field emptied goes back to its default. Coding names the keys each coding run is handed, and shows
 * the ones this server started with as set or not, never a value. Keys sit under Accounts by the one job each does: *Direct
 * API* (model calls, its rows the order accounts are tried in), *Harnesses* (the coding agents, each on
 * its own key or sign-in), *Web search* (a key for each search provider Researcher can use) and *Other
 * services*. Each key saves on its own, as does how conversations and the sidebar look. A
 * setting a variable pins (`WORKSTATION_*` where Workstation was started) is shown but not offered,
 * naming the variable. A key is shown as set or not, where from, by its last four characters and with
 * the tokens you used of it, never its whole value; one set where Workstation was started, or in a
 * `--dotenv` file, wins over the folder's file, so the screen says so instead of offering to change
 * it. Every change applies on a restart (`AppScreen`'s banner). Behind the kit's sign-in it also offers
 * Sign out. Plugins have a screen of their own: the list's *Manage elsewhere* opens it.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useView } from "@flow-state-dev/react";
import { SettingsStatus, signInMeta, useAppSettings, type KeysAnswer, type ListedKey, type SaveAnswer } from "@flow-state-dev/app/react";
import { errorText, modelKey } from "@flow-state-dev/core/helpers";
import { harnessReadinessViewRef } from "@flow-state-dev/harness-manager/browser";
import { tokenCount } from "@flow-state-dev/ui/components/spend.tsx";
import { workerUsageView } from "@flow-state-dev/workforce/browser";
import { ArrowDownIcon, ArrowUpIcon, ChevronRightIcon, CodeXmlIcon, CpuIcon, GripVerticalIcon, KeyRoundIcon, MessagesSquareIcon, PanelRightIcon, PuzzleIcon, TerminalIcon, UsersIcon, type LucideIcon } from "lucide-react";
import { useAppClient } from "../app";
import { appContextView } from "../../flows/lab-context-ref.mts";
import { adminKeysView } from "../../server/admin-ref.ts";
import { canReply, enabledModels, modelName, namesModel, startingModels } from "../../server/model-list.ts";
import { DEFAULT_MODEL, MODEL_NAME, ROUTES, routeOfKey, WORK_MODELS, type WorkModelSetting } from "../../server/work-models.ts";
import { settingsSection, writeSettingsSection } from "../lib/address";
import { moved } from "../lib/moved";
import { SEARCH_KEYS } from "../lib/search-keys";
import { HARNESS_STATUS_WORDS, harnessCredentialWords, harnessState } from "../lib/harness";
import { LINE_STYLES, setConversationLook, SIZES, useConversationLook, type ConversationLook } from "../lib/conversation-look";
import { setSidebarLook, TASK_CARDS, useSidebarLook, type SidebarLook } from "../lib/sidebar-look";
import { cn } from "../lib/utils";
import { ConversationSample } from "./ConversationSample";
import { KeyRow } from "./KeyRow";
import { ScreenFrame, ScreenSection, useRestart, useSaveSettings } from "./AppScreen";
import { CodingModels, codingModelsOf, codingModelsText } from "./CodingModels";
import { BackupModels, EnabledModels, ModelSelect, ROUTE_LABELS } from "./ModelFields";
import { field, plain, primary } from "./TeammateForms";
import { Toggle } from "./Toggle";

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
  model: { label: "Team model", hint: "The model the team answers on.", read: (v: Saved) => text(v.model), write: (input: string) => input.trim() },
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
  pass: { label: "Keys for coding runs", hint: "Names of variables set where Workstation runs, one per line, such as LINEAR_API_KEY. Each coding run is handed them, beyond its coding agent's own. None unless you name them.", read: (v: Saved) => listText(v.pass), write: lines },
  claudeUserSettings: { label: "Load my own Claude Code settings", hint: "Claude Code runs also load ~/.claude on this machine, as claude does in a terminal: your CLAUDE.md, skills, agents, plugins and MCP servers. Your hooks stay off.", read: (v: Saved) => (typeof v.claudeUserSettings === "boolean" ? String(v.claudeUserSettings) : ""), write: (input: string) => (input === "" ? "" : input === "true") },
  codexSandbox: { label: "Sandbox Codex", hint: "Codex runs can change only their own checkout, its git data and temp files. They can still read your files and use the network. Off, they can do whatever your account can, as Claude Code runs do.", read: (v: Saved) => (typeof v.codexSandbox === "boolean" ? String(v.codexSandbox) : ""), write: (input: string) => (input === "" ? "" : input === "true") },
  codingWorkIn: { label: "Where a coding task works", hint: "Used when the task doesn't say. In your current branch, one task works at a time, never over uncommitted changes, and its commits land on that branch.", read: (v: Saved) => text(v.codingWorkIn), write: (input: string) => input },
  codingLandOn: { label: "When a task finishes", hint: "Used when the task doesn't say. A pull request opens before you review the work. Kept on your computer, the commits stay on the task's own branch and aren't pushed.", read: (v: Saved) => text(v.codingLandOn), write: (input: string) => input },
  // Drawn as a card of its own (`CodingModels`).
  codingModels: { label: "Coding models", hint: "", read: (v: Saved) => codingModelsText(v.codingModels), write: codingModelsOf },
  devtool: { label: "Show the DevTool", hint: "A tab on the left for looking under the hood: every conversation's requests, traces and stored data. It can also run actions. Its Resources and Suspensions views open only on this computer, without a sign-in.", read: (v: Saved) => (typeof v.devtool === "boolean" ? String(v.devtool) : ""), write: (input: string) => (input === "" ? "" : input === "true") },
  runTimeoutMs: { label: "Run time limit (minutes)", hint: "Empty: a run stops after 20 quiet minutes or 4 hours.", read: (v: Saved) => (typeof v.runTimeoutMs === "number" ? String(Math.round(v.runTimeoutMs / 60_000)) : ""), write: (input: string) => (input.trim() === "" ? "" : Number(input) * 60_000) },
} as const;
type FieldName = keyof typeof FIELDS;
const FIELD_NAMES = Object.keys(FIELDS) as FieldName[];
/** Every field as text: the draft the screen holds, and what is saved. */
type Draft = Record<FieldName, string>;
/** The settings that take one of a few values, each with its words; the first is Workstation's default. */
const CHOICES = {
  codingWorkIn: [["worktree", "Its own worktree"], ["current-branch", "Your current branch"]],
  codingLandOn: [["pull-request", "Open a pull request"], ["local-branch", "Keep it on my computer"]],
} as const;
const isChoice = (name: FieldName): name is keyof typeof CHOICES => name in CHOICES;
const SWITCHES: readonly FieldName[] = ["claudeUserSettings", "codexSandbox", "devtool"];

function lines(text: string): string[] | "" {
  const list = text.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  return list.length === 0 ? "" : list;
}

const WORK = Object.keys(WORK_MODELS) as WorkModelSetting[];
const CODING: readonly FieldName[] = ["codingWorkIn", "codingLandOn", "setup", "checks", "pass", "claudeUserSettings", "codexSandbox", "runTimeoutMs"];

/** A part of the screen, picked from its list: the rows it holds, for its count of unsaved changes. */
type SectionKey = "team" | "models" | "accounts" | "coding" | "conversations" | "sidebar" | "developer";
interface Section {
  readonly key: SectionKey;
  readonly title: string;
  readonly icon: LucideIcon;
  readonly rows: readonly FieldName[];
}
const SECTIONS: readonly Section[] = [
  { key: "team", title: "Team", icon: UsersIcon, rows: ["name"] },
  { key: "models", title: "Models", icon: CpuIcon, rows: ["model", "modelsOff", ...WORK] },
  { key: "accounts", title: "Accounts", icon: KeyRoundIcon, rows: ["routeOrder", "backupModels"] },
  { key: "coding", title: "Coding", icon: TerminalIcon, rows: [...CODING, "codingModels"] },
  // These two are kept in the browser, not in the folder: nothing of them is in the draft.
  { key: "conversations", title: "Conversations", icon: MessagesSquareIcon, rows: [] },
  { key: "sidebar", title: "Sidebar", icon: PanelRightIcon, rows: [] },
  { key: "developer", title: "Developer", icon: CodeXmlIcon, rows: ["devtool"] },
];
/** The fields one row stands for: *Enabled models* draws three, so a change to any is one change. */
const fieldsOf = (row: FieldName): readonly FieldName[] => (row === "modelsOff" ? ["modelsOff", "modelsAdded", "routeFirst"] : [row]);

const isRecord = (value: unknown): value is Saved => typeof value === "object" && value !== null && !Array.isArray(value);

/** How long the rows wait for a save to read back before taking it as read. */
const LANDING_MS = 5_000;

/** The folder's settings as the draft's text. */
const readAll = (folder: Saved) => Object.fromEntries(FIELD_NAMES.map((name) => [name, FIELDS[name].read(folder)])) as Draft;

export function SettingsScreen({ onOpenPlugins }: {
  /** Opens the Plugins screen. Without it, the list offers no way there. */
  onOpenPlugins?: () => void;
} = {}) {
  const { client, pollIntervalMs } = useAppClient();
  // One read of the app kit's settings view: the sections, the keys and the status line all refresh it.
  const settings = useAppSettings();
  const restart = useRestart();
  const context = useView(appContextView, {}, { client, pollIntervalMs }).value;
  const app = settings.app;
  const status = <SettingsStatus changed={settings.changed} lastFailure={settings.lastFailure} onCleared={settings.refresh} onRestart={restart} />;
  const frame = (children: ReactNode, footer?: ReactNode) => (
    <ScreenFrame wide title="Settings" status={status} footer={footer} description={settings.folderSettingsFile === undefined ? undefined : <span>Saved in <code className="font-mono text-xs">{settings.folderSettingsFile}</code></span>}>
      {children}
    </ScreenFrame>
  );
  if (app === undefined || context === undefined) {
    return frame(<p className="text-sm text-text-3">{settings.failure !== undefined ? `The settings didn't load: ${settings.failure}` : "Loading…"}</p>);
  }
  const plugins = onOpenPlugins === undefined ? undefined : { count: settings.plugins?.length, onOpen: onOpenPlugins };
  return <SettingsSections folder={isRecord(app?.folder) ? app.folder : {}} inherited={isRecord(app?.user) ? app.user : {}} context={context} onSaved={settings.refresh} plugins={plugins} frame={frame} />;
}

/** The order the Direct API section holds, for the rows that draw it. */
interface OrderDraft {
  readonly order: readonly string[];
  /** Absent where the order can't be changed here. */
  readonly onOrder?: (next: readonly string[]) => void;
}

/**
 * The sections, their one draft and the bar that saves it. Mounted once the settings are read, so the
 * draft starts from them.
 */
function SettingsSections({ folder, inherited, context, onSaved, plugins, frame }: {
  folder: Saved;
  inherited: Saved;
  context: Context;
  onSaved: () => void;
  plugins?: { readonly count?: number; readonly onOpen: () => void };
  frame: (children: ReactNode, footer?: ReactNode) => ReactNode;
}) {
  const saveSettings = useSaveSettings();
  const accounts = useAccounts(context.coding.on, onSaved);
  // The address's section, so a reload (Restart's included) or a link opens on it; else Team.
  const [open, setOpen] = useState<SectionKey>(() => SECTIONS.find((section) => section.key === settingsSection())?.key ?? "team");
  const saved = useMemo(() => readAll(folder), [folder]);
  const [draft, setDraft] = useState(saved);
  // A save, here or anywhere, lands in the fields it changed; an edit to any other field stays.
  // Compared while rendering, not in an effect: an effect also runs on mount, after the fields are on
  // the page, and would write the mounted values over anything typed before it ran.
  const savedText = JSON.stringify(saved);
  const [draftFrom, setDraftFrom] = useState(savedText);
  // The settings as they read when the last save landed, until a read shows it: the rows wait meanwhile, so
  // a change made between the save and its read isn't compared with the settings the save replaced.
  const [landing, setLanding] = useState<string>();
  if (draftFrom !== savedText) {
    const before = JSON.parse(draftFrom) as Draft;
    setDraftFrom(savedText);
    setDraft((had) => Object.fromEntries(FIELD_NAMES.map((name) => [name, saved[name] !== before[name] ? saved[name] : had[name]])) as Draft);
  }
  if (landing !== undefined && landing !== savedText) setLanding(undefined);
  useEffect(() => {
    if (landing === undefined) return;
    // A save that reads back as it was never changes the read: the rows don't wait on it for long.
    const timer = setTimeout(() => setLanding(undefined), LANDING_MS);
    return () => clearTimeout(timer);
  }, [landing]);
  const [saving, setSaving] = useState(false);
  const busy = saving || landing !== undefined;
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState<SaveAnswer>();
  const pinned = new Map((context.pinned ?? []).map((p) => [p.setting, p]));
  const changed = FIELD_NAMES.filter((name) => draft[name] !== saved[name]);
  const rowChanged = (row: FieldName) => fieldsOf(row).some((name) => draft[name] !== saved[name]);
  const unsaved = SECTIONS.map((section) => ({ section, rows: section.rows.filter(rowChanged).length })).filter((each) => each.rows > 0);
  const count = unsaved.reduce((sum, each) => sum + each.rows, 0);

  /** A setting as it stands: what a variable pins, else the draft, else the user settings'. */
  const standing = (name: "codingWorkIn" | "model" | "models" | "modelsOff" | "modelsAdded" | "backupModels") => {
    const spec = FIELDS[name];
    const pin = pinned.get(name);
    return pin !== undefined ? spec.read({ [name]: pin.value }) : draft[name] || spec.read(inherited);
  };
  const teamModel = standing("model") || DEFAULT_MODEL;
  const off = modelsOf(standing("modelsOff"));
  const added = modelsOf(standing("modelsAdded"));
  const models = standing("models");
  const starting = startingModels(models === "" ? undefined : modelsOf(models));
  const inheritedFirst = isRecord(inherited.routeFirst) ? (inherited.routeFirst as Record<string, string>) : {};
  // The user settings' choices stay under the folder's, as the server merges them.
  const first = { ...inheritedFirst, ...(routesOf(draft.routeFirst) || {}) };
  const enabled = enabledModels({ model: teamModel, models: starting, off, added }).filter(canReply);
  /** A list of models as the draft holds it: emptied, it is saved empty only where the user settings' would come back. */
  const listDraft = (name: "modelsOff" | "modelsAdded" | "backupModels", ids: readonly string[]) => ids.join("\n") || (modelsOf(FIELDS[name].read(inherited)).length > 0 ? NO_MODELS : "");

  /** A team's model on neither list is enabled only by being it, so picking another keeps the one it replaces in the list. */
  const pickTeamModel = (model: string) => {
    const listed = namesModel([...starting, ...added], teamModel);
    setDraft((before) => ({ ...before, model, ...(listed ? {} : { modelsAdded: listDraft("modelsAdded", [...added, modelKey(teamModel)]) }) }));
  };

  const save = async () => {
    setSaving(true);
    setProblem(undefined);
    setDone(undefined);
    // The whole key is saved: every change, in every section, over what the folder holds now.
    const next: Saved = { ...folder };
    for (const name of changed) {
      const value = FIELDS[name].write(draft[name]);
      if (value === "") delete next[name];
      else next[name] = value;
    }
    try {
      setDone(await saveSettings({ scope: "folder", value: next }));
      setLanding(savedText);
      onSaved();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setSaving(false);
    }
  };

  // The order a folder that saved none runs on: the user settings', else Workstation's own.
  const unsavedOrder = Array.isArray(inherited.routeOrder) ? (inherited.routeOrder as string[]) : [...ROUTES];
  const savedOrder = Array.isArray(folder.routeOrder) ? (folder.routeOrder as string[]) : unsavedOrder;
  const order: OrderDraft = {
    order: draft.routeOrder ? draft.routeOrder.split("\n") : unsavedOrder,
    ...(busy ? {} : { onOrder: (next) => setDraft((before) => ({ ...before, routeOrder: saved.routeOrder === "" && next.join() === unsavedOrder.join() ? "" : next.join("\n") })) }),
  };

  /** One setting's row: its label, hint and Changed on the left, its control on the right. */
  const row = (name: FieldName) => {
    const spec = FIELDS[name];
    const pin = pinned.get(name);
    const variable = pin?.variable;
    const hint = variable === undefined ? spec.hint : `Set by ${variable} where Workstation was started; change it there.`;
    const shown = pin === undefined ? draft[name] : spec.read({ [name]: pin.value });
    // The current branch hides *When a task finishes*, so an unsaved change to it goes too, not into a save nobody sees.
    const hides = (text: string) => name === "codingWorkIn" && text === "current-branch";
    const set = (text: string) => setDraft((before) => ({ ...before, [name]: text, ...(hides(text) ? { codingLandOn: saved.codingLandOn } : {}) }));
    const common = { "aria-label": spec.label, disabled: variable !== undefined || busy, className: cn(field, "w-full disabled:opacity-60") };
    const models = { label: spec.label, disabled: common.disabled, routes: context.models };
    const own = { label: spec.label, hint, changed: rowChanged(name) };
    if (name === "modelsOff") {
      return (
        <SettingRow key={name} {...own} group wide>
          <EnabledModels {...models} teamModel={teamModel} starting={starting} off={off} added={added} first={first} inheritedFirst={inheritedFirst} order={savedOrder} keysSet={accounts.keysSet} onChange={(next) => setDraft((before) => ({ ...before, ...(next.off && { modelsOff: listDraft("modelsOff", next.off) }), ...(next.added && { modelsAdded: listDraft("modelsAdded", next.added) }), ...(next.first && { routeFirst: routesText(next.first) }) }))} />
        </SettingRow>
      );
    }
    if (name === "backupModels") {
      return (
        <SettingRow key={name} {...own} group wide>
          <BackupModels {...models} enabled={enabled.filter((id) => MODEL_NAME.test(id))} ids={modelsOf(standing(name))} onChange={(ids) => set(listDraft(name, ids))} />
        </SettingRow>
      );
    }
    if (SWITCHES.includes(name)) {
      // Unset in the folder, the switch shows the user settings' value; a change saves the folder's own true or false, so turning it off overrides a user-level opt-in.
      return (
        <SettingRow key={name} {...own} end>
          <Toggle label={spec.label} disabled={common.disabled} on={shown === "" ? inherited[name] === true : shown === "true"} onChange={(on) => set(String(on))} />
        </SettingRow>
      );
    }
    const isModel = name === "model" || name in WORK_MODELS;
    const ownModel = isModel ? text(inherited[name]) : "";
    const unset = ownModel !== "" ? `${modelName(ownModel)} · from your user settings` : name === "model" ? `${modelName(DEFAULT_MODEL)} · the default` : name === "utilityModel" ? "Automatic: a small model from the first account with a key" : `The team's model · ${modelName(teamModel)}`;
    return (
      <SettingRow key={name} {...own} wide={name === "checks" || name === "pass"}>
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
        ) : name === "checks" ? (
          <textarea {...common} rows={3} value={shown} onChange={(e) => set(e.target.value)} className={cn(common.className, "font-mono text-xs")} />
        ) : name === "pass" ? (
          <>
            <textarea {...common} rows={2} value={shown} onChange={(e) => set(e.target.value)} className={cn(common.className, "font-mono text-xs")} />
            <PassedKeys keys={context.pass} codingOn={context.coding.on} />
          </>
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
      </SettingRow>
    );
  };
  const card = (title: string, description: ReactNode, rows: readonly FieldName[], above?: ReactNode) => (
    <ScreenSection key={title} title={title} description={description}>
      {above}
      {rows.length === 0 ? null : <div className="flex flex-col divide-y divide-border text-sm">{rows.map(row)}</div>}
    </ScreenSection>
  );

  const body: Record<SectionKey, () => ReactNode> = {
    team: () => (
      <>
        {card("Team", "What the team is called.", ["name"])}
        {behindSignIn() ? <SignOut /> : null}
      </>
    ),
    models: () => (
      <>
        {card("Models", "The models the team answers on, and which are allowed to run.", ["model", "modelsOff"])}
        {card("Models by type of work", "Plugins and helper calls can ask for a type of work instead of a model. A type whose model is off or has no key uses the team's model.", WORK)}
      </>
    ),
    accounts: () => (
      <>
        {card(
          "Direct API",
          accounts.description,
          ["backupModels"],
          <div className="flex flex-col gap-2">
            <span className="flex items-center gap-2 text-sm font-medium text-foreground">
              Order of accounts
              {rowChanged("routeOrder") ? <ChangedMark /> : null}
            </span>
            <RouteOrder {...order} keyEntries={accounts.keyEntries} />
          </div>,
        )}
        {accounts.harnesses}
        {accounts.webSearch}
        {accounts.others}
      </>
    ),
    coding: () => (
      <>
        {card("Coding", "How a coding task runs in this folder's repository, and how it is checked.", CODING.filter((name) => name !== "codingLandOn" || standing("codingWorkIn") !== "current-branch"))}
        {/* Coding off loads no agent, so there is nobody to ask for a list. */}
        {context.coding.on ? (
          <ScreenSection
            title="Models"
            description={
              <span className="flex flex-wrap items-center gap-2">
                The model each coding agent runs a task on, unless the task names one. Your teammate says whether a task is simple or complex when it files it; one that is neither runs the default.
                {rowChanged("codingModels") ? <ChangedMark /> : null}
              </span>
            }
          >
            <CodingModels value={draft.codingModels} inherited={inherited.codingModels} disabled={busy} onChange={(text) => setDraft((before) => ({ ...before, codingModels: text }))} />
          </ScreenSection>
        ) : null}
      </>
    ),
    conversations: () => <ConversationSettings />,
    sidebar: () => <SidebarSettings />,
    developer: () => card("Developer", "For seeing how the team works inside. It applies on the next restart.", ["devtool"]),
  };

  const saidDone = done !== undefined && changed.length === 0 && problem === undefined;
  const bar =
    count === 0 && problem === undefined && !saidDone ? undefined : (
      <div data-settings-bar className="border-t border-border bg-background">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-6 py-3 text-sm">
          {count === 0 ? null : (
            <p className="mr-auto flex items-center gap-2 text-text-2">
              <span aria-hidden className="size-1.5 rounded-full bg-attention" />
              <span>
                <strong className="font-semibold text-foreground">
                  {count} unsaved {count === 1 ? "change" : "changes"}
                </strong>{" "}
                in {unsaved.map((each) => each.section.title).join(", ")}
              </span>
            </p>
          )}
          {problem === undefined ? null : (
            <p role="alert" className="mr-auto basis-full text-sm whitespace-pre-wrap text-destructive">
              {problem}
            </p>
          )}
          {saidDone ? (
            <span role="status" className="mr-auto text-xs text-text-3">
              {done.needsInit ? "Saved. The setup, checks, keys for coding runs, where a coding task works, what happens when it finishes, Claude Code settings, turning Codex's sandbox off, and user apply once you confirm them with flow-state init." : "Saved."}
            </span>
          ) : null}
          {count === 0 ? null : (
            <>
              <button type="button" className={plain} disabled={busy} onClick={() => (setDraft(saved), setProblem(undefined))}>
                Discard
              </button>
              <button type="button" className={primary} disabled={busy} onClick={() => void save()}>
                {busy ? "Saving…" : "Save changes"}
              </button>
            </>
          )}
        </div>
      </div>
    );

  return frame(
    <div className="flex flex-col gap-6 md:flex-row md:items-start">
      <nav aria-label="Settings sections" className="flex shrink-0 flex-col gap-1 md:sticky md:top-0 md:w-52">
        {SECTIONS.map((section) => {
          const on = section.key === open;
          const Icon = section.icon;
          return (
            <button
              key={section.key}
              type="button"
              aria-current={on ? "true" : undefined}
              data-section={section.key}
              onClick={() => {
                setOpen(section.key);
                writeSettingsSection(section.key);
              }}
              className={cn("flex items-center gap-2.5 rounded-md border border-transparent px-2.5 py-1.5 text-left text-sm text-text-2 hover:bg-accent hover:text-foreground", on && "border-border bg-card text-foreground shadow-(--shadow-card)")}
            >
              <Icon aria-hidden className="size-4 shrink-0" />
              <span className="min-w-0 flex-1">{section.title}</span>
              {unsaved.some((each) => each.section === section) ? <span aria-hidden data-unsaved className="size-1.5 rounded-full bg-attention" /> : null}
            </button>
          );
        })}
        {plugins === undefined ? null : (
          <>
            <span aria-hidden className="my-3 border-t border-border" />
            <span className="px-2.5 pb-1 text-xs font-medium tracking-wide text-text-3 uppercase">Manage elsewhere</span>
            <button type="button" data-open-plugins onClick={plugins.onOpen} className="flex items-center gap-2.5 rounded-md border border-border px-2.5 py-1.5 text-left text-sm text-foreground hover:bg-accent">
              <PuzzleIcon aria-hidden className="size-4 shrink-0" />
              <span className="min-w-0 flex-1">Plugins</span>
              {plugins.count === undefined ? null : <span className="font-mono text-xs text-text-3">{plugins.count} installed</span>}
              <ChevronRightIcon aria-hidden className="size-3.5 shrink-0 text-text-3" />
            </button>
          </>
        )}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col gap-5">{body[open]()}</div>
    </div>,
    bar,
  );
}

/** The choices of {@link ConversationLook}, in words. */
const SIZE_WORDS: Record<ConversationLook["size"], string> = { line: "Lines", small: "Small cards", large: "Large cards", kind: "By kind: coding large, tasks small, messages lines" };
const LINE_WORDS: Record<ConversationLook["line"], string> = { icon: "After the words, with an icon", text: "After the words, as a colored word", end: "At the end of the line" };

/** One choice of how the app looks, as a list of its `all`, each in `words`. */
function LookSelect<T extends string>({ label, value, all, words, onChoose }: { label: string; value: T; all: readonly T[]; words: Record<T, string>; onChoose: (value: T) => void }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChoose(e.target.value as T)} className={cn(field, "w-full")}>
      {all.map((each) => (
        <option key={each} value={each}>
          {words[each]}
        </option>
      ))}
    </select>
  );
}

/** How conversations look to this viewer, with a sample of each kind of entry drawn as chosen. */
function ConversationSettings() {
  const look = useConversationLook();
  return (
    <ScreenSection title="Conversations" description="How conversations look to you. Kept in this browser, and it applies at once.">
      <div className="flex flex-col divide-y divide-border text-sm">
        <SettingRow label="Tasks and messages" hint="How much space a task, or a message between teammates, takes. A line or a small card opens in place to the rest." changed={false}>
          <LookSelect label="Tasks and messages" value={look.size} all={SIZES} words={SIZE_WORDS} onChoose={(size) => setConversationLook({ size })} />
        </SettingRow>
        {/* The other sizes draw no lines. */}
        {look.size === "line" || look.size === "kind" ? (
          <SettingRow label="Where a line says how it stands" hint="Running, done, waiting on you, and so on." changed={false}>
            <LookSelect label="Where a line says how it stands" value={look.line} all={LINE_STYLES} words={LINE_WORDS} onChoose={(line) => setConversationLook({ line })} />
          </SettingRow>
        ) : null}
        <div className="flex flex-col gap-2 pt-3">
          <span className="text-xs text-text-3">For example</span>
          <ConversationSample />
        </div>
      </div>
    </ScreenSection>
  );
}

/** The choices of {@link SidebarLook}, in words. */
const TASK_CARD_WORDS: Record<SidebarLook["tasks"], string> = { full: "Full", compact: "Compact" };

/** How the sidebar on the right looks to this viewer. */
function SidebarSettings() {
  const look = useSidebarLook();
  return (
    <ScreenSection title="Sidebar" description="How the sidebar on the right looks to you. Kept in this browser, and it applies at once.">
      <SettingRow label="Tasks" hint="Compact shows a task's title, its time and an icon for the work it is doing. Point at a task for its status, model and tokens." changed={false}>
        <LookSelect label="Tasks" value={look.tasks} all={TASK_CARDS} words={TASK_CARD_WORDS} onChoose={(tasks) => setSidebarLook({ tasks })} />
      </SettingRow>
    </ScreenSection>
  );
}

/** A row's mark that its setting differs from what is saved. */
function ChangedMark() {
  return (
    <span data-changed className="rounded-sm bg-attention px-1.5 text-xs font-medium text-attention-foreground">
      Changed
    </span>
  );
}

/**
 * One setting: its label, Changed and hint on the left, its control on the right (`wide`: under them).
 * A `group` row is no label: a click on its words would press the first control in its list.
 */
function SettingRow({ label, hint, changed, wide = false, group = false, end = false, children }: { label: string; hint: string; changed: boolean; wide?: boolean; group?: boolean; end?: boolean; children: ReactNode }) {
  const className = cn("grid gap-x-6 gap-y-2 py-3 first:pt-0 last:pb-0", !wide && "md:grid-cols-[minmax(0,1fr)_minmax(0,18rem)] md:items-center");
  const words = (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="flex items-center gap-2 font-medium text-foreground">
        {label}
        {changed ? <ChangedMark /> : null}
      </span>
      {hint === "" ? null : <span className="text-xs text-text-3">{hint}</span>}
    </div>
  );
  const control = <div className={cn("flex min-w-0 flex-col", end && "md:items-end")}>{children}</div>;
  return group ? (
    <div role="group" aria-label={label} data-setting={label} className={className}>
      {words}
      {control}
    </div>
  ) : (
    <label data-setting={label} className={className}>
      {words}
      {control}
    </label>
  );
}

/** The keys this server hands each coding run, as it started: by name, set on the server or not, never a value. With coding off, the same names and states, and nothing handed. */
function PassedKeys({ keys, codingOn }: { keys: Context["pass"]; codingOn: boolean }) {
  return (
    <div data-passed-keys className="mt-2 flex flex-col gap-1 text-xs text-text-3">
      {keys.length === 0 ? (
        <span>{codingOn ? "Coding runs are handed no keys now." : "Coding is off, so no coding run is handed a key."}</span>
      ) : (
        <>
          <span>{codingOn ? "Handed to coding runs now; a change applies on a restart:" : "Coding is off, so no coding run is handed these now. A change applies on a restart:"}</span>
          <ul className="flex flex-col gap-1">
            {keys.map(({ name, set }) => (
              <li key={name} data-key={name} className="flex items-center gap-2">
                <code className="font-mono text-foreground">{name}</code>
                <span className={set ? "text-success-text" : "text-warning-text"}>{set ? "set on the server" : "not set on the server"}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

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
 * The install's keys, each under the one job it does: `keyEntries` draws the Direct API section's keys
 * model calls use, under each account in the order; `harnesses`, the coding agents, each on its own
 * sign-in or key; `webSearch`, the search providers'; `others`, the rest. `keysSet` names the keys that are set, for the Models section to
 * say which a model lacks.
 */
function useAccounts(coding: boolean, onSaved: () => void): { description: ReactNode; keyEntries: KeyEntries; /** The names of the keys that are set, once read. */ keysSet: ReadonlySet<string> | undefined; harnesses: ReactNode; webSearch: ReactNode; others: ReactNode } {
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
  return {
    description: (
      <>
        The keys your teammates' replies and other model calls use. Accounts are tried from the top: when one is out of budget, the next is asked for the same model. Keys are saved in this folder's key file{file ? <>, <code className="font-mono text-xs">{file}</code>,</> : null} which every app opened on this folder shares. Workstation shows only the last four characters of a saved key. Beside each is what you used of it in the last {USAGE_DAYS} days.{unknown.length === 0 ? null : ` Another ${usedText(unknown)} can't be placed on a key: they were used before Workstation kept count by key, or in a run that was cut off.`}
      </>
    ),
    keyEntries: (route) => entries((name) => routeOfKey(name) === route),
    keysSet: answer === undefined ? undefined : new Set(answer.keys.filter((key) => key.from !== null).map((key) => key.name)),
    harnesses: (
      <ScreenSection title="Harnesses" description={`The coding agents. Each runs on its own key when one is set here, else on its own sign-in on this machine. None ever uses a key from Direct API. Beside each is what you used of it in the last ${USAGE_DAYS} days.`}>
        {entries((name) => name in HARNESS_OF_KEY, signInOf)}
      </ScreenSection>
    ),
    webSearch: (
      <ScreenSection title="Web search" description="Researcher searches the web with one of these providers: set the key of one you have an account with. Without any, it can only fetch pages it has an address for. When more than one is set, the first listed is used. A provider may bill its usage to your account there; Workstation signs up for none.">
        {entries((name) => name in SEARCH_KEYS)}
      </ScreenSection>
    ),
    others: (
      <ScreenSection title="Other services" description="Keys that no model call uses: GitHub's, and those your plugins ask for.">
        {entries((name) => routeOfKey(name) === undefined && !(name in HARNESS_OF_KEY) && !(name in SEARCH_KEYS))}
      </ScreenSection>
    ),
  };
}

/**
 * The accounts model calls go to, in the order they are tried, each with its keys. Drag one by its
 * heading, or use its arrows. One taken out is never asked; the last one in the order stays.
 */
function RouteOrder({ order, onOrder, keyEntries }: OrderDraft & { keyEntries: KeyEntries }) {
  const [dragged, setDragged] = useState<string>();
  const move = (route: string, to: number) => onOrder?.(moved(order, route, to));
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
