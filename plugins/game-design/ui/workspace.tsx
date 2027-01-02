/** One game: its versions on top, the game, and its numbers, document and notes under it. Beside them the conversation with Game Maker. */
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Announce, Button, Loading, Problem, Split, SplitToggle, newId, useSplit } from "@flow-state-dev/workstation/plugin-ui";
import { download, fileName, type Held, own, PAGE, useCode, useGame, useTick } from "./api";
import { Chat } from "./chat";
import { Compare, type Pick } from "./compare";
import { OnPage } from "./game-card";
import { History } from "./history";
import { type Dial, documentOf, type Game, goesWith, isChanged, isLate, numbersOf, playedWith, seconds, settingsOf, tallyOf, tallyWords, type Values, type Version, aheadOf, carriedBy, changedWords, isIn, LONGEST, pastOf } from "./rules";
import { Dials, type Tuning, useShown } from "./dials";
import { Document } from "./document";
import { type Ending, standalone } from "./frame";
import { Notes } from "./notes";
import { newest, openNextOn, placeIn } from "./place";
import { Controls, Stage, type StageHandle } from "./stage";
import { useTable } from "./table";
import "./game-design.css";

type OpenPage = (key: string, item?: string) => void;
/** One stored game, by its id. */
export function OneGame({ id, openPage }: { id: string; openPage: OpenPage }) {
  const { held, gone, failed, refresh } = useGame(id);
  const list = (
    <Button look="quiet" className="gd-back" onClick={() => openPage(PAGE)}>
      <span aria-hidden="true">‹</span> All games
    </Button>
  );
  if (held !== undefined && !gone) return <Workspace held={held} failed={failed} onRetry={refresh} list={list} openPage={openPage} />;
  if (!gone && failed === undefined) return <Loading label="Loading the game" />;
  return (
    <>
      <Problem onRetry={gone ? undefined : refresh}>{gone ? "This game was deleted." : "This game didn’t load."}</Problem>
      <div className="gd-line">{list}</div>
    </>
  );
}

function Workspace({ held, failed, onRetry, list, openPage }: { held: Held; failed?: string; onRetry: () => void; list: ReactNode; openPage: OpenPage }) {
  const { game } = held;
  const [picked, setPicked] = useState(() => placeIn(game) ?? newest(game).id);
  const [sides, setSides] = useState<readonly [Pick, Pick]>();
  const [listed, setListed] = useState(false);
  const split = useSplit("game-design");
  /** The version whose older conversation is open in place of the game's own. */
  const [past, setPast] = useState<string>();
  /** The version to start playing as soon as it is on screen. */
  const [start, setStart] = useState<string>();
  const [talking, setTalking] = useState(false);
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

  useEffect(() => openNextOn(game, version.id), [game, version.id]);

  const strip = useRef<HTMLOListElement>(null);
  // The strip scrolls sideways, so bring the open version into view.
  useEffect(() => {
    strip.current?.querySelector("[data-open]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [version.id]);
  // Opened from the list, the button that was pressed is gone, and the keyboard would start over at the top of the page.
  useEffect(() => {
    if (document.activeElement === document.body) strip.current?.querySelector<HTMLElement>("[data-open]")?.focus({ preventScroll: true });
  }, []);
  /** One stop for the keyboard, however many versions there are. The arrows go along them. */
  const along = (event: KeyboardEvent) => {
    const all = [...strip.current!.querySelectorAll("button")];
    const at = all.indexOf(event.target as HTMLButtonElement);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: all.length - 1 }[event.key];
    if (to === undefined || all[to] === undefined) return;
    event.preventDefault();
    all[to].focus();
  };

  const open = useCallback((id: string) => {
    setPicked(id);
    setSides(undefined);
    setListed(false);
    setLanded((now) => (now === id ? undefined : now));
  }, []);
  const { showMain } = split;
  const openPlaying = (id: string, play: boolean) => {
    open(id);
    setStart(play ? id : undefined);
    showMain();
  };
  // A turn that ends by itself settles its version. One the user stopped doesn't.
  const left = talking ? undefined : game.versions.find((one) => one.state === "building" && isIn(game, one))?.id;
  const answered = useRef(false);
  const { edit } = held;
  useEffect(() => {
    if (talking || left === undefined) answered.current = talking;
    if (left === undefined || !answered.current) return;
    const timer = setTimeout(() => void edit([{ do: "stopped", id: left }]), 2_500);
    return () => clearTimeout(timer);
  }, [talking, left, edit]);
  const older = game.versions.find((one) => one.id === past && pastOf(game, one) !== undefined);
  const building = game.versions.find((one) => one.state === "building" && !isLate(one, held.clock()));
  /** Why Game Maker can't begin another build now: a game has one conversation, and builds there one at a time. */
  const wait = building !== undefined ? `Version ${building.number} is being built. This can be built after it.` : talking ? "Game Maker is answering. This can be built after that." : undefined;
  const lost = !game.versions.some((one) => one.id === picked);
  const drop = (gone: Version) => {
    const next = game.versions.find((one) => one.id === gone.from) ?? newest({ ...game, versions: game.versions.filter((one) => one.id !== gone.id) });
    const stored = held.edit([{ do: "drop", id: gone.id }]);
    if (gone.id !== version.id) return;
    setPicked(next.id);
    void stored.then((held) => held || setPicked(gone.id));
  };
  const compare = (a: string, b: string) => {
    setListed(false);
    const changed = (id: string) => isChanged(game.versions.find((one) => one.id === id)!);
    // A version with changes is first compared with itself, before them.
    setSides(changed(version.id) ? [{ version: version.id, changed: false }, { version: version.id, changed: true }] : [{ version: a, changed: false }, { version: b, changed: false }]);
  };
  const other = ready.find((one) => one.id === version.from) ?? ready.filter((one) => one.id !== version.id).at(-1);
  const played = useCallback((of: Version, values: Values, ending: Ending) => void held.edit([{ do: "play", version: of.id, seconds: ending.seconds, won: ending.won, score: ending.score ?? null, values }]), [held]);
  const broken = useCallback((of: Version, error: string) => void (of.trouble === error || held.edit([{ do: "trouble", version: of.id, text: error }])), [held]);

  // One bar at a time: what can be undone, a version that is gone, then a build that is done.
  const notice =
    held.undo !== undefined ? (
      <div className="wsp-note gd-news" role="status">
        <span>{held.undo.words}</span>
        <Button onClick={() => void held.edit(held.undo!.edits)}>Undo</Button>
        <Button look="quiet" onClick={held.dismiss}>
          Close
        </Button>
      </div>
    ) : lost ? (
      <div className="wsp-note gd-news" role="status">
        <span>The version you had open was deleted in another window.</span>
        <Button look="quiet" onClick={() => setPicked(version.id)}>
          Close
        </Button>
      </div>
    ) : news === undefined ? null : (
      <div className="wsp-note gd-news" role="status" data-said={isIn(game, news) || undefined}>
        <span>
          <strong>Version {news.number}</strong> {news.state === "ready" ? `is ready: ${news.title}.` : `didn’t work. ${news.why}`}
        </span>
        <Button onClick={() => open(news.id)}>{news.state === "ready" ? "Open it" : "See it"}</Button>
        {news.state === "ready" && version.state === "ready" ? (
          <Button
            onClick={() => {
              setListed(false);
              setSides([{ version: version.id, changed: isChanged(version) }, { version: news.id, changed: false }]);
              setLanded(undefined);
            }}
          >
            Compare
          </Button>
        ) : null}
        <Button look="quiet" onClick={() => setLanded(undefined)}>
          Close
        </Button>
      </div>
    );

  const work = (
    <div className="gd-workspace">
      <header className="gd-line">
        {list}
        <h2>
          {game.title}, version {version.number}
        </h2>
        {game.sample ? <small>Sample</small> : null}
        <span className="gd-end">
          <SplitToggle split={split}>Game Maker</SplitToggle>
        </span>
      </header>
      <nav className="gd-versions" aria-label="Versions">
        <ol ref={strip} onKeyDown={along}>
          {game.versions.map((one) => (
            <li key={one.id}>
              <button type="button" aria-current={sides === undefined && !listed && one.id === version.id ? "true" : undefined} data-open={one.id === version.id || undefined} tabIndex={one.id === version.id ? 0 : -1} data-state={one.state} onClick={() => open(one.id)} title={one.ask === "" ? undefined : one.ask}>
                <b>{one.number}</b>
                <span>
                  {one.state === "building" ? "Being built" : one.state === "failed" ? "Didn’t work" : one.title}
                  {one.state !== "ready" ? null : one.trouble !== "" ? <i data-tone="problem">breaks</i> : isChanged(one) && carriedBy(game, one) === undefined ? <i title="Has changes that aren’t a version yet">draft</i> : null}
                </span>
              </button>
            </li>
          ))}
        </ol>
        {game.versions.length < 2 ? null : (
          <Button aria-pressed={listed} onClick={() => (setListed(!listed), setSides(undefined))}>
            All {game.versions.length}
            <span className="wsp-hidden"> versions</span>
          </Button>
        )}
        <Button aria-pressed={sides !== undefined} disabled={sides === undefined && (version.state !== "ready" || (other === undefined && !isChanged(version)))} onClick={() => (sides === undefined ? compare(other?.id ?? version.id, version.id) : setSides(undefined))}>
          Compare
        </Button>
        <More held={held} version={version} />
      </nav>
      {sides !== undefined || listed ? (
        notice
      ) : (
        <div className="gd-top">
          <About key={`about ${version.id}`} held={held} version={version} onDrop={() => drop(version)} onRead={() => (setPast(version.id), split.showSide())} />
          {notice}
        </div>
      )}
      {held.problem === undefined ? null : (
        <div role="alert" className="wsp-note gd-refused" data-tone="problem">
          <span>{held.problem}</span>
          <Button onClick={held.dismiss}>Close</Button>
        </div>
      )}
      {failed === undefined ? null : <Problem onRetry={onRetry}>This may be out of date.</Problem>}
      {listed ? (
        <History game={game} open={version} onOpen={open} onDrop={drop} onCompare={(id) => (setListed(false), setSides([{ version: version.id, changed: false }, { version: id, changed: false }]))} />
      ) : sides !== undefined && ready.length > 0 ? (
        <Compare held={held} sides={sides} onSides={setSides} onPlayed={played} onBroken={broken} />
      ) : version.state === "ready" ? (
        <Bench key={version.id} held={held} version={version} wait={wait} start={start === version.id} onStarted={() => setStart(undefined)} onOpen={open} onPlayed={played} onBroken={broken} />
      ) : (
        <Unfinished held={held} version={version} wait={wait} />
      )}
    </div>
  );
  const title =
    older === undefined ? (
      <strong>Game Maker</strong>
    ) : (
      <>
        <strong>How version {older.number} was built</strong>
        <Button look="quiet" className="gd-end" onClick={() => setPast(undefined)}>
          Close
        </Button>
      </>
    );
  return (
    <OnPage.Provider value={{ game, onOpen: openPlaying, openPage }}>
      <Split split={split} label="Conversation" title={title} back="Game" side={<Chat held={held} version={version} past={older} onSaid={() => setPast(undefined)} onBusy={setTalking} />}>
        {work}
      </Split>
    </OnPage.Provider>
  );
}

const TABS = [
  ["numbers", "Numbers"],
  ["document", "Design"],
  ["notes", "Notes"],
] as const;
type Tab = (typeof TABS)[number][0];

/** A finished version, being played and tuned. */
function Bench({ held, version, wait, start, onStarted, onOpen, onPlayed, onBroken }: { held: Held; version: Version; wait: string | undefined; /** Begin a round as soon as the game is there. */ start: boolean; onStarted: () => void; onOpen: (id: string) => void; onPlayed: (version: Version, values: Values, ending: Ending) => void; onBroken: (version: Version, error: string) => void }) {
  const { game } = held;
  const code = useCode(version.code);
  const values = own(version);
  const settings = JSON.stringify(settingsOf(version, values));
  const stage = useRef<StageHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  const [mixed, setMixed] = useState(false);
  const table = useTable(
    useMemo(() => [{ id: version.id, settings: JSON.parse(settings) }], [version.id, settings]),
    { onOver: (_, ending, tuned) => (setMixed(tuned), tuned || onPlayed(version, values, ending)), onBroken: (_, error) => onBroken(version, error) },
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
  const begun = useRef<Values>({});
  const play = () => {
    begun.current = values;
    table.play([0]);
  };
  const begin = useRef(play);
  begin.current = play;
  useEffect(() => {
    if (!start || phase.at === "loading") return;
    onStarted();
    if (phase.at !== "waiting" && phase.at !== "over") return;
    begin.current();
    stage.current?.focus();
  }, [start, phase.at, onStarted]);
  const moment = () => (phase.at === "playing" || phase.at === "paused" || phase.at === "over" ? { seconds: table.seconds(0), values: playedWith(version, begun.current) } : { seconds: null, values });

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
          onPlay={play}
          whenBroken={
            <Button look="primary" disabled={wait !== undefined} title={wait} onClick={() => void held.build(version.id, "It breaks when it runs. Fix that and keep the rest.")}>
              Ask for a fix
            </Button>
          }
        />
        <p className="gd-how">{version.controls}</p>
        <Controls table={table} onRestart={() => (play(), stage.current?.focus())}>
          <Button className="gd-larger" aria-pressed={large} onClick={() => setLarge(!large)}>
            Larger
          </Button>
          <small className="gd-tally" title="Rounds in which no number moved">
            {isChanged(version) ? "Draft: " : ""}
            {tallyWords(tallyOf(game, version.id, values))}
            {mixed && table.phases[0]!.at === "over" ? ". You moved a number, so this round isn’t counted" : ""}
          </small>
        </Controls>
        <Changes held={held} version={version} wait={wait} onOpen={onOpen} />
      </div>
      <div className="gd-tabs" role="group" aria-label="Show">
        {TABS.map(([key, words]) => (
          <button key={key} type="button" aria-pressed={tab === key} data-for={key} onClick={() => setTab(key)}>
            {words}
          </button>
        ))}
      </div>
      <Part name="numbers" title="Numbers">
        <p className="gd-quiet">Move one while you play. Those marked “next round” wait for it.</p>
        <Dials tuning={tuning} />
      </Part>
      <Part name="document" title="Design">
        <Document held={held} version={version} tuning={tuning} />
      </Part>
      <Part name="notes" title="Playtest notes">
        <Notes held={held} version={version} moment={moment} onWrite={table.pause} onOpen={onOpen} />
      </Part>
    </div>
  );
}
const Part = ({ name, title, children }: { name: Tab; title: string; children: ReactNode }) => (
  <section className="gd-part" data-part={name} aria-label={title}>
    {children}
  </section>
);

/** What isn't saved yet, and what to do with it. */
function Changes({ held, version, wait, onOpen }: { held: Held; version: Version; wait: string | undefined; onOpen: (id: string) => void }) {
  const [title, setTitle] = useState("");
  if (!isChanged(version)) return null;
  const carried = carriedBy(held.game, version);
  const discard = () =>
    void held.edit(
      [
        { do: "tune", version: version.id, values: Object.fromEntries(version.dials.map((dial) => [dial.key, null])) },
        { do: "write", version: version.id, sections: null },
      ],
      { words: "Draft discarded.", edits: [{ do: "tune", version: version.id, values: version.changes.values }, { do: "write", version: version.id, sections: version.changes.sections }] },
    );
  if (carried !== undefined)
    return (
      <div className="gd-changes">
        <p>These changes are in version {carried.number} now.</p>
        <Button onClick={() => onOpen(carried.id)}>Open version {carried.number}</Button>
        <Button look="quiet" onClick={discard}>
          Clear them here
        </Button>
      </div>
    );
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
          Draft of version {version.number}: {[numbers > 0 ? `${numbers} ${numbers === 1 ? "number" : "numbers"} changed` : "", version.changes.sections === null ? "" : "document changed"].filter(Boolean).join(", ")}.
        </strong>{" "}
        {ahead > 0 ? (
          wait ?? "The game doesn’t follow the document yet."
        ) : (
          `Version ${version.number} itself isn’t touched.`
        )}
      </p>
      {ahead > 0 ? (
        <Button look="primary" disabled={wait !== undefined} onClick={() => void held.build(version.id, "")}>
          Build version {next}
        </Button>
      ) : null}
      <input className="gd-field-text" aria-label="Name for the new version" value={title} maxLength={48} placeholder={changedWords(version)} onChange={(event) => setTitle(event.target.value)} />
      <Button type="submit" look={ahead > 0 ? undefined : "primary"}>
        Save as version {next}
      </Button>
      <Button look="quiet" onClick={discard}>
        Discard draft
      </Button>
    </form>
  );
}

/** A version that is being built, or whose build failed. */
function Unfinished({ held, version, wait }: { held: Held; version: Version; wait: string | undefined }) {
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
          <Button look="primary" disabled={wait !== undefined} title={wait} onClick={() => held.retry(version)}>
            Try again
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Take the game along. */
function More({ held, version }: { held: Held; version: Version }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const { code } = useCode(version.state === "ready" ? version.code : "");
  const { game } = held;
  const close = () => setOpen(false);
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => root.current?.contains(event.target as Node) || close();
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open]);
  const name = `${fileName(game.title)}-v${version.number}${isChanged(version) ? "-draft" : ""}`;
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
      <button ref={opener} type="button" className="wsp-btn" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        Export
      </button>
      {open ? (
        <div className="gd-menu">
          <p>Version {version.number}{isChanged(version) ? ", draft" : ""}</p>
          <Button disabled={code === undefined} onClick={take(() => download(`${name}.html`, "text/html", standalone(game.title, code!, version.controls, settingsOf(version, own(version)))))}>
            Game, as one web page
          </Button>
          <Button disabled={version.state !== "ready"} onClick={take(() => download(`${name}.md`, "text/markdown", documentOf(game, version)))}>
            Design document, as Markdown
          </Button>
          <Button disabled={version.state !== "ready"} onClick={take(() => download(`${name}.json`, "application/json", numbersOf(version)))}>
            Numbers, as JSON
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Where a version came from, and its name. Both names are the user's to change. */
function About({ held, version, onDrop, onRead }: { held: Held; version: Version; onDrop: () => void; /** Read the older conversation it was built in. */ onRead: () => void }) {
  const [doing, setDoing] = useState<"rename" | "delete">();
  const { game } = held;
  const [names, setNames] = useState({ game: game.title, version: version.title });
  const from = game.versions.find((one) => one.id === version.from);
  if (doing === "rename")
    return (
      <form
        className="gd-line gd-about"
        aria-label="Names"
        onSubmit={(event) => {
          event.preventDefault();
          void held.edit([{ do: "rename", title: names.game, version: version.id, name: names.version }]).then((stored) => stored && setDoing(undefined));
        }}
      >
        <label>
          Version {version.number} <input className="gd-field-text" required autoFocus onFocus={(event) => event.target.select()} maxLength={LONGEST.title} value={names.version} onChange={(event) => setNames({ ...names, version: event.target.value })} />
        </label>
        <label>
          Game <input className="gd-field-text" required maxLength={LONGEST.title} value={names.game} onChange={(event) => setNames({ ...names, game: event.target.value })} />
        </label>
        <Button type="submit">Save names</Button>
        <Button look="quiet" onClick={() => setDoing(undefined)}>
          Cancel
        </Button>
      </form>
    );
  return (
    <div className="gd-line gd-about">
      <p>
        {from === undefined ? `Version ${version.number}` : `Version ${version.number}, from version ${from.number}`}
        {version.ask === "" ? "" : `: “${version.ask}”`}
      </p>
      {version.state === "ready" ? (
        <button
          type="button"
          className="gd-link"
          onClick={() => {
            setNames({ game: game.title, version: version.title });
            setDoing("rename");
          }}
        >
          Rename
        </button>
      ) : null}
      {pastOf(game, version) === undefined ? null : (
        <button type="button" className="gd-link" onClick={onRead}>
          Read its conversation
        </button>
      )}
      {game.versions.length < 2 || version.state === "building" ? null : doing === "delete" ? (
        <>
          <Button look="danger" autoFocus onClick={onDrop}>
            {goesWith(game, version)}
          </Button>
          <Button look="quiet" onClick={() => setDoing(undefined)}>
            Keep it
          </Button>
        </>
      ) : (
        <button type="button" className="gd-link" onClick={() => setDoing("delete")}>
          Delete
        </button>
      )}
    </div>
  );
}
