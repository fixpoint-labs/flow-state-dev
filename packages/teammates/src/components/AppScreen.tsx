/**
 * The frame the Settings screen sits in, in the conversation's place, and the banners over it. A
 * change to the app folder is saved at once and applies on a restart: *Restart now* asks the server
 * to start again, waits until the new server answers, and reloads the page on it: at the new port
 * when the restart moved it there, once Teammates (not just any server) answers there. A start that failed after a change was undone by the supervisor;
 * the failure banner says what failed, until dismissed.
 */
import { useCallback, useState, type ReactNode } from "react";
import { useAction, useView } from "@flow-state-dev/react";
import { errorText, oneOffSessionId } from "@flow-state-dev/core/helpers";
import { useAppClient } from "../app";
import { ADMIN_FLOW, adminSettingsView } from "../../server/admin-ref.ts";
import { cn } from "../lib/utils";
import { plain, primary } from "./TeammateForms";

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
  const { execute } = useAction({ flowKind: ADMIN_FLOW, action, result: true });
  return useCallback(
    async (input: unknown) => {
      const result = await execute(input, oneOffSessionId());
      if (result.status !== "completed") throw new Error(result.error?.message ?? `${ADMIN_FLOW}.${action} ended ${result.status}.`);
      return result.output as O;
    },
    [execute, action],
  );
}

/** How long Restart waits for the new server before saying so. */
const RESTART_WAIT_MS = 120_000;

/** This page's address on `port`, or `undefined` when the page is on it already. */
function addressOn(port: number | null): string | undefined {
  const here = new URL(window.location.href);
  if (port === null || String(port) === (here.port || (here.protocol === "https:" ? "443" : "80"))) return undefined;
  here.port = String(port);
  return here.href;
}

/** How long one look at the new port waits for its answer. */
const PROBE_MS = 5_000;

/**
 * Whether Teammates answers at `address`, not just any server. Another port is another origin, whose
 * answers can't be read, so this loads the page's own stylesheet from there: a file named by its
 * build's content hash, which a browser takes only as CSS. Something else on that port has no such
 * file. `false` on a page with no stylesheet of its own, such as the dev server's.
 */
function isTeammatesAt(address: string): Promise<boolean> {
  const own = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"][href]');
  if (own === null) return Promise.resolve(false);
  const { pathname } = new URL(own.href);
  return new Promise((resolve) => {
    const probe = Object.assign(document.createElement("link"), { rel: "stylesheet", media: "not all" });
    const done = (found: boolean) => {
      clearTimeout(timer);
      probe.remove();
      resolve(found);
    };
    const timer = setTimeout(() => done(false), PROBE_MS);
    probe.onload = () => done(true);
    probe.onerror = () => done(false);
    probe.href = new URL(pathname, address).href;
    document.head.append(probe);
  });
}

/** The banners over a screen: a failed start that was undone, and a change waiting for a restart. */
function RestartBanner() {
  const { client, pollIntervalMs } = useAppClient();
  const settings = useView(adminSettingsView, {}, { client, pollIntervalMs });
  const restartServer = useAdminAction<{ port: number | null }>("restart");
  const clearFailure = useAdminAction("clearFailure");
  const [restarting, setRestarting] = useState(false);
  const [problem, setProblem] = useState<string>();
  const value = settings.value;
  if (value === undefined) return null;

  const restart = async () => {
    setRestarting(true);
    setProblem(undefined);
    let moved: string | undefined;
    try {
      moved = addressOn((await restartServer({})).port);
    } catch (error) {
      setRestarting(false);
      return setProblem(errorText(error));
    }
    // The old server answers until it closes: wait for one that has no change waiting, or that undid it.
    // A changed port moves the new server: go to it there. One that undid the change comes back here.
    const deadline = Date.now() + RESTART_WAIT_MS;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    while (Date.now() < deadline) {
      if (moved !== undefined && (await isTeammatesAt(moved))) return window.location.assign(moved);
      try {
        const next = (await client.view(adminSettingsView)).value;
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
          <p className="font-semibold">Your last change stopped Teammates from starting, so it was undone.</p>
          <p className="mt-1">The settings went back to the ones that last worked.</p>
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
