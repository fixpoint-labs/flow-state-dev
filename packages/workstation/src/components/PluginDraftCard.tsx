// FIX-3161 D1: you approve a plugin Plugin Manager wrote on a card in the conversation.
/**
 * Plugin Manager's draft card: what its `offerPluginDraft` puts in a conversation, the draft's name
 * and scope and nothing else. The card holds no approve logic of its own.
 * *Show the change* is the app kit's guarded stage of that draft, then its preview, through the
 * page's one client (which sends the start secret); the card draws the app kit's one approve view,
 * `PluginApproval`, from the preview's answer, never from its item, so the hash Apply names is the
 * one shown. Approving is the Plugins screen's own steps (`usePluginChanges`): Apply by that hash,
 * then the app's restart, which reloads the page. After the reload the card reads how it went from
 * the settings view: running, or put back by a start that failed. A link opens the same staged
 * draft on the Plugins screen. The change card (`PluginChangeCard`) draws the same steps for a
 * plugin it adds or turns on.
 *
 * Nothing is staged on render: only the operator's press stages. Drawn where nothing can be done
 * (a popup), the card names the draft and offers nothing.
 */
import { useRef, useState, type ReactNode } from "react";
import type { DataItem } from "@flow-state-dev/core/items";
import { PluginApproval, useAppSettings, usePluginChanges, type PluginChange, type PluginChangeSteps } from "@flow-state-dev/app/react";
import { errorText } from "@flow-state-dev/core/helpers";
import { useAppClient } from "../app/provider";
import { adminSettingsView } from "../../server/admin-ref.ts";
import { pluginPreviewAddress } from "../lib/address";
import { useRestart } from "./AppScreen";

/** A change that puts a plugin's code in the app, shown before it is approved: an install, or a turn-on. */
type ShownChange = PluginChange & { kind: "install" | "on" };

/** What the card keeps across the restart's reload: the change it applied, and the last failed start before it. */
interface AppliedRecord {
  readonly name: string;
  readonly scope: "user" | "folder";
  readonly hash: string;
  /** When the last failed start was before the restart, `null` for none: a different one after it failed on this. */
  readonly failureBefore: string | null;
}

/** Where the card keeps its applied install for this page's session: one per card, by its item. */
const appliedKey = (item: DataItem) => `workstation.pluginDraftApplied:${item.requestId}:${item.id}`;

/** What `item`'s card applied before the page's reload, `undefined` for nothing. */
export function readApplied(item: DataItem): AppliedRecord | undefined {
  try {
    const kept = window.sessionStorage.getItem(appliedKey(item));
    return kept === null ? undefined : (JSON.parse(kept) as AppliedRecord);
  } catch {
    return undefined;
  }
}

/** The card's look: a bordered card in the conversation's width. */
const CARD = "w-full overflow-hidden rounded-lg border border-border bg-card px-4 py-3 text-sm shadow-(--shadow-card)";

/**
 * The draft card for `item`. `offers` is whether it offers anything: off in a popup, where a line
 * offers no action.
 */
export function PluginDraftCard({ item, offers }: { item: DataItem; offers: boolean }): ReactNode {
  // `{ draft, scope }`, as `offerPluginDraft` writes it: read as untrusted data, with nothing else believed.
  const value = item.value as { draft?: unknown; scope?: unknown };
  const draft = typeof value.draft === "string" ? value.draft : "";
  const scope = value.scope === "user" ? "user" : "folder";
  const [applied, setApplied] = useState(() => readApplied(item));
  return (
    <section aria-label={`Plugin draft ${draft}`} data-line="plugin-draft" data-draft={draft} className={CARD}>
      <p className="font-semibold text-foreground">
        Plugin draft {draft} <span className="font-normal text-text-3">({scope === "user" ? "for you, in every folder" : "this folder"})</span>
      </p>
      {!offers ? (
        <p className="mt-1 text-text-2">Open the conversation it was offered in to see the change and apply it.</p>
      ) : applied !== undefined ? (
        <ShownOutcome applied={applied} />
      ) : (
        <ShownSteps
          item={item}
          onApplied={setApplied}
          show={async (steps) => {
            await steps.stage({ draft, scope });
            const staged = await steps.stagedInstall();
            // The slot is shared: another card's Show the change can replace it between these two calls.
            if (staged.name !== draft || staged.scope !== scope) {
              throw new Error(`The preview now holds ${staged.name} (${staged.scope}), not this draft: another change was shown since. Show this change again.`);
            }
            return staged;
          }}
        />
      )}
    </section>
  );
}

/**
 * *Show the change*, then the approve view of what `show` answers, Apply and the restart. `show`
 * runs only on the operator's press, and changes nothing that runs.
 */
export function ShownSteps({ item, show, onApplied }: { item: DataItem; show: (steps: PluginChangeSteps) => Promise<ShownChange>; onApplied: (record: AppliedRecord) => void }) {
  const { client } = useAppClient();
  const restart = useRestart();
  const [shown, setShown] = useState<ShownChange>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  // Applied, but its restart failed: the card offers the restart alone, since a second Apply finds nothing staged.
  const [restartOnly, setRestartOnly] = useState(false);
  // The change Apply took, read by the restart that follows it, whatever render that runs in.
  const applying = useRef<ShownChange>(undefined);
  const finish = async () => {
    const applied = applying.current!;
    // Kept before the restart reloads the page: the card reads how it went after it.
    const before = (await client.view(adminSettingsView, {} as never)).value as { lastFailure: { at: string } | null } | undefined;
    const record: AppliedRecord = { name: applied.name, scope: applied.scope, hash: applied.hash, failureBefore: before?.lastFailure?.at ?? null };
    window.sessionStorage.setItem(appliedKey(item), JSON.stringify(record));
    await restart();
    onApplied(record);
  };
  const steps = usePluginChanges(finish);

  const showIt = async () => {
    setProblem(undefined);
    setBusy(true);
    try {
      setShown(await show(steps));
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const approve = async () => {
    if (shown === undefined) return;
    setProblem(undefined);
    setBusy(true);
    applying.current = shown;
    try {
      const ended = await steps.approve([shown]);
      // A refused Apply (the slot changed since this preview, say) keeps the view; an Apply whose restart failed offers the restart alone.
      if (ended.left.length === 0) setShown(undefined);
      setRestartOnly(ended.left.length === 0 && ended.restartNeeded);
      setProblem(ended.problem);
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
      setProblem(`The change is saved, but the restart failed: ${errorText(error)}.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 flex flex-col gap-3">
      {restartOnly ? (
        <div>
          <button type="button" data-restart="" disabled={busy} onClick={() => void retryRestart()} className="rounded-md border border-border px-3 py-1.5 font-medium hover:bg-surface-raised disabled:opacity-60">
            {busy ? "Restarting…" : "Restart Workstation"}
          </button>
        </div>
      ) : shown === undefined ? (
        <div>
          <button type="button" disabled={busy} onClick={() => void showIt()} className="rounded-md border border-border px-3 py-1.5 font-medium hover:bg-surface-raised disabled:opacity-60">
            {busy ? "Showing the change…" : "Show the change"}
          </button>
        </div>
      ) : (
        <>
          <PluginApproval changes={[shown]} busy={busy} restarts appName="Workstation" onApprove={() => void approve()} onDiscard={() => setShown(undefined)} onChange={(changed) => changed.kind === "install" && setShown(changed)} />
          {shown.kind === "on" ? null : (
            <a href={pluginPreviewAddress(window.location.href)} className="text-xs text-text-2 underline">
              Open this change on the Plugins screen
            </a>
          )}
        </>
      )}
      {problem === undefined ? null : (
        <p role="alert" data-plugin-draft-problem="" className="whitespace-pre-wrap text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}

/** How the restart after Apply went, read from the settings view after the reload. */
export function ShownOutcome({ applied }: { applied: AppliedRecord }) {
  const settings = useAppSettings();
  if (settings.failure !== undefined) return <p className="mt-1 text-text-2">Applied. Couldn't read whether it runs: {settings.failure}</p>;
  if (settings.plugins === undefined) return <p className="mt-1 text-text-3">Checking how the restart went…</p>;
  // Only a failure since Apply that left this plugin off: a later start can fail on something else.
  const failed =
    settings.lastFailure !== null &&
    settings.lastFailure.at !== applied.failureBefore &&
    (settings.lastFailure.plugins ?? []).some((plugin) => plugin.name === applied.name && plugin.scope === applied.scope);
  if (failed) {
    return (
      <p role="alert" data-plugin-draft-outcome="put-back" className="mt-1 text-destructive">
        The restart failed, and Workstation put {applied.name} back: {settings.lastFailure!.message}
      </p>
    );
  }
  const listed = settings.plugins.find((plugin) => plugin.name === applied.name && plugin.scope === applied.scope);
  if (listed?.state === "ready") {
    return (
      <p data-plugin-draft-outcome="applied" className="mt-1 text-foreground">
        Applied {applied.name} at {applied.hash}. It runs now.
      </p>
    );
  }
  return (
    <p data-plugin-draft-outcome="not-running" className="mt-1 text-text-2">
      Applied {applied.name} at {applied.hash}, but it isn't running: {listed?.problem ?? "it isn't listed. Restart Workstation to apply it."}
    </p>
  );
}
