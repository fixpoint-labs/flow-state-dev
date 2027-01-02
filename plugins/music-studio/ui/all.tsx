/** Every song, and beginning a new one. */
import { useState } from "react";
import { Button, Loading, Problem, Welcome, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { toSay, useKept, useList, useStudio } from "./api";
import { PluginIcon } from "./icon";
import { MOST } from "./rules";
import { newest, standing } from "./words";

type Links = Pick<WorkstationLinks, "openPage">;
const IDEAS = ["A 30-second jingle for a neighborhood bakery, cheerful, with a hook you hum all day", "Calm instrumental music for working, piano and soft drums, 3 minutes", "A happy birthday song for a friend who loves hiking and bad puns"];

/** The brief, and the two ways on from it. */
function Begin({ openPage }: Links) {
  const studio = useStudio();
  const [brief, setBrief] = useKept("music-studio.brief");
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string>();
  const begin = (blank: boolean) => {
    setBusy(true);
    setWrong(undefined);
    studio("start", { brief, blank }).then(
      ({ one }) => {
        if (!blank) toSay.set(one!.id, one!.brief);
        setBrief("");
        openPage("music-studio", one!.id);
      },
      (error: unknown) => {
        setBusy(false);
        setWrong(errorText(error));
      },
    );
  };
  return (
    <form
      className="ms-begin"
      onSubmit={(event) => {
        event.preventDefault();
        if (brief.trim() !== "" && !busy) begin(false);
      }}
    >
      <label htmlFor="ms-brief" className="wsp-hidden">
        What should the song be?
      </label>
      <textarea id="ms-brief" className="wsp-field" rows={3} maxLength={MOST.brief} value={brief} placeholder="What do you want to hear? A mood, a style, what it is about, how long." onChange={(event) => setBrief(event.target.value)} />
      <div className="ms-ideas">
        {IDEAS.map((idea) => (
          <button key={idea} type="button" onClick={() => setBrief(idea)}>
            {idea}
          </button>
        ))}
      </div>
      {wrong === undefined ? null : <Problem>{wrong}</Problem>}
      <div className="ms-actions">
        <Button type="submit" look="primary" disabled={brief.trim() === "" || busy}>
          Plan it with Producer
        </Button>
        <Button look="quiet" disabled={busy} onClick={() => begin(true)}>
          Write the plan by hand
        </Button>
      </div>
    </form>
  );
}
export function New({ openPage }: Links) {
  return (
    <div className="ms-narrow">
      <div>
        <Button look="quiet" className="ms-back" onClick={() => openPage("music-studio")}>
          ‹ All songs
        </Button>
      </div>
      <h2>New song</h2>
      <Begin openPage={openPage} />
    </div>
  );
}

export function All({ openPage }: Links) {
  const { value, failed, refresh } = useList();
  const studio = useStudio();
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string>();
  if (value === undefined) return failed === undefined ? <Loading /> : <Problem onRetry={refresh}>Your songs didn't load.</Problem>;
  const sample = () => {
    setBusy(true);
    setWrong(undefined);
    studio("sample").then(
      ({ one }) => openPage("music-studio", one!.id),
      (error: unknown) => {
        setBusy(false);
        setWrong(errorText(error));
      },
    );
  };
  if (value.songs.length === 0)
    return (
      <Welcome
        icon={<PluginIcon size={72} />}
        title="Plan a song, then hear it played"
        body={<Begin openPage={openPage} />}
        actions={
          <>
            <Button look="quiet" disabled={busy} onClick={sample}>
              {busy ? "Playing it in…" : "Show me a sample"}
            </Button>
            {wrong === undefined ? null : <Problem>{wrong}</Problem>}
          </>
        }
      >
        Producer, a teammate, turns your idea into a plan with chords, sections and lyrics. You hear a free sketch, and have a music model record it when you like it.
      </Welcome>
    );
  return (
    <>
      {failed === undefined ? null : <Problem onRetry={refresh}>This may be out of date.</Problem>}
      <header className="ms-top">
        <h2>Songs</h2>
        <Button look="primary" onClick={() => openPage("music-studio", "new")}>
          New song
        </Button>
      </header>
      <ul className="ms-songs">
        {newest(value.songs).map((line) => (
          <li key={line.id}>
            <button type="button" onClick={() => openPage("music-studio", line.id)}>
              <strong>{line.title}</strong>
              <span className="ms-soft">{standing(line)}</span>
              {line.unheard > 0 && !line.sample ? <span className="ms-new-mark">New take</span> : null}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
