/**
 * The frame the Settings screen sits in, in the conversation's place, and the banners over it. A
 * change to the folder is saved at once and applies on a restart: *Restart now* asks the server to
 * start again (the app kit's admin flow), waits until the new server answers, and reloads the page.
 * The last start that failed, which the app kit records, is shown until dismissed.
 */
import { useCallback, useState, type ReactNode } from "react";
import { useAction, useView } from "@flow-state-dev/react";
import { APP_ADMIN_CLEAR_FAILURE, APP_ADMIN_FLOW, APP_ADMIN_RESTART, type SettingsAnswer } from "@flow-state-dev/app/react";
import { errorText, oneOffSessionId } from "@flow-state-dev/core/helpers";
import { useAppClient } from "../app";
import { adminSettingsView } from "../../server/admin-ref.ts";
import { cn } from "../lib/utils";
import { plain, primary } from "./TeammateForms";

/** The settings view's answer, as the page reads it. */
export function useAdminSettings(): { value: SettingsAnswer | undefined; stale: boolean; failure: string | undefined; refresh: () => void } {
  const { client, pollIntervalMs } = useAppClient();
  const read = useView(adminSettingsView, {} as never, { client, pollIntervalMs });
  return { value: read.value as SettingsAnswer | undefined, stale: read.stale, failure: read.failure?.message, refresh: read.refresh };
}

/** A screen in the conversation's place: its heading, a line under it, and its body. */
export function ScreenFrame({ title, description, actions, children }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <main aria-label={title} className="h-full min-h-0 overflow-y-auto bg-background">
      <div className="mx-auto flex max-w-3xl flex-col gap-5 px-6 pt-8 pb-16">
        <header className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold text-foreground">{title}</h1>
            {description === undefined ? null : <p className="mt-1 text-sm text-text-2">{description}</p>}
          </div>
          {actions}
        </header>
        <RestartBanner />
        {children}
      </div>
    </main>
  );
}

/** A titled group of settings, on a card. */
export function ScreenSection({ title, description, children, className }: { title: string; description?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn("rounded-lg border border-border bg-surface p-4 shadow-(--shadow-card)", className)}>
      <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      {description === undefined ? null : <p className="mt-0.5 text-xs text-text-2">{description}</p>}
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </section>
  );
}

/**
 * Action `action` of the admin flow, as a call that resolves with its output. Each run is a request
 * of its own, in no conversation (`oneOffSessionId`). @throws With the action's own error when it
 * doesn't complete.
 */
export function useAdminAction<O = unknown>(action: string): (input: unknown) => Promise<O> {
  const { execute } = useAction({ flowKind: APP_ADMIN_FLOW, action, result: true });
  return useCallback(
    async (input: unknown) => {
      const result = await execute(input, oneOffSessionId());
      if (result.status !== "completed") throw new Error(result.error?.message ?? `${APP_ADMIN_FLOW}.${action} ended ${result.status}.`);
      return result.output as O;
    },
    [execute, action],
  );
}

/** How long Restart waits for the new server before saying so. */
const RESTART_WAIT_MS = 120_000;

/** The banners over a screen: a failed start that was undone, and a change waiting for a restart. */
function RestartBanner() {
  const { client } = useAppClient();
  const settings = useAdminSettings();
  const restartServer = useAdminAction(APP_ADMIN_RESTART);
  const clearFailure = useAdminAction(APP_ADMIN_CLEAR_FAILURE);
  const [restarting, setRestarting] = useState(false);
  const [problem, setProblem] = useState<string>();
  const value = settings.value;
  if (value === undefined) return null;

  const restart = async () => {
    setRestarting(true);
    setProblem(undefined);
    try {
      await restartServer({});
    } catch (error) {
      setRestarting(false);
      return setProblem(errorText(error));
    }
    // The old server answers until it closes: wait for one that has no change waiting, or that failed anew.
    const deadline = Date.now() + RESTART_WAIT_MS;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    while (Date.now() < deadline) {
      try {
        const next = (await client.view(adminSettingsView, {} as never)).value as SettingsAnswer | undefined;
        if (next !== undefined && (!next.changed || next.lastFailure?.at !== value.lastFailure?.at)) return window.location.reload();
      } catch {
        // Between servers: nothing answers yet.
      }
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
    setRestarting(false);
    setProblem("Teammates didn't come back within two minutes. Check the window or terminal it runs in.");
  };

  return (
    <>
      {value.lastFailure === null ? null : (
        <div role="alert" className="rounded-md border border-warning-line bg-warning-soft px-4 py-3 text-sm text-warning-text">
          <p className="font-semibold">The last start of Teammates failed.</p>
          <pre className="mt-2 max-h-40 overflow-auto rounded-sm bg-background/60 p-2 font-mono text-xs whitespace-pre-wrap text-foreground">{value.lastFailure.message}</pre>
          <button type="button" className={cn(plain, "mt-2 bg-background text-xs text-foreground")} onClick={() => void clearFailure({}).then(settings.refresh)}>
            Dismiss
          </button>
        </div>
      )}
      {value.changed ? (
        <div role="status" className="flex items-center gap-3 rounded-md border border-brand/40 bg-brand/10 px-4 py-3 text-sm text-foreground">
          <p className="min-w-0 flex-1">{value.canRestart ? "Your changes are saved. Restart Teammates to apply them." : "Your changes are saved. Restart Teammates where it runs to apply them."}</p>
          {value.canRestart ? (
            <button type="button" className={cn(primary, "shrink-0 text-sm")} disabled={restarting} onClick={() => void restart()}>
              {restarting ? "Restarting…" : "Restart now"}
            </button>
          ) : null}
        </div>
      ) : null}
      {problem === undefined ? null : (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
    </>
  );
}
