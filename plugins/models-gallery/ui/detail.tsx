/** One model: what it is, how it scores beside your team's, what serves it, and which teammates run on it. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button, Problem } from "@flow-state-dev/workstation/plugin-ui";
import type { Gallery, Shown, Teammate } from "./api";
import { Add, State } from "./add";
import { isNew, otherWay, sameModel, SOURCES, WORKS } from "./rules";
import { upLately, day, FreeTerms, list, Out, price, SettingsLink, Tag, tokens, why } from "./words";

export function Detail({ model, gallery, onBack, onOpen }: { model: Shown; gallery: Gallery; onBack: () => void; onOpen: (id: string) => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  // Moves focus to the model's name when it opens, so the keyboard and a screen reader start here and not on the list that is gone.
  useEffect(() => {
    title.current?.focus();
  }, []);
  const has = gallery.mine.find((one) => sameModel(one.id, model.id));
  const teams = gallery.models.find((one) => sameModel(one.id, gallery.teamModel));
  const beside = teams === undefined || sameModel(teams.id, model.id) ? undefined : teams;
  const scored = WORKS.filter((work) => model.scores[work.id] !== undefined);
  const blocked = why(model);
  const other = otherWay(model, gallery.models);
  const alike = gallery.models.filter((one) => (one.free === null) === (model.free === null)).length;
  return (
    <>
      <Button look="quiet" className="mg-back" onClick={onBack}>← All models</Button>
      <header className="mg-head">
        <div>
          <p className="mg-dim">{model.maker} {isNew(model, Date.now()) ? <Tag tone="new">New</Tag> : null}</p>
          <h2 ref={title} tabIndex={-1}>{model.name}</h2>
        </div>
        {has === undefined ? <Add model={model} gallery={gallery} look="primary" /> : <State has={has} />}
      </header>
      {has !== undefined ? null : blocked !== null ? (
        <p className="wsp-note"><span>{blocked.long}{model.served.unread ? null : <> You can add one in <SettingsLink>Settings</SettingsLink>.</>}</span></p>
      ) : gallery.locked !== null ? (
        <p className="wsp-note">{gallery.locked}</p>
      ) : null}
      {has?.state === "waiting" ? <p className="wsp-note" role="status"><span>{model.name} is saved. <SettingsLink>Restart from Settings</SettingsLink>, and then you can give it to a teammate here.</span></p> : null}
      {has?.state === "blocked" ? <p className="wsp-note"><span>{model.name} is on your list, and none of your keys reach it. You can add one in <SettingsLink>Settings</SettingsLink>.</span></p> : null}
      {model.leaves === null ? null : <Problem>OpenRouter stops serving this model on {day(Date.parse(model.leaves), "long", "UTC")}.</Problem>}
      {model.free === null ? null : <p className="wsp-note"><FreeTerms backups={gallery.backups} /></p>}
      {model.about === "" ? null : <p className="mg-about">{model.about} <Out href={`https://openrouter.ai/${model.id}`}>More on OpenRouter</Out></p>}
      <dl className="mg-facts">
        <Fact name={model.free === null ? "Price, read / written" : "Price"}>{model.free === null ? `${price(model)} for 1M tokens` : "Free"}</Fact>
        {model.free === null ? null : <Fact name="Last half hour">{upLately(model.free)}, as of {new Date(gallery.at!).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</Fact>}
        {model.free === null ? null : <Fact name="What you send">{model.free.keepsNothing ? "Its provider keeps nothing" : "Its provider may keep it or train on it"}</Fact>}
        {other === undefined ? null : <Fact name={model.free === null ? "Free version" : "Paid version"}><Button look="quiet" className="mg-link" onClick={() => onOpen(other.id)}>{model.free === null ? "See its limits" : `${price(other)} for 1M tokens`}</Button></Fact>}
        {model.context === null ? null : <Fact name="Takes at once">{tokens(model.context)} tokens</Fact>}
        <Fact name="Reads">{list(["text", ...model.reads.map((kind) => ({ image: "images", file: "files" })[kind] ?? kind)])}</Fact>
        <Fact name="Use on OpenRouter">Number {model.used} of {alike}{model.free === null ? "" : " free models"} last week</Fact>
        {model.added === null ? null : <Fact name="Listed">{day(model.added)}</Fact>}
        <Fact name="Weights">{model.open ? "Open" : "Closed"}</Fact>
        {model.served.id === null ? null : <Fact name="Served by">{model.served.via!.replace(/^(\w)(\w*) key$/, (_all, first: string, rest: string) => `Your ${first.toUpperCase()}${rest} key`)}</Fact>}
      </dl>
      {has?.state === "ready" ? <Give model={model} as={has.id} gallery={gallery} /> : null}
      <section>
        <h3>Test scores</h3>
        {scored.length === 0 ? <p className="mg-dim">Neither Artificial Analysis nor Design Arena has a score for this model yet.</p> : (
          <>
            <table className="mg-scores">
              <thead>
                <tr><th scope="col">Type of work</th><th scope="col">{model.name}</th>{beside === undefined ? null : <th scope="col">{beside.name}, your team's</th>}</tr>
              </thead>
              <tbody>
                {scored.map((work) => {
                  const [score, other] = [model.scores[work.id]!, beside?.scores[work.id]];
                  return (
                    <tr key={work.id}>
                      <th scope="row">{work.label} <span className="mg-dim">{SOURCES[work.from].name}</span></th>
                      <td data-best={other !== undefined && score > other ? "" : undefined}>{Math.round(score).toLocaleString("en-US")}</td>
                      {beside === undefined ? null : <td data-best={other !== undefined && other > score ? "" : undefined}>{other === undefined ? "Not tested" : Math.round(other).toLocaleString("en-US")}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mg-dim mg-small mg-under">
              {model.free === null ? null : "Measured on the model, not on this free provider, which can run it in a smaller form. "}
              <Out href={SOURCES.aa.url}>Artificial Analysis</Out>: {SOURCES.aa.how} <Out href={SOURCES.da.url}>Design Arena</Out>: {SOURCES.da.how}
            </p>
          </>
        )}
      </section>
    </>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return <div><dt>{name}</dt><dd>{children}</dd></div>;
}

/** Who runs on this model, and who could. */
function Give({ model, as, gallery }: { model: Shown; as: string; gallery: Gallery }) {
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [gave, setGave] = useState<readonly Teammate[]>();
  const runsOn = (one: Teammate) => one.model ?? gallery.teamModel;
  const on = gallery.team.filter((one) => sameModel(runsOn(one), as));
  const others = gallery.team.filter((one) => !on.includes(one));
  const nameFor = (id: string) => gallery.models.find((other) => sameModel(other.id, id))?.name ?? id;
  const picked = others.filter((one) => chosen.includes(one.id));
  const give = async (gifts: Parameters<Gallery["give"]>[0], after: readonly Teammate[] | undefined) => {
    setBusy(true);
    const refused = await gallery.give(gifts);
    setFailed(refused);
    if (refused === undefined) {
      setGave(after);
      setChosen([]);
    }
    setBusy(false);
  };
  return (
    <section>
      <h3>Workstation on it</h3>
      <p className="mg-dim">{on.length === 0 ? "None yet. Choose who should run on it." : `${list(on.map((one) => one.name))}.`}</p>
      {failed === undefined ? null : <Problem>{failed}</Problem>}
      {gave === undefined ? null : (
        <p className="wsp-note" role="status">
          <span>{list(gave.map((one) => one.name))} now {gave.length === 1 ? "runs" : "run"} on {model.name}, from the next message.</span>
          <Button disabled={busy} onClick={() => void give(gave.map((one) => ({ worker: one.id, model: one.model })), undefined)}>Undo</Button>
        </p>
      )}
      {others.length === 0 ? null : (
        <>
          <ul className="mg-team">
            {others.map((one) => (
              <li key={one.id}>
                <label className="mg-check">
                  <input type="checkbox" disabled={busy} checked={chosen.includes(one.id)} onChange={(event) => setChosen(event.target.checked ? [...chosen, one.id] : chosen.filter((id) => id !== one.id))} />
                  <span>{one.name} <span className="mg-dim mg-small">on {nameFor(runsOn(one))}</span></span>
                </label>
              </li>
            ))}
          </ul>
          <Button look="primary" disabled={busy || picked.length === 0} onClick={() => void give(picked.map((one) => ({ worker: one.id, model: as })), picked)}>
            {picked.length === 0 ? "Give it to teammates" : picked.length === 1 ? `Give it to ${picked[0]!.name}` : `Give it to ${picked.length} teammates`}
          </Button>
        </>
      )}
    </section>
  );
}
