/**
 * A connector's settings, in its plugin's panel: whether its service is connected, and for each of
 * its tools whether a teammate may use it, must ask you first, or doesn't have it. A choice is the
 * connectors kit's own record, so it holds for the next call, with no restart.
 */
import { useEffect, useState } from "react";
import { useAction, useView } from "@flow-state-dev/react";
import type { ConnectorTool, ToolPermission } from "@flow-state-dev/tools/connectors";
import { errorText, oneOffSessionId } from "@flow-state-dev/core/helpers";
import { CONNECTORS_FLOW, connectorView } from "../../server/connectors-ref.ts";
import { useAppClient } from "../app";
import { plain } from "./TeammateForms";

const CHOICES: readonly (readonly [ToolPermission, string])[] = [
  ["allow", "Use without asking"],
  ["ask", "Ask me first"],
  ["off", "Off"],
];

export function ConnectorTools({ connector, title }: { connector: string; title: string }) {
  const { client, pollIntervalMs } = useAppClient();
  const read = useView(connectorView, { connector }, { client, pollIntervalMs });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** The service's sign-in page was opened. In the desktop app that is another window, so this page looks for its end. */
  const [signingIn, setSigningIn] = useState(false);
  /** What was just picked, shown until the next read has it. */
  const [picked, setPicked] = useState<{ tool: string; permission: ToolPermission }>();
  const shown = read.value;
  const { refresh } = read;
  // A connection that comes up changes no record, so nothing tells the page to read again.
  const moving = shown?.status === "connecting" || (signingIn && shown?.status === "signed-out");
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(refresh, 1_000);
    return () => clearInterval(timer);
  }, [moving, refresh]);

  useEffect(() => setPicked(undefined), [shown]);
  const permit = useAction({ flowKind: CONNECTORS_FLOW, action: "setPermission", result: true });
  const reconnect = useAction({ flowKind: CONNECTORS_FLOW, action: "connect", result: true });
  const start = useAction({ flowKind: CONNECTORS_FLOW, action: "startSignIn", result: true });
  const end = useAction({ flowKind: CONNECTORS_FLOW, action: "signOut", result: true });
  const run = async ({ execute }: Pick<typeof permit, "execute">, input: Record<string, unknown>) => {
    setProblem(undefined);
    setBusy(true);
    try {
      const ended = await execute(input, oneOffSessionId());
      if (ended.status !== "completed") throw new Error(ended.error?.message ?? "It wasn't saved.");
      refresh();
      return ended.output;
    } catch (error) {
      setPicked(undefined);
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  // A view only looks. A connection that works by a sign-in is made by an action, which can renew it.
  const idle = shown?.status === "connecting" && shown.signsIn;
  useEffect(() => {
    if (!idle) return;
    const connect = () => void run(reconnect, { connector });
    connect();
    // A call that never got there leaves it down. Calls that overlap share one try.
    const timer = setInterval(connect, 5_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once each time it is found down.
  }, [idle, connector]);

  const signIn = async () => {
    setSigningIn(false);
    const started = (await run(start, { connector, returnTo: `${window.location.origin}${window.location.pathname}` })) as { page: string } | undefined;
    if (started === undefined) return;
    setSigningIn(true);
    window.location.assign(started.page);
  };
  const signInButton = (label: string) => (
    <button type="button" className={plain} disabled={busy} onClick={() => void signIn()}>
      {label}
    </button>
  );

  const groups = [
    { heading: "Can change things", tools: (shown?.tools ?? []).filter((tool) => !tool.readOnly) },
    { heading: "Only read", tools: (shown?.tools ?? []).filter((tool) => tool.readOnly) },
  ].filter(({ tools }) => tools.length > 0);
  const standing =
    shown === undefined
      ? read.stale
        ? `The tools didn't load: ${read.failure?.message ?? "no answer"}`
        : "Loading…"
      : shown.status === "no-key"
        ? `Save a key for ${title} and restart to see its tools.`
        : shown.status === "signed-out"
          ? signingIn
            ? `Finish signing in to ${title} in your browser.`
            : `Sign in to ${title} to see its tools. Teammates then work in it as you.`
        : shown.status === "connecting"
          ? `Connecting to ${title}…`
          : shown.status === "failed"
            ? shown.problem
            : groups.length === 0
              ? `${title} has no tools.`
              : undefined;

  return (
    <div data-connector={connector} data-connector-status={shown?.status} className="rounded-lg border border-border bg-surface">
      {standing === undefined ? null : (
        <div className="flex items-center gap-3 p-4">
          <p role="status" className="min-w-0 flex-1 text-sm text-text-2">
            {standing}
          </p>
          {shown?.status === "signed-out" ? signInButton(`Sign in to ${title}`) : null}
          {shown?.status === "failed" && shown.signsIn ? signInButton("Sign in again") : null}
          {shown?.status === "failed" ? (
            <button type="button" className={plain} disabled={busy} onClick={() => void run(reconnect, { connector })}>
              Try again
            </button>
          ) : null}
        </div>
      )}
      {groups.map(({ heading, tools }) => (
        <section key={heading} aria-label={heading} className="not-first:border-t not-first:border-border">
          <h4 className="px-4 pt-3 text-xs text-text-3">{heading}</h4>
          <ul className="divide-y divide-border">
            {tools.map((tool) => (
              <ToolRow key={tool.name} tool={tool} value={picked?.tool === tool.name ? picked.permission : tool.permission} disabled={busy} onPick={(permission) => (setPicked({ tool: tool.name, permission }), void run(permit, { connector, tool: tool.name, permission }))} />
            ))}
          </ul>
        </section>
      ))}
      {shown?.signsIn === true && (shown.status === "connecting" || shown.status === "connected") ? (
        <div className="flex items-center gap-3 border-t border-border p-4">
          <p className="min-w-0 flex-1 text-sm text-text-2">You are signed in to {title}.</p>
          <button type="button" className={plain} disabled={busy} onClick={() => void run(end, { connector }).then(() => setSigningIn(false))}>
            Sign out
          </button>
        </div>
      ) : null}
      {problem === undefined ? null : (
        <p role="alert" className="px-4 pb-3 text-sm text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}

/** One tool: its name, what it does on one line, and what a teammate may do with it. */
function ToolRow({ tool, value, disabled, onPick }: { tool: ConnectorTool; value: ToolPermission; disabled: boolean; onPick: (permission: ToolPermission) => void }) {
  return (
    <li data-connector-tool={tool.name} className="flex items-center gap-4 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">{tool.title}</p>
        <p className="truncate text-xs text-text-2" title={tool.description}>
          {tool.description}
        </p>
      </div>
      <select aria-label={tool.title} value={value} disabled={disabled} onChange={(event) => onPick(event.target.value as ToolPermission)} className="h-8 shrink-0 rounded-md border border-border-strong bg-card px-2 text-sm disabled:opacity-60">
        {CHOICES.map(([permission, label]) => (
          <option key={permission} value={permission}>
            {label}
          </option>
        ))}
      </select>
    </li>
  );
}
