/**
 * The Plugins screen, in the conversation's place (`?screen=plugins`): on *Installed*, every plugin the app kit's
 * settings view lists, under its category (*Connectors* first), each with what it adds (the rail tabs and
 * pages its kit filled at this start, the teammates it came with), whether it is on, and what needs
 * a look. Picking one opens its panel beside the list: its switch, what it adds, the plugins it
 * needs and those that need it, a connector's tools, its own settings and its enable.
 *
 * Nothing changes on a click. A switch, a Remove or a turn-on joins one batch, which the bar at the
 * top counts and *Review and restart* approves in the app kit's `PluginApproval`, through
 * `usePluginChanges` (one stage, one Apply), then Workstation's restart. *Install plugin* opens
 * `InstallPluginDialog`, which reads packs or a git address into the same batch, so several
 * installs wait for one approval and one restart. `DiscoverPlugins` and `PluginUpdate` add to it too.
 */
import { DropdownMenu } from "radix-ui";
import { AlertTriangleIcon, DownloadIcon, EllipsisIcon, PlusIcon, SearchIcon, Trash2Icon, XIcon } from "lucide-react";
import { useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useAction, useView } from "@flow-state-dev/react";
import { PluginApproval, PluginSettingsPage, SettingsStatus, useAppSettings, usePluginChanges, type KeysAnswer, type PluginChange } from "@flow-state-dev/app/react";
import { errorText, oneOffSessionId } from "@flow-state-dev/core/helpers";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { appContextView } from "../../flows/lab-context-ref.mts";
import { CONNECTORS_FLOW } from "../../server/connectors-ref.ts";
import { adminKeysView } from "../../server/admin-ref.ts";
import type { PluginAdd } from "../../server/plugin-adds.ts";
import { pluginAddsView } from "../../server/plugin-adds-ref.ts";
import { useAppClient } from "../app";
import { clearPluginsRequest, pluginsRequest, takeSignInAnswer } from "../lib/address";
import type { Look } from "../lib/looks";
import { groupsOf } from "../lib/plugin-groups";
import { displayName, isTeammate, titleOf } from "../lib/roster";
import { useWorkerSessions } from "../lib/sessions";
import { useNeeds } from "../lib/status";
import { cn } from "../lib/utils";
import { useRestart } from "./AppScreen";
import { KeyRow } from "./KeyRow";
import { Avatar } from "./Avatar";
import { ConnectorTools } from "./ConnectorTools";
import { DiscoverPlugins } from "./DiscoverPlugins";
import { EditTeammateDialog } from "./EditTeammateDialog";
import { FillLinksProvider, useFillLinks } from "./fill-links";
import { InstallPluginDialog } from "./InstallPluginDialog";
import { PluginTile, Tag } from "./PluginTile";
import { inUpdateAll, UpdateButton, updateWords } from "./PluginUpdate";
import { TabIcon } from "./TabIcon";
import { Toggle } from "./Toggle";
import { PageChat } from "../../plugin-ui/chat";
import { plain, primary, type SettingsChoices } from "./TeammateForms";

/** One plugin as the settings view lists it. */
export type Listed = NonNullable<ReturnType<typeof useAppSettings>["plugins"]>[number];

/** Where a plugin stands, as its row says it. */
type Standing = "on" | "off" | "look" | "untrusted";

/**
 * A plugin's standing: `on` when the start passes it; `off` when it has no enable; `look` when it
 * is enabled and doesn't load (its files changed, or don't read), its settings file doesn't read, or a
 * start turned it off because Workstation couldn't start with it;
 * `untrusted` when its folder isn't trusted, so nothing in it is read.
 */
export function standingOf(listed: Listed): Standing {
  if (listed.state === "untrusted") return "untrusted";
  if (listed.state === "ready") return listed.problem === null ? "on" : "look";
  if (listed.state === "unreadable") return "look";
  return listed.enabled === undefined && listed.broken !== true ? "off" : "look";
}

/** A plugin's id in the list: a name can be in both scopes. */
const idOf = (listed: { scope: string; name: string }) => `${listed.scope}/${listed.name}`;

/** What a change waiting for approval does, as the bar and a row say it. */
const changeWords = (change: PluginChange) => (change.kind === "install" ? `${change.version} is installed` : change.kind === "off" ? "turns off" : change.kind === "on" ? "turns on" : "is removed");

/** The chip a row shows for its change waiting: what it will be after the restart. */
const AFTER: Record<PluginChange["kind"], string> = { off: "Off on restart", on: "On on restart", remove: "Removed on restart", install: "Installs on restart" };

/** What a plugin adds, as its row and its panel say it. */
const ADD_WORDS = { sidebar: "Rail tab", page: "Page", connector: "Connector" } as const;

/** What the filter shows. */
type Filter = "all" | "on" | "look";

export interface PluginsScreenProps {
  /** A teammate's name and look, by worker id, for the teammates a plugin came with. */
  readonly nameOf: (id: string) => string;
  readonly lookOf: (id: string) => Look;
  /** The roster, for editing a teammate a plugin came with: the only place to, for one on no list. */
  readonly workers?: readonly RosterEntry[];
  /** What a teammate's model is picked from, and the lab's own, which one with none runs on. */
  readonly choices?: SettingsChoices;
  readonly defaults?: { model?: string };
}

export function PluginsScreen({ nameOf, lookOf, workers = [], choices, defaults }: PluginsScreenProps) {
  const { client, pollIntervalMs } = useAppClient();
  const settings = useAppSettings();
  const restart = useRestart();
  const steps = usePluginChanges(restart);
  const context = useView(appContextView, {}, { client, pollIntervalMs }).value;
  const added = useView(pluginAddsView, {}, { client, pollIntervalMs }).value;
  // Read once, purely (StrictMode runs an initializer twice); the request leaves the address after the first commit.
  const [previewWanted] = useState(() => pluginsRequest() === "preview");
  useEffect(() => {
    if (previewWanted) clearPluginsRequest();
  }, [previewWanted]);
  const [installing, setInstalling] = useState(previewWanted);
  const [batch, setBatch] = useState<readonly PluginChange[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [restartNeeded, setRestartNeeded] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"installed" | "discover">("installed");
  /** The plugin being read into the batch, and those *Update all* couldn't read, with why. */
  const [reading, setReading] = useState<string>();
  const [unread, setUnread] = useState<readonly { name: string; reason: string }[]>([]);

  const plugins = settings.plugins ?? [];
  /** The connector whose service sent the browser back from its sign-in page: its plugin opens. */
  const [signedInTo, setSignedInTo] = useState<string>();
  const finishSignIn = useAction({ flowKind: CONNECTORS_FLOW, action: "finishSignIn", result: true });
  useEffect(() => {
    // Taken off the address in the same step, so a second run of this effect finds none.
    const answer = takeSignInAnswer();
    if (answer === undefined) return;
    const { code, ...rest } = answer;
    setSignedInTo(answer.connector);
    void busyWhile(async () => {
      if (code === undefined) throw new Error("The sign-in was stopped, so nothing changed.");
      const ended = await finishSignIn.execute({ ...rest, code }, oneOffSessionId());
      if (ended.status !== "completed") throw new Error(ended.error?.message ?? "The sign-in didn't finish.");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only what the page loaded with.
  }, []);
  /** The teammates each plugin came with, by plugin name. */
  const teammatesOf = useMemo(() => {
    const by: Record<string, string[]> = {};
    for (const [worker, plugin] of Object.entries(context?.plugins ?? {})) (by[plugin] ??= []).push(worker);
    return by;
  }, [context?.plugins]);
  const addsOf = (name: string) => added?.[name] ?? [];
  const queuedFor = (listed: Listed) => batch.find((change) => change.scope === listed.scope && change.name === listed.name);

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

  /** `change` joins the batch, in the place of the one already there for that plugin. */
  const queue = (change: PluginChange) =>
    setBatch((before) => (before.some((other) => idOf(other) === idOf(change)) ? before.map((other) => (idOf(other) === idOf(change) ? change : other)) : [...before, change]));
  const unqueue = (named: { scope: string; name: string }) => setBatch((before) => before.filter((other) => idOf(other) !== idOf(named)));
  const shown = (listed: Listed) => ({ scope: listed.scope, name: listed.name, ...(listed.icon === undefined ? {} : { icon: listed.icon }), ...(listed.stopsLoading === undefined ? {} : { stopsLoading: listed.stopsLoading }) });
  const turnOn = (listed: Listed, review = false) =>
    busyWhile(async () => {
      queue(await steps.shownTurnOn({ scope: listed.scope, name: listed.name }));
      if (review) setReviewing(true);
    });
  /** The switch: a change waiting is taken back; otherwise it joins the batch. */
  const flip = (listed: Listed) => {
    if (queuedFor(listed) !== undefined) return unqueue(listed);
    if (standingOf(listed) === "off") return void turnOn(listed);
    queue({ kind: "off", ...shown(listed) });
  };
  const remove = (listed: Listed, withOthers = false) => queue({ kind: "remove", ...shown(listed), ...(withOthers ? { alsoRemove: listed.removeOffers ?? [] } : {}) });

  // What another window staged is only in the server's one slot, which reading another plugin would replace.
  const held = batch.some((change) => change.kind === "install" && change.from === undefined);
  /** The folder's version of each of `named` joins the batch, one at a time as the server stages them; with `review`, its approval opens. One that can't be read is named, and the rest go on. */
  const takeOffered = (named: readonly { scope: Listed["scope"]; name: string }[], review: boolean) =>
    busyWhile(async () => {
      setUnread([]);
      let read = 0;
      for (const [at, { scope, name }] of named.entries()) {
        setReading(named.length === 1 ? titleOf(name) : `${titleOf(name)} (${at + 1} of ${named.length})`);
        try {
          queue(await steps.stagedInstall({ offered: name, scope }));
          read += 1;
        } catch (error) {
          setUnread((before) => [...before, { name, reason: errorText(error) }]);
        }
      }
      setReading(undefined);
      if (review && read > 0) setReviewing(true);
    });
  const setUpdates = (listed: Listed, on: boolean) =>
    busyWhile(async () => {
      await steps.setUpdates({ scope: listed.scope, name: listed.name }, on);
      settings.refresh();
    });

  /** Make the batch's changes, then restart; what stops is left in the batch, with why. */
  const approve = async () => {
    setProblem(undefined);
    setBusy(true);
    try {
      const ended = await steps.approve(batch);
      setBatch(ended.left);
      setRestartNeeded(ended.restartNeeded);
      setProblem(ended.problem);
      // What was made is on disk now: the list shows it. A restart that went reloads the page instead.
      if (ended.restartNeeded || ended.problem !== undefined) settings.refresh();
      return ended;
    } finally {
      setBusy(false);
    }
  };

  const counts = { all: plugins.length, on: plugins.filter((p) => standingOf(p) === "on").length, look: plugins.filter((p) => standingOf(p) === "look").length };
  const words = query.trim().toLowerCase();
  const matches = (listed: Listed) =>
    (filter === "all" || standingOf(listed) === filter) && (words === "" || [listed.name, titleOf(listed.name), listed.description ?? ""].some((text) => text.toLowerCase().includes(words)));
  const groups = groupsOf(plugins.filter(matches));
  const toUpdate = plugins.filter((listed) => inUpdateAll(listed) && queuedFor(listed) === undefined);
  const open = plugins.find((listed) => (selected === undefined ? signedInTo !== undefined && addsOf(listed.name).some((add) => add.kind === "connector" && add.key === signedInTo) : idOf(listed) === selected));
  const status = <SettingsStatus changed={settings.changed} lastFailure={settings.lastFailure} onCleared={settings.refresh} onRestart={restart} />;

  return (
    <main aria-label="Plugins" data-screen tabIndex={-1} className="flex h-full min-h-0 flex-col overflow-hidden bg-background outline-none">
      <header className={cn("mx-auto flex w-full items-start gap-4 px-6 pt-8 pb-4", open === undefined && "max-w-4xl")}>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold text-foreground">Plugins</h1>
          <p className="mt-1 text-sm text-text-2">
            What extends this team{settings.plugins === undefined ? "" : `: ${counts.all} installed, ${counts.on} on`}. A change applies on the restart you approve.
          </p>
        </div>
        {toUpdate.length === 0 ? null : (
          <button type="button" className={cn(primary, "text-sm")} disabled={busy || held} onClick={() => void takeOffered(toUpdate, true)}>
            Update all ({toUpdate.length})
          </button>
        )}
        {settings.folderTrusted ? (
          <button type="button" className={cn(plain, "flex items-center gap-1.5 bg-card text-sm font-medium")} disabled={busy} onClick={() => setInstalling(true)}>
            <PlusIcon aria-hidden className="size-4" />
            Install plugin
          </button>
        ) : null}
      </header>
      <div className={cn("mx-auto flex w-full flex-col gap-3 px-6", open === undefined && "max-w-4xl")}>
        {status}
        {settings.plugins !== undefined && !settings.folderTrusted ? <p role="status" className="text-sm text-text-2">This folder isn't trusted, so no plugin installs into it. Trust it with init first.</p> : null}
        <WaitingBar batch={batch} busy={busy} onDiscard={() => setBatch([])} onOpenReview={() => setReviewing(true)} />
        {restartNeeded && batch.length === 0 ? <p role="status" className="text-xs text-text-3">Approved. The plugins change when Workstation next restarts.</p> : null}
        {reading === undefined ? null : <p role="status" className="text-sm text-text-3">Reading {reading}…</p>}
        {unread.length === 0 ? null : (
          <ul role="alert" className="flex flex-col gap-1 text-sm text-destructive">
            {unread.map(({ name, reason }) => (
              <li key={name} data-plugin-unread={name} className="break-words whitespace-pre-wrap">
                <span className="font-medium">{titleOf(name)}</span> wasn't added: {reason}
              </li>
            ))}
          </ul>
        )}
        {settings.canDiscover && open === undefined ? <ScreenTabs tab={tab} onTab={setTab} /> : null}
        {problem === undefined || reviewing || installing ? null : (
          <p role="alert" data-plugin-problem="" className="text-sm whitespace-pre-wrap text-destructive">
            {problem}
          </p>
        )}
      </div>
      {settings.plugins === undefined ? (
        <p className="mx-auto w-full max-w-4xl px-6 pt-4 text-sm text-text-3">{settings.failure !== undefined ? `The plugins didn't load: ${settings.failure}` : "Loading…"}</p>
      ) : tab === "discover" && open === undefined ? (
        <DiscoverPlugins
          waiting={(name) => batch.some((change) => change.kind === "install" && change.scope === "folder" && change.name === name)}
          canInstall={settings.folderTrusted && !held}
          busy={busy}
          onInstall={(name) => void takeOffered([{ scope: "folder", name }], false)}
          onDrop={(name) => unqueue({ scope: "folder", name })}
        />
      ) : (
        <div className={cn("mx-auto flex min-h-0 w-full flex-1 gap-0 px-6 pt-3", open === undefined ? "max-w-4xl flex-col" : "flex-row")}>
          <div className={cn("flex min-h-0 flex-col gap-3", open === undefined ? "flex-1" : "w-72 shrink-0 border-r border-border pr-4")}>
            <div className={cn("flex items-center gap-3", open !== undefined && "flex-col items-stretch")}>
              {open === undefined ? <FilterTabs filter={filter} counts={counts} onFilter={setFilter} /> : null}
              <label className={cn("relative flex items-center", open === undefined && "ml-auto w-64")}>
                <SearchIcon aria-hidden className="pointer-events-none absolute left-2.5 size-4 text-text-3" />
                <input type="search" aria-label="Search plugins" placeholder="Search plugins" value={query} onChange={(e) => setQuery(e.target.value)} className="w-full rounded-md border border-border-strong bg-card py-1.5 pr-2 pl-8 text-sm" />
              </label>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto pb-12">
              {plugins.length === 0 ? (
                <p data-plugin-empty="" className="text-sm text-text-3">
                  No plugins installed yet.
                </p>
              ) : groups.length === 0 ? (
                <p className="text-sm text-text-3">None match.</p>
              ) : (
                groups.map(({ category, title, rows }) => (
                  <section key={category} aria-label={title} data-plugin-category={category} className="mb-5">
                    <h2 className="mb-2 flex items-baseline gap-2 text-xs font-medium tracking-wide text-text-2 uppercase">
                      {title}
                      <span className="font-mono text-text-3">{rows.length}</span>
                    </h2>
                    {open === undefined ? (
                      <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
                        {rows.map((listed) => (
                          <PluginRow
                            key={idOf(listed)}
                            listed={listed}
                            adds={[...addsOf(listed.name).map((add) => ({ label: ADD_WORDS[add.kind], detail: undefined })), ...(teammatesOf[listed.name] ?? []).map((id) => ({ label: "Teammate", detail: nameOf(id) }))]}
                            neededBy={listed.stopsLoading ?? []}
                            waiting={queuedFor(listed)}
                            busy={busy}
                            held={held}
                            onUpdate={() => void takeOffered([listed], true)}
                            onOpen={() => setSelected(idOf(listed))}
                            onFlip={() => flip(listed)}
                            onTurnOn={() => void turnOn(listed, true)}
                            onRemove={(withOthers) => remove(listed, withOthers)}
                            onExport={() => void busyWhile(() => steps.exportPlugin(listed))}
                          />
                        ))}
                      </ul>
                    ) : (
                      <ul className="flex flex-col gap-0.5">
                        {rows.map((listed) => (
                          <CompactRow key={idOf(listed)} listed={listed} waiting={queuedFor(listed)} on={listed === open} onOpen={() => setSelected(idOf(listed))} />
                        ))}
                      </ul>
                    )}
                  </section>
                ))
              )}
            </div>
          </div>
          {open === undefined ? null : (
            <PluginPanel
              // One panel per plugin: a field typed for one never carries into the next one picked.
              key={idOf(open)}
              listed={open}
              plugins={plugins}
              adds={addsOf(open.name)}
              teammates={teammatesOf[open.name] ?? []}
              nameOf={nameOf}
              lookOf={lookOf}
              workers={workers}
              choices={choices}
              defaults={defaults}
              waiting={queuedFor(open)}
              busy={busy}
              held={held}
              onUpdate={() => void takeOffered([open], true)}
              onAutoUpdate={(next) => void setUpdates(open, next)}
              onClose={() => (setSelected(undefined), setSignedInTo(undefined))}
              onFlip={() => flip(open)}
              onTurnOn={() => void turnOn(open, true)}
              onRemove={(withOthers) => remove(open, withOthers)}
              onExport={() => void busyWhile(() => steps.exportPlugin(open))}
              onSaved={settings.refresh}
            />
          )}
        </div>
      )}
      <Dialog open={reviewing} onOpenChange={(next) => !busy && setReviewing(next)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogTitle>Review and restart</DialogTitle>
          <DialogDescription>Each change below is made when you approve, then Workstation restarts to apply them.</DialogDescription>
          {batch.length === 0 ? (
            <p className="text-sm text-text-3">Nothing waits for your approval.</p>
          ) : (
            <PluginApproval
              changes={batch}
              busy={busy}
              problem={problem}
              restarts
              appName="Workstation"
              onChange={queue}
              onApprove={() => void approve().then((ended) => ended.left.length === 0 && setReviewing(false))}
              onDiscard={() => {
                setBatch([]);
                setReviewing(false);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      {settings.folderTrusted || previewWanted ? (
        <InstallPluginDialog
          open={installing}
          onOpenChange={(next) => !busy && setInstalling(next)}
          steps={steps}
          canStageGit={settings.canStageGit}
          openPreview={previewWanted}
          batch={batch}
          onQueue={queue}
          onDrop={unqueue}
          onDiscard={() => setBatch((before) => before.filter((change) => change.kind !== "install"))}
          busy={busy}
          problem={problem}
          onBusy={busyWhile}
          onApprove={() => void approve().then((ended) => ended.left.length === 0 && setInstalling(false))}
        />
      ) : null}
    </main>
  );
}

/** The bar that gathers the changes waiting for approval. Nothing while none wait. */
function WaitingBar({ batch, busy, onDiscard, onOpenReview }: { batch: readonly PluginChange[]; busy: boolean; onDiscard: () => void; onOpenReview: () => void }) {
  if (batch.length === 0) return null;
  const said = batch.map((change) => `${titleOf(change.name)} ${changeWords(change)}`).join(", ");
  return (
    <div role="status" data-plugin-waiting="" className="flex items-center gap-3 rounded-lg border border-border-strong bg-surface px-4 py-3 text-sm">
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-attention" />
      <p className="min-w-0 flex-1 text-text-2">
        <span className="font-semibold text-foreground">
          {batch.length === 1 ? "1 change waits" : `${batch.length} changes wait`} for your approval.
        </span>{" "}
        {said} when Workstation restarts.
      </p>
      <button type="button" className={cn(plain, "text-xs")} disabled={busy} onClick={onDiscard}>
        Discard
      </button>
      <button type="button" className={cn(primary, "text-xs")} disabled={busy} onClick={onOpenReview}>
        Review and restart
      </button>
    </div>
  );
}

/** Installed and Discover: the plugins here, and those Workstation's own folder has. */
function ScreenTabs({ tab, onTab }: { tab: "installed" | "discover"; onTab: (next: "installed" | "discover") => void }) {
  return (
    <div role="tablist" aria-label="Plugins" className="flex gap-4 border-b border-border">
      {(["installed", "discover"] as const).map((key) => (
        <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => onTab(key)} className={cn("-mb-px border-b-2 border-transparent px-1 pb-2 text-sm text-text-2 hover:text-foreground", tab === key && "border-foreground font-medium text-foreground")}>
          {key === "installed" ? "Installed" : "Discover"}
        </button>
      ))}
    </div>
  );
}

/** All, On and Needs a look, each with its count. */
function FilterTabs({ filter, counts, onFilter }: { filter: Filter; counts: Record<Filter, number>; onFilter: (next: Filter) => void }) {
  const tabs: readonly [Filter, string][] = [
    ["all", "All"],
    ["on", "On"],
    ["look", "Needs a look"],
  ];
  return (
    <div role="tablist" aria-label="Show" className="flex items-center gap-0.5 rounded-md border border-border bg-surface p-0.5">
      {tabs.map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={filter === key}
          onClick={() => onFilter(key)}
          className={cn("flex items-center gap-1.5 rounded-sm px-3 py-1 text-sm text-text-2 hover:text-foreground", filter === key && "bg-accent font-medium text-foreground")}
        >
          {label}
          <span className="font-mono text-xs text-text-3">{counts[key]}</span>
        </button>
      ))}
    </div>
  );
}

/** The `name · version` line under a plugin's title; one of your own, which follows you to every folder, says so. */
const idLine = (listed: Listed) => [listed.name, listed.version, listed.scope === "user" ? "your own" : undefined].filter(Boolean).join(" · ");

/** What its problem says, when its standing is `look` or `untrusted`. */
function lookWords(listed: Listed): string {
  if (listed.state === "refused") return listed.problem ?? "Its files changed since it was added, so it isn't loaded.";
  return listed.problem ?? `${titleOf(listed.name)} doesn't load.`;
}

interface RowActions {
  readonly listed: Listed;
  readonly waiting: PluginChange | undefined;
  readonly busy: boolean;
  /** Another window's staged plugin waits, so none can be read from the folder until it is approved or discarded. */
  readonly held: boolean;
  /** The folder's version of it joins the batch, and the approval opens. */
  readonly onUpdate: () => void;
  readonly onFlip: () => void;
  readonly onTurnOn: () => void;
  readonly onRemove: (withOthers: boolean) => void;
  readonly onExport: () => void;
}

/**
 * The switch, or what stands in its place: a refused plugin that was on, or that a start turned off, gets *Review and turn on*,
 * one whose folder isn't trusted gets nothing, and a linked one can only be unlinked.
 */
function OnOff({ listed, waiting, busy, onFlip, onTurnOn }: Pick<RowActions, "listed" | "waiting" | "busy" | "onFlip" | "onTurnOn">) {
  const standing = standingOf(listed);
  const title = titleOf(listed.name);
  if (standing === "untrusted") return <span className="text-xs text-text-3">Not read</span>;
  if (standing === "look" && listed.state === "refused" && waiting === undefined) {
    return (
      <button type="button" className={cn(plain, "bg-card text-xs")} disabled={busy} onClick={onTurnOn}>
        Review and turn on
      </button>
    );
  }
  const on = waiting === undefined ? standing !== "off" : waiting.kind === "on" || waiting.kind === "install";
  const offOnly = listed.developer === true && standing === "off";
  return (
    <span className="flex items-center gap-2">
      <Toggle on={on} label={`${title} on`} disabled={busy || offOnly || waiting?.kind === "remove"} onChange={onFlip} />
      {waiting !== undefined ? <Tag tone="attention">{AFTER[waiting.kind]}</Tag> : listed.developer === true ? <Tag>developer</Tag> : <span className="w-6 text-xs text-text-2">{on ? "On" : "Off"}</span>}
    </span>
  );
}

/** Export, Remove and Remove with what was added for it: what its row offers beyond the switch. */
function MoreMenu({ listed, busy, onRemove, onExport }: Pick<RowActions, "listed" | "busy" | "onRemove" | "onExport">) {
  const items: { label: string; act: () => void }[] = [];
  if (listed.state === "untrusted") return <span className="size-7" />;
  if (listed.state === "ready" && listed.developer !== true) items.push({ label: "Export", act: onExport });
  if (listed.developer !== true) {
    items.push({ label: "Remove", act: () => onRemove(false) });
    if ((listed.removeOffers ?? []).length > 0) items.push({ label: `Remove with ${listed.removeOffers!.join(", ")}`, act: () => onRemove(true) });
  }
  if (items.length === 0) return <span className="size-7" />;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger aria-label={`More for ${titleOf(listed.name)}`} disabled={busy} className="flex size-7 items-center justify-center rounded-md text-text-2 hover:bg-accent hover:text-foreground data-[state=open]:bg-accent">
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className="z-50 min-w-40 rounded-md border border-border-strong bg-popover p-1 text-sm text-popover-foreground shadow-lg">
          {items.map((item) => (
            <DropdownMenu.Item key={item.label} onSelect={item.act} className="flex h-8 cursor-default items-center rounded-sm px-2 outline-none select-none data-highlighted:bg-accent">
              {item.label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** One plugin in the full list: its tile, name and version, what it adds, who needs it, and its switch. */
function PluginRow({ adds, neededBy, onOpen, ...actions }: RowActions & { adds: readonly { label: string; detail: string | undefined }[]; neededBy: readonly string[]; onOpen: () => void }) {
  const { listed } = actions;
  const standing = standingOf(listed);
  const look = standing === "look";
  return (
    <li data-plugin-row={listed.name} data-scope={listed.scope} data-state={listed.state} className={cn("flex items-center gap-3 px-3 py-2.5", look && "bg-warning-soft")}>
      <PluginTile icon={listed.icon} />
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
        <span className="flex items-center gap-2">
          <span className="truncate font-medium text-foreground">{titleOf(listed.name)}</span>
          {look ? (
            <Tag tone="danger">
              <AlertTriangleIcon aria-hidden className="size-3" />
              Needs a look
            </Tag>
          ) : null}
        </span>
        <span className="block truncate font-mono text-xs text-text-3">{idLine(listed)}</span>
        {look || standing === "untrusted" ? <span className={cn("block text-xs", look ? "text-warning-text" : "text-text-3")}>{lookWords(listed)}</span> : null}
        {updateWords(listed) === undefined ? null : <span data-plugin-update="" className="block text-xs text-text-2">{updateWords(listed)}</span>}
      </button>
      {actions.waiting === undefined ? <UpdateButton listed={listed} disabled={actions.busy || actions.held} onUpdate={actions.onUpdate} /> : null}
      <span className="hidden shrink-0 flex-wrap items-center justify-end gap-1.5 md:flex">
        {adds.map((add, at) => (
          <Tag key={at}>
            {add.label}
            {add.detail === undefined ? null : <span className="font-medium text-foreground">{add.detail}</span>}
          </Tag>
        ))}
        {neededBy.length === 0 ? null : (
          <Tag>
            Needed by <span className="font-medium text-foreground">{neededBy.map(titleOf).join(", ")}</span>
          </Tag>
        )}
      </span>
      <span className="flex w-44 shrink-0 justify-end">
        <OnOff {...actions} />
      </span>
      <MoreMenu {...actions} />
    </li>
  );
}

/** One plugin in the list beside an open panel: its tile, name and standing. */
function CompactRow({ listed, waiting, on, onOpen }: { listed: Listed; waiting: PluginChange | undefined; on: boolean; onOpen: () => void }) {
  const standing = standingOf(listed);
  const word = waiting !== undefined ? AFTER[waiting.kind] : standing === "on" ? (listed.developer === true ? "On · developer" : "On") : standing === "off" ? "Off" : standing === "look" ? "Needs a look" : "Not read";
  const dot = waiting !== undefined ? "bg-attention" : standing === "on" ? "bg-success" : standing === "look" ? "bg-destructive" : "bg-text-3";
  return (
    <li>
      <button
        type="button"
        data-plugin-row={listed.name}
        aria-current={on ? "true" : undefined}
        onClick={onOpen}
        className={cn("flex w-full items-center gap-2.5 rounded-md border border-transparent px-2 py-1.5 text-left hover:bg-accent", on && "border-border bg-card")}
      >
        <PluginTile icon={listed.icon} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">{titleOf(listed.name)}</span>
          <span className={cn("flex items-center gap-1.5 text-xs", standing === "look" && waiting === undefined ? "text-warning-text" : "text-text-2")}>
            <span aria-hidden className={cn("size-1.5 rounded-full", dot)} />
            {word}
          </span>
        </span>
      </button>
    </li>
  );
}

/** A heading over one part of the panel. */
function PartHeading({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <h3 className="mb-2 flex items-baseline gap-2 text-xs font-medium tracking-wide text-text-2 uppercase">
      {children}
      {note === undefined ? null : <span className="tracking-normal text-text-3 normal-case">{note}</span>}
    </h3>
  );
}

/** A card in the panel: a mark, a title and a line under it, and what it offers at its end. */
function Card({ mark, title, line, children }: { mark: ReactNode; title: ReactNode; line: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2.5">
      {mark}
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="truncate text-xs text-text-2">{line}</p>
      </div>
      {children}
    </div>
  );
}

/**
 * *Needs you*, on the card of a teammate on no list, while something waits on the user with it: the conversation that
 * waits longest, to answer there. Its plugin's page may no longer open that one, such as when what it was about was deleted.
 */
function AnswerTeammate({ worker }: { worker: RosterEntry }) {
  const sessions = useWorkerSessions(worker.id);
  const waiting = useNeeds()?.find((need) => need.worker === worker.id || sessions?.some((session) => session.id === need.sessionId))?.sessionId;
  // Kept while it is open, so the answer's effect shows.
  const [answering, setAnswering] = useState<string>();
  const Chat = useContext(PageChat)?.Chat;
  const links = useFillLinks();
  const inDialog = useMemo(() => ({ ...links, openTask: (task: Parameters<typeof links.openTask>[0]) => (setAnswering(undefined), links.openTask(task)) }), [links]);
  const name = displayName(worker);
  if (Chat === undefined) return null;
  return (
    <>
      {waiting === undefined ? null : (
        <button type="button" aria-label={`Answer ${name}`} className={cn(primary, "ml-auto shrink-0 text-xs")} onClick={() => setAnswering(waiting)}>
          Needs you
        </button>
      )}
      <Dialog open={answering !== undefined} onOpenChange={(open) => !open && setAnswering(undefined)}>
        <DialogContent className="flex h-[min(44rem,85vh)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
          <div className="border-b border-border px-5 py-4">
            <DialogTitle className="text-base">{name}</DialogTitle>
            <DialogDescription className="text-sm text-text-2">The conversation that waits on you.</DialogDescription>
          </div>
          {answering === undefined ? null : (
            <FillLinksProvider value={inDialog}>
              <Chat worker={worker.id} sessionId={answering} />
            </FillLinksProvider>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** *Edit*, on the card of a teammate the plugin came with. Nothing until the roster has it. */
function EditTeammate({ worker, look, choices, defaults }: { worker: RosterEntry | undefined; look: Look; choices: SettingsChoices | undefined; defaults: { model?: string } | undefined }) {
  const [editing, setEditing] = useState(false);
  if (worker === undefined) return null;
  return (
    <>
      {isTeammate(worker) ? null : <AnswerTeammate worker={worker} />}
      <button type="button" aria-label={`Edit ${displayName(worker)}`} className={cn(plain, "ml-auto shrink-0 bg-card text-xs [button+&]:ml-0")} onClick={() => setEditing(true)}>
        Edit
      </button>
      <EditTeammateDialog worker={worker} look={look} choices={choices} defaults={defaults} open={editing} onOpenChange={setEditing} />
    </>
  );
}

/** The panel for one plugin: its switch, what it adds, what it needs and what needs it, its settings, and its enable. */
function PluginPanel({
  plugins,
  adds,
  teammates,
  nameOf,
  lookOf,
  workers,
  choices,
  defaults,
  onClose,
  onSaved,
  onAutoUpdate,
  ...actions
}: RowActions & {
  onAutoUpdate: (next: boolean) => void;
  plugins: readonly Listed[];
  adds: readonly PluginAdd[];
  teammates: readonly string[];
  nameOf: (id: string) => string;
  lookOf: (id: string) => Look;
  workers: readonly RosterEntry[];
  choices: SettingsChoices | undefined;
  defaults: { model?: string } | undefined;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { listed, waiting, busy } = actions;
  const title = titleOf(listed.name);
  const standing = standingOf(listed);
  const on = waiting === undefined ? standing === "on" : waiting.kind === "on";
  const needed = (listed.needs ?? []).map((name) => plugins.find((other) => other.name === name && other.scope === listed.scope) ?? plugins.find((other) => other.name === name) ?? name);
  const removable = listed.state !== "untrusted" && listed.developer !== true;
  return (
    <section aria-label={title} data-plugin-panel={listed.name} className="min-h-0 flex-1 overflow-y-auto pb-16 pl-8">
      <div className="flex items-start gap-4">
        <PluginTile icon={listed.icon} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold text-foreground">{title}</h2>
          <p className="font-mono text-xs text-text-3">{[listed.name, listed.version, listed.scope === "folder" ? "this folder" : "your own"].filter(Boolean).join(" · ")}</p>
          {listed.description === undefined ? null : <p className="mt-1 text-sm text-text-2">{listed.description}</p>}
        </div>
        {listed.state === "ready" && listed.developer !== true ? (
          <button type="button" className={cn(plain, "flex items-center gap-1.5 bg-card text-xs")} disabled={busy} onClick={actions.onExport}>
            <DownloadIcon aria-hidden className="size-3.5" />
            Export
          </button>
        ) : null}
        {removable ? (
          <button type="button" className={cn(plain, "flex items-center gap-1.5 border-destructive/50 bg-card text-xs text-destructive")} disabled={busy || waiting?.kind === "remove"} onClick={() => actions.onRemove(false)}>
            <Trash2Icon aria-hidden className="size-3.5" />
            Remove
          </button>
        ) : null}
        <button type="button" aria-label="Close" onClick={onClose} className="flex size-8 items-center justify-center rounded-md text-text-2 hover:bg-accent hover:text-foreground">
          <XIcon aria-hidden className="size-4" />
        </button>
      </div>

      <div className="mt-5 flex items-center gap-4 rounded-lg border border-border bg-surface px-4 py-3">
        <OnOff {...actions} />
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">{standing === "untrusted" ? "Not read" : waiting !== undefined ? AFTER[waiting.kind] : on ? "On" : standing === "look" ? "Needs a look" : "Off"}</p>
          <p className="text-xs text-text-2">
            {standing === "untrusted"
              ? lookWords(listed)
              : standing === "look"
                ? lookWords(listed)
                : listed.developer === true
                  ? "Loads from its author's folder on this machine. Turning it off unlinks it on the restart you approve."
                  : on
                    ? "Loads when Workstation starts. Turning it off applies on the restart you approve."
                    : "Doesn't load. Turning it on applies on the restart you approve."}
          </p>
        </div>
      </div>

      {listed.standing === undefined ? null : (
        <div data-plugin-updates="" className="mt-3 flex items-center gap-4 rounded-lg border border-border bg-surface px-4 py-3">
          {listed.standing.follows ? <Toggle on={listed.standing.autoUpdate} label="Update automatically" disabled={busy} onChange={onAutoUpdate} /> : null}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-foreground">{listed.standing.follows ? "Update automatically" : "Doesn't update by itself"}</p>
            <p className="text-xs text-text-2">{updateWords(listed) ?? (listed.standing.follows ? "A new version goes in when Workstation starts after a pull." : "It has the newest version there is.")}</p>
          </div>
          {waiting === undefined ? <UpdateButton listed={listed} disabled={busy || actions.held} onUpdate={actions.onUpdate} /> : null}
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div>
          <PartHeading>What it adds</PartHeading>
          {adds.length === 0 && teammates.length === 0 ? (
            <p className="text-xs text-text-3">{standing === "on" ? "Nothing on the rail or the team." : "Shown once it loads."}</p>
          ) : (
            <div className="flex flex-col gap-2">
              {adds.map((add) => (
                <Card key={`${add.kind}:${add.key}`} mark={<span className="flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-card"><TabIcon icon={add.icon ?? (add.kind === "connector" ? "globe" : undefined)} title={add.title} /></span>} title={ADD_WORDS[add.kind]} line={add.title} />
              ))}
              {teammates.map((id) => (
                <Card key={id} mark={<Avatar look={lookOf(id)} />} title="Teammate" line={nameOf(id)}>
                  <EditTeammate worker={workers.find((w) => w.id === id)} look={lookOf(id)} choices={choices} defaults={defaults} />
                </Card>
              ))}
            </div>
          )}
        </div>
        <div>
          <PartHeading>Depends on</PartHeading>
          <div className="flex flex-col gap-2">
            {needed.length === 0 ? <p className="text-xs text-text-3">No other plugin.</p> : null}
            {needed.map((other) =>
              typeof other === "string" ? (
                <Card key={other} mark={<PluginTile />} title={titleOf(other)} line="Not installed" />
              ) : (
                <Card key={idOf(other)} mark={<PluginTile icon={other.icon} />} title={titleOf(other.name)} line={[standingOf(other) === "on" ? "On" : standingOf(other) === "look" ? "Needs a look" : "Off", other.version].filter(Boolean).join(" · ")} />
              ),
            )}
            <p className="text-xs text-text-2">
              {(listed.stopsLoading ?? []).length === 0
                ? `Nothing else needs ${title}, so it is safe to turn off.`
                : `${listed.stopsLoading!.map(titleOf).join(", ")} ${listed.stopsLoading!.length === 1 ? "needs" : "need"} it, and stop${listed.stopsLoading!.length === 1 ? "s" : ""} loading when ${title} is turned off.`}
            </p>
          </div>
        </div>
      </div>

      {listed.state === "ready" && listed.keys !== undefined ? <PluginKeys names={listed.keys.map((key) => key.name)} onSaved={onSaved} /> : null}

      {adds.flatMap((add) =>
        add.kind !== "connector" ? [] : [
          <div key={add.key} className="mt-6">
            <PartHeading note="a change holds from the next call">{`What teammates may do in ${add.title}`}</PartHeading>
            <ConnectorTools connector={add.key} title={add.title} />
          </div>,
        ],
      )}

      {listed.state === "ready" && listed.config !== null ? (
        <div className="mt-6">
          <PartHeading note={`saved under ${listed.key}`}>Settings</PartHeading>
          <div data-plugin-settings-panel="" className="rounded-lg border border-border bg-surface p-4">
            <PluginSettingsPage listed={listed} onSaved={onSaved} />
          </div>
        </div>
      ) : null}

      {listed.state === "untrusted" ? null : (
        <div className="mt-6">
          <PartHeading>Installed</PartHeading>
          <dl className="grid grid-cols-2 overflow-hidden rounded-lg border border-border bg-surface md:grid-cols-4">
            <Fact term="Where">{listed.scope === "folder" ? "This folder" : "Your own"}</Fact>
            <Fact term="From">{listed.developer === true ? "Its author's folder" : (listed.source ?? listed.enabled?.source ?? "Not recorded")}</Fact>
            <Fact term="Tree" mono>{listed.enabled === undefined ? "Off" : listed.enabled.hash.slice(0, 8)}</Fact>
            <Fact term="Settings key" mono>{listed.key}</Fact>
          </dl>
        </div>
      )}
    </section>
  );
}

/** The keys a plugin takes, each set here as it is on the Settings screen: in the folder's key file, applied by a restart. */
function PluginKeys({ names, onSaved }: { names: readonly string[]; onSaved: () => void }) {
  const { client, pollIntervalMs } = useAppClient();
  const read = useView(adminKeysView, {} as never, { client, pollIntervalMs });
  const keys = (read.value as KeysAnswer | undefined)?.keys.filter((key) => names.includes(key.name));
  return (
    <div className="mt-6">
      <PartHeading note="kept in this folder's key file, never in settings.json">Keys</PartHeading>
      <div data-plugin-keys-panel="" className="rounded-lg border border-border bg-surface p-4">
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
      </div>
    </div>
  );
}

/** One installed fact: its name over its value. */
function Fact({ term, mono = false, children }: { term: string; mono?: boolean; children: ReactNode }) {
  return (
    <div className="min-w-0 border-border px-3 py-2.5 not-last:border-r">
      <dt className="text-xs text-text-3">{term}</dt>
      <dd className={cn("truncate text-sm text-foreground", mono && "font-mono text-xs")} title={typeof children === "string" ? children : undefined}>
        {children}
      </dd>
    </div>
  );
}
