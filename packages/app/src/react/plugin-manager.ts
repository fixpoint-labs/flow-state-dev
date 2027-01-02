// FIX-3227 (ER-8): the Plugins screen and the one approve view. FIX-3161 D1: the steps as one hook.
/**
 * The Plugins screen: each plugin `useAppSettings` lists, what can be done
 * with it, and a pack upload (and, where the server is this machine's own, a
 * git address) that stages a plugin for preview. Nothing changes on a click:
 * each change joins a batch the operator sees in {@link PluginApproval}, and
 * approving it makes the batch's changes through the app kit's guarded admin
 * flow (at most one Apply, named by the hash its preview showed), then asks
 * the app for one restart, which applies them. Export downloads a plugin's
 * enabled tree as it is.
 *
 * The steps (stage, preview into an install, approve by hash, restart, export) are
 * {@link usePluginChanges}, which any other place that approves a plugin
 * calls too, so there is one way to stage and one Apply. A draft Plugin
 * Builder wrote previews with each file's lines and what its code reaches,
 * and its approval waits for the operator's tick while that reach isn't empty.
 */
import { createElement, useEffect, useRef, useState, type ReactNode } from "react";
import { errorText, oneOffSessionId } from "@flow-state-dev/core/helpers";
import { useAction, useFlowContext } from "@flow-state-dev/react";
import { failureOf } from "@flow-state-dev/react/internal";
import {
  PLUGIN_PACK_EXTENSION,
  APP_ADMIN_GUARDED_FLOW,
  APP_PLUGIN_APPLY,
  APP_PLUGIN_OFF,
  APP_PLUGIN_ON,
  APP_PLUGIN_PREVIEW,
  APP_PLUGIN_EXPORT_PATH,
  APP_PLUGIN_REMOVE,
  APP_PLUGIN_STAGE,
  APP_PLUGIN_UPDATES,
  APP_PLUGIN_UPLOAD_PATH,
  keyRequestLine,
  type ListedPlugin,
  type PluginKey,
  type PluginReach,
  type DependencyShownAnswer,
  type PluginLibraryAnswer,
  type DraftChange,
  type PreviewAnswer,
  type TurnOnAnswer,
} from "../admin/contract";
import type { AppSettings } from "./plugin-settings";

/**
 * One file a plugin change brings in: `RunChanges`' file shape. `added` and `removed` are its
 * line counts, `null` when not counted: an install's preview lists its files, not their lines.
 */
export type PluginChangeFile = { readonly path: string; readonly added: number | null; readonly removed: number | null };

/** Which plugin a change is to. */
type Named = { readonly scope: ListedPlugin["scope"]; readonly name: string };

/** A change's plugin, with its icon as the server read it, when it has one. */
type Shown = Named & { readonly icon?: string };

/**
 * A staged draft's own part of its install: the installed hash it is diffed against (`null`: none),
 * each changed file's lines, and what its code reaches. The preview's answer, never the draft's card.
 */
export type PluginDraftShown = { readonly base: string | null; readonly changes: readonly DraftChange[]; readonly reach: PluginReach };

/** A plugin of the app's own checkout, by the name `useDiscoveredPlugins` lists, and the scope it lands in. */
type OfferedSource = { readonly offered: string; readonly scope: ListedPlugin["scope"] };

/** What a page stages an install from: a pack the operator picked, a git address, or a plugin the app's own checkout offers. */
export type PluginInstallSource = File | { readonly git: string } | OfferedSource;

/**
 * One change in a batch: an install of the staged tree (Apply, by the hash its preview showed), with
 * `draft` when Plugin Builder wrote it; turning a plugin on (by the hash its tree showed); turning one
 * off; removing one.
 */
export type PluginChange =
  | (Shown & {
      readonly kind: "install";
      /**
       * What it was staged from, so its approval can stage it again: the server's one slot holds only
       * the last plugin staged, and a batch can hold several. Absent, it is what the slot holds.
       */
      readonly from?: PluginInstallSource;
      readonly version: string;
      readonly hash: string;
      readonly source: string;
      readonly replaces?: string;
      /** The keys it takes: each is set in the app's settings, never here. */
      readonly keys?: readonly PluginKey[];
      readonly files: readonly PluginChangeFile[];
      readonly draft?: PluginDraftShown;
      /** It replaces a copy Plugin Builder or a person changed: the approval says so. */
      readonly replacesChanges?: boolean;
      /** Each plugin it pulls in, installed or turned on by the same Apply, which names each hash. */
      readonly dependencies?: readonly DependencyShownAnswer[];
      /** Each folder dependency it waits on: it won't load until that plugin is installed and on. */
      readonly waiting?: readonly { readonly name: string; readonly from: string; readonly by: string }[];
      /** The libraries its lockfile installs after Apply, each marked when it carries an install script. */
      readonly libraries?: readonly PluginLibraryAnswer[];
      /** Whether safe mode is on: install scripts run only for the plugins in `scripts`. */
      readonly safeMode?: boolean;
      /** The plugins (it, or one it pulls in) whose script switch is on: Apply names them. */
      readonly scripts?: readonly string[];
    })
  | (Shown & { readonly kind: "on"; readonly keys?: readonly PluginKey[]; readonly hash: string; readonly files: readonly PluginChangeFile[] })
  | (Shown & {
      readonly kind: "off" | "remove";
      /** The enabled plugins that stop loading with it. */
      readonly stopsLoading?: readonly string[];
      /** For a remove: the plugins its listing offered, removed with it. */
      readonly alsoRemove?: readonly string[];
    });

/** Props for {@link PluginApproval}. */
export interface PluginApprovalProps {
  /** The batch, in the order its changes are made. */
  readonly changes: readonly PluginChange[];
  /** The changes are being made: Approve and Discard wait. */
  readonly busy?: boolean;
  /** Why the last approval stopped. */
  readonly problem?: string;
  /** Whether approving also restarts: the button says so. */
  readonly restarts?: boolean;
  /** The app's name, as a draft that reaches nothing says it: *Reaches nothing outside Workstation*. Default `"the app"`. */
  readonly appName?: string;
  readonly onApprove: () => void;
  readonly onDiscard: () => void;
  /** A change the operator changed on the card (an install's script switch); without it, the switches are shown and can't be changed. */
  readonly onChange?: (change: PluginChange) => void;
}

/** The reach a tick must acknowledge: outside the app. The host libraries a plugin uses are inside it, so they are listed, never ticked. */
const OUTSIDE: readonly (keyof PluginReach)[] = ["network", "machine", "env"];

/** Whether `change` reaches anything outside the app, so its approval waits for the tick. */
const reachesOutside = (change: PluginChange) => change.kind === "install" && change.draft !== undefined && OUTSIDE.some((part) => change.draft!.reach[part].length > 0);

/** A draft's changed file: its path and status, and its lines, or a note for a bundle the host built. */
function draftFileLine(change: DraftChange): ReactNode {
  return createElement(
    "li",
    { key: change.path, "data-file": change.path, "data-change": change.status },
    `${change.path} (${change.status})`,
    change.builtHere
      ? createElement("p", null, "Built here from the draft's code; its lines aren't shown.")
      : createElement("pre", null, change.patch, change.cut ? "\n… cut: the rest of this file's changes aren't shown." : ""),
  );
}

/** What a draft's code reaches, each with its file and line: outside the app first, then the host libraries it uses. */
function reachList(reach: PluginReach, appName: string): ReactNode {
  const findings = (["network", "machine", "env", "libraries"] as const).flatMap((part) => reach[part].map((finding) => ({ part, finding })));
  const outside = OUTSIDE.some((part) => reach[part].length > 0);
  return createElement(
    "div",
    { "data-reach": "" },
    outside ? createElement("p", null, `What this plugin's code can reach outside ${appName}, read from its code:`) : createElement("p", { "data-reach-none": "" }, `Reaches nothing outside ${appName}`),
    findings.length === 0
      ? null
      : createElement(
          "ul",
          null,
          ...findings.map(({ part, finding }, at) => createElement("li", { key: `${part}:${at}`, "data-reach-finding": part }, `${finding.what} (${finding.file}:${finding.line})`)),
        ),
  );
}

/**
 * The plugins an install pulls in, each with its hash, who needs it, where it comes from and its
 * files, and the folder dependencies it waits on that `batch` doesn't bring: on the install's own card, approved with it.
 */
function dependencyList(change: Extract<PluginChange, { kind: "install" }>, batch: readonly PluginChange[]): ReactNode {
  const dependencies = change.dependencies ?? [];
  // One the same batch installs or turns on is there by the restart.
  const waiting = (change.waiting ?? []).filter(({ name }) => !batch.some((other) => other.name === name && (other.kind === "install" || other.kind === "on")));
  if (dependencies.length === 0 && waiting.length === 0) return null;
  return createElement(
    "div",
    null,
    ...dependencies.map((dependency) =>
      createElement(
        "section",
        { key: dependency.name, "data-dependency": dependency.name },
        createElement("h5", null, `${dependency.turnsOn ? "Turns on" : "Pulls in"} ${dependency.name} ${dependency.version}, needed by ${dependency.pulledInBy.join(", ")}`),
        createElement("p", { "data-hash": dependency.hash }, `Tree hash ${dependency.hash}`),
        dependency.replaces === undefined ? null : createElement("p", { "data-replaces": dependency.replaces }, `Replaces the tree enabled at ${dependency.replaces}`),
        dependency.source === undefined ? null : createElement("p", null, `From ${dependency.source}`),
        keyList(dependency.name, dependency.keys),
        dependency.turnsOn ? null : createElement("ul", null, ...dependency.files.map((path) => fileLine({ path, added: null, removed: null }, "install"))),
      ),
    ),
    ...waiting.map(({ name, from, by }) =>
      createElement("p", { key: `waiting:${name}`, "data-waiting": name, role: "note" }, `${by} needs ${name} (${from}), which isn't installed and on: it won't load until it is.`),
    ),
  );
}

/**
 * The libraries of each tree an install enables, each marked when it carries an install script,
 * and with safe mode on a switch per plugin whose libraries carry one: on, Apply lets them run.
 */
function libraryList(change: Extract<PluginChange, { kind: "install" }>, busy: boolean, onChange: PluginApprovalProps["onChange"]): ReactNode {
  const trees = [{ name: change.name, libraries: change.libraries ?? [] }, ...(change.dependencies ?? []).map((dependency) => ({ name: dependency.name, libraries: dependency.libraries ?? [] }))].filter((tree) => tree.libraries.length > 0);
  if (trees.length === 0) return null;
  const scripts = change.scripts ?? [];
  const scripted = trees.filter((tree) => tree.libraries.some((library) => library.installScript));
  return createElement(
    "div",
    { "data-libraries": "" },
    ...trees.map((tree) =>
      createElement(
        "section",
        { key: tree.name },
        createElement("p", null, `${tree.name}'s libraries, installed from its lockfile after Apply:`),
        createElement(
          "ul",
          null,
          ...tree.libraries.map((library) =>
            createElement("li", { key: library.name, "data-library": library.name, ...(library.installScript ? { "data-install-script": "" } : {}) }, `${library.name} ${library.version}${library.installScript ? " (install script)" : ""}`),
          ),
        ),
        change.safeMode === true && scripted.includes(tree)
          ? createElement(
              "label",
              { "data-scripts-switch": tree.name },
              createElement("input", {
                type: "checkbox",
                checked: scripts.includes(tree.name),
                disabled: busy || onChange === undefined,
                onChange: (event: { currentTarget: HTMLInputElement }) =>
                  onChange?.({ ...change, scripts: event.currentTarget.checked ? [...scripts, tree.name] : scripts.filter((name) => name !== tree.name) }),
              }),
              ` Allow install scripts for ${tree.name}`,
            )
          : null,
      ),
    ),
    scripted.length === 0
      ? null
      : createElement("p", { role: "note" }, change.safeMode === true ? "Safe mode is on: install scripts stay off unless you allow them for a plugin." : "Safe mode is off: every install script runs."),
  );
}

/**
 * A plugin's icon, in an `<img>` so nothing in it runs or loads, or the same plug for every plugin
 * without one. Decoration beside its name, which says which plugin it is.
 */
function pluginIcon(icon: string | undefined): ReactNode {
  if (icon !== undefined) return createElement("img", { src: icon, alt: "", width: 24, height: 24, "data-plugin-icon": "own" });
  return createElement(
    "svg",
    { viewBox: "0 0 24 24", width: 24, height: 24, "aria-hidden": true, "data-plugin-icon": "none", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" },
    createElement("path", { d: "M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" }),
  );
}

/** The keys `plugin` takes, each with where it says it sends it: the plugin's word, so the line says whose. */
function keyList(plugin: string, keys: readonly PluginKey[] | undefined): ReactNode {
  if (keys === undefined || keys.length === 0) return null;
  return createElement(
    "ul",
    { "data-plugin-keys": plugin },
    ...keys.map((key) =>
      createElement("li", { key: key.name, "data-key": key.name }, `${plugin} ${keyRequestLine(key)}`),
    ),
  );
}

/** What a change does, as a heading. */
function changeTitle(change: PluginChange): string {
  if (change.kind === "install") return `Install ${change.name} ${change.version} (${change.scope})`;
  if (change.kind === "on") return `Turn on ${change.name} (${change.scope})`;
  if (change.kind === "off") return `Turn off ${change.name} (${change.scope}): its files stay`;
  if (change.alsoRemove !== undefined && change.alsoRemove.length > 0) return `Remove ${change.name} (${change.scope}) with ${change.alsoRemove.join(", ")}: their files are deleted`;
  return `Remove ${change.name} (${change.scope}): its files are deleted`;
}

/** A shown tree's files as change lines: the plugin's own, then each working-root file it reads, marked as the folder's. */
function shownFiles(shown: { readonly files: readonly string[]; readonly workingRootFiles: readonly string[] }): PluginChangeFile[] {
  return [...shown.files, ...shown.workingRootFiles.map((file) => `this folder: ${file}`)].map((path) => ({ path, added: null, removed: null }));
}

/** One file's line: its path, what happens to it, and its line counts when counted. */
function fileLine(file: PluginChangeFile, kind: PluginChange["kind"]): ReactNode {
  const counts = file.added === null || file.removed === null ? "" : ` +${file.added} −${file.removed}`;
  const label = kind === "install" ? "added" : "in tree";
  const dataChange = kind === "install" ? "added" : "in-tree";
  return createElement("li", { key: file.path, "data-file": file.path, "data-change": dataChange }, `${file.path} (${label}${counts})`);
}

/**
 * The one view a plugin batch is approved in: each change, and for a tree it enables, the tree's
 * hash, what it replaces, where it came from and every file in it, which an install adds. Plugin
 * code runs with the operator's rights after the restart, so the view says so.
 */
export function PluginApproval({ changes, busy = false, problem, restarts = false, appName = "the app", onApprove, onDiscard, onChange }: PluginApprovalProps): ReactNode {
  const runsCode = changes.some((change) => change.kind === "install" || change.kind === "on");
  // The trees the tick is for, by hash: a tree staged again after the tick needs its own.
  const toTick = changes.flatMap((change) => (reachesOutside(change) && change.kind === "install" ? [change.hash] : [])).join(" ");
  const needsTick = toTick !== "";
  // Attention, not authority: the tick holds this page's Approve only; Apply's action is unchanged.
  const [tickedFor, setTickedFor] = useState<string>();
  const ticked = tickedFor === toTick;
  return createElement(
    "div",
    { "data-plugin-approval": "", role: "region", "aria-label": "Changes to approve" },
    ...changes.map((change) =>
      createElement(
        "section",
        { key: `${change.kind}:${change.scope}/${change.name}`, "data-change-kind": change.kind, "data-plugin": change.name },
        createElement("h4", null, pluginIcon(change.icon), changeTitle(change)),
        change.kind === "install" || change.kind === "on"
          ? createElement(
              "div",
              null,
              createElement("p", { "data-hash": change.hash }, `Tree hash ${change.hash}`),
              change.kind === "install" && change.replaces !== undefined ? createElement("p", { "data-replaces": change.replaces }, `Replaces the tree enabled at ${change.replaces}`) : null,
              change.kind === "install" && change.replacesChanges === true ? createElement("p", { "data-replaces-changes": "", role: "note" }, `${change.name} was changed here. This replaces those changes.`) : null,
              change.kind === "install" ? createElement("p", null, `From ${change.source}`) : null,
              keyList(change.name, change.keys),
              change.kind === "install" && change.draft !== undefined
                ? createElement(
                    "div",
                    null,
                    reachList(change.draft.reach, appName),
                    createElement("p", null, change.draft.base === null ? "New: nothing of this name is installed there." : `Against the installed tree ${change.draft.base}`),
                    createElement("ul", null, ...change.draft.changes.map(draftFileLine)),
                  )
                : createElement("ul", null, ...change.files.map((file) => fileLine(file, change.kind))),
              change.kind === "install" ? dependencyList(change, changes) : null,
              change.kind === "install" ? libraryList(change, busy, onChange) : null,
            )
          : change.stopsLoading !== undefined && change.stopsLoading.length > 0
            ? createElement("p", { "data-stops-loading": "", role: "note" }, `${change.stopsLoading.join(", ")} ${change.stopsLoading.length === 1 ? "stops" : "stop"} loading with it.`)
            : null,
      ),
    ),
    runsCode ? createElement("p", { role: "note" }, "A plugin's code runs on this machine, with your rights, from the next start.") : null,
    needsTick
      ? createElement(
          "label",
          { "data-reach-tick": "" },
          createElement("input", { type: "checkbox", checked: ticked, disabled: busy, onChange: (event: { currentTarget: HTMLInputElement }) => setTickedFor(event.currentTarget.checked ? toTick : undefined) }),
          " I've read what this plugin can reach",
        )
      : null,
    problem === undefined ? null : createElement("p", { role: "alert", "data-approval-problem": "" }, problem),
    createElement("button", { type: "button", "data-approve": "", disabled: busy || (needsTick && !ticked), onClick: onApprove }, busy ? "Applying…" : restarts ? "Approve and restart" : "Approve"),
    createElement("button", { type: "button", disabled: busy, onClick: onDiscard }, "Discard"),
  );
}

/** Props for {@link PluginManager}. */
export interface PluginManagerProps {
  /** What `useAppSettings()` read: the plugin list, and whether git and an install are offered. */
  readonly settings: AppSettings;
  /**
   * The app's restart, as `SettingsStatus` takes it: an approved batch ends with it. It resolves
   * once the new server answers, or rejects with why not. Without it, the screen says a restart
   * applies the batch.
   */
  readonly onRestart?: () => Promise<void>;
  /**
   * Open at what another window staged (a pack dropped on the desktop): on mount the screen previews
   * the staged tree and puts it in the batch as its install, behind the same one Approve.
   */
  readonly openPreview?: boolean;
  /** The app's name, as {@link PluginApproval} says it. */
  readonly appName?: string;
}

/** What a plugin's row offers: one of these, by where the start puts it, or a remove with what add pulled in for it. */
type Offer = "Turn off" | "Turn on" | "Remove" | "Export" | `Remove with ${string}`;

/**
 * What each plugin's row offers: an enabled one, off, remove and export; an enabled one whose files
 * don't read (`unreadable`), off and remove; any other, on and remove; an untrusted one, nothing.
 * Beside Remove, a remove with the plugins its listing offers with it, when it offers any.
 */
function offers(listed: ListedPlugin): readonly Offer[] {
  if (listed.state === "untrusted") return [];
  // Its folder is its author's: unlinked from here, never removed or exported.
  if (listed.developer === true) return ["Turn off"];
  const removes: Offer[] = listed.removeOffers === undefined || listed.removeOffers.length === 0 ? ["Remove"] : ["Remove", `Remove with ${listed.removeOffers.join(", ")}`];
  if (listed.state === "ready") return ["Turn off", ...removes, "Export"];
  if (listed.state === "unreadable") return ["Turn off", ...removes];
  return ["Turn on", ...removes];
}

/** A guarded action, as one call that answers its output or throws its reason, in the server's words when it refused the request. */
function useGuarded<O>(action: string): (input: unknown) => Promise<O> {
  const { execute } = useAction({ flowKind: APP_ADMIN_GUARDED_FLOW, action, result: true });
  return async (input) => {
    const result = await execute(input, oneOffSessionId()).catch((error: unknown) => {
      throw new Error(failureOf(error).message, { cause: error });
    });
    if (result.status !== "completed") throw new Error(result.error?.message ?? `${action} ended ${result.status}.`);
    return result.output as O;
  };
}

/**
 * Why a git address isn't sent, or `undefined` to send it: the server keeps an action's input, so the
 * page fails closed on anything that could hold a credential. It refuses whitespace and invisible
 * characters, a `scheme://` address that doesn't parse or carries a password or a non-ssh user, and,
 * without `://`, a user part holding `:` or `/` (`https:/user:token@…`, `user:token@host:path`).
 * An ssh address's user (`git@…`, `ssh://git@…`) is no credential.
 */
function unsendableGit(git: string): string | undefined {
  const unusable = "This isn't a usable git address. Check it and try again: the server keeps what is sent.";
  const credential = "This git address carries a credential. Remove it: the server keeps what is sent, and fetches with this machine's own git login.";
  if (/[\s\p{Cc}\p{Cf}]/u.test(git)) return unusable;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(git)) {
    const at = git.lastIndexOf("@");
    return at !== -1 && /[:/]/.test(git.slice(0, at)) ? credential : undefined;
  }
  let url: URL;
  try {
    url = new URL(git);
  } catch {
    return unusable;
  }
  if (url.password !== "" || (url.protocol !== "ssh:" && url.username !== "")) return credential;
  return undefined;
}

/** A route's refusal, in the words its body gives. */
async function refusal(response: Response, what: string): Promise<Error> {
  const body = (await response.json().catch(() => undefined)) as { message?: unknown; error?: { message?: unknown } } | undefined;
  const message = typeof body?.message === "string" ? body.message : typeof body?.error?.message === "string" ? body.error.message : undefined;
  return new Error(message ?? `${what} failed (${response.status}).`);
}

/** What the guarded stage takes: a git address, a draft Plugin Builder wrote and the scope it lands in, or a plugin the app's own checkout offers. */
export type PluginStageSource = { readonly git: string } | OfferedSource | { readonly draft: string; readonly scope: ListedPlugin["scope"] };

/** How {@link PluginChangeSteps.approve} ended. */
export interface PluginApproveOutcome {
  /** The changes not made, from the one that stopped; empty once every change is made. */
  readonly left: readonly PluginChange[];
  /** Why it stopped, or why the restart after every change failed. */
  readonly problem?: string;
  /** Every change is made and waits for a restart: there is none to call, or it failed. */
  readonly restartNeeded: boolean;
}

/** The plugin steps {@link usePluginChanges} answers. Each rejects with the server's own words. */
export interface PluginChangeSteps {
  /** Stage `source` into the folder's one preview slot, through the guarded stage, and answer where it came from, as {@link PluginChangeSteps.stagedInstall} names it while the slot still holds it. A git address carrying a credential never leaves the page. */
  stage(source: PluginStageSource): Promise<string>;
  /** Stage a picked pack through the upload route. */
  upload(file: File): Promise<void>;
  /**
   * The staged tree, previewed, as an install: Apply names its hash and lands it in its scope (a
   * draft's or an offered plugin's own, else the folder). With `from`, that is staged first, and the install keeps it, so
   * several can wait in one batch.
   */
  stagedInstall(from?: PluginInstallSource): Promise<PluginChange & { kind: "install" }>;
  /** An installed plugin's tree as it is now, shown and not enabled, as a turn-on its approval enables by that hash. */
  shownTurnOn(named: Named): Promise<PluginChange & { kind: "on" }>;
  /** Make `batch`'s changes in order (an install by its hash, staged again when another has taken the slot since), then the app's restart. Resolves how it ended; never rejects. */
  approve(batch: readonly PluginChange[]): Promise<PluginApproveOutcome>;
  /** Turn an installed plugin's automatic updates on or off, from the next start. Saved at once: it changes nothing that runs. */
  setUpdates(named: Named, on: boolean): Promise<void>;
  /** Download an installed plugin's enabled tree as a pack, under the file name the server gives it. */
  exportPlugin(named: Named): Promise<void>;
}

/**
 * The plugin steps, on the page's one client (which sends the start secret with every guarded
 * request): stage, preview into an install, approve by hash, then `onRestart`. The Plugins screen
 * and any other place a plugin is approved call this, so a plugin has one stage and one Apply.
 *
 * @param onRestart The app's restart, as {@link PluginManagerProps.onRestart} takes it.
 */
export function usePluginChanges(onRestart?: () => Promise<void>): PluginChangeSteps {
  const { baseUrl = "", fetcher = (input, init) => fetch(input, init) } = useFlowContext();
  const preview = useGuarded<PreviewAnswer>(APP_PLUGIN_PREVIEW);
  const apply = useGuarded(APP_PLUGIN_APPLY);
  const turnOn = useGuarded<TurnOnAnswer>(APP_PLUGIN_ON);
  const turnOff = useGuarded(APP_PLUGIN_OFF);
  const remove = useGuarded(APP_PLUGIN_REMOVE);
  const setUpdates = useGuarded(APP_PLUGIN_UPDATES);
  const stageAction = useGuarded<{ source: string }>(APP_PLUGIN_STAGE);
  /** What this page last staged and hasn't applied: that install needs no second stage. */
  const inSlot = useRef<PluginInstallSource>(undefined);
  const stage: PluginChangeSteps["stage"] = async (source) => {
    if ("git" in source) {
      const unsendable = unsendableGit(source.git);
      if (unsendable !== undefined) throw new Error(unsendable);
    }
    const staged = await stageAction("git" in source ? { git: source.git } : "offered" in source ? { offered: source.offered, scope: source.scope } : { draft: source.draft, scope: source.scope });
    return staged.source;
  };
  const upload: PluginChangeSteps["upload"] = async (file) => {
    const sent = await fetcher(`${baseUrl.replace(/\/+$/, "")}${APP_PLUGIN_UPLOAD_PATH}?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: file,
    });
    if (!sent.ok) throw await refusal(sent, "The upload");
  };
  const stagedInstall: PluginChangeSteps["stagedInstall"] = async (from) => {
    if (from instanceof File) await upload(from);
    else if (from !== undefined) await stage(from);
    inSlot.current = from;
    const shown = await preview({});
    if (!shown.ok) throw new Error(shown.reason);
    const scope = shown.draft?.scope ?? shown.offered?.scope ?? "folder";
    const replaces = shown.replaces[scope];
    return {
      kind: "install",
      ...(from === undefined ? {} : { from }),
      scope,
      name: shown.name,
      version: shown.version,
      ...(shown.icon === undefined ? {} : { icon: shown.icon }),
      hash: shown.hash,
      source: shown.source,
      ...(shown.keys === undefined ? {} : { keys: shown.keys }),
      ...(replaces === undefined ? {} : { replaces }),
      files: shownFiles(shown),
      ...(shown.draft === undefined ? {} : { draft: { base: shown.draft.base, changes: shown.draft.changes, reach: shown.draft.reach } }),
      ...(shown.offered?.replacesChanges === true ? { replacesChanges: true } : {}),
      ...(shown.dependencies === undefined ? {} : { dependencies: shown.dependencies }),
      ...(shown.waiting === undefined ? {} : { waiting: shown.waiting }),
      ...(shown.libraries === undefined ? {} : { libraries: shown.libraries }),
      safeMode: shown.safeMode,
      // Each switch as its enable stored it for the same tree.
      scripts: [...(shown.scriptsAllowed === true ? [shown.name] : []), ...(shown.dependencies ?? []).filter((dependency) => dependency.scriptsAllowed === true).map((dependency) => dependency.name)],
    };
  };
  return {
    stage,
    upload,
    stagedInstall,
    shownTurnOn: async (named) => {
      // Shown, not enabled: the tree as it is now, and its hash, which the approval enables.
      const shown = await turnOn(named);
      return { kind: "on", ...named, ...(shown.icon === undefined ? {} : { icon: shown.icon }), ...(shown.keys === undefined ? {} : { keys: shown.keys }), hash: shown.hash, files: shownFiles(shown) };
    },
    setUpdates: async ({ scope, name }, on) => void (await setUpdates({ scope, name, on })),
    exportPlugin: async ({ scope, name }) => {
      const got = await fetcher(`${baseUrl.replace(/\/+$/, "")}${APP_PLUGIN_EXPORT_PATH}?scope=${scope}&name=${encodeURIComponent(name)}`);
      if (!got.ok) throw await refusal(got, "The export");
      const named = /filename="([^"]+)"/.exec(got.headers.get("content-disposition") ?? "")?.[1];
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await got.blob());
      link.download = named ?? `${name}${PLUGIN_PACK_EXTENSION}`;
      link.click();
      // The download has its own copy once clicked.
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    },
    approve: async (batch) => {
      let left = [...batch];
      try {
        while (left.length > 0) {
          const change = left[0]!;
          const named = { scope: change.scope, name: change.name };
          if (change.kind === "install") {
            let pulledIn = change.dependencies ?? [];
            if (change.from !== undefined && change.from !== inSlot.current) {
              // An install before it may have brought what it pulls in, so Apply names what is still
              // to come: never a tree the operator wasn't shown.
              const shown = new Set(pulledIn.map((dependency) => dependency.hash));
              pulledIn = (await stagedInstall(change.from)).dependencies ?? [];
              const unseen = pulledIn.find((dependency) => !shown.has(dependency.hash));
              if (unseen !== undefined) throw new Error(`${change.name} now pulls in ${unseen.name} ${unseen.version}, which wasn't shown. Choose ${change.name} again to review it.`);
            }
            inSlot.current = undefined;
            const dependencies = pulledIn.map((dependency) => dependency.hash);
            const scripts = (change.scripts ?? []).filter((name) => name === change.name || pulledIn.some((dependency) => dependency.name === name));
            await apply({ hash: change.hash, scope: change.scope, ...(dependencies.length === 0 ? {} : { dependencies }), ...(scripts.length === 0 ? {} : { scripts }) });
          }
          else if (change.kind === "on") await turnOn({ ...named, hash: change.hash });
          else if (change.kind === "off") await turnOff(named);
          else await remove(change.alsoRemove === undefined || change.alsoRemove.length === 0 ? named : { ...named, alsoRemove: change.alsoRemove });
          left = left.slice(1);
        }
        if (onRestart === undefined) return { left, restartNeeded: true };
        await onRestart();
        return { left, restartNeeded: false };
      } catch (error) {
        // Every change made and only the restart failed: they are on disk, and the next restart applies them.
        if (left.length === 0) return { left, restartNeeded: true, problem: `The changes are saved, but the restart failed: ${errorText(error)}. Restart the app to apply them.` };
        return { left, restartNeeded: false, problem: errorText(error) };
      }
    },
  };
}

/** The Plugins screen, over the plugin list `useAppSettings` already reads. */
export function PluginManager({ settings, onRestart, openPreview = false, appName }: PluginManagerProps): ReactNode {
  const steps = usePluginChanges(onRestart);
  const [git, setGit] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [batch, setBatch] = useState<readonly PluginChange[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const packInput = useRef<HTMLInputElement>(null);
  const approval = useRef<HTMLDivElement>(null);
  const install = batch.find((change) => change.kind === "install");
  // The approval is drawn under the list, which can be longer than the screen: go to it when it first
  // appears, and when an install lands in it. A change that joins it later says so on its own row.
  useEffect(() => {
    approval.current?.focus({ preventScroll: true });
    approval.current?.scrollIntoView({ block: "nearest" });
  }, [batch.length > 0, install?.kind === "install" ? install.hash : undefined]);

  /** Run `work` with the screen busy, its failure shown. */
  const busyWhile = async (work: () => Promise<void>) => {
    setProblem(undefined);
    setBusy(true);
    try {
      await work();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  /** The staged tree, previewed, as the batch's one install. */
  const stagedInstall = async () => {
    const install = await steps.stagedInstall();
    setBatch((before) => [...before.filter((change) => change.kind !== "install"), install]);
  };

  // The staged tree another window requested, previewed on open. A remount (StrictMode's) aborts the
  // first preview's wait, so each mount asks again and a cancelled one's error is dropped.
  useEffect(() => {
    if (!openPreview) return;
    let mounted = true;
    void busyWhile(async () => {
      try {
        await stagedInstall();
      } catch (error) {
        if (mounted) throw error;
      }
    });
    return () => {
      mounted = false;
    };
  }, [openPreview]);

  const upload = (file: File) =>
    busyWhile(async () => {
      await steps.upload(file);
      await stagedInstall();
    });

  const stageGit = (git: string) =>
    busyWhile(async () => {
      await steps.stage({ git });
      await stagedInstall();
    });

  /** Download `listed`'s enabled tree, under the file name the server gives it. */
  const exportPlugin = (listed: ListedPlugin) => busyWhile(() => steps.exportPlugin({ scope: listed.scope, name: listed.name }));

  /** Add `change` to the batch, in place of any change already there for that plugin. */
  const queue = (change: PluginChange) =>
    setBatch((before) => [...before.filter((other) => other.kind === "install" || other.scope !== change.scope || other.name !== change.name), change]);

  const offer = async (listed: ListedPlugin, label: Offer) => {
    setProblem(undefined);
    const named = { scope: listed.scope, name: listed.name };
    const shown = { ...(listed.icon === undefined ? {} : { icon: listed.icon }), ...(listed.stopsLoading === undefined ? {} : { stopsLoading: listed.stopsLoading }) };
    if (label === "Turn off") return queue({ kind: "off", ...named, ...shown });
    if (label === "Remove") return queue({ kind: "remove", ...named, ...shown });
    if (label.startsWith("Remove with ")) return queue({ kind: "remove", ...named, ...shown, alsoRemove: listed.removeOffers ?? [] });
    if (label === "Export") return exportPlugin(listed);
    return busyWhile(async () => queue(await steps.shownTurnOn(named)));
  };

  const approve = async () => {
    setProblem(undefined);
    setBusy(true);
    try {
      const ended = await steps.approve(batch);
      setBatch(ended.left);
      setWaiting(ended.restartNeeded);
      setProblem(ended.problem);
      // What was made is on disk now: the list shows it. A restart that went reloads the page instead.
      if (ended.restartNeeded || ended.problem !== undefined) settings.refresh();
    } finally {
      setBusy(false);
    }
  };

  return createElement(
    "section",
    { "data-plugin-manager": "" },
    (settings.plugins ?? []).length === 0
      ? createElement("p", { "data-plugin-empty": "" }, "No plugins installed yet.")
      : null,
    createElement(
      "ul",
      null,
      ...(settings.plugins ?? []).map((listed) =>
        createElement(
          "li",
          { key: `${listed.scope}/${listed.name}`, "data-plugin-row": listed.name, "data-scope": listed.scope, "data-state": listed.state },
          pluginIcon(listed.icon),
          createElement("span", null, listed.name),
          listed.developer === true ? createElement("span", { "data-developer": "" }, "developer") : null,
          listed.problem === null ? null : createElement("span", null, listed.problem),
          ...offers(listed).map((label) => createElement("button", { key: label, type: "button", disabled: busy, onClick: () => void offer(listed, label) }, label)),
          batch.some((change) => change.kind !== "install" && change.scope === listed.scope && change.name === listed.name)
            ? createElement("p", { "data-waits-for-approval": "" }, "Waits for your approval below.")
            : null,
        ),
      ),
    ),
    settings.folderTrusted
      ? createElement(
          "div",
          { "data-plugin-install": "" },
          // The browser's own file field reads as unstyled text, so a button opens the hidden one.
          createElement("button", { type: "button", disabled: busy, onClick: () => packInput.current?.click() }, "Choose a plugin pack"),
          createElement("input", {
            ref: packInput,
            type: "file",
            hidden: true,
            "aria-label": "Plugin pack",
            accept: PLUGIN_PACK_EXTENSION,
            disabled: busy,
            onChange: (event: { currentTarget: HTMLInputElement }) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file !== undefined) void upload(file);
            },
          }),
          settings.canStageGit
            ? createElement(
                "form",
                {
                  onSubmit: (event: { preventDefault(): void }) => {
                    event.preventDefault();
                    if (git.trim() !== "") void stageGit(git.trim());
                  },
                },
                createElement("label", null, "Or a git address ", createElement("input", { name: "git", value: git, disabled: busy, placeholder: "https://… or git@…", onChange: (event: { currentTarget: HTMLInputElement }) => setGit(event.currentTarget.value) })),
                createElement("button", { type: "submit", disabled: busy }, "Stage"),
              )
            : null,
        )
      : createElement("p", { role: "status" }, "This folder isn't trusted, so no plugin installs into it. Trust it with init first."),
    waiting && batch.length === 0 ? createElement("p", { role: "status", "data-restart-needed": "" }, "Approved. The plugins change when this app next restarts.") : null,
    batch.length === 0
      ? problem === undefined
        ? null
        : createElement("p", { role: "alert", "data-plugin-problem": "" }, problem)
      : createElement("div", { ref: approval, tabIndex: -1 }, createElement(PluginApproval, { changes: batch, busy, problem, restarts: onRestart !== undefined, ...(appName === undefined ? {} : { appName }), onApprove: () => void approve(), onDiscard: () => setBatch([]), onChange: (changed) => setBatch((before) => before.map((change) => (change.kind === changed.kind && change.scope === changed.scope && change.name === changed.name ? changed : change))) })),
  );
}
