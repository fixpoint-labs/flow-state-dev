/** One game, everything about it: its versions on top, the document, the game and its numbers next to each other. Fills the space it is given. */
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { download, fileName, type Held, own, useCode, useGame, useTick } from "./api";
import { Compare, type Pick } from "./compare";
import { type Dial, documentOf, type Game, isChanged, isLate, numbersOf, seconds, settingsOf, tallyOf, tallyWords, type Values, type Version, aheadOf, changedWords } from "./rules";
import { Dials, type Tuning, useShown } from "./dials";
import { Document } from "./document";
import { type Ending, standalone } from "./frame";
import { Ask, Notes } from "./notes";
import { newId } from "./shared/page";
import { Announce, Button, FullWindow, Loading, Problem } from "./shared/parts";
import { Controls, Stage, type StageHandle } from "./stage";
import { useTable } from "./table";
import "./game-design.css";

/** One stored game, by its id. `onLeave` goes back to the list, where there is one. */
export function OneGame({ id, first, onLeave }: { id: string; first?: string; onLeave?: () => void }) {
  return <Loaded read={useGame(id)} first={first} onLeave={onLeave} />;
}
function Loaded({ read: { held, gone, failed, refresh }, first, onLeave }: { read: ReturnType<typeof useGame>; first?: string; onLeave?: () => void }) {
  const list = onLeave === undefined ? null : <Button onClick={onLeave}>All games</Button>;
  if (held !== undefined && !gone) return <Workspace held={held} first={first} failed={failed} onRetry={refresh} list={list} />;
  if (!gone && failed === undefined) return <Loading label="Loading the game" />;
  return (
    <>
      <Problem onRetry={gone ? undefined : refresh}>{gone ? "This game was deleted." : "This game didn’t load."}</Problem>
      <div className="gd-line">{list}</div>
    </>
  );
}

/** One game over the whole window. */
export function GameWindow({ id, first, onClose }: { id: string; first?: string; onClose: () => void }) {
  const read = useGame(id);
  return (
    <FullWindow title={read.held?.game.title ?? "Game Design"} onClose={onClose}>
      <Loaded read={read} first={first} />
    </FullWindow>
  );
}

const newest = (game: Game): Version => [...game.versions].reverse().find((one) => one.state === "ready") ?? game.versions.at(-1)!;

export function Workspace({ held, first, failed, onRetry, list }: { held: Held; first?: string; failed?: string; onRetry: () => void; list?: ReactNode }) {
  const { game } = held;
  const [picked, setPicked] = useState(() => first ?? newest(game).id);
  const [sides, setSides] = useState<readonly [Pick, Pick]>();
  const version = game.versions.find((one) => one.id === picked) ?? newest(game);
  const ready = game.versions.filter((one) => one.state === "ready");

  // Say when a build this window saw waiting is done.
  const waiting = useRef(new Set<string>());
  const [landed, setLanded] = useState<string>();
  useEffect(() => {
    for (const one of game.versions) {
      if (one.state === "building") waiting.current.add(one.id);
      else if (waiting.current.delete(one.id) && one.id !== version.id) setLanded(one.id);
    }
  }, [game.versions, version.id]);
  const news = game.versions.find((one) => one.id === landed && one.id !== version.id);

  const strip = useRef<HTMLOListElement>(null);
  useEffect(() => {
    strip.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [version.id]);

  const open = useCallback((id: string) => {
    setPicked(id);
    setSides(undefined);
    setLanded((now) => (now === id ? undefined : now));
  }, []);
  const compare = (a: string, b: string) => {
    const changed = (id: string) => isChanged(game.versions.find((one) => one.id === id)!);
    // A version with changes is first compared with itself, before them.
    setSides(changed(version.id) ? [{ version: version.id, changed: false }, { version: version.id, changed: true }] : [{ version: a, changed: false }, { version: b, changed: false }]);
  };
  const other = ready.find((one) => one.id === version.from) ?? ready.filter((one) => one.id !== version.id).at(-1);
  const played = useCallback((of: Version, values: Values, ending: Ending) => void held.edit([{ do: "play", version: of.id, seconds: ending.seconds, won: ending.won, score: ending.score ?? null, values }]), [held]);
  const broken = useCallback((of: Version, error: string) => void (of.trouble === error || held.edit([{ do: "trouble", version: of.id, text: error }])), [held]);

  return (
    <div className="gd-workspace">
      {list == null ? null : (
        <header className="gd-line">
          {list}
          <h2>{game.title}</h2>
          {game.sample ? <small>Sample</small> : null}
        </header>
      )}
      <nav className="gd-versions" aria-label="Versions">
        <ol ref={strip}>
          {game.versions.map((one) => (
            <li key={one.id}>
              <button type="button" aria-current={sides === undefined && one.id === version.id ? "true" : undefined} data-state={one.state} onClick={() => open(one.id)} title={one.ask === "" ? undefined : one.ask}>
                <b>{one.number}</b>
                <span>
                  {one.state === "building" ? "Being built" : one.state === "failed" ? "Didn’t work" : one.title}
                  {one.state === "ready" && isChanged(one) ? <i title="Has changes you haven’t saved">changed</i> : null}
                </span>
              </button>
            </li>
          ))}
        </ol>
        <Button aria-pressed={sides !== undefined} disabled={sides === undefined && (version.state !== "ready" || (other === undefined && !isChanged(version)))} onClick={() => (sides === undefined ? compare(other?.id ?? version.id, version.id) : setSides(undefined))}>
          Compare
        </Button>
        <More held={held} version={version} onOpen={open} />
      </nav>
      {held.problem === undefined ? null : (
        <div role="alert" className="gd-note" data-tone="problem">
          <span>{held.problem}</span>
          <Button onClick={held.dismiss}>Close</Button>
        </div>
      )}
      {failed === undefined ? null : <Problem onRetry={onRetry}>This may be out of date.</Problem>}
      {news === undefined ? null : (
        <div className="gd-note gd-news" role="status">
          <span>
            <strong>Version {news.number}</strong> {news.state === "ready" ? `is ready: ${news.title}.` : `didn’t work. ${news.why}`}
          </span>
          <Button onClick={() => open(news.id)}>{news.state === "ready" ? "Open it" : "See it"}</Button>
          {news.state === "ready" && version.state === "ready" ? (
            <Button
              onClick={() => {
                setSides([{ version: version.id, changed: isChanged(version) }, { version: news.id, changed: false }]);
                setLanded(undefined);
              }}
            >
              Compare
            </Button>
          ) : null}
        </div>
      )}
      {sides !== undefined && ready.length > 0 ? (
        <Compare held={held} sides={sides} onSides={setSides} onPlayed={played} onBroken={broken} />
      ) : version.state === "ready" ? (
        <Bench key={version.id} held={held} version={version} onOpen={open} onPlayed={played} onBroken={broken} />
      ) : (
        <Unfinished held={held} version={version} />
      )}
    </div>
  );
}

const TABS = [
  ["document", "Design"],
  ["numbers", "Numbers"],
  ["next", "Next version"],
  ["notes", "Notes"],
] as const;
type Tab = (typeof TABS)[number][0];

/** A finished version, being played and tuned. */
function Bench({ held, version, onOpen, onPlayed, onBroken }: { held: Held; version: Version; onOpen: (id: string) => void; onPlayed: (version: Version, values: Values, ending: Ending) => void; onBroken: (version: Version, error: string) => void }) {
  const { game } = held;
  const code = useCode(version.code);
  const values = own(version);
  const settings = JSON.stringify(settingsOf(version, values));
  const stage = useRef<StageHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  const table = useTable(
    useMemo(() => [{ id: version.id, settings: JSON.parse(settings) }], [version.id, settings]),
    { onOver: (_, ending, tuned) => tuned || onPlayed(version, values, ending), onBroken: (_, error) => onBroken(version, error) },
  );
  const [tab, setTab] = useState<Tab>("numbers");
  const [large, setLarge] = useState(false);
  const [focus, look] = useState<string>();
  const [ask, setAsk] = useState<{ key: string }>();
  useShown(ask, root);

  const playing = useRef(table.playing);
  playing.current = table.playing;
  const { tune } = held;
  const id = version.id;
  const tuning = useMemo(
    (): Tuning => ({
      dials: version.dials,
      values,
      focus,
      look,
      set: (dial: Dial, next) => tune(id, { [dial.key]: next }),
      show: (key) => {
        setTab("numbers");
        look(key);
        setAsk({ key });
      },
      onRest: () => void (playing.current && stage.current?.focus()),
    }),
    [version.dials, values, focus, tune, id],
  );
  const phase = table.phases[0]!;
  const at = () => (phase.at === "playing" || phase.at === "paused" || phase.at === "over" ? table.seconds(0) : null);

  return (
    <div className="gd-bench" ref={root} data-tab={tab} data-large={large || undefined}>
      <div className="gd-middle">
        <Stage
          ref={stage}
          table={table}
          at={0}
          id={version.id}
          code={code}
          label={`${game.title}, version ${version.number}`}
          onPlay={() => table.play([0])}
          whenBroken={
            <Button look="primary" onClick={() => void held.build(version.id, "It breaks when it runs. Fix that and keep the rest.")}>
              Ask for a fix
            </Button>
          }
        />
        <p className="gd-how">{version.controls}</p>
        <Controls table={table} onRestart={() => (table.play([0]), stage.current?.focus())}>
          <Button className="gd-larger" aria-pressed={large} onClick={() => setLarge(!large)}>
            Larger
          </Button>
          <small className="gd-tally" title="Plays with this version’s own numbers">
            {tallyWords(tallyOf(game, version.id))}
          </small>
        </Controls>
        <Changes held={held} version={version} onOpen={onOpen} />
      </div>
      <div className="gd-tabs" role="tablist" aria-label="About this version">
        {TABS.map(([key, words]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} data-for={key} onClick={() => setTab(key)}>
            {words}
          </button>
        ))}
      </div>
      <Part name="document" title="Design">
        <Document held={held} version={version} tuning={tuning} />
      </Part>
      <Part name="numbers" title="Numbers">
        <p className="gd-quiet">Move one while you play. The game follows at once.</p>
        <Dials tuning={tuning} />
      </Part>
      <Part name="next" title="Next version">
        <Ask held={held} version={version} onBuilt={() => {}} />
      </Part>
      <Part name="notes" title="Playtest notes">
        <Notes held={held} version={version} at={at} onWrite={table.pause} onOpen={onOpen} />
      </Part>
    </div>
  );
}
const Part = ({ name, title, children }: { name: Tab; title: string; children: ReactNode }) => (
  <section className="gd-part" data-part={name} aria-label={title}>
    <h3>{title}</h3>
    {children}
  </section>
);

/** What isn't saved yet, and what to do with it. */
function Changes({ held, version, onOpen }: { held: Held; version: Version; onOpen: (id: string) => void }) {
  const [title, setTitle] = useState("");
  if (!isChanged(version)) return null;
  const numbers = Object.keys(version.changes.values).length;
  const ahead = aheadOf(version).length;
  const save = async () => {
    const id = newId("v");
    if (await held.edit([{ do: "save", version: version.id, id, title }])) onOpen(id);
  };
  const next = Math.max(...held.game.versions.map((one) => one.number)) + 1;
  return (
    <form
      className="gd-changes"
      aria-label="Your changes"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <p>
        <strong>
          {[numbers > 0 ? `${numbers} ${numbers === 1 ? "number" : "numbers"} changed` : "", version.changes.sections === null ? "" : "document changed"].filter(Boolean).join(", ").replace(/^d/, "D")}.
        </strong>{" "}
        {ahead > 0 ? "The game doesn’t follow the new words until it is built." : `Version ${version.number} stays as it was until you save.`}
      </p>
      <input className="gd-field-text" aria-label="Name for the new version" value={title} maxLength={48} placeholder={changedWords(version)} onChange={(event) => setTitle(event.target.value)} />
      <Button type="submit" look={ahead > 0 ? undefined : "primary"}>
        Save as version {next}
      </Button>
      {ahead > 0 ? (
        <Button look="primary" onClick={() => void held.build(version.id, "")}>
          Build the new rules
        </Button>
      ) : null}
      <Button
        look="quiet"
        onClick={() =>
          void held.edit([
            { do: "tune", version: version.id, values: Object.fromEntries(version.dials.map((dial) => [dial.key, null])) },
            { do: "write", version: version.id, sections: null },
          ])
        }
      >
        Put all back
      </Button>
    </form>
  );
}

/** A version that is being built, or whose build failed. */
function Unfinished({ held, version }: { held: Held; version: Version }) {
  const now = useTick(held.clock, version.state === "building");
  const late = isLate(version, now);
  const from = held.game.versions.find((one) => one.id === version.from);
  return (
    <div className="gd-unfinished" data-state={version.state}>
      <Announce>{version.state === "building" ? `Version ${version.number} is being built.` : `Version ${version.number} didn’t work.`}</Announce>
      <h3>{version.state === "failed" ? `Version ${version.number} didn’t work` : late ? "This is taking long" : `Game Maker is building version ${version.number}`}</h3>
      {version.state === "building" ? (
        <>
          <p>
            <span className="gd-num">{seconds(Math.max(0, (now - version.since) / 1_000))}</span> so far. {late ? "It may have stopped." : "Most take about a minute. You can leave and come back."}
          </p>
          {late ? null : <i className="gd-busy" />}
        </>
      ) : (
        <p>{version.why}</p>
      )}
      <blockquote>{version.ask || (from === undefined ? held.game.idea : "Follow the rules you rewrote.")}</blockquote>
      {version.state === "failed" || late ? (
        <div className="gd-line">
          <Button look="primary" onClick={() => held.retry(version)}>
            Try again
          </Button>
          {held.game.versions.length > 1 ? <Button onClick={() => void held.edit([{ do: "drop", id: version.id }])}>Delete this version</Button> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Take the game along, or delete a version. */
function More({ held, version, onOpen }: { held: Held; version: Version; onOpen: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [sure, setSure] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const { code } = useCode(version.state === "ready" ? version.code : "");
  const { game } = held;
  const close = () => {
    setOpen(false);
    setSure(false);
  };
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => root.current?.contains(event.target as Node) || close();
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open]);
  const name = `${fileName(game.title)}-v${version.number}`;
  const take = (work: () => void) => () => {
    work();
    close();
    opener.current?.focus();
  };
  return (
    <div
      className="gd-more"
      ref={root}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        close();
        opener.current?.focus();
      }}
    >
      <button ref={opener} type="button" className="gd-btn" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        Export
      </button>
      {open ? (
        <div className="gd-menu">
          <p>Version {version.number}{isChanged(version) ? ", with your changes" : ""}</p>
          <Button disabled={code === undefined} onClick={take(() => download(`${name}.html`, "text/html", standalone(game.title, code!, version.controls, settingsOf(version, own(version)))))}>
            Game, as one web page
          </Button>
          <Button disabled={version.state !== "ready"} onClick={take(() => download(`${name}.md`, "text/markdown", documentOf(game, version)))}>
            Design document, as Markdown
          </Button>
          <Button disabled={version.state !== "ready"} onClick={take(() => download(`${name}.json`, "application/json", numbersOf(version)))}>
            Numbers, as JSON
          </Button>
          <Button
            look="danger"
            disabled={game.versions.length < 2}
            onClick={() => {
              if (!sure) return setSure(true);
              const next = game.versions.filter((one) => one.id !== version.id && one.state === "ready").at(-1) ?? game.versions.find((one) => one.id !== version.id)!;
              void held.edit([{ do: "drop", id: version.id }]);
              close();
              onOpen(next.id);
            }}
          >
            {sure ? "Delete it, its notes and plays" : `Delete version ${version.number}`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
