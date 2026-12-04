// S7, BR-18 to BR-23; FIX-2398.
/**
 * The right panel's task slot: the task inspector.
 *
 * Worker and team from the worker inventory, started from the row, the ask the
 * run waits on (on the highlighter, a way to it in Inbox), the plan and
 * files the run recorded under its own request (read once per open, no
 * stream), the rows it waits on and the rows waiting on it from the same board
 * read, and a link that opens the run's session in the devtool served beside
 * Shift Manager. Harness, tokens and cost are the row's spend line;
 * acceptance and *review by* are named gaps from the gap registry.
 */
import { useEffect, useState, type ReactNode } from "react";
import { traceHref } from "@flow-state-dev/devtool/react";
import { SectionFailure } from "../components/ui";
import { Spend } from "@flow-state-dev/ui/components/spend.tsx";
import { workerFor, workerLabel, waited } from "../lib/shift";
import { useWorkers } from "../lib/directory";
import { askWord, itemIdHolding, taskAsks, useInbox } from "../lib/inbox";
import { suspensionIdOfHold } from "../lib/inbox-list";
import { useLab } from "../lib/lab-data";
import { failureOf, type ViewReadFailure } from "@flow-state-dev/react/internal";
import { GENERAL_TEAM } from "../lib/workers";
import type { Route } from "../lib/routes";
import { RouteLink } from "../components/RouteLink";
import { readRecordedWork, type RecordedWork } from "@flow-state-dev/harness-manager/browser";
import { useTask, type OpenRun } from "../lib/task";
import type { Gaps } from "../gaps";

function Section({ title, children, testId }: { title: string; children: ReactNode; testId: string }) {
  return (
    <section className="border-b px-4 py-3" data-testid={testId}>
      <h3 className="pb-1.5 text-xs font-semibold tracking-wider text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Gap({ text, testId }: { text: string; testId: string }) {
  return (
    <p className="text-xs text-muted-foreground" data-testid={testId} data-gap={text}>
      {text}
    </p>
  );
}

export function TaskInspector({ gaps }: { gaps: Gaps }) {
  const { workers } = useWorkers();
  const task = useTask();
  const { row } = task;
  const worker = row === undefined ? undefined : workerFor(workers, row);
  const after = row === undefined ? [] : task.boardRows.filter((r) => row.deps.includes(r.id));
  const missingAfter = row === undefined ? [] : row.deps.filter((id) => !task.boardRows.some((r) => r.id === id));
  const blocks = row === undefined ? [] : task.boardRows.filter((r) => r.deps.includes(row.id));
  const taskAt = (id: string): Route => ({ level: "task", boardRef: task.boardRef, taskId: id, tab: "session" });
  // D2: the oldest ask this task's run waits on, from its Inbox item, which holds them oldest first.
  const inbox = useInbox().section;
  const items = inbox?.ok === true ? inbox.value.items : [];
  const ask = taskAsks(items, row)[0];

  return (
    <div data-testid="task-panel-slot">
      <div data-testid="task-inspector">
        <Section title="WORKER" testId="inspector-worker">
          <p className="text-sm" data-testid="inspector-worker-id" data-worker-id={worker?.id ?? ""}>
            {workerLabel(worker?.displayName ?? row?.assignee ?? "No worker named")}
          </p>
          <p className="text-xs text-muted-foreground" data-testid="inspector-team">
            {worker === undefined ? "" : worker.team === GENERAL_TEAM ? worker.teamName : `team ${worker.teamName}`}
          </p>
        </Section>
        <Section title="STARTED" testId="inspector-started">
          <p className="text-sm" data-testid="inspector-started-at" data-started-at={row?.startedAt ?? ""}>
            {row?.startedAt == null ? "Not started" : new Date(row.startedAt).toLocaleString()}
          </p>
        </Section>
        {ask === undefined ? null : (
          <div className="px-4 pt-3.5">
            <RouteLink
              to={{ level: "inbox", item: itemIdHolding(items, ask.id) }}
              className="flex w-full justify-between border border-foreground bg-attention px-2.5 py-2 text-left font-mono text-xs font-medium text-attention-foreground"
              data-testid="inspector-needs"
              data-suspension-id={suspensionIdOfHold(ask)}
            >
              <span>
                {askWord(ask)} waiting {waited(ask.openedAt, Date.now())}
              </span>
              <span>inbox ↗</span>
            </RouteLink>
          </div>
        )}
        <Section title="HARNESS · TOKENS · COST" testId="inspector-harness">
          {row?.spend == null ? (
            <p className="text-xs text-muted-foreground" data-testid="inspector-spend-none">
              No run has reported what it spent yet.
            </p>
          ) : (
            <div data-testid="inspector-spend" data-harness={row.spend.harness ?? ""}>
              <p className="text-sm">{row.spend.harness ?? "No harness"}</p>
              <Spend spend={row.spend} split className="text-xs" />
            </div>
          )}
        </Section>
        <Section title="ACCEPTANCE" testId="inspector-acceptance">
          <Gap text={gaps.task.acceptance} testId="inspector-acceptance-gap" />
          <Gap text={gaps.task.reviewBy} testId="inspector-review-gap" />
        </Section>
        {task.run.kind === "open" ? (
          <Recorded key={task.run.run.requestId} run={task.run.run} gaps={gaps} />
        ) : (
          <Section title="PLAN · FILES · PULL REQUESTS" testId="inspector-recorded">
            <p className="text-xs text-muted-foreground" data-testid="inspector-recorded-none">
              {task.run.kind === "none" ? "No run has started, so nothing is recorded yet." : "Waiting for the run to open."}
            </p>
          </Section>
        )}
        <Section title="LINKED" testId="inspector-linked">
          <p className="text-xs text-muted-foreground">After</p>
          <ul className="mb-2 text-sm" data-testid="inspector-after">
            {after.map((r) => (
              <li key={r.id} data-task-id={r.id}>
                <RouteLink to={taskAt(r.id)} className="hover:underline">
                  {r.title}
                </RouteLink>
              </li>
            ))}
            {missingAfter.map((id) => (
              <li key={id} data-task-id={id} className="text-muted-foreground">
                {id} (not on this board)
              </li>
            ))}
            {row?.deps.length === 0 ? <li className="text-xs text-muted-foreground">Nothing</li> : null}
          </ul>
          <p className="text-xs text-muted-foreground">Blocks</p>
          <ul className="text-sm" data-testid="inspector-blocks">
            {blocks.map((r) => (
              <li key={r.id} data-task-id={r.id}>
                <RouteLink to={taskAt(r.id)} className="hover:underline">
                  {r.title}
                </RouteLink>
              </li>
            ))}
            {blocks.length === 0 ? <li className="text-xs text-muted-foreground">Nothing</li> : null}
          </ul>
        </Section>
        <Section title="TRACE" testId="inspector-trace">
          <Trace />
        </Section>
      </div>
    </div>
  );
}

// BR-19, BR-20.
/** The plan, files and pull requests the run recorded, read once per open. */
function Recorded({ run, gaps }: { run: OpenRun; gaps: Gaps }) {
  const { client } = useLab();
  const [work, setWork] = useState<RecordedWork | undefined>(undefined);
  const [failure, setFailure] = useState<ViewReadFailure | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailure(undefined);
    readRecordedWork(client, run)
      .then((read) => {
        if (live) setWork(read);
      })
      .catch((error: unknown) => {
        if (live) setFailure(failureOf(error));
      });
    return () => {
      live = false;
    };
  }, [client, run, attempt]);

  if (failure !== undefined) {
    return (
      <Section title="PLAN · FILES · PULL REQUESTS" testId="inspector-recorded">
        <SectionFailure what="What the run recorded" failure={failure} onRetry={() => setAttempt((n) => n + 1)} />
      </Section>
    );
  }
  if (work === undefined) {
    return (
      <Section title="PLAN · FILES · PULL REQUESTS" testId="inspector-recorded">
        <p className="text-xs text-muted-foreground">Reading what the run recorded…</p>
      </Section>
    );
  }
  const more = (truncated: boolean) =>
    truncated ? <p className="text-xs text-muted-foreground">More than shown: the run recorded more than one read returns.</p> : null;
  return (
    <>
      <Section title="PLAN" testId="inspector-plan">
        {work.plan === null ? (
          <Gap text={gaps.task.recordsNoPlan} testId="inspector-plan-none" />
        ) : (
          <ol className="space-y-0.5 text-sm">
            {work.plan.rows.map((step) => (
              <li key={step.id} data-testid="inspector-plan-step" data-step-id={step.id} data-status={step.status ?? ""}>
                <span className="text-xs text-muted-foreground">{step.status ?? "no status"}</span> {step.title}
              </li>
            ))}
            {work.plan.rows.length === 0 ? <li className="text-xs text-muted-foreground">The run recorded no plan.</li> : null}
            {more(work.plan.truncated)}
          </ol>
        )}
      </Section>
      <Section title="FILES" testId="inspector-files">
        {work.files === null ? (
          <Gap text={gaps.task.recordsNoFiles} testId="inspector-files-none" />
        ) : (
          <ul className="space-y-0.5 text-sm">
            {work.files.rows.map((file) => (
              <li key={file.path} data-testid="inspector-file" data-path={file.path} data-kind={file.kind ?? ""}>
                <span className="font-mono text-xs">{file.path}</span>{" "}
                <span className="text-xs text-muted-foreground">{file.kind ?? "touched"}</span>
              </li>
            ))}
            {work.files.rows.length === 0 ? <li className="text-xs text-muted-foreground">The run recorded no file operations.</li> : null}
            {more(work.files.truncated)}
          </ul>
        )}
      </Section>
      <Section title="PULL REQUESTS" testId="inspector-pull-requests">
        {work.pullRequests === null ? (
          <Gap text={gaps.task.recordsNoPullRequests} testId="inspector-pull-requests-none" />
        ) : (
          <ul className="space-y-0.5 text-sm">
            {work.pullRequests.rows.map((pr) => (
              <li key={pr.url} className="min-w-0 break-words" data-testid="inspector-pull-request" data-url={pr.url} data-source={pr.source ?? ""}>
                <a href={pr.url} target="_blank" rel="noreferrer" className="font-mono text-xs hover:underline">
                  {pr.repository ?? "?"} #{pr.number ?? "?"}
                </a>{" "}
                {pr.title ?? ""}{" "}
                <span className="text-xs text-muted-foreground">
                  {[pr.state, pr.source === "branch" ? "found on the branch" : null].filter((part) => part != null).join(" · ")}
                </span>
              </li>
            ))}
            {work.pullRequests.rows.length === 0 ? <li className="text-xs text-muted-foreground">The run opened no pull requests.</li> : null}
            {work.pullRequests.truncated ? (
              <p className="text-xs text-muted-foreground">
                The session holds more pull requests than one read returns, so this run's may not all be shown.
              </p>
            ) : null}
          </ul>
        )}
      </Section>
    </>
  );
}

// BR-23.
/** The devtool link, opening the run's session, with its id beside it. */
function Trace() {
  const task = useTask();
  const sessionId = task.run.kind === "open" ? task.run.run.sessionId : task.row?.run?.sessionId;
  if (task.devtoolUrl === undefined) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="inspector-trace-off">
        Open trace is off: no devtool is served beside Shift Manager. Install <code>@flow-state-dev/devtool</code> (in this
        repository, build it with <code>pnpm build:assets</code>) and restart.
      </p>
    );
  }
  return (
    <div className="text-xs">
      <a href={traceHref(task.devtoolUrl, sessionId)} target="_blank" rel="noreferrer" className="font-medium underline" data-testid="inspector-trace-link">
        Open trace
      </a>
      {sessionId === undefined ? null : (
        <p className="mt-1 text-muted-foreground">
          Session <code data-testid="inspector-trace-session">{sessionId}</code>
        </p>
      )}
    </div>
  );
}
