// FIX-3321 D6: Plugin Manager turns a plugin off or removes it only on your Approve, on a card.
/**
 * Plugin Manager's change card: what its `offerPluginChange` puts in a conversation, a plugin's name,
 * its scope and the change (`off` or `remove`), and nothing else. The card holds no change logic of
 * its own: it draws the app kit's one approve view, `PluginApproval`, for that one change, and
 * Approve is the Plugins screen's own steps (`usePluginChanges`): the guarded turn-off or remove,
 * then the app's restart, which reloads the page. After the reload the card reads from the settings
 * view whether the plugin is off or gone.
 *
 * Nothing changes on render: only the operator's press. Drawn where nothing can be done (a popup),
 * the card names the change and offers nothing.
 */
import { useState, type ReactNode } from "react";
import type { DataItem } from "@flow-state-dev/core/items";
import { PluginApproval, useAppSettings, usePluginChanges, type PluginChange } from "@flow-state-dev/app/react";
import { errorText } from "@flow-state-dev/core/helpers";
import { useRestart } from "./AppScreen";

/** The change a card asks for, read from its item. */
type OfferedChange = PluginChange & { kind: "off" | "remove" };

/** What the card keeps across the restart's reload: the change it made. */
type DoneRecord = Pick<OfferedChange, "kind" | "name" | "scope">;

/** Where the card keeps its made change for this page's session: one per card, by its item. */
const doneKey = (item: DataItem) => `workstation.pluginChangeDone:${item.requestId}:${item.id}`;

function readDone(item: DataItem): DoneRecord | undefined {
  try {
    const kept = window.sessionStorage.getItem(doneKey(item));
    return kept === null ? undefined : (JSON.parse(kept) as DoneRecord);
  } catch {
    return undefined;
  }
}

/** The card's look: a bordered card in the conversation's width, as the draft card's. */
const CARD = "w-full overflow-hidden rounded-lg border border-border bg-card px-4 py-3 text-sm shadow-(--shadow-card)";

/** `item`'s change, read as untrusted data: `undefined` for anything but a named plugin and `off` or `remove`. */
function changeOf(item: DataItem): OfferedChange | undefined {
  const value = item.value as { plugin?: unknown; scope?: unknown; change?: unknown };
  if (typeof value.plugin !== "string" || value.plugin === "") return undefined;
  if (value.change !== "off" && value.change !== "remove") return undefined;
  return { kind: value.change, name: value.plugin, scope: value.scope === "user" ? "user" : "folder" };
}

/**
 * The change card for `item`. `offers` is whether it offers anything: off in a popup, where a line
 * offers no action.
 */
export function PluginChangeCard({ item, offers }: { item: DataItem; offers: boolean }): ReactNode {
  const change = changeOf(item);
  const [done, setDone] = useState(() => readDone(item));
  if (change === undefined) return null;
  const verb = change.kind === "off" ? "Turn off" : "Remove";
  return (
    <section aria-label={`${verb} plugin ${change.name}`} data-line="plugin-change" data-change={change.kind} className={CARD}>
      <p className="font-semibold text-foreground">
        {verb} plugin {change.name} <span className="font-normal text-text-3">({change.scope === "user" ? "yours, in every folder" : "this folder"})</span>
      </p>
      {!offers ? (
        <p className="mt-1 text-text-2">Open the conversation it was offered in to approve it.</p>
      ) : done !== undefined ? (
        <ChangeOutcome done={done} />
      ) : (
        <ChangeSteps item={item} change={change} onDone={setDone} />
      )}
    </section>
  );
}

/** The approve view for the one change, then the restart. */
function ChangeSteps({ item, change, onDone }: { item: DataItem; change: OfferedChange; onDone: (record: DoneRecord) => void }) {
  const restart = useRestart();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [discarded, setDiscarded] = useState(false);
  // Made, but its restart failed: the card offers the restart alone, since a second Approve finds nothing to change.
  const [restartOnly, setRestartOnly] = useState(false);
  const record: DoneRecord = { kind: change.kind, name: change.name, scope: change.scope };
  const finish = async () => {
    // Kept before the restart reloads the page: the card reads how it went after it.
    window.sessionStorage.setItem(doneKey(item), JSON.stringify(record));
    await restart();
    onDone(record);
  };
  const steps = usePluginChanges(finish);

  const approve = async () => {
    setProblem(undefined);
    setBusy(true);
    try {
      const ended = await steps.approve([change]);
      setProblem(ended.problem);
      setRestartOnly(ended.left.length === 0 && ended.restartNeeded);
    } finally {
      setBusy(false);
    }
  };

  const retryRestart = async () => {
    setProblem(undefined);
    setBusy(true);
    try {
      await finish();
    } catch (error) {
      setProblem(`The change is made, but the restart failed: ${errorText(error)}.`);
    } finally {
      setBusy(false);
    }
  };

  if (discarded) return <p className="mt-1 text-text-2">Not approved. Nothing changed.</p>;
  if (restartOnly) {
    return (
      <div className="mt-2 flex flex-col gap-2">
        {problem === undefined ? null : (
          <p role="alert" data-plugin-change-problem="" className="whitespace-pre-wrap text-destructive">
            {problem}
          </p>
        )}
        <div>
          <button type="button" data-restart="" disabled={busy} onClick={() => void retryRestart()} className="rounded-md border border-border px-3 py-1.5 font-medium hover:bg-surface-raised disabled:opacity-60">
            {busy ? "Restarting…" : "Restart Workstation"}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-2 flex flex-col gap-3">
      <PluginApproval changes={[change]} busy={busy} problem={problem} restarts appName="Workstation" onApprove={() => void approve()} onDiscard={() => setDiscarded(true)} />
    </div>
  );
}

/** How the change went, read from the settings view after the reload. */
function ChangeOutcome({ done }: { done: DoneRecord }) {
  const settings = useAppSettings();
  if (settings.failure !== undefined) return <p className="mt-1 text-text-2">Approved. Couldn't read whether it took: {settings.failure}</p>;
  if (settings.plugins === undefined) return <p className="mt-1 text-text-3">Checking how the restart went…</p>;
  const listed = settings.plugins.find((plugin) => plugin.name === done.name && plugin.scope === done.scope);
  if (done.kind === "remove") {
    return listed === undefined ? (
      <p data-plugin-change-outcome="removed" className="mt-1 text-foreground">Removed {done.name}.</p>
    ) : (
      <p data-plugin-change-outcome="still-there" className="mt-1 text-text-2">Approved, but {done.name} is still installed. Restart Workstation to finish.</p>
    );
  }
  return listed?.state === "ready" ? (
    <p data-plugin-change-outcome="still-on" className="mt-1 text-text-2">Approved, but {done.name} still runs. Restart Workstation to finish.</p>
  ) : (
    <p data-plugin-change-outcome="off" className="mt-1 text-foreground">Turned off {done.name}. Its files stay; turn it back on from the Plugins screen.</p>
  );
}
