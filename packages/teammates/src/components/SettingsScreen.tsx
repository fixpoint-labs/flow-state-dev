/**
 * The Settings screen: the app folder's `teammates.json` and `.env.local`, changed in place. Each
 * group saves on its own *Save*, writing only what changed: a field emptied goes back to its
 * default. A setting a variable pins (`TEAMMATES_*` where Teammates was started) is shown but not
 * offered, naming the variable. A key is shown as set or not and where from, never its value; one
 * the environment sets wins over the file, so the screen says so instead of offering to change it.
 * Every change applies on a restart (`AppScreen`'s banner). Behind `teammates serve`'s sign-in it
 * also offers Sign out.
 */
import { useMemo, useState, type FormEvent } from "react";
import { useView } from "@flow-state-dev/react";
import { errorText } from "@flow-state-dev/core/helpers";
import { useAppClient } from "../app";
import type { AppConnection } from "../lib/files";
import { ADMIN_KEYS_PATH, adminSettingsView, SIGN_IN_META } from "../../server/admin-ref.ts";
import { cn } from "../lib/utils";
import { ScreenFrame, ScreenSection, useAdminAction } from "./AppScreen";
import { Field, field, plain, primary } from "./TeammateForms";

type View = NonNullable<ReturnType<typeof useView<typeof adminSettingsView>>["value"]>;
/** The view of a settings file that reads: what it resolves to is there. */
type Ready = View & { resolved: NonNullable<View["resolved"]> };
const ready = (value: View): value is Ready => value.problem === null && value.resolved !== null;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const listText = (value: unknown) => (Array.isArray(value) ? value.join("\n") : "");

/** The form's fields, as text; how each reads back into `teammates.json`. */
const FIELDS = {
  name: { label: "Team name", hint: "In the page's title and the sidebar.", read: (v: View) => text(v.file.name), write: (input: string) => input.trim() },
  model: { label: "Model", hint: "The model the team answers on, as provider/model.", read: (v: View) => text(v.file.model), write: (input: string) => input.trim() },
  models: { label: "Models a teammate can be given", hint: "One per line. Hire and Edit offer these.", read: (v: View) => listText(v.file.models), write: lines },
  workdir: { label: "Working folder", hint: "A git checkout on this machine. Empty: a workspace the app keeps.", read: (v: View) => text(v.file.workdir), write: (input: string) => input.trim() },
  harness: { label: "Coding agent", hint: "What a coding task runs on, unless the conversation picks another.", read: (v: View) => text(v.file.harness), write: (input: string) => input },
  setup: { label: "Setup command", hint: "Run first in each new coding worktree, such as pnpm install --frozen-lockfile.", read: (v: View) => text(v.file.setup), write: (input: string) => input.trim() },
  checks: { label: "Checks", hint: "One command per line. A coding task is done only when each passes.", read: (v: View) => listText(v.file.checks), write: lines },
  runTimeoutMs: { label: "Run time limit (minutes)", hint: "Empty: a run stops after 20 quiet minutes or 4 hours.", read: (v: View) => (typeof v.file.runTimeoutMs === "number" ? String(Math.round(v.file.runTimeoutMs / 60_000)) : ""), write: (input: string) => (input.trim() === "" ? "" : Number(input) * 60_000) },
  port: { label: "Port", hint: "Where Teammates listens. After a restart the page is at the new port.", read: (v: View) => (typeof v.file.port === "number" ? String(v.file.port) : ""), write: (input: string) => (input.trim() === "" ? "" : Number(input)) },
} as const;
type FieldName = keyof typeof FIELDS;

function lines(text: string): string[] | "" {
  const list = text.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  return list.length === 0 ? "" : list;
}

const GROUPS: readonly { title: string; description: string; fields: readonly FieldName[] }[] = [
  { title: "Team", description: "What the team is called and what it answers on.", fields: ["name", "model", "models"] },
  { title: "Coding", description: "Where the team works, and how a coding task runs and is checked.", fields: ["workdir", "harness", "setup", "checks", "runTimeoutMs"] },
  { title: "Server", description: "How this copy of Teammates is reached.", fields: ["port"] },
];

export function SettingsScreen() {
  const { client, pollIntervalMs } = useAppClient();
  const read = useView(adminSettingsView, {}, { client, pollIntervalMs });
  const value = read.value;
  return (
    <ScreenFrame title="Settings" description={value === undefined ? undefined : <span>Saved in <code className="font-mono text-xs">{value.appDir}</code></span>}>
      {value === undefined ? (
        <p className="text-sm text-text-3">{read.stale ? `The settings didn't load: ${read.failure?.message ?? "no answer"}` : "Loading…"}</p>
      ) : !ready(value) ? (
        <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-4 py-3 text-sm whitespace-pre-wrap text-danger">
          {value.problem}
        </p>
      ) : (
        <>
          {GROUPS.map((group) => (
            <SettingsGroup key={group.title} group={group} value={value} onSaved={read.refresh} />
          ))}
          <KeysGroup value={value} onSaved={read.refresh} />
          {behindSignIn() ? <SignOut /> : null}
        </>
      )}
    </ScreenFrame>
  );
}

function SettingsGroup({ group, value, onSaved }: { group: (typeof GROUPS)[number]; value: Ready; onSaved: () => void }) {
  const saveSettings = useAdminAction("saveSettings");
  const saved = useMemo(() => Object.fromEntries(group.fields.map((name) => [name, FIELDS[name].read(value)])) as Record<FieldName, string>, [group, value]);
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
  const [done, setDone] = useState(false);
  const pinned = new Map(value.pinned.map((p) => [p.setting, p.variable]));
  const changed = group.fields.filter((name) => draft[name] !== saved[name]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(undefined);
    setDone(false);
    const set: Record<string, unknown> = {};
    const unset: string[] = [];
    for (const name of changed) {
      const next = FIELDS[name].write(draft[name]);
      if (next === "") unset.push(name);
      else set[name] = next;
    }
    try {
      await saveSettings({ set, unset });
      setDone(true);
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
          const variable = pinned.get(name);
          const hint = variable === undefined ? spec.hint : `Set by ${variable} where Teammates was started; change it there.`;
          const shown = variable === undefined ? draft[name] : resolvedText(name, value);
          const set = (text: string) => setDraft((before) => ({ ...before, [name]: text }));
          const common = { "aria-label": spec.label, disabled: variable !== undefined || busy, className: cn(field, "w-full disabled:opacity-60") };
          return (
            <Field key={name} label={spec.label} hint={hint}>
              {name === "harness" ? (
                <select {...common} value={shown} onChange={(e) => set(e.target.value)}>
                  <option value="">Default ({value.resolved.harness})</option>
                  {value.harnesses.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              ) : name === "models" || name === "checks" ? (
                <textarea {...common} rows={3} value={shown} onChange={(e) => set(e.target.value)} className={cn(common.className, "font-mono text-xs")} />
              ) : (
                <input
                  {...common}
                  value={shown}
                  inputMode={name === "port" || name === "runTimeoutMs" ? "numeric" : undefined}
                  placeholder={placeholderOf(name, value)}
                  onChange={(e) => set(e.target.value)}
                  className={cn(common.className, (name === "workdir" || name === "setup" || name === "model") && "font-mono text-xs")}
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
          {done && changed.length === 0 && problem === undefined ? <span className="mr-auto text-xs text-text-3">Saved.</span> : null}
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

/** What a field falls back to when empty: the value the folder resolves to now. */
function placeholderOf(name: FieldName, value: Ready): string | undefined {
  const r = value.resolved;
  if (name === "name") return r.name;
  if (name === "model") return r.model;
  if (name === "workdir") return "The app's own workspace";
  if (name === "port") return String(r.port);
  return undefined;
}

/** A pinned setting as the variable sets it. */
function resolvedText(name: FieldName, value: Ready): string {
  const r = value.resolved;
  switch (name) {
    case "models":
      return r.models.join("\n");
    case "checks":
      return r.checks.join("\n");
    case "runTimeoutMs":
      return r.runTimeoutMs === undefined ? "" : String(Math.round(r.runTimeoutMs / 60_000));
    case "port":
      return String(r.port);
    default:
      return String(r[name] ?? "");
  }
}

function KeysGroup({ value, onSaved }: { value: View; onSaved: () => void }) {
  return (
    <ScreenSection title="Keys" description="Saved in .env.local in the app folder. Teammates never shows a key once it is saved.">
      <ul className="flex flex-col divide-y divide-border">
        {value.keys.map((key) => (
          <KeyRow key={key.name} entry={key} onSaved={onSaved} />
        ))}
      </ul>
    </ScreenSection>
  );
}

/**
 * Set key `name` in `.env.local`, or remove it with `null`, through the keys route: a key's value is
 * never an action's input, which the server keeps. Rejects with the server's reason.
 */
async function writeKey({ basePath = "", fetcher = (input, init) => fetch(input, init) }: AppConnection, name: string, value: string | null): Promise<void> {
  const response = await fetcher(`${basePath.replace(/\/+$/, "")}${ADMIN_KEYS_PATH}`, { method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify({ keys: { [name]: value } }) });
  if (response.ok) return;
  const body = (await response.json().catch(() => undefined)) as { message?: unknown } | undefined;
  throw new Error(typeof body?.message === "string" ? body.message : `The key wasn't saved (${response.status}).`);
}

function KeyRow({ entry, onSaved }: { entry: View["keys"][number]; onSaved: () => void }) {
  const { connection } = useAppClient();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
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
  const status = entry.from === "environment" ? "Set where Teammates was started" : entry.from === "file" ? "Set" : "Not set";
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">{entry.label}</p>
          <p className="font-mono text-xs text-text-3">{entry.name}</p>
        </div>
        <span data-key-status={entry.from ?? "none"} className={cn("rounded-full px-2 py-0.5 text-xs", entry.from === null ? "bg-accent text-text-2" : "bg-success-soft text-success-text")}>
          {status}
        </span>
        {entry.from === "environment" || editing ? null : (
          <>
            <button type="button" className={cn(plain, "text-xs")} onClick={() => setEditing(true)} aria-label={`${entry.from === null ? "Add" : "Replace"} ${entry.label} key`}>
              {entry.from === null ? "Add" : "Replace"}
            </button>
            {entry.from === "file" ? (
              <button type="button" className={cn(plain, "text-xs")} disabled={busy} onClick={() => void save(null)} aria-label={`Remove ${entry.label} key`}>
                Remove
              </button>
            ) : null}
          </>
        )}
      </div>
      {editing ? (
        <form
          aria-label={`${entry.label} key`}
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save(text);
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

/** Whether the page was served behind `teammates serve`'s sign-in, which writes a meta tag saying so. */
const behindSignIn = () => document.querySelector(`meta[name="${SIGN_IN_META}"]`) !== null;

/** Sign out of this server: the sign-in's own route, which clears its cookie and shows the sign-in page. */
function SignOut() {
  return (
    <ScreenSection title="Sign-in" description="This server keeps only a hash of its password, TEAMMATES_PASSWORD_HASH, set where teammates serve was started (never in .env.local). Make one with teammates hash-password. A new password, and every restart of teammates serve, signs everyone out.">
      <form method="post" action="sign-out" className="flex justify-end">
        <button type="submit" className={plain}>
          Sign out
        </button>
      </form>
    </ScreenSection>
  );
}
