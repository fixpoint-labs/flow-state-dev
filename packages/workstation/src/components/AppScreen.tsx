/**
 * The frame the Settings screen sits in, in the conversation's place, with the app kit's status line
 * over it (`SettingsStatus`: a change waiting for a restart, the last start that failed). Workstation
 * keeps only its restart: *Restart now* asks the server to start again (the app kit's admin flow),
 * waits until the new server answers, and reloads the page.
 */
import { useCallback, type ReactNode, type Ref } from "react";
import { useAction } from "@flow-state-dev/react";
import { APP_ADMIN_FLOW, APP_ADMIN_GUARDED_FLOW, APP_ADMIN_RESTART, APP_ADMIN_SAVE, type SaveAnswer } from "@flow-state-dev/app/react";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { useAppClient } from "../app/provider";
import { adminSettingsView } from "../../server/admin-ref.ts";
import { cn } from "../lib/utils";

/**
 * A screen in the conversation's place: its heading, a line under it, and its body; `wide` for a body
 * with a column of its own beside it. A `footer` stays at the area's foot while the body scrolls.
 * While `loading`, it is no place for the cursor yet: what is read draws it afresh.
 */
export function ScreenFrame({ title, description, actions, status, footer, wide = false, loading = false, children }: { title: string; description?: ReactNode; actions?: ReactNode; status?: ReactNode; footer?: ReactNode; wide?: boolean; loading?: boolean; children: ReactNode }) {
  return (
    <main aria-label={title} data-screen={loading ? undefined : ""} tabIndex={-1} className="flex h-full min-h-0 flex-col bg-background outline-none">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn("mx-auto flex flex-col gap-5 px-6 pt-8 pb-16", wide ? "max-w-5xl" : "max-w-3xl")}>
          <header className="flex items-start gap-4">
            <div className="min-w-0 flex-1">
              <h1 className="text-xl font-semibold text-foreground">{title}</h1>
              {description === undefined ? null : <p className="mt-1 text-sm text-text-2">{description}</p>}
            </div>
            {actions}
          </header>
          {status}
          {children}
        </div>
      </div>
      {footer}
    </main>
  );
}

/** A titled group of settings, on a card. */
export function ScreenSection({ title, description, children, className, ref }: { title: string; description?: ReactNode; children: ReactNode; className?: string; ref?: Ref<HTMLElement> }) {
  return (
    <section ref={ref} aria-label={title} className={cn("rounded-lg border border-border bg-surface p-4 shadow-(--shadow-card)", className)}>
      <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      {description === undefined ? null : <p className="mt-0.5 text-xs text-text-2">{description}</p>}
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </section>
  );
}

/**
 * Action `action` of the admin flow (or of `flowKind`, the guarded one's for restart), as a call that
 * resolves with its output. Each run is a request of its own, in no conversation (`oneOffSessionId`).
 * @throws With the action's own error when it doesn't complete.
 */
function useAdminAction<O = unknown>(action: string, flowKind: string = APP_ADMIN_FLOW): (input: unknown) => Promise<O> {
  const { execute } = useAction({ flowKind, action, result: true });
  return useCallback(
    async (input: unknown) => {
      const result = await execute(input, oneOffSessionId());
      if (result.status !== "completed") throw new Error(result.error?.message ?? `${flowKind}.${action} ended ${result.status}.`);
      return result.output as O;
    },
    [execute, action, flowKind],
  );
}

/**
 * Saves this app's settings: with the start secret this tab holds, so a changed list of models applies at
 * once, else as an ordinary save, which waits for a restart. A save the settings refuse fails with their reason.
 */
export function useSaveSettings(): (input: unknown) => Promise<SaveAnswer> {
  const guarded = useAdminAction<SaveAnswer>(APP_ADMIN_SAVE, APP_ADMIN_GUARDED_FLOW);
  const plain = useAdminAction<SaveAnswer>(APP_ADMIN_SAVE);
  return useCallback((input: unknown) => guarded(input).catch(() => plain(input)), [guarded, plain]);
}

/** How long Restart waits for the new server before saying so. */
const RESTART_WAIT_MS = 120_000;

/**
 * The restart `SettingsStatus` offers: ask the server to start again, then wait for a new one that
 * has no change waiting, or that failed anew, and reload the page on it.
 *
 * @throws Error naming what to check when no new server answers within two minutes.
 */
export function useRestart(): () => Promise<void> {
  const { client } = useAppClient();
  const restartServer = useAdminAction(APP_ADMIN_RESTART, APP_ADMIN_GUARDED_FLOW);
  return useCallback(async () => {
    const before = (await client.view(adminSettingsView, {} as never)).value as Answer | undefined;
    await restartServer({});
    // The old server answers until it closes.
    const deadline = Date.now() + RESTART_WAIT_MS;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    while (Date.now() < deadline) {
      try {
        const next = (await client.view(adminSettingsView, {} as never)).value as Answer | undefined;
        if (next !== undefined && (!next.changed || next.lastFailure?.at !== before?.lastFailure?.at)) return window.location.reload();
      } catch {
        // Between servers: nothing answers yet.
      }
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
    throw new Error("Workstation didn't come back within two minutes. Check the window or terminal it runs in.");
  }, [client, restartServer]);
}

/** What the wait reads of the settings view. */
type Answer = { changed: boolean; lastFailure: { at: string } | null };
