// FIX-3161 D1: you approve a plugin Plugin Builder wrote on a card in the conversation.
/**
 * Plugin Builder's draft card: what its `offerPluginDraft` puts in a conversation, the draft's name
 * and scope and nothing else. The card holds no approve logic of its own.
 * *Show the change* is the app kit's guarded stage of that draft, then its preview, through the
 * page's one client (which sends the start secret); the card draws the app kit's one approve view,
 * `PluginApproval`, from the preview's answer, never from its item, so the hash Apply names is the
 * one shown. Approving is the Plugins screen's own steps (`usePluginChanges`): Apply by that hash,
 * then the app's restart, which reloads the page. After the reload the card reads how it went from
 * the settings view: running, or put back by a start that failed. A link opens the same staged
 * draft on the Plugins screen.
 *
 * Nothing is staged on render: only the operator's press stages. Drawn where nothing can be done
 * (a popup), the card names the draft and offers nothing.
 */
import { useState, type ReactNode } from "react";
import type { DataItem } from "@flow-state-dev/core/items";
import { PluginApproval, useAppSettings, usePluginChanges, type PluginChange } from "@flow-state-dev/app/react";
import { errorText } from "@flow-state-dev/core/helpers";
import { useAppClient } from "../app/provider";
import { adminSettingsView } from "../../server/admin-ref.ts";
import { pluginPreviewAddress } from "../lib/address";
import { useRestart } from "./AppScreen";

/** What the card keeps across the restart's reload: the install it applied, and the last failed start before it. */
interface AppliedRecord {
  readonly name: string;
  readonly scope: "user" | "folder";
  readonly hash: string;
  /** When the last failed start was before the restart, `null` for none: a different one after it failed on this. */
  readonly failureBefore: string | null;
}

/** Where the card keeps its applied install for this page's session: one per card, by its item. */
const appliedKey = (item: DataItem) => `teammates.pluginDraftApplied:${item.requestId}:${item.id}`;

function readApplied(item: DataItem): AppliedRecord | undefined {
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
        <DraftOutcome applied={applied} />
      ) : (
        <DraftSteps item={item} draft={draft} scope={scope} onApplied={setApplied} />
      )}
    </section>
  );
}

/** *Show the change*, then the approve view from the preview's answer, Apply and the restart. */
function DraftSteps({ item, draft, scope, onApplied }: { item: DataItem; draft: string; scope: "user" | "folder"; onApplied: (record: AppliedRecord) => void }) {
  const { client } = useAppClient();
  const restart = useRestart();
  const [install, setInstall] = useState<PluginChange & { kind: "install" }>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const steps = usePluginChanges(async () => {
    // Kept before the restart reloads the page: the card reads how it went after it.
    const before = (await client.view(adminSettingsView, {} as never)).value as { lastFailure: { at: string } | null } | undefined;
    const record: AppliedRecord = { name: install!.name, scope: install!.scope, hash: install!.hash, failureBefore: before?.lastFailure?.at ?? null };
    window.sessionStorage.setItem(appliedKey(item), JSON.stringify(record));
    await restart();
    onApplied(record);
  });

  const show = async () => {
    setProblem(undefined);
    setBusy(true);
    try {
      await steps.stage({ draft, scope });
      setInstall(await steps.stagedInstall());
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const approve = async () => {
    if (install === undefined) return;
    setProblem(undefined);
    setBusy(true);
    try {
      const ended = await steps.approve([install]);
      // A refused Apply (the slot changed since this preview, say) keeps the view; the restart's failure says so.
      if (ended.left.length === 0 && ended.problem === undefined) setInstall(undefined);
      setProblem(ended.problem);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 flex flex-col gap-3">
      {install === undefined ? (
        <div>
          <button type="button" disabled={busy} onClick={() => void show()} className="rounded-md border border-border px-3 py-1.5 font-medium hover:bg-surface-raised disabled:opacity-60">
            {busy ? "Showing the change…" : "Show the change"}
          </button>
        </div>
      ) : (
        <>
          <PluginApproval changes={[install]} busy={busy} restarts appName="Teammates" onApprove={() => void approve()} onDiscard={() => setInstall(undefined)} />
          <a href={pluginPreviewAddress(window.location.href)} className="text-xs text-text-2 underline">
            Open this change on the Plugins screen
          </a>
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
function DraftOutcome({ applied }: { applied: AppliedRecord }) {
  const settings = useAppSettings();
  if (settings.failure !== undefined) return <p className="mt-1 text-text-2">Applied. Couldn't read whether it runs: {settings.failure}</p>;
  if (settings.plugins === undefined) return <p className="mt-1 text-text-3">Checking how the restart went…</p>;
  const failed = settings.lastFailure !== null && settings.lastFailure.at !== applied.failureBefore;
  if (failed) {
    return (
      <p role="alert" data-plugin-draft-outcome="put-back" className="mt-1 text-destructive">
        The restart failed, and Teammates put {applied.name} back: {settings.lastFailure!.message}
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
      Applied {applied.name} at {applied.hash}, but it isn't running: {listed?.problem ?? "it isn't listed. Restart Teammates to apply it."}
    </p>
  );
}
