/** The stage: the roles as peg figures, the light on whoever acts, their words, and the steps as the planks they walk. */
import { type CSSProperties, type KeyboardEvent, useEffect, useRef } from "react";
import { Announce, Button } from "./shared/parts";
import { type Mood, Peg } from "./people";
import { called, falls, fromTheDark, isCovered, onStage, type Plan, reason, roleOf, sceneOf, YOU } from "./rules";
import type { useShow } from "./show";

export function Stage({ plan, control, reading = false, primary = false }: { plan: Plan; control: ReturnType<typeof useShow>; reading?: boolean; primary?: boolean }) {
  const { show, go, play, toggle } = control;
  const step = plan.steps[show.at];
  const scene = step && sceneOf(plan, step.id);
  const fall = falls(plan).find((one) => one.index === show.at);
  const found = fall !== undefined && show.found;
  // Somebody who does no step walks on only when the light finds them.
  const usual = onStage(plan);
  const roles = plan.roles.filter((role) => usual.includes(role) || (found && role.id === fall.stop.role));
  const place = (id: string) => (roles.findIndex((role) => role.id === id) + 0.5) / roles.length;
  const actor = step && roleOf(plan, step.who);
  const covered = step !== undefined && isCovered(plan, step.id);
  const said = covered ? "Good, that's taken care of. On I go." : (scene?.said ?? "");
  const mood = (id: string): Mood => (fall !== undefined && id === step?.who ? "stuck" : found && id === fall.stop.role ? "unasked" : show.ended && !show.playing ? "speaking" : id === step?.who && scene?.state === "done" ? "speaking" : "still");
  const last = plan.steps.length - 1;
  // Whatever starts a show may be far below the stage.
  const top = useRef<HTMLDivElement>(null);
  const started = useRef(show.playing);
  useEffect(() => {
    if (show.playing === started.current) return;
    started.current = show.playing;
    // Again a little later: when a show ends, what opens below it makes Teammates scroll the sheet to its end.
    const see = () => top.current?.scrollIntoView?.({ block: "nearest" });
    see();
    const timers = [60, 250].map((ms) => setTimeout(see, ms));
    return () => timers.forEach(clearTimeout);
  }, [show.playing]);
  // Nothing left to play from here, or a stop it opened on: then it starts over.
  const over = show.ended || (show.found && (show.at === last || (show.rested && show.at > 0)));

  return (
    <div className="dr-show" ref={top}>
      <div
        className="dr-stage"
        data-reading={reading || undefined}
        data-stuck={fall !== undefined || undefined}
        data-found={found || undefined}
        data-ended={(show.ended && fall === undefined) || undefined}
        style={{ "--count": Math.max(roles.length, 1), ...(actor === undefined ? {} : { "--at": place(actor.id) }), ...(found ? { "--dark": place(fall.stop.role) } : {}) } as CSSProperties}
      >
        <i className="dr-backdrop" />
        {reading || step === undefined ? null : (
          <>
            <i className="dr-light" />
            {found ? <i className="dr-light dr-light-dark" /> : null}
            <ul className="dr-cast" aria-label="Who is on stage">
              {roles.map((role) => (
                <li key={role.id} className="dr-peg" data-lit={role.id === actor?.id || (show.ended && fall === undefined) || undefined} data-unasked={(found && role.id === fall.stop.role) || undefined} data-new={!usual.includes(role) || undefined} style={{ "--x": place(role.id) } as CSSProperties}>
                  <Peg prop={role.prop} seat={plan.roles.indexOf(role)} mood={mood(role.id)} />
                  <span>{role.name}</span>
                </li>
              ))}
            </ul>
            <div className="dr-words" key={`${step.id}-${covered}`} data-waiting={scene?.state === "waiting" || undefined}>
              <strong>{actor!.name}</strong>
              {scene?.state === "done" ? (
                <p>{said}</p>
              ) : scene?.state === "failed" ? (
                <p>(No answer.)</p>
              ) : (
                <p className="dr-dots" role="img" aria-label={`Waiting for ${called(actor!)}`}>
                  <i />
                  <i />
                  <i />
                </p>
              )}
            </div>
            <i className="dr-tail" />
            {found ? (
              <>
                <div className="dr-words dr-words-dark">
                  <strong>{roleOf(plan, fall.stop.role).name}</strong>
                  <p>{fromTheDark(plan, fall)}</p>
                </div>
                <i className="dr-tail dr-tail-dark" />
              </>
            ) : null}
          </>
        )}
        {reading ? (
          <p className="dr-reading" role="status">
            Reading the plan and handing out the parts
          </p>
        ) : null}
        <i className="dr-curtain" />
        <i className="dr-curtain dr-curtain-right" />
        <i className="dr-valance" />
      </div>
      {step === undefined || reading ? null : (
        <>
          <Planks plan={plan} control={control} />
          <div className="dr-controls">
            <p>
              <strong>
                Step {show.at + 1} of {plan.steps.length}
              </strong>{" "}
              {step.text}
              {scene?.note ? <span className="dr-aside">{scene.note}</span> : null}
              {step.named || plan.steps.every((one) => one.who === YOU) ? null : <span className="dr-aside">The plan doesn't say who does this, so you play it.</span>}
            </p>
            <Button aria-label="Previous step" disabled={show.at === 0} onClick={() => go(show.at - 1)}>
              Back
            </Button>
            {show.playing || !over ? (
              <Button look={primary ? "primary" : undefined} onClick={toggle}>
                {show.playing ? "Pause" : "Play on"}
              </Button>
            ) : (
              <Button look={primary ? "primary" : undefined} onClick={play} aria-label="Play from the start">
                <span>
                  Play<span className="dr-wide"> from the start</span>
                </span>
              </Button>
            )}
            <Button aria-label="Next step" disabled={show.at === last} onClick={() => go(show.at + 1)}>
              Next
            </Button>
          </div>
          <Announce>{found ? `${actor!.name}: ${said} ${reason(plan, fall)}` : scene?.state === "done" ? `Step ${show.at + 1}, ${actor!.name}: ${said}` : ""}</Announce>
        </>
      )}
    </div>
  );
}

/** The steps as planks along the front of the stage. One gives way where the plan stops. */
function Planks({ plan, control: { show, go } }: { plan: Plan; control: ReturnType<typeof useShow> }) {
  const group = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    group.current?.querySelector<HTMLElement>("[tabindex='0']")?.focus({ preventScroll: true });
  }, [show.at]);
  const stops = falls(plan);
  const onKey = (event: KeyboardEvent) => {
    const to = { ArrowRight: show.at + 1, ArrowLeft: show.at - 1, Home: 0, End: plan.steps.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    moved.current = true;
    go(to);
  };
  return (
    <div ref={group} className="dr-planks" role="group" aria-label="Steps. Use the arrow keys to walk them." onKeyDown={onKey}>
      {plan.steps.map((step, i) => {
        const known = i <= show.seen || (i === show.at && show.found);
        const how = !known ? "ahead" : stops.some((stop) => stop.index === i) ? "stop" : sceneOf(plan, step.id)?.state === "done" ? "clear" : "open";
        const words = { ahead: "", stop: ", stops here", clear: ", goes well", open: ", no answer yet" }[how];
        return (
          <button key={step.id} type="button" tabIndex={i === show.at ? 0 : -1} data-how={how} data-new={step.change !== null || undefined} aria-current={i === show.at ? "step" : undefined} aria-label={`Step ${i + 1}${words}`} title={step.text} onClick={() => go(i)}>
            {i + 1}
          </button>
        );
      })}
    </div>
  );
}
