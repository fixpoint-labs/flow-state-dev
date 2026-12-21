// BR-22 to BR-28, BR-38; BR-28; BR-38.
/**
 * The project level: one
 * project the user reads, shared or their own private one, in two tabs.
 *
 * - **Stream** is the user's conversation with their project coordinator:
 *   a session of the standard coordinator worker the Lab's project setup
 *   names, linked to this project, found when the tab opens and started by
 *   the user's first line there, so opening the tab starts nothing.
 * - **Brief** is the row's brief, under the repository its code lives in, or
 *   a line saying it has none and its coding work runs on its files.
 *
 * **What a project view reads**: the row from the projects the page holds
 * (`directory.tsx`), kept current by its own notices; never a read of the
 * whole Lab.
 *
 * Above the tabs, the team strip from the worker inventory, as design v2 draws
 * it (v2:513-519): each team's name in spaced mono caps and how many of its
 * workers are on shift.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Conversation } from "../components/Conversation";
import { EmptyState, Meta, PartialMark, ScreenTitle, SectionFailure, Tabs } from "../components/ui";
import type { SessionSummary } from "@flow-state-dev/client";
import type { ProjectSetup } from "@flow-state-dev/workforce/browser";
import { workerStates, shiftCounts, teamsOf } from "../lib/shift";
import { useLab } from "../lib/lab-data";
import { useProjects, useSessions, useWorkers } from "../lib/directory";
import { useInbox } from "../lib/inbox";
import { useProjectSetup, type ProjectAddress, type ScreenRead } from "../lib/projects";
import { failureOf, type ViewReadFailure } from "../lib/failure";
import { workerOf, type Worker } from "../lib/workers";
import { navigate, PROJECT_TABS, type ProjectTab, type Route } from "../lib/routes";
import { useWorkforce } from "../lib/workforce";
import type { Gaps } from "../gaps";

type ProjectRoute = Extract<Route, { level: "project" }>;

/** A read in flight, landed, or failed. */
type Read<T> = { value: T } | { failure: ViewReadFailure } | undefined;

/** A hook's read as one of those three: a value drawn wins over a later failure beside it. */
function readOf<T>(read: ScreenRead<T>): Read<T> {
  return read.value !== undefined ? { value: read.value } : read.failure !== undefined ? { failure: read.failure } : undefined;
}

/** No sessions, while the list is read. */
const NO_SESSIONS: readonly SessionSummary[] = [];

/** The same project at `tab`. */
function at(route: ProjectRoute, tab: ProjectTab): ProjectRoute {
  return {
    level: "project",
    projectId: route.projectId,
    tab,
    ...(route.visibility === undefined ? {} : { visibility: route.visibility }),
  };
}

export function ProjectView({ route, gaps }: { route: ProjectRoute; gaps: Gaps }) {
  const { projectId, tab } = route;
  const { inventory, workers } = useWorkers();
  const inbox = useInbox().section;
  const teams = inventory?.ok === true ? teamsOf(inventory.value) : [];
  const states = workerStates(workers, inbox?.ok === true ? inbox.value : undefined);
  const { section: view, refresh } = useProjects();
  const address: ProjectAddress = { visibility: route.visibility ?? "shared", id: projectId };

  let title = projectId;
  let body: ReactNode;
  if (view === undefined) {
    body = <p className="p-4 text-sm text-muted-foreground" data-testid="project-reading">Reading the project…</p>;
  } else if (!view.ok) {
    body = (
      <div className="p-4">
        <SectionFailure what="Projects" failure={view.failure} onRetry={refresh} testId="project-failure" />
      </div>
    );
  } else {
    const found = view.value.find((row) => row.id === projectId && row.visibility === address.visibility);
    if (found === undefined) {
      body = (
        <EmptyState title="No such project" testId="project-missing">
          {address.visibility === "private" ? "You have no private project" : "This Lab has no project"} "{projectId}". Pick a
          project under PROJECTS.
        </EmptyState>
      );
    } else {
      title = found.title;
      body = (
        <ProjectBody
          key={`${address.visibility}/${address.id}`}
          route={route}
          address={address}
          gaps={gaps}
          repository={found.repository}
          brief={found.brief}
        />
      );
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="project" data-project-id={projectId} data-visibility={address.visibility}>
      <header className="px-4 pt-3">
        <p className="text-xs font-semibold tracking-wider text-muted-foreground">
          {address.visibility === "private" ? "PRIVATE PROJECT" : "PROJECT"}
        </p>
        <ScreenTitle testId="project-title">{title}</ScreenTitle>
      </header>
      <ul className="flex flex-wrap items-center gap-x-[26px] gap-y-1 border-b border-foreground/[0.12] px-[22px] py-2" data-testid="team-strip" aria-label="Teams">
        {teams.map(({ team, name }) => {
          const counts = shiftCounts(states, team);
          return (
            <li key={team} className="flex items-center gap-2.5" data-testid="team-strip-team" data-team={team}>
              <Meta role="count" className="tracking-[0.12em] text-muted-foreground uppercase">
                {name}
              </Meta>
              <Meta>
                {counts["on shift"]} on shift
                {states.partial ? <PartialMark title={gaps.roster.partial} /> : null}
              </Meta>
            </li>
          );
        })}
      </ul>
      <Tabs
        label="Project"
        tabs={PROJECT_TABS}
        selected={tab}
        onSelect={(next) => /* in place: the project's tabs */ navigate(at(route, next))}
      />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" role="tabpanel" data-tabpanel={tab}>
        {body}
      </div>
    </div>
  );
}

/** A project's tabs, once the projects read has it. */
function ProjectBody({
  route,
  address,
  gaps,
  repository,
  brief,
}: {
  route: ProjectRoute;
  address: ProjectAddress;
  gaps: Gaps;
  repository: string | null;
  brief: string | null;
}) {
  const setupRead = useProjectSetup();
  const setup = readOf(setupRead);
  const { workers } = useWorkers();

  switch (route.tab) {
    case "stream":
      return <CoordinatorStream address={address} setup={setup} retrySetup={setupRead.refresh} workers={workers} gaps={gaps} />;
    case "brief":
      return (
        <div className="flex min-h-0 flex-1 flex-col">
          <Repository repository={repository} />
          {brief === null ? (
            <EmptyState title="No brief" testId="project-brief-none">
              This project was created without a brief.
            </EmptyState>
          ) : (
            <article className="mx-auto w-full max-w-3xl overflow-y-auto whitespace-pre-wrap p-6 text-sm" data-testid="project-brief">
              {brief}
            </article>
          )}
        </div>
      );
  }
}

/**
 * The user's conversation with their project coordinator (S5): found for this
 * project when the tab opens, then the shared conversation component pinned to
 * it. Found none, the conversation is empty and its first line starts the
 * session, linked to the project: reading the tab starts no session.
 */
function CoordinatorStream({
  address,
  setup,
  retrySetup,
  workers,
  gaps,
}: {
  address: ProjectAddress;
  setup: Read<ProjectSetup | null>;
  retrySetup: () => void;
  workers: readonly Worker[];
  gaps: Gaps;
}) {
  const workforce = useWorkforce();
  const sessions = useSessions().list ?? NO_SESSIONS;
  const coordinatorId = setup !== undefined && "value" in setup ? (setup.value?.projectCoordinator ?? null) : undefined;
  // `null`: the user has no session with it for this project yet.
  const [session, setSession] = useState<Read<string | null>>(undefined);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (coordinatorId == null) return;
    let closed = false;
    setSession(undefined);
    workforce
      .findWorkerSession({ worker: coordinatorId, projectId: address })
      .then((found) => !closed && setSession({ value: found?.id ?? null }))
      .catch((error: unknown) => !closed && setSession({ failure: failureOf(error) }));
    return () => {
      closed = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workforce, coordinatorId, address.visibility, address.id, tries]);
  // Found none: look again whenever the Lab lists a new session of the coordinator, such as one
  // another tab started, so this tab follows it. Still a lookup only; nothing is started here.
  const unopened = session !== undefined && "value" in session && session.value === null;
  const listed = sessions
    .filter((s) => workerOf(s) === coordinatorId)
    .map((s) => s.id)
    .join("\n");
  useEffect(() => {
    if (coordinatorId == null || !unopened || listed === "") return;
    let closed = false;
    workforce
      .findWorkerSession({ worker: coordinatorId, projectId: address })
      .then((found) => !closed && found !== undefined && setSession({ value: found.id }))
      // A failed look again leaves the empty conversation on screen; the next listing tries again.
      .catch(() => undefined);
    return () => {
      closed = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workforce, coordinatorId, address.visibility, address.id, unopened, listed]);

  if (setup !== undefined && "failure" in setup) {
    return (
      <div className="p-4">
        <SectionFailure what="The Lab's project setup" failure={setup.failure} onRetry={retrySetup} testId="project-setup-failure" />
      </div>
    );
  }
  if (coordinatorId === null) {
    return (
      <EmptyState title="This Lab has no project coordinator" testId="project-stream-no-coordinator">
        The Lab names no worker to talk to a project through.
      </EmptyState>
    );
  }
  if (session !== undefined && "failure" in session) {
    return (
      <div className="p-4">
        <SectionFailure what="Your project coordinator" failure={session.failure} onRetry={() => setTries((n) => n + 1)} testId="project-stream-failure" />
      </div>
    );
  }
  const worker = workers.find((s) => s.id === coordinatorId);
  if (coordinatorId === undefined || session === undefined || worker === undefined) {
    return <p className="p-4 text-sm text-muted-foreground" data-testid="project-stream-opening">Opening your project coordinator…</p>;
  }
  return (
    <Conversation
      // One per project, not per session: the conversation a first line opened here carries on
      // as the found session, with its composer and any send in flight.
      key={`${address.visibility}/${address.id}`}
      testId="project-stream"
      worker={worker}
      session={session.value ?? undefined}
      project={address}
      sessions={sessions}
      gaps={gaps}
      name="Project coordinator"
      emptyText="Ask about this project."
    />
  );
}

/** The project's repository on its Brief, or that it has none and runs on its files. */
function Repository({ repository }: { repository: string | null }) {
  return (
    <p className="mx-auto w-full max-w-3xl px-6 pt-6 text-xs text-muted-foreground" data-testid="project-repository">
      {repository === null ? (
        "No repository · runs on project files"
      ) : (
        <>
          Repository <span className="font-mono text-foreground">{repository}</span>
        </>
      )}
    </p>
  );
}
