/** "Fix this": a coding task that works on the pull request itself, and how far the last one is. */
import { createContext, useContext, useMemo, useState } from "react";
import { useClient } from "@flow-state-dev/react";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { Button, errorText, Problem, useLive, useRun, useTeam, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { PAGE, useOwnRepository } from "./api";
import { type Fix, type FixState, type FixTask, fixState, type Pull } from "./rules";
import { count } from "./words";

/** Coding tasks are started in this teammate's conversation. */
const LEAD = "teammates.chief-of-staff";
interface Coder {
  readonly id: string;
  readonly name: string;
}
const idsOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
/** The coders Chief of Staff can hand work to and whose coding agent is ready, the one it prefers first. Undefined until that is known. */
function useCoders(): readonly Coder[] | undefined {
  const { value: context } = useLive<{ coding: { on: boolean } }>("lab-context", "context");
  const on = context?.coding.on === true;
  const { value: agents } = useLive<{ harness: string; ready: boolean }[]>("harnesses", "readiness", {}, { enabled: on });
  const team = useTeam();
  return useMemo(() => {
    if (context === undefined || (on && (agents === undefined || team === undefined))) return undefined;
    if (!on) return [];
    const { delegates, delegatesExcept, preferredCoder } = team!.find((one) => one.id === LEAD)?.settings ?? {};
    return team!
      .filter(({ id, flow, settings }) => flow === "coder" && (delegates === "all" || idsOf(delegates).includes(id)) && !idsOf(delegatesExcept).includes(id) && agents!.some((agent) => agent.harness === settings.harness && agent.ready))
      .map(({ id, name }) => ({ id, name: name ?? id }))
      .sort((a, b) => Number(b.id === preferredCoder) - Number(a.id === preferredCoder));
  }, [context, on, agents, team]);
}

/** What to fix: findings of a review, or the failing checks. */
export type What = { readonly run: string; readonly ids: readonly string[] } | "checks";
interface Fixer {
  /** Why nothing can be given to a coder. */
  readonly why: string | undefined;
  readonly coders: readonly Coder[];
  readonly coder: Coder | undefined;
  readonly pick: (id: string) => void;
  /** A coder is on this pull request, or is just being asked. */
  readonly busy: boolean;
  readonly problem: string | undefined;
  readonly fixes: readonly (Fix & { readonly state: FixState })[];
  readonly send: (what: What) => void;
}
const FixerContext = createContext<Fixer | undefined>(undefined);

export function useFixer(pull: Pull, repository: string): Fixer | undefined {
  const client = useClient();
  const run = useRun(PAGE);
  const own = useOwnRepository();
  const coders = useCoders();
  const [picked, setPicked] = useState<string>();
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string>();
  const kept = useLive<readonly Fix[]>(PAGE, "fixes", { n: pull.n });
  const fixes = kept.value;
  const session = fixes?.at(-1)?.session;
  const { value: tasks, answered } = useLive<readonly FixTask[]>("harnesses", "codingBoard", { sessionId: session ?? "" }, { enabled: session !== undefined });
  if (own === undefined || coders === undefined || fixes === undefined || (session !== undefined && !answered)) return undefined;
  const coder = coders.find((one) => one.id === picked) ?? coders[0];
  const states = fixes.map((fix) => ({ ...fix, state: fixState(tasks?.find((one) => one.id === fix.task)) }));
  const send = async (what: What) => {
    if (coder === undefined) return;
    setSending(true);
    setProblem(undefined);
    try {
      const { refused, ...task } = await run<{ title: string; goal: string; refused?: string }>("fix", { n: pull.n, ...(what === "checks" ? {} : what) });
      if (refused !== undefined) return setProblem(refused);
      const { id: sessionId, flowKind } = await createWorkforceClient(client).ensureWorkerSession({ worker: LEAD });
      const done = await (await client.flow(flowKind).send("createTask_tasks", { assignee: coder.id, ...task, input: { pullRequest: pull.n } }, { sessionId })).result({ pollMs: 200 });
      const filed = done.output as { ok?: boolean; taskId?: string; error?: string } | undefined;
      if (done.status !== "completed" || filed?.ok !== true || filed.taskId === undefined) throw new Error(done.error?.message ?? filed?.error ?? "The task wasn’t taken.");
      await run("handed", { n: pull.n, repository, task: filed.taskId, session: sessionId, coder: coder.name, ids: what === "checks" ? [] : what.ids });
      kept.refresh();
    } catch (error) {
      setProblem(`${coder.name} didn’t get it. ${errorText(error)}`);
    } finally {
      setSending(false);
    }
  };
  return {
    why: pull.fork
      ? "It comes from a fork, where a coder here can’t push. Post what was found on GitHub for its author instead."
      : own?.toLowerCase() !== repository.toLowerCase()
        ? `To have a coder fix things here, open the folder of ${repository} in Workstation.`
        : coder === undefined
          ? "No coder is ready in Workstation, so nothing can be fixed from here. Settings says how to set one up."
          : undefined,
    coders,
    coder,
    pick: setPicked,
    busy: sending || states.some((one) => one.state === "working" || one.state === "asks"),
    problem,
    fixes: states,
    send: (what) => void send(what),
  };
}
export const FixerProvider = FixerContext.Provider;

/** Nothing where a fix isn't possible: `FixLine` says why, once. */
export function FixButton({ what, label = "Fix this" }: { what: What; label?: string }) {
  const fixer = useContext(FixerContext);
  if (fixer === undefined || fixer.why !== undefined) return null;
  return (
    <Button disabled={fixer.busy} onClick={() => fixer.send(what)}>
      {label}
    </Button>
  );
}
/** The last thing given to a coder that held finding `id`, in a few words. */
export function FixNote({ id }: { id: string }) {
  const last = useContext(FixerContext)?.fixes.findLast((one) => one.ids.includes(id));
  const words: Record<FixState, string> = { working: "A coder is on it", asks: "A coder is on it", pushed: "A fix was pushed", nothing: "A coder left it as it is", failed: "A coder didn’t finish it", gone: "" };
  return last === undefined || words[last.state] === "" ? null : <span className="prm-tag">{words[last.state]}</span>;
}

const SAYS: Record<FixState, (coder: string, checks: boolean) => string> = {
  working: (coder) => `${coder} is working on it. Its commits go to this pull request when it finishes.`,
  asks: (coder) => `${coder} is waiting for you.`,
  pushed: (coder, checks) => `${coder} pushed a fix. ${checks ? "GitHub runs the checks again." : "Review the pull request again to check it."}`,
  nothing: (coder) => `${coder} finished without changing anything. Its task says why.`,
  failed: (coder) => `${coder} didn’t finish. Its task says why.`,
  gone: () => "",
};
/** What a press does, or why there is none, and how far the last one is. `wanted`: there is something to fix. */
export function FixLine({ wanted, branch, openTask }: { wanted: boolean; branch: string; openTask: WorkstationLinks["openTask"] }) {
  const fixer = useContext(FixerContext);
  if (fixer === undefined) return null;
  const { why, coders, coder, pick, busy, problem, fixes } = fixer;
  const last = fixes.at(-1);
  return (
    <>
      {last === undefined || last.state === "gone" ? null : (
        <p className="wsp-note" role="status">
          <span>
            <strong>{last.ids.length === 0 ? "Failing checks." : `${count(last.ids.length, "finding")}.`}</strong> {SAYS[last.state](last.coder, last.ids.length === 0)}
          </span>
          <Button look="quiet" onClick={() => openTask({ sessionId: last.session, taskId: last.task })}>
            Open the task
          </Button>
        </p>
      )}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {!wanted ? null : why !== undefined ? (
        <p className="prm-quiet">{why}</p>
      ) : busy ? null : (
        <p className="prm-quiet prm-inline">
          <span>
            <strong>Fix this</strong> has {coders.length > 1 ? "" : `${coder!.name} `}
          </span>
          {coders.length > 1 ? (
            <select className="wsp-field" aria-label="Coder" value={coder!.id} onChange={(event) => pick(event.target.value)}>
              {coders.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}
                </option>
              ))}
            </select>
          ) : null}
          <span>
            change the code and push to <code>{branch}</code>, the branch of this pull request.
          </span>
        </p>
      )}
    </>
  );
}
