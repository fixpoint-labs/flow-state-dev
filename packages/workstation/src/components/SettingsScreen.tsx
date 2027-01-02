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
import { SettingsStatus, signInMeta, useAppSettings, type SaveAnswer } from "@flow-state-dev/app/react";
import { deepEqual, errorText, modelKey } from "@flow-state-dev/core/helpers";
import { ChevronRightIcon, CodeXmlIcon, CpuIcon, KeyRoundIcon, MessagesSquareIcon, PanelRightIcon, PuzzleIcon, TerminalIcon, UsersIcon, type LucideIcon } from "lucide-react";
import { useAppClient } from "../app";
import { appContextView } from "../../flows/lab-context-ref.mts";
import { canReply, enabledModels, modelName, namesModel, startingModels } from "../../server/model-list.ts";
import { DEFAULT_MODEL, MODEL_NAME, ROUTES, WORK_MODELS, type WorkModelSetting } from "../../server/work-models.ts";
import { settingsSection, writeSettingsSection } from "../lib/address";
import { differing, FIELDS, filled, isRecord, isUnset, read, readAll, written, type Draft } from "../lib/settings-fields";
import { LINE_STYLES, setConversationLook, SIZES, useConversationLook, type ConversationLook } from "../lib/conversation-look";
import { setSidebarLook, TASK_CARDS, useSidebarLook, type SidebarLook } from "../lib/sidebar-look";
import { cn } from "../lib/utils";
import { ConversationSample } from "./ConversationSample";
import { ScreenFrame, ScreenSection, useRestart, useSaveSettings } from "./AppScreen";
import { CodingModels } from "./CodingModels";
import { BackupModels, EnabledModels, ModelSelect } from "./ModelFields";
import { RouteOrder, useAccounts, type OrderDraft } from "./SettingsAccounts";
import { field, plain, primary } from "./TeammateForms";
import { Toggle } from "./Toggle";
import { Loading } from "../../plugin-ui/parts";

/** `settings.json` → `workstation` in this folder, as saved. */
type Saved = Record<string, unknown>;
/** What the screen shows a pinned setting as, from the server's context. */
type Context = NonNullable<ReturnType<typeof useView<typeof appContextView>>["value"]>;

type FieldName = keyof Draft;
/** The settings that take one of a few values, each with its words; the first is Workstation's default. */
const CHOICES = {
  codingWorkIn: [["worktree", "Its own worktree"], ["current-branch", "Your current branch"]],
  codingLandOn: [["pull-request", "Open a pull request"], ["local-branch", "Keep it on my computer"]],
} as const;
const isChoice = (name: FieldName): name is keyof typeof CHOICES => name in CHOICES;
const SWITCHES = ["claudeUserSettings", "codexSandbox", "githubReads", "devtool"] as const;
const isSwitch = (name: FieldName): name is (typeof SWITCHES)[number] => (SWITCHES as readonly FieldName[]).includes(name);
/** The settings drawn as one row each; the rest are part of another's row or card. */
type Row = Exclude<FieldName, "models" | "modelsAdded" | "routeFirst" | "routeOrder" | "codingModels">;

const WORK = Object.keys(WORK_MODELS) as WorkModelSetting[];
const CODING: readonly Row[] = ["codingWorkIn", "codingLandOn", "setup", "checks", "pass", "claudeUserSettings", "codexSandbox", "githubReads", "runTimeoutMs"];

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

/** How long the rows wait for a save to read back before taking it as read. */
const LANDING_MS = 5_000;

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
  const frame = (children: ReactNode, footer?: ReactNode, loading = false) => (
    <ScreenFrame wide loading={loading} title="Settings" status={status} footer={footer} description={settings.folderSettingsFile === undefined ? undefined : <span>Saved in <code className="font-mono text-xs">{settings.folderSettingsFile}</code></span>}>
      {children}
    </ScreenFrame>
  );
  if (app === undefined || context === undefined) {
    return frame(settings.failure !== undefined ? <p className="text-sm text-text-3">The settings didn't load: {settings.failure}</p> : <Loading label="Loading the settings" />, undefined, settings.failure === undefined);
  }
  const plugins = onOpenPlugins === undefined ? undefined : { count: settings.plugins?.length, onOpen: onOpenPlugins };
  return <SettingsSections folder={isRecord(app?.folder) ? app.folder : {}} inherited={isRecord(app?.user) ? app.user : {}} context={context} onSaved={settings.refresh} plugins={plugins} frame={frame} />;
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
  const [draftFrom, setDraftFrom] = useState(saved);
  // The settings as they read when the last save landed, until a read shows it: the rows wait meanwhile, so
  // a change made between the save and its read isn't compared with the settings the save replaced.
  const [landing, setLanding] = useState<Draft>();
  const landed = differing(saved, draftFrom);
  if (landed.length > 0) {
    setDraftFrom(saved);
    setDraft((had) => ({ ...had, ...Object.fromEntries(landed.map((name) => [name, saved[name]])) }));
  }
  if (landing !== undefined && differing(saved, landing).length > 0) setLanding(undefined);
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
  const changed = differing(draft, saved);
  const rowChanged = (row: FieldName) => fieldsOf(row).some((name) => changed.includes(name));
  const unsaved = SECTIONS.map((section) => ({ section, rows: section.rows.filter(rowChanged).length })).filter((each) => each.rows > 0);
  const count = unsaved.reduce((sum, each) => sum + each.rows, 0);

  /** A setting as its row shows it: what a variable pins, else the draft. */
  const shownIn = <Name extends FieldName>(name: Name): Draft[Name] => {
    const pin = pinned.get(name);
    return pin === undefined ? draft[name] : read(name, pin.value);
  };
  /** A setting as it stands: where the folder leaves it unset, the user settings'. */
  const standing = <Name extends FieldName>(name: Name): Draft[Name] => {
    const shown = shownIn(name);
    return isUnset(shown) ? read(name, inherited[name]) : shown;
  };
  const teamModel = standing("model") || DEFAULT_MODEL;
  const off = standing("modelsOff") ?? [];
  const added = standing("modelsAdded") ?? [];
  const starting = startingModels(standing("models"));
  const inheritedFirst = read("routeFirst", inherited.routeFirst) ?? {};
  // The user settings' choices stay under the folder's, as the server merges them.
  const first = { ...inheritedFirst, ...draft.routeFirst };
  const enabled = enabledModels({ model: teamModel, models: starting, off, added }).filter(canReply);
  /** A list of models as the draft holds it: emptied, it is saved empty only where the user settings' would come back. */
  const listDraft = (name: "modelsOff" | "modelsAdded" | "backupModels", ids: readonly string[]) => (ids.length > 0 || read(name, inherited[name])?.length ? ids : undefined);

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
    try {
      setDone(await saveSettings({ scope: "folder", value: written(folder, draft, changed) }));
      setLanding(saved);
      onSaved();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setSaving(false);
    }
  };

  // The order a folder that saved none runs on: the user settings', else Workstation's own.
  const unsavedOrder = read("routeOrder", inherited.routeOrder) ?? ROUTES;
  const savedOrder = saved.routeOrder ?? unsavedOrder;
  const order: OrderDraft = {
    order: draft.routeOrder ?? unsavedOrder,
    ...(busy ? {} : { onOrder: (next) => setDraft((before) => ({ ...before, routeOrder: saved.routeOrder === undefined && deepEqual(next, unsavedOrder) ? undefined : next })) }),
  };

  /** One setting's row: its label, hint and Changed on the left, its control on the right. */
  const row = (name: Row) => {
    const spec = FIELDS[name];
    const variable = pinned.get(name)?.variable;
    const hint = variable === undefined ? spec.hint : `Set by ${variable} where Workstation was started; change it there.`;
    // The current branch hides *When a task finishes*, so an unsaved change to it goes too, not into a save nobody sees.
    const hides = (held: Draft[Row]) => name === "codingWorkIn" && held === "current-branch";
    const set = (held: Draft[Row]) => setDraft((before) => ({ ...before, [name]: held, ...(hides(held) ? { codingLandOn: saved.codingLandOn } : {}) }));
    const common = { "aria-label": spec.label, disabled: variable !== undefined || busy, className: cn(field, "w-full disabled:opacity-60") };
    const models = { label: spec.label, disabled: common.disabled, routes: context.models };
    const own = { label: spec.label, hint, changed: rowChanged(name) };
    if (name === "modelsOff") {
      return (
        <SettingRow key={name} {...own} group wide>
          <EnabledModels {...models} teamModel={teamModel} starting={starting} off={off} added={added} first={first} inheritedFirst={inheritedFirst} order={savedOrder} keysSet={accounts.keysSet} onChange={(next) => setDraft((before) => ({ ...before, ...(next.off && { modelsOff: listDraft("modelsOff", next.off) }), ...(next.added && { modelsAdded: listDraft("modelsAdded", next.added) }), ...(next.first && { routeFirst: filled(next.first) }) }))} />
        </SettingRow>
      );
    }
    if (name === "backupModels") {
      return (
        <SettingRow key={name} {...own} group wide>
          <BackupModels {...models} enabled={enabled.filter((id) => MODEL_NAME.test(id))} ids={standing(name) ?? []} onChange={(ids) => set(listDraft(name, ids))} />
        </SettingRow>
      );
    }
    if (isSwitch(name)) {
      // Unset in the folder, the switch shows the user settings' value; a change saves the folder's own true or false, so turning it off overrides a user-level opt-in.
      return (
        <SettingRow key={name} {...own} end>
          <Toggle label={spec.label} disabled={common.disabled} on={standing(name) === true} onChange={set} />
        </SettingRow>
      );
    }
    const shown = shownIn(name);
    const isModel = name === "model" || name in WORK_MODELS;
    const ownModel = isModel ? read(name, inherited[name]) : "";
    const unset = ownModel !== "" ? `${modelName(ownModel)} · from your user settings` : name === "model" ? `${modelName(DEFAULT_MODEL)} · the default` : name === "utilityModel" ? "Automatic: a small model from the first account with a key" : `The team's model · ${modelName(teamModel)}`;
    return (
      <SettingRow key={name} {...own} wide={name === "checks" || name === "pass"}>
        {isModel ? (
          <ModelSelect {...models} enabled={enabled} value={shown} unset={unset} onChange={name === "model" ? pickTeamModel : set} />
        ) : isChoice(name) ? (
          // Unset in the folder, it shows what applies: the user settings' value, else the default.
          <select {...common} value={standing(name) || CHOICES[name][0][0]} onChange={(e) => set(e.target.value)}>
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
  const card = (title: string, description: ReactNode, rows: readonly Row[], above?: ReactNode) => (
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
            <CodingModels value={draft.codingModels} inherited={read("codingModels", inherited.codingModels)} disabled={busy} onChange={(codingModels) => setDraft((before) => ({ ...before, codingModels }))} />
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
