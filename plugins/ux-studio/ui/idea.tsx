/** One idea, large: against the screen as it is now, why, what changes, and taking it further. */
import { useState } from "react";
import { Button, Problem, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { buildOf, type Held, left, over, useBuilds, useCoders, useKept } from "./api";
import { BuildMark } from "./builds";
import { CoderPicker, NoCoder } from "./coder";
import { Compare } from "./pictures";
import { drawing, type Idea, MOST } from "./rules";

export const EFFORT = { small: "Small job", medium: "Medium job", large: "Large job" } as const;

export function IdeaScreen({ held, idea, openPage }: { held: Held; idea: Idea } & Pick<WorkstationLinks, "openPage">) {
  const { one, busy, problem } = held;
  left.idea = `${one.id}.${idea.id}`;
  const { coders, coder, choose } = useCoders();
  const [note, setNote] = useKept(`ux-studio.refine.${one.id}.${idea.id}`);
  const [refining, setRefining] = useState(note !== "");
  const screen = one.screens.find((each) => each.id === idea.screen)!;
  const set = one.rounds.find((round) => round.ideas.some((each) => each.id === idea.id))!;
  const at = set.ideas.findIndex((each) => each.id === idea.id);
  const go = (to: number) => openPage("ux-studio", `${one.id}.${set.ideas[to]!.id}`);
  const chosen = one.chosen.includes(idea.id);
  const standing = buildOf(useBuilds(held), idea.id);
  // Again only once it came to an end.
  const free = standing === undefined || over(standing) || standing.state === "done";
  const refine = async () => {
    if (coder === undefined || !(await held.askForSet({ note, from: idea.id, coder: coder.id }))) return;
    setNote("");
    openPage("ux-studio", one.id);
  };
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
              <Button look={chosen || refining || standing !== undefined ? undefined : "primary"} aria-pressed={chosen} onClick={() => held.choose(idea.id, !chosen)}>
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
            {refining ? (
              <form
                className="ux-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void refine();
                }}
              >
                <label className="ux-label" htmlFor="ux-refine">
                  What should be different?
                </label>
                <textarea id="ux-refine" className="wsp-field" rows={3} maxLength={MOST.note} value={note} autoFocus onChange={(event) => setNote(event.target.value)} />
                {coders?.length === 0 ? <NoCoder /> : null}
                {drawing(one) === undefined ? null : <p className="ux-soft">Another set is being drawn. This can start when it is here.</p>}
                <div className="ux-actions">
                  <Button look="primary" type="submit" disabled={busy !== undefined || coder === undefined || note.trim() === "" || drawing(one) !== undefined}>
                    {busy === "set" ? "Handing it over…" : "Draw variations"}
                  </Button>
                  <Button look="quiet" onClick={() => (setNote(""), setRefining(false))}>
                    Never mind
                  </Button>
                  <CoderPicker coders={coders} coder={coder} onChoose={choose} label="Drawn by" />
                </div>
              </form>
            ) : (
              <>
                <p className="ux-soft">Ask for variations of this one, with your changes.</p>
                <Button onClick={() => setRefining(true)}>Refine this idea</Button>
              </>
            )}
          </div>
        )}
      </section>
    </article>
  );
}
