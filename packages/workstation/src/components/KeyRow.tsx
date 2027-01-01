/**
 * One key, as the Settings screen and a plugin's panel both show it: whether it is set and where from,
 * the plugins that take it, and its Add, Replace and Remove. A key is written through the app kit's
 * keys route and never shown back.
 */
import { useState } from "react";
import { APP_ADMIN_KEYS_PATH, keySentTo, type ListedKey } from "@flow-state-dev/app/react";
import { errorText } from "@flow-state-dev/core/helpers";
import { useAppClient } from "../app";
import type { AppConnection } from "../lib/files";
import { titleOf } from "../lib/roster";
import { SEARCH_KEYS } from "../lib/search-keys";
import { cn } from "../lib/utils";
import { field, plain, primary } from "./TeammateForms";

/** What a key's row says was used: by the key set today, then by each other key or sign-in. */
export type KeyUsage = { readonly now: string; readonly earlier: readonly string[] };

/** What the app calls each of its own keys; another goes by its variable, whatever title its plugin gives it. */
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
  ...SEARCH_KEYS,
};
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
export function KeyRow({ entry, signIn, note, usage, onSaved }: { entry: ListedKey; signIn?: string; note?: string; usage?: KeyUsage; onSaved: () => void }) {
  const { connection } = useAppClient();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const label = KEY_LABELS[entry.name] ?? entry.name;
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
          {label === entry.name ? null : <p className="font-mono text-xs text-text-3">{entry.name}</p>}
          {entry.plugins?.map((by) => (
            <span key={by.plugin} data-key-plugin={by.plugin} className="block text-xs text-text-2">
              {`${titleOf(by.plugin)} uses it${by.title === undefined ? "" : ` and calls it "${by.title}"`}. ${keySentTo(by.sentTo)}`}
            </span>
          ))}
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
