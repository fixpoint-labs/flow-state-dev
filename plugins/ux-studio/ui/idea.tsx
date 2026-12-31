/** One idea, large: against the screen as it is now, why, what changes, and taking it further. */
import type { ReactNode } from "react";
import { Button, Problem, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { buildOf, type Held, left, over, useBuilds } from "./api";
import { BuildMark } from "./builds";
import { Compare } from "./pictures";
import type { Idea } from "./rules";

export const EFFORT = { small: "Small job", medium: "Medium job", large: "Large job" } as const;

export function IdeaScreen({ held, idea, toggle, onTalk, openPage }: { held: Held; idea: Idea; toggle: ReactNode; onTalk: () => void } & Pick<WorkstationLinks, "openPage">) {
  const { one, problem } = held;
  left.idea = `${one.id}.${idea.id}`;
  const screen = one.screens.find((each) => each.id === idea.screen)!;
  const set = one.rounds.find((round) => round.ideas.some((each) => each.id === idea.id))!;
  const at = set.ideas.findIndex((each) => each.id === idea.id);
  const go = (to: number) => openPage("ux-studio", `${one.id}.${set.ideas[to]!.id}`);
  const chosen = one.chosen.includes(idea.id);
  const standing = buildOf(useBuilds(held), idea.id);
  // Again only once it came to an end.
  const free = standing === undefined || over(standing) || standing.state === "done";
  return (
    <article className="ux-idea">
      <nav className="ux-idea-nav" aria-label="Ideas">
        <Button look="quiet" className="ux-back" onClick={() => openPage("ux-studio", one.id)}>
          ← {one.title}
        </Button>
        <span className="ux-idea-step">
          <Button look="quiet" aria-label="Idea before" disabled={at === 0} onClick={() => go(at - 1)}>
            ←
          </Button>
          <span className="ux-soft">
            {at + 1} of {set.ideas.length}
          </span>
          <Button look="quiet" aria-label="Next idea" disabled={at === set.ideas.length - 1} onClick={() => go(at + 1)}>
            →
          </Button>
          {toggle}
        </span>
      </nav>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <header className="ux-idea-head">
        <div>
          <h2>{idea.title}</h2>
          <p>{idea.why}</p>
        </div>
        {one.sample ? null : (
          <span className="ux-actions">
            {standing === undefined ? null : <BuildMark state={standing.state} />}
            {free || chosen ? (
              <Button look={chosen || standing !== undefined ? undefined : "primary"} aria-pressed={chosen} onClick={() => held.choose(idea.id, !chosen)}>
                {chosen ? "✓ Chosen to build" : standing === undefined ? "Choose to build" : "Build it again"}
              </Button>
            ) : null}
          </span>
        )}
      </header>
      <Compare key={idea.id} brainstorm={one.id} idea={idea} screen={screen} />
      <section className="ux-idea-more">
        <div>
          <h3>
            What changes <span className="ux-soft">{EFFORT[idea.effort]}</span>
          </h3>
          <ul>
            {idea.changes.map((change, each) => (
              <li key={each}>{change}</li>
            ))}
          </ul>
        </div>
        {one.sample ? null : (
          <div>
            <h3>Take it further</h3>
            <p className="ux-soft">Say what should be different, and get a set of variations.</p>
            <Button onClick={onTalk}>Refine this idea</Button>
          </div>
        )}
      </section>
    </article>
  );
}
