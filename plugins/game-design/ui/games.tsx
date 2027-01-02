/** The user's games, and a place to start one. */
import { type FormEvent, useId, useRef, useState } from "react";
import { Button, Loading, Problem, Welcome } from "@flow-state-dev/workstation/plugin-ui";
import { PluginIcon } from "./icon";
import { useDraft, useGames, useShelf } from "./api";
import { LONGEST, type Summary } from "./rules";

export function Games({ onOpen }: { onOpen: (id: string) => void }) {
  const { value, failed, refresh } = useGames();
  const shelf = useShelf(refresh);
  const start = async (idea: string) => {
    const id = await shelf.start(idea);
    if (id !== undefined) onOpen(id);
    return id !== undefined;
  };
  const sample = async () => {
    const id = await shelf.sample();
    if (id !== undefined) onOpen(id);
  };
  const games = value?.games ?? [];
  return (
    <>
      {shelf.problem === undefined ? null : <Problem>{shelf.problem}</Problem>}
      {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "Your games didn’t load." : "This may be out of date."}</Problem>}
      {value === undefined ? (
        failed === undefined ? <Loading label="Loading your games" /> : null
      ) : games.length === 0 ? (
        <Welcome
          icon={<PluginIcon size={64} />}
          title="Design a game while you play it"
          body={<NewGame busy={shelf.busy} onStart={start} />}
          actions={
            <Button disabled={shelf.busy} onClick={() => void sample()}>
              Try a sample game first
            </Button>
          }
        >
          Describe it and get a small working version, with its rules and numbers written down. Move a number and the running game follows.
        </Welcome>
      ) : (
        <>
          <section className="gd-new">
            <h2>New game</h2>
            <NewGame busy={shelf.busy} onStart={start} />
            {games.some((game) => game.sample) ? null : (
              <Button look="quiet" disabled={shelf.busy} onClick={() => void sample()}>
                Open the sample game
              </Button>
            )}
          </section>
          <section>
            <h2>Your games</h2>
            <ul className="gd-games">
              {games.map((game) => (
                <Entry key={game.id} game={game} busy={shelf.busy} onOpen={() => onOpen(game.id)} onRemove={() => void shelf.remove(game.id)} />
              ))}
            </ul>
          </section>
        </>
      )}
    </>
  );
}

function Entry({ game, busy, onOpen, onRemove }: { game: Summary; busy: boolean; onOpen: () => void; onRemove: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <li>
      <button type="button" className="gd-open" onClick={onOpen}>
        <strong>{game.title}</strong>
        <span>
          {game.sample ? "Sample. " : ""}
          {game.building ? "A version is being built. " : ""}
          {game.versions === 1 ? "1 version" : `${game.versions} versions`}
          {game.plays === 0 ? "" : `, ${game.plays === 1 ? "1 play" : `${game.plays} plays`}`}
        </span>
      </button>
      {game.sample ? (
        <Button disabled={busy} onClick={onRemove}>
          Remove sample
        </Button>
      ) : sure ? (
        <span className="gd-line">
          <Button look="danger" disabled={busy} autoFocus onClick={onRemove}>
            Delete it for good
          </Button>
          <Button look="quiet" onClick={() => setSure(false)}>
            Keep it
          </Button>
        </span>
      ) : (
        <Button look="quiet" aria-label={`Delete ${game.title}`} onClick={() => setSure(true)}>
          Delete
        </Button>
      )}
    </li>
  );
}

function NewGame({ busy, onStart }: { busy: boolean; onStart: (idea: string) => Promise<boolean> }) {
  const [draft, setDraft] = useDraft("idea");
  const field = useId();
  const words = useRef<HTMLTextAreaElement>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (draft.trim() === "") return words.current?.focus();
    if (await onStart(draft)) setDraft("");
  };
  return (
    <form className="gd-ask" onSubmit={(event) => void submit(event)}>
      <label htmlFor={field}>What is the game?</label>
      <textarea ref={words} id={field} className="gd-field-text" rows={5} required maxLength={LONGEST.idea} value={draft} placeholder="A tower defence where towers cost water, and the river runs dry as you build. Or paste your design document." onChange={(event) => setDraft(event.target.value)} />
      <div className="gd-line">
        <Button type="submit" look="primary" disabled={busy}>
          Build a playable version
        </Button>
        <small>Takes about a minute. 2D, on one screen, with simple shapes and no sound.</small>
      </div>
    </form>
  );
}
