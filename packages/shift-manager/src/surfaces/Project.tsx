// BR-22 to BR-28, BR-38; BR-28; BR-38.
/**
 * The project level: one
 * project the user reads, shared or their own private one.
 *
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
import type { ReactNode } from "react";
import { EmptyState, Meta, PartialMark, ScreenTitle, SectionFailure, Tabs } from "../components/ui";
import { workerStates, shiftCounts, teamsOf } from "../lib/shift";
import { useLab } from "../lib/lab-data";
import { useProjects, useWorkers } from "../lib/directory";
import { useInbox } from "../lib/inbox";
import type { ProjectAddress } from "../lib/projects";
import { navigate, PROJECT_TABS, type ProjectTab, type Route } from "../lib/routes";
import type { Gaps } from "../gaps";

type ProjectRoute = Extract<Route, { level: "project" }>;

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
function ProjectBody({ route, repository, brief }: { route: ProjectRoute; repository: string | null; brief: string | null }) {
  switch (route.tab) {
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
