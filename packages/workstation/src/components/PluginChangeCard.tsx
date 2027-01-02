// FIX-3321 D6: Plugin Manager adds, turns on, turns off or removes a plugin only on your Approve, on a card.
/**
 * Plugin Manager's change card: what its `offerPluginChange` puts in a conversation, a plugin's name,
 * its scope and the change (`on`, `off` or `remove`), or its `offerPluginAdd`, a git address, and
 * nothing else. The two that put code in the app, adding and turning on, are first shown and then
 * approved by the hash shown, with the draft card's own steps (`ShownSteps`). For the other two the
 * card holds no change logic of its own: it draws the app kit's one approve view, `PluginApproval`, for that one change, and
 * Approve is the Plugins screen's own steps (`usePluginChanges`): the guarded turn-off or remove,
 * then the app's restart, which reloads the page. After the reload the card reads from the settings
 * view whether the plugin is off or gone.
 *
 * Nothing changes on render: only the operator's press. Drawn where nothing can be done (a popup),
 * the card names the change and offers nothing.
 */
import { useState, type ReactNode } from "react";
import type { DataItem } from "@flow-state-dev/core/items";
import { PluginApproval, useAppSettings, type PluginChange } from "@flow-state-dev/app/react";
import { useRestart } from "./AppScreen";
import { CARD, readApplied, readKept, RestartButton, ShownOutcome, ShownSteps, useApproveThenRestart } from "./PluginDraftCard";

/** A turn-off or a remove a card asks for, read from its item: approved as it is, with no code to show. */
type OfferedChange = PluginChange & { kind: "off" | "remove" };

/** What the card keeps across the restart's reload: the change it made. */
type DoneRecord = Pick<OfferedChange, "kind" | "name" | "scope">;

/** Where the card keeps its made change for this page's session: one per card, by its item. */
const doneKey = (item: DataItem) => `workstation.pluginChangeDone:${item.requestId}:${item.id}`;

/** A plugin a card adds or turns on, read from its item: shown before it is approved. */
type OfferedCode = { readonly kind: "add"; readonly git: string } | { readonly kind: "on"; readonly name: string; readonly scope: "user" | "folder" };

/** `item`'s change, read as untrusted data: `undefined` for anything but a git address to add, or a named plugin and `on`, `off` or `remove`. */
function changeOf(item: DataItem): OfferedChange | OfferedCode | undefined {
  const value = item.value as { plugin?: unknown; scope?: unknown; change?: unknown; git?: unknown };
  if (value.change === "add") return typeof value.git === "string" && value.git !== "" ? { kind: "add", git: value.git } : undefined;
  if (typeof value.plugin !== "string" || value.plugin === "") return undefined;
  if (value.change !== "on" && value.change !== "off" && value.change !== "remove") return undefined;
  return { kind: value.change, name: value.plugin, scope: value.scope === "user" ? "user" : "folder" };
}

/**
 * The change card for `item`. `offers` is whether it offers anything: off in a popup, where a line
 * offers no action.
 */
export function PluginChangeCard({ item, offers }: { item: DataItem; offers: boolean }): ReactNode {
  const change = changeOf(item);
  const [done, setDone] = useState(() => readKept<DoneRecord>(doneKey(item)));
  if (change === undefined) return null;
  if (change.kind === "add" || change.kind === "on") return <CodeCard item={item} change={change} offers={offers} />;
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

/** The card for a plugin added or turned on: its files first, on the operator's press, then their Approve. */
function CodeCard({ item, change, offers }: { item: DataItem; change: OfferedCode; offers: boolean }) {
  const [applied, setApplied] = useState(() => readApplied(item));
  const title = change.kind === "add" ? `Add the plugin at ${change.git}` : `Turn on plugin ${change.name}`;
  return (
    <section aria-label={title} data-line="plugin-change" data-change={change.kind} className={CARD}>
      <p className="font-semibold break-words text-foreground">
        {title} <span className="font-normal text-text-3">({change.kind === "on" && change.scope === "user" ? "yours, in every folder" : "this folder"})</span>
      </p>
      {!offers ? (
        <p className="mt-1 text-text-2">Open the conversation it was offered in to see it and approve it.</p>
      ) : applied !== undefined ? (
        <ShownOutcome applied={applied} />
      ) : (
        <ShownSteps
          item={item}
          onApplied={setApplied}
          show={async (steps) => {
            if (change.kind === "on") return steps.shownTurnOn({ scope: change.scope, name: change.name });
            const source = await steps.stage({ git: change.git });
            const staged = await steps.stagedInstall();
            // The slot is shared: another card's Show the change can replace it between these two calls.
            if (staged.source !== source) throw new Error(`The preview now holds ${staged.name} from ${staged.source}, not this plugin: another change was shown since. Show this change again.`);
            return staged;
          }}
        />
      )}
    </section>
  );
}

/** The approve view for the one change, then the restart. */
function ChangeSteps({ item, change, onDone }: { item: DataItem; change: OfferedChange; onDone: (record: DoneRecord) => void }) {
  const restart = useRestart();
  const [discarded, setDiscarded] = useState(false);
  const record: DoneRecord = { kind: change.kind, name: change.name, scope: change.scope };
  const finish = async () => {
    // Kept before the restart reloads the page: the card reads how it went after it.
    window.sessionStorage.setItem(doneKey(item), JSON.stringify(record));
    await restart();
    onDone(record);
  };
  const { busy, problem, restartOnly, approve, retryRestart } = useApproveThenRestart(finish, "made");

  if (discarded) return <p className="mt-1 text-text-2">Not approved. Nothing changed.</p>;
  if (restartOnly) {
    return (
      <div className="mt-2 flex flex-col gap-2">
        {problem === undefined ? null : (
          <p role="alert" data-plugin-change-problem="" className="whitespace-pre-wrap text-destructive">
            {problem}
          </p>
        )}
        <RestartButton busy={busy} onPress={retryRestart} />
      </div>
    );
  }
  return (
    <div className="mt-2 flex flex-col gap-3">
      <PluginApproval changes={[change]} busy={busy} problem={problem} restarts appName="Workstation" onApprove={() => void approve(change)} onDiscard={() => setDiscarded(true)} />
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
      <p data-plugin-change-outcome="still-there" className="mt-1 text-text-2">Approved, but {done.name} is installed. Restart Workstation to finish, unless you added it again since.</p>
    );
  }
  return listed?.state === "ready" ? (
    <p data-plugin-change-outcome="still-on" className="mt-1 text-text-2">Approved, but {done.name} is on. Restart Workstation to finish, unless you turned it on again since.</p>
  ) : (
    <p data-plugin-change-outcome="off" className="mt-1 text-foreground">Turned off {done.name}. Its files stay: ask Plugin Manager to turn it back on, or do it on the Plugins screen.</p>
  );
}
