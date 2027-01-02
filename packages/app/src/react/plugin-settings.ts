// FIX-3180 (epic FIX-3165).
/**
 * A plugin's settings page, drawn from its `package.json` → `flowState.config` alone:
 * the page never loads the plugin's code (the epic's ER-10). It reads through
 * the app kit's admin flow and saves through its action, which writes the
 * plugin's install scope (D2); it never touches a file itself.
 *
 * Fields are the suspension form's, classified per field (D1): one this can't
 * draw is shown read-only with its `settings.json` key, and every key the
 * page doesn't draw, nested ones included, is saved back as it was.
 */
import { createElement, useCallback, useState, type FormEvent, type ReactNode } from "react";
import { viewRef, type ViewRef } from "@flow-state-dev/client";
import { analyzeSettingsSchema, type SettingsField } from "@flow-state-dev/contracts/types/suspension";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { useAction, useView } from "@flow-state-dev/react";
import { failureOf, renderSchemaField } from "@flow-state-dev/react/internal";
import type { z } from "zod";
import {
  APP_ADMIN_CLEAR_FAILURE,
  APP_ADMIN_DISCOVER_VIEW,
  APP_ADMIN_FLOW,
  APP_ADMIN_SAVE,
  APP_ADMIN_SETTINGS_VIEW,
  type discoverAnswer,
  type DiscoveredPlugin,
  type LastFailureAnswer,
  type ListedPlugin,
  type PluginPutBack,
  type saveAnswer,
  type settingsAnswer,
} from "../admin/contract";

const SETTINGS: ViewRef = viewRef(APP_ADMIN_FLOW, APP_ADMIN_SETTINGS_VIEW);
const DISCOVER: ViewRef = viewRef(APP_ADMIN_FLOW, APP_ADMIN_DISCOVER_VIEW);

/** What {@link useAppSettings} reads. */
export interface AppSettings {
  /** Each plugin in the folder's scopes; `undefined` until the first read lands. */
  readonly plugins: readonly ListedPlugin[] | undefined;
  /** The app's own kit settings, by scope; `null` when the host named no kit. */
  readonly app: z.infer<typeof settingsAnswer>["app"] | undefined;
  /** Whether a settings or key file changed since the server started: a restart applies it. */
  readonly changed: boolean;
  /** The last start that failed, until cleared, with what a failed restart put back. */
  readonly lastFailure: LastFailureAnswer | null;
  /** Where the folder's settings are saved, built by the server; `undefined` until the first read lands. */
  readonly folderSettingsFile: string | undefined;
  /** Whether a git address may be staged here: the server is this machine's own. `false` until the first read lands. */
  readonly canStageGit: boolean;
  /** Whether the app offers plugins of its own, which {@link useDiscoveredPlugins} lists. `false` until the first read lands. */
  readonly canDiscover: boolean;
  /** Whether the folder is trusted, so a plugin installs into it. `false` until the first read lands. */
  readonly folderTrusted: boolean;
  /** Why the last read failed (the caller isn't the operator, say). */
  readonly failure: string | undefined;
  /** Read again now. */
  refresh(): void;
}

/** The app's settings through the admin flow: for a Settings screen listing a page per plugin. */
export function useAppSettings(): AppSettings {
  const read = useView(SETTINGS, {} as never);
  const value = read.value as z.infer<typeof settingsAnswer> | undefined;
  return {
    plugins: value?.plugins,
    app: value?.app,
    changed: value?.changed ?? false,
    lastFailure: value?.lastFailure ?? null,
    folderSettingsFile: value?.folderSettingsFile,
    canStageGit: value?.canStageGit ?? false,
    canDiscover: value?.canDiscover ?? false,
    folderTrusted: value?.folderTrusted ?? false,
    failure: read.stale ? (read.failure?.message ?? "The settings didn't load.") : undefined,
    refresh: read.refresh,
  };
}

/** The plugins the app's own checkout offers, read while this is mounted: `plugins` is `undefined` until the first read lands, `failure` why the last one failed. */
export function useDiscoveredPlugins(): { readonly plugins: readonly DiscoveredPlugin[] | undefined; readonly failure: string | undefined } {
  const read = useView(DISCOVER, {} as never);
  return {
    plugins: (read.value as z.infer<typeof discoverAnswer> | undefined)?.plugins,
    failure: read.stale ? (read.failure?.message ?? "The plugins didn't load.") : undefined,
  };
}

/** Props for {@link SettingsStatus}: what `useAppSettings` read. */
export interface SettingsStatusProps {
  readonly changed: boolean;
  readonly lastFailure: AppSettings["lastFailure"];
  /** Called once Dismiss has cleared the failure: read the settings again. */
  readonly onCleared?: () => void;
  /**
   * The app's restart: with it, a waiting change offers *Restart now*, which
   * calls it. It resolves once the new server answers, or rejects with why
   * not, which the line shows. The restart itself, and the wait, are the app's.
   */
  readonly onRestart?: () => Promise<void>;
}

/**
 * The line a Settings screen shows once, above its pages: that a change waits
 * for a restart (with *Restart now*, given `onRestart`), and the last start
 * that failed, with Dismiss. When a failed restart put settings back, it names
 * each setting put back (never its value), when those settings were saved,
 * and where the version that failed is kept; and each plugin it left off.
 */
export function SettingsStatus({ changed, lastFailure, onCleared, onRestart }: SettingsStatusProps): ReactNode {
  const { execute } = useAction({ flowKind: APP_ADMIN_FLOW, action: APP_ADMIN_CLEAR_FAILURE, result: true });
  const [restarting, setRestarting] = useState(false);
  const [problem, setProblem] = useState<string>();
  const dismiss = async () => {
    await execute({}, oneOffSessionId());
    onCleared?.();
  };
  const restart = async () => {
    setRestarting(true);
    setProblem(undefined);
    try {
      await onRestart!();
    } catch (error) {
      setProblem(failureOf(error).message);
    } finally {
      setRestarting(false);
    }
  };
  return createElement(
    "div",
    { "data-settings-status": "" },
    changed
      ? createElement(
          "div",
          { role: "status", "data-changed": "" },
          createElement("p", null, "Settings changed since this server started. Restart to apply them."),
          onRestart === undefined ? null : createElement("button", { type: "button", disabled: restarting, onClick: () => void restart() }, restarting ? "Restarting…" : "Restart now"),
        )
      : null,
    problem === undefined ? null : createElement("p", { role: "alert", "data-restart-problem": "" }, problem),
    lastFailure === null
      ? null
      : createElement(
          "div",
          { role: "alert", "data-last-failure": "" },
          createElement("p", null, `The last start failed at ${lastFailure.at}: ${lastFailure.message}`),
          ...(lastFailure.rolledBack ?? []).map((file) =>
            createElement(
              "p",
              { key: file.file, "data-rolled-back": file.scope },
              `Put back ${file.settings === null ? "the whole file" : file.settings.join(", ")} in ${file.file} as it was at ${file.savedAt}.${file.failedCopy === null ? "" : ` The version that failed is kept in ${file.failedCopy}.`}`,
            ),
          ),
          ...(lastFailure.plugins ?? []).map((plugin) =>
            createElement("p", { key: `${plugin.scope}/${plugin.name}`, "data-plugin-put-back": plugin.outcome }, pluginPutBackLine(plugin)),
          ),
          lastFailure.retry === undefined
            ? null
            : createElement("p", { "data-retry-failed": "" }, `Starting once more failed too, at ${lastFailure.retry.at}: ${lastFailure.retry.message}`),
          createElement("button", { type: "button", onClick: () => void dismiss() }, "Dismiss"),
        ),
  );
}

/** One plugin a failed restart left off, as a sentence. */
function pluginPutBackLine({ scope, name, outcome }: PluginPutBack): string {
  if (outcome === "off") return `Turned off plugin ${name} (${scope}): it was enabled since the last good start.`;
  if (outcome === "replaced") return `Left plugin ${name} (${scope}) off: its files changed since the last good start.`;
  return `Plugin ${name} (${scope}) was removed, not restored: its files are gone.`;
}

/** Props for {@link PluginSettingsPage}. */
export interface PluginSettingsPageProps {
  /** The plugin, as `useAppSettings().plugins` lists it. */
  readonly listed: ListedPlugin;
  /** Called after a save: read the settings again (`useAppSettings().refresh`). */
  readonly onSaved?: () => void;
}

type Draft = Record<string, unknown>;

function isRecord(value: unknown): value is Draft {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The value to save from what was typed: a number's text as a number, a list's
 * lines as items, an emptied field unset. Keys no field draws are kept.
 */
function readBack(fields: readonly SettingsField[], draft: Draft): Draft {
  const out: Draft = { ...draft };
  for (const field of fields) {
    const typed = out[field.key];
    if (field.kind === "object") {
      const nested = readBack(field.fields ?? [], isRecord(typed) ? typed : {});
      if (Object.keys(nested).length === 0) delete out[field.key];
      else out[field.key] = nested;
    } else if (typeof typed !== "string") {
      continue;
    } else if (field.kind === "list") {
      const items = typed.split("\n").map((line) => line.trim()).filter((line) => line !== "");
      if (items.length === 0) delete out[field.key];
      else out[field.key] = field.itemKind === "number" ? items.map((item) => (Number.isFinite(Number(item)) ? Number(item) : item)) : items;
    } else if (typed.trim() === "") {
      delete out[field.key];
    } else if (field.kind === "number") {
      // Text that isn't a number is sent as typed, so the plugin's schema names the field.
      out[field.key] = Number.isFinite(Number(typed)) ? Number(typed) : typed;
    }
  }
  return out;
}

/** The note a plugin that can't be edited shows in place of its fields. */
function notice(text: string): ReactNode {
  return createElement("p", { role: "status", style: { fontSize: 13, opacity: 0.8 } }, text);
}

/**
 * One plugin's settings page: its fields from `package.json` → `flowState.config`, its
 * scope's saved value, and Save. It reads nothing itself: the screen reads
 * `useAppSettings()` once and hands each plugin in. A plugin in a folder the operator hasn't
 * trusted is shown as untrusted, with no fields.
 */
export function PluginSettingsPage({ listed, onSaved }: PluginSettingsPageProps): ReactNode {
  const plugin = listed.name;
  // Kept here, not in the form: a save refreshes the value, which starts the form again.
  const [needsInit, setNeedsInit] = useState(false);
  const heading = createElement("h3", { style: { margin: "0 0 8px 0" } }, plugin);
  let body: ReactNode;
  if (listed.state === "untrusted") {
    body = notice(`Untrusted: ${plugin} is in a folder you haven't trusted, so its settings aren't read. Trust the folder with init to edit them.`);
  } else if (listed.state !== "ready") {
    body = notice(listed.problem ?? `${plugin} is ${listed.state}.`);
  } else {
    const fields = analyzeSettingsSchema(listed.config ?? undefined);
    body =
      fields === null || fields.length === 0
        ? notice(`${plugin} has no settings.`)
        : createElement(SettingsForm, {
            key: `${listed.scope}:${JSON.stringify(listed.value)}`,
            listed,
            fields,
            onSaved: (saved: boolean) => {
              setNeedsInit(saved);
              onSaved?.();
            },
          });
  }
  return createElement(
    "section",
    { "data-plugin": plugin, "data-scope": listed.scope, "data-state": listed.state },
    heading,
    createElement("p", { style: { fontSize: 11, opacity: 0.7, margin: "0 0 8px 0" } }, `Saved in the ${listed.scope === "user" ? "user" : "folder"} settings.json under "${listed.key}".`),
    body,
    needsInit
      ? createElement("p", { role: "status", "data-needs-init": "" }, "Saved. A field that runs on this machine applies from the next start only once `init` confirms it on this machine.")
      : null,
  );
}

/** The form over one ready plugin. Keyed by its saved value, so a save anywhere starts it again from what was saved. */
function SettingsForm({ listed, fields, onSaved }: { listed: ListedPlugin; fields: SettingsField[]; onSaved: (needsInit: boolean) => void }): ReactNode {
  const [draft, setDraft] = useState<Draft>(() => (isRecord(listed.value) ? structuredClone(listed.value) : {}));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const { execute } = useAction({ flowKind: APP_ADMIN_FLOW, action: APP_ADMIN_SAVE, result: true });
  const setField = useCallback((key: string, next: unknown) => setDraft((before) => ({ ...before, [key]: next })), []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await execute({ plugin: listed.name, scope: listed.scope, value: readBack(fields, draft) }, oneOffSessionId());
      if (result.status !== "completed") throw new Error(result.error?.message ?? `The save ended ${result.status}.`);
      onSaved((result.output as z.infer<typeof saveAnswer>).needsInit);
    } catch (error) {
      setProblem(failureOf(error).message);
    } finally {
      setBusy(false);
    }
  };

  return createElement(
    "form",
    { onSubmit: submit },
    ...fields.map((field) => renderSchemaField(field, draft, setField, undefined, { path: listed.key })),
    problem === undefined ? null : createElement("p", { role: "alert", style: { color: "red", fontSize: 12 } }, problem),
    createElement("button", { type: "submit", disabled: busy }, busy ? "Saving…" : "Save"),
  );
}
