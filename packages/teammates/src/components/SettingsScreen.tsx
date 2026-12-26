/**
 * The Settings screen, over the app kit's admin flow: the folder's settings (`.flow-state/settings.json`
 * → `teammates`) and the folder's keys (`.flow-state/.env`, the kit's `keyFile`), changed in place. Each group saves
 * on its own *Save*, writing only what changed: a field emptied goes back to its default. A setting a
 * variable pins (`TEAMMATES_*` where Teammates was started) is shown but not offered, naming the
 * variable. A key is shown as set or not and where from, never its value; one set where Teammates was
 * started, or in a `--dotenv` file, wins over the folder's file, so the screen says so instead of
 * offering to change it. Every change applies on a restart (`AppScreen`'s banner). Behind
 * the kit's sign-in it also offers Sign out. Its Plugins section is the app kit's `PluginManager`, over
 * the same read: an approved plugin change ends in the screen's restart.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useView } from "@flow-state-dev/react";
import { APP_ADMIN_KEYS_PATH, APP_ADMIN_SAVE, PluginManager, SettingsStatus, signInMeta, useAppSettings, type KeysAnswer, type ListedKey, type SaveAnswer } from "@flow-state-dev/app/react";
import { errorText } from "@flow-state-dev/core/helpers";
import { useAppClient } from "../app";
import type { AppConnection } from "../lib/files";
import { appContextView } from "../../flows/lab-context-ref.mts";
import { adminKeysView } from "../../server/admin-ref.ts";
import { ROUTES, WORK_MODELS, type WorkModelSetting } from "../../server/work-models.ts";
import { clearPluginsRequest, pluginsRequest } from "../lib/address";
import { cn } from "../lib/utils";
import { ScreenFrame, ScreenSection, useAdminAction, useRestart } from "./AppScreen";
import { Field, field, plain, primary } from "./TeammateForms";

/** `settings.json` → `teammates` in this folder, as saved. */
type Saved = Record<string, unknown>;
/** What the screen shows a pinned setting as, from the server's context. */
type Context = NonNullable<ReturnType<typeof useView<typeof appContextView>>["value"]>;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const listText = (value: unknown) => (Array.isArray(value) ? value.join("\n") : "");

/** The form's fields, as text; how each reads back into the settings. */
const FIELDS = {
  name: { label: "Team name", hint: "On the sign-in page.", read: (v: Saved) => text(v.name), write: (input: string) => input.trim() },
  model: { label: "Model", hint: "The model the team answers on, as provider/model.", read: (v: Saved) => text(v.model), write: (input: string) => input.trim() },
  models: { label: "Models a teammate can be given", hint: "One per line. Hire and Edit offer these.", read: (v: Saved) => listText(v.models), write: lines },
  routeOrder: { label: "Who to ask first", hint: "One per line, in order: direct (your own key), openrouter, vercel. When one is out of budget, the next is asked for the same model. Leave one out and it is never asked.", read: (v: Saved) => listText(v.routeOrder), write: lines },
  backupModels: { label: "Backup models", hint: "One per line, as maker/model. They answer when nobody above can serve the model asked for.", read: (v: Saved) => listText(v.backupModels), write: lines },
  utilityModel: { label: "Small helper jobs", hint: "Titles, labels and short lookups (intent/utility). Empty: a small model from the first one you ask.", read: (v: Saved) => text(v.utilityModel), write: (input: string) => input.trim() },
  planModel: { label: "Planning", hint: "Working out the steps of a job (intent/plan).", read: (v: Saved) => text(v.planModel), write: (input: string) => input.trim() },
  synthesizeModel: { label: "Combining sources", hint: "Turning several texts into one answer (intent/synthesize).", read: (v: Saved) => text(v.synthesizeModel), write: (input: string) => input.trim() },
  codeModel: { label: "Writing code", hint: "Code a plugin writes itself (intent/code). Coding tasks run on a coding agent instead.", read: (v: Saved) => text(v.codeModel), write: (input: string) => input.trim() },
  reasonModel: { label: "Hard questions", hint: "Work that needs careful reasoning (intent/reason).", read: (v: Saved) => text(v.reasonModel), write: (input: string) => input.trim() },
  setup: { label: "Setup command", hint: "Run first in each new coding worktree, such as pnpm install --frozen-lockfile.", read: (v: Saved) => text(v.setup), write: (input: string) => input.trim() },
  checks: { label: "Checks", hint: "One command per line. A coding task is done only when each passes.", read: (v: Saved) => listText(v.checks), write: lines },
  claudeUserSettings: { label: "Load my own Claude Code settings", hint: "Claude Code runs also load ~/.claude on this machine, as claude does in a terminal: your CLAUDE.md, skills, agents, plugins and MCP servers. Your hooks stay off.", read: (v: Saved) => (typeof v.claudeUserSettings === "boolean" ? String(v.claudeUserSettings) : ""), write: (input: string) => (input === "" ? "" : input === "true") },
  runTimeoutMs: { label: "Run time limit (minutes)", hint: "Empty: a run stops after 20 quiet minutes or 4 hours.", read: (v: Saved) => (typeof v.runTimeoutMs === "number" ? String(Math.round(v.runTimeoutMs / 60_000)) : ""), write: (input: string) => (input.trim() === "" ? "" : Number(input) * 60_000) },
} as const;
type FieldName = keyof typeof FIELDS;

function lines(text: string): string[] | "" {
  const list = text.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  return list.length === 0 ? "" : list;
}

const GROUPS: readonly { title: string; description: string; fields: readonly FieldName[] }[] = [
  { title: "Team", description: "What the team is called and what it answers on.", fields: ["name", "model", "models"] },
  { title: "When an account runs out", description: "Whose account pays for a model call, and what answers when none can.", fields: ["routeOrder", "backupModels"] },
  {
    title: "Models by type of work",
    description: "Plugins and helper calls can ask for a type of work instead of a model. A type left empty, or whose model has no key, uses the team's model above.",
    fields: Object.keys(WORK_MODELS) as WorkModelSetting[],
  },
  { title: "Coding", description: "How a coding task runs in this folder's repository, and how it is checked.", fields: ["setup", "checks", "claudeUserSettings", "runTimeoutMs"] },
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
  // view's polls leave the person's scrolling alone.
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
  const status = <SettingsStatus changed={settings.changed} lastFailure={settings.lastFailure} onCleared={settings.refresh} onRestart={restart} />;
  return (
    <ScreenFrame title="Settings" status={status} description={settings.folderSettingsFile === undefined ? undefined : <span>Saved in <code className="font-mono text-xs">{settings.folderSettingsFile}</code></span>}>
      {app === undefined || context === undefined ? (
        <p className="text-sm text-text-3">{settings.failure !== undefined ? `The settings didn't load: ${settings.failure}` : "Loading…"}</p>
      ) : (
        <>
          {GROUPS.map((group) => (
            <SettingsGroup key={group.title} group={group} saved={isRecord(app?.folder) ? app.folder : {}} inherited={isRecord(app?.user) ? app.user : {}} context={context} onSaved={settings.refresh} />
          ))}
          <KeysGroup onSaved={settings.refresh} />
          <ScreenSection ref={pluginsSection} title="Plugins" description="What extends this team, from this folder and your own. A change applies on the restart you approve.">
            <PluginManager settings={settings} onRestart={restart} openPreview={pluginsWanted === "preview"} appName="Teammates" />
          </ScreenSection>
          {behindSignIn() ? <SignOut /> : null}
        </>
      )}
    </ScreenFrame>
  );
}

function SettingsGroup({ group, saved: folder, inherited, context, onSaved }: { group: (typeof GROUPS)[number]; saved: Saved; inherited: Saved; context: Context; onSaved: () => void }) {
  const saveSettings = useAdminAction<SaveAnswer>(APP_ADMIN_SAVE);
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

  return (
    <ScreenSection title={group.title} description={group.description}>
      <form aria-label={group.title} onSubmit={(e) => void submit(e)} className="flex flex-col gap-4 text-sm">
        {group.fields.map((name) => {
          const spec = FIELDS[name];
          const pin = pinned.get(name);
          const variable = pin?.variable;
          const hint = variable === undefined ? spec.hint : `Set by ${variable} where Teammates was started; change it there.`;
          const shown = pin === undefined ? draft[name] : spec.read({ [name]: pin.value });
          const set = (text: string) => setDraft((before) => ({ ...before, [name]: text }));
          const common = { "aria-label": spec.label, disabled: variable !== undefined || busy, className: cn(field, "w-full disabled:opacity-60") };
          return (
            <Field key={name} label={spec.label} hint={hint}>
              {name === "claudeUserSettings" ? (
                // Unset in the folder, the box shows the user settings' value; a change saves the folder's own true or false, so unchecking overrides a user-level opt-in.
                <input {...common} type="checkbox" checked={shown === "" ? inherited.claudeUserSettings === true : shown === "true"} onChange={(e) => set(String(e.target.checked))} className="size-4 disabled:opacity-60" />
              ) : name === "models" || name === "checks" || name === "routeOrder" || name === "backupModels" ? (
                <textarea {...common} rows={3} value={shown} placeholder={name === "routeOrder" ? ROUTES.join("\n") : undefined} onChange={(e) => set(e.target.value)} className={cn(common.className, "font-mono text-xs")} />
              ) : (
                <input
                  {...common}
                  value={shown}
                  inputMode={name === "runTimeoutMs" ? "numeric" : undefined}
                  placeholder={name === "name" ? "Teammates" : name === "model" ? context.model : name in WORK_MODELS ? text(inherited[name]) || (name === "utilityModel" ? "" : context.model) : undefined}
                  onChange={(e) => set(e.target.value)}
                  className={cn(common.className, (name === "setup" || name === "model" || name in WORK_MODELS) && "font-mono text-xs")}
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
              {done.needsInit ? "Saved. The setup, checks, Claude Code settings and user apply once you confirm them with teammates init." : "Saved."}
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
  ANTHROPIC_API_KEY: "Anthropic (also Claude Code)",
  GOOGLE_GENERATIVE_AI_API_KEY: "Google",
  AI_GATEWAY_API_KEY: "Vercel AI Gateway",
  OPENROUTER_API_KEY: "OpenRouter",
  CODEX_API_KEY: "Codex",
  CURSOR_API_KEY: "Cursor",
  GITHUB_TOKEN: "GitHub",
};
const labelOf = (name: string) => KEY_LABELS[name] ?? name;

function KeysGroup({ onSaved }: { onSaved: () => void }) {
  const { client, pollIntervalMs } = useAppClient();
  const read = useView(adminKeysView, {} as never, { client, pollIntervalMs });
  const answer = read.value as KeysAnswer | undefined;
  const keys = answer?.keys;
  const file = answer?.keyFile;
  return (
    <ScreenSection
      title="Keys"
      description={
        <>
          Saved in this folder's key file{file ? <>, <code className="font-mono text-xs">{file}</code>,</> : null} which every app opened on this folder shares. Teammates never shows a key once it is saved.
        </>
      }
    >
      {keys === undefined ? (
        <p className="text-sm text-text-3">{read.stale ? `The keys didn't load: ${read.failure?.message ?? "no answer"}` : "Loading…"}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {keys.map((key) => (
            <KeyRow
              key={key.name}
              entry={key}
              onSaved={() => {
                read.refresh();
                onSaved();
              }}
            />
          ))}
        </ul>
      )}
    </ScreenSection>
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
  environment: { text: "Set where Teammates was started", editable: false },
  dotenv: { text: "Set in a --dotenv file", editable: false },
  folder: { text: "Set", editable: true },
  none: { text: "Not set", editable: true },
};

function KeyRow({ entry, onSaved }: { entry: ListedKey; onSaved: () => void }) {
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
        </div>
        <span data-key-status={entry.from ?? "none"} className={cn("rounded-full px-2 py-0.5 text-xs", entry.from === null ? "bg-accent text-text-2" : "bg-success-soft text-success-text")}>
          {status.text}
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
      {problem === undefined ? null : (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </li>
  );
}

/** Whether the page was served behind the kit's sign-in, whose host writes a meta tag saying so. */
const behindSignIn = () => document.querySelector(`meta[name="${signInMeta("teammates")}"]`) !== null;

/** Sign out of this server: the sign-in's own route, which clears its cookie and shows the sign-in page. */
function SignOut() {
  return (
    <ScreenSection title="Sign-in" description="This server keeps only a hash of its password, TEAMMATES_PASSWORD_HASH, set where teammates serve was started (never in a key file). Make one with teammates hash-password. Sessions end when teammates serve stops or the password changes; a restart from this screen keeps them.">
      <form method="post" action="sign-out" className="flex justify-end">
        <button type="submit" className={plain}>
          Sign out
        </button>
      </form>
    </ScreenSection>
  );
}
