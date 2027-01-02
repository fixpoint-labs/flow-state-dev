/** What was handed over to be built: each build with its ideas, where it stands, and what can be done about it. */
import { Button, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { type BuildState, coderName, type Coder, type Held, over, type Standing } from "./api";
import { ideaOf } from "./rules";
import { since, time } from "./words";

const MARK: Readonly<Record<BuildState, string>> = {
  starting: "Handing it over…",
  waiting: "Waiting to start",
  working: "Being built",
  asks: "Waiting for you",
  done: "Built",
  stuck: "Never started",
  failed: "Didn't work",
  stopped: "Stopped",
};
/** Where the build of an idea stands, in two words. */
export const BuildMark = ({ state }: { state: BuildState }) => (
  <span className="ux-state" data-state={state}>
    {MARK[state]}
  </span>
);

/** What is going on, in a sentence. */
function told({ build, task, state }: Standing, who: string): string {
  const now = Date.now();
  switch (state) {
    case "starting":
      return `UX Studio is handing it to ${who}.`;
    case "waiting":
      return `${who} should start in a moment.`;
    case "working":
      return `${who} is on it, for ${since(now - (task?.startedAt ?? now))} now. You can leave this page.`;
    case "asks":
      if (task === undefined) return "UX Studio has a question for you first, in the conversation beside this.";
      return `${who} needs you: it has a question, or work for you to look at.`;
    case "done":
      return `${who} finished it ${time(task?.endedAt ?? build.at)}.`;
    case "stuck":
      return task?.left ? `${who} can't start on it any more: UX Studio's teammate was replaced by an update while it waited. Nothing was built.` : `${who} hasn't started in ${since(now - (task?.changedAt ?? build.at))}. Nothing was built.`;
    case "failed":
      return task?.error ?? build.failed ?? "UX Studio never started it.";
    case "stopped":
      return "You can hand it over again.";
  }
}

export function Builds({ held, builds, coders, onTalk, openPage, openTask }: { held: Held; onTalk: () => void; builds: readonly Standing[]; coders: readonly Coder[] | undefined } & Pick<WorkstationLinks, "openPage" | "openTask">) {
  const { one, busy } = held;
  // One that came to nothing goes once each of its ideas was handed over anew.
  const shown = builds.filter((each, at) => !over(each) || !each.build.ideas.every((id) => builds.slice(0, at).some(({ build }) => build.ideas.includes(id))));
  return (
    <>
      <h3>Builds</h3>
      <ul className="ux-builds">
        {shown.map((standing) => {
          const { build, task, state } = standing;
          const many = build.ideas.length;
          return (
            <li key={build.id} data-state={state}>
              <div className="ux-build-words">
                <span className="ux-build-head">
                  <BuildMark state={state} />
                  <span className="ux-soft">
                    Handed over {time(task?.filedAt ?? build.at)}
                    {many === 1 ? "" : `, ${many} ideas as one task`}
                  </span>
                </span>
                <span>{told(standing, coderName(task?.assignee ?? build.coder, coders))}</span>
                <ul>
                  {build.ideas.map((id) => (
                    <li key={id}>
                      <button type="button" className="ux-link" onClick={() => openPage("ux-studio", `${one.id}.${id}`)}>
                        {ideaOf(one, id)?.title}
                      </button>
                    </li>
                  ))}
                </ul>
                {build.note === "" ? null : <span className="ux-soft">You said: {build.note}</span>}
              </div>
              <span className="ux-actions">
                {over(standing) ? (
                  <Button disabled={busy !== undefined} onClick={() => void held.restartBuild(build, task)}>
                    {busy === "build" ? "Handing it over…" : "Start it again"}
                  </Button>
                ) : null}
                {task === undefined ? (
                  <Button look="quiet" onClick={onTalk}>
                    {state === "asks" ? "Answer it" : "Open the conversation"}
                  </Button>
                ) : (
                  <Button look={over(standing) ? "quiet" : undefined} onClick={() => openTask(task)}>
                    {state === "asks" ? "Look at it" : "Open the task"}
                  </Button>
                )}
                {task !== undefined && (state === "waiting" || state === "working") ? (
                  <Button look="quiet" disabled={busy !== undefined} onClick={() => void held.stopBuild(task)}>
                    {busy === "stop" ? "Stopping…" : "Stop"}
                  </Button>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}
