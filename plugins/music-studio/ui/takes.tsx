/** The takes of a song, and having another one made. */
import { useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { type Held, useModels, useNow } from "./api";
import { Star } from "./player";
import { cannot, clock, dollars, isModel, type ModelId, MODELS, MOST, nameOf, priceOf, type Take } from "./rules";

const LAST = "music-studio.model";

/** Picks a music model and what to make, and says what it costs before it is pressed. */
export function Maker({ held, part, onPart }: { held: Held; part: string | null; onPart: (part: string | null) => void }) {
  const { one } = held;
  const plan = one.plan!;
  const models = useModels();
  const [model, setModel] = useState<ModelId>(() => {
    const last = localStorage.getItem(LAST) ?? "";
    return isModel(last) ? last : "sketch";
  });
  // On at first: only so does Lyria keep to the chords.
  const [follows, setFollows] = useState(true);
  // The press is on its way until the take is in the list.
  const [sent, setSent] = useState<{ last: string | undefined }>();
  const starting = sent !== undefined && sent.last === one.takes.at(-1)?.id;
  const of = plan.sections.some((section) => section.id === part) ? part : null;
  const price = priceOf(model, plan, of);
  const { env, label } = MODELS[model];
  const ready = models === undefined || env === null || models.includes(model);
  const why = !ready ? `${label} needs a key, ${env}. Add it in Settings, under Plugins.` : (cannot(model, plan, of) ?? (one.takes.length >= MOST.takes ? `A song keeps ${MOST.takes} takes. Delete some you don't need.` : undefined));
  return (
    <form
      className="ms-maker"
      aria-label="Make a take"
      onSubmit={(event) => {
        event.preventDefault();
        if (why !== undefined || starting) return;
        setSent({ last: one.takes.at(-1)?.id });
        held.make({ model, part: of, follows: follows && MODELS[model].follows, price }).then(() => setSent(undefined), () => setSent(undefined));
      }}
    >
      <h3>Make a take</h3>
      <fieldset>
        <legend className="wsp-hidden">Who plays it</legend>
        {(Object.keys(MODELS) as ModelId[]).map((id) => (
          <label key={id} className="ms-model">
            <input
              type="radio"
              name="ms-model"
              checked={model === id}
              onChange={() => {
                setModel(id);
                localStorage.setItem(LAST, id);
              }}
            />
            <span>
              <strong>{MODELS[id].label}</strong>
              <span className="ms-price">{dollars(priceOf(id, plan, MODELS[id].parts ? of : null))}</span>
              <span className="ms-soft">{MODELS[id].about}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="ms-actions">
        <label className="ms-of">
          <span className="wsp-hidden">What to make</span>
          <select className="wsp-field" value={of ?? ""} onChange={(event) => onPart(event.target.value || null)}>
            <option value="">The whole song, {clock(plan.sections.reduce((sum, { bars }) => sum + (bars * plan.beats * 60) / plan.tempo, 0))}</option>
            {plan.sections.map((section) => (
              <option key={section.id} value={section.id}>
                Only {section.name}
              </option>
            ))}
          </select>
        </label>
        {MODELS[model].follows ? (
          <label className="ms-check">
            <input type="checkbox" checked={follows} onChange={(event) => setFollows(event.target.checked)} />
            Build on the sketch
          </label>
        ) : null}
        <Button type="submit" look={one.takes.some((take) => take.state === "ready") ? undefined : "primary"} disabled={why !== undefined || starting}>
          {starting ? "Starting…" : model === "sketch" ? "Make a sketch" : `Make a take for ${dollars(price)}`}
        </Button>
      </div>
      {why === undefined ? null : <p className="ms-soft" role="status">{why}</p>}
    </form>
  );
}

/** Every take, newest first. Pressing one plays it, from the same moment of the song. */
export function Takes({ held, on, onTake }: { held: Held; on: string | undefined; onTake: (id: string) => void }) {
  const { one } = held;
  const now = useNow(one.takes.some((take) => take.state === "making"));
  if (one.takes.length === 0) return null;
  const spent = one.takes.reduce((sum, take) => (take.state === "ready" ? sum + take.cost : sum), 0);
  return (
    <section className="ms-takes" aria-label="Takes">
      <header className="ms-head-line">
        <h3>Takes</h3>
        {spent === 0 ? null : <span className="ms-soft">{dollars(spent)} spent on these</span>}
      </header>
      <ul>
        {[...one.takes].reverse().map((take) => (
          <li key={take.id} data-on={take.id === on || undefined}>
            {take.state === "ready" ? (
              <button type="button" className="ms-take" aria-current={take.id === on || undefined} title={`Play ${nameOf(take)}`} onClick={() => onTake(take.id)}>
                <Names take={take} best={one.best === take.id} />
                <span className="ms-facts">
                  {clock(take.seconds)}, {dollars(take.cost).toLowerCase()}
                </span>
              </button>
            ) : (
              <div className="ms-take">
                <Names take={take} best={false} />
                <span className={take.state === "failed" ? "ms-wrong" : "ms-facts"} role="status">
                  {take.state === "failed" ? take.why : `Being made, ${clock((now - take.at) / 1_000)}`}
                </span>
              </div>
            )}
            {take.state === "making" ? (
              <Button look="quiet" onClick={() => held.stop(take.id)}>
                Stop
              </Button>
            ) : (
              <Delete name={nameOf(take)} onDelete={() => held.change({ do: "drop", take: take.id })} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
const Names = ({ take, best }: { take: Take; best: boolean }) => (
  <span className="ms-names">
    <strong>{nameOf(take)}</strong>
    {best ? (
      <span className="ms-best" title="Your favorite">
        <Star on />
        <span className="wsp-hidden">Your favorite</span>
      </span>
    ) : null}
    {take.state === "ready" && !take.heard ? <span className="ms-new-mark">New</span> : null}
    <span className="ms-soft">{take.model === "sketch" ? "Plain sounds" : `${MODELS[take.model].label}${take.follows ? ", on the sketch" : ""}`}</span>
  </span>
);
/** Deletes on a second press: what is deleted is gone, and may have cost money. */
function Delete({ name, onDelete }: { name: string; onDelete: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <Button look={sure ? "danger" : "quiet"} aria-label={sure ? `Delete ${name} for good` : `Delete ${name}`} onClick={() => (sure ? onDelete() : setSure(true))} onBlur={() => setSure(false)}>
      {sure ? "Delete for good?" : "Delete"}
    </Button>
  );
}
