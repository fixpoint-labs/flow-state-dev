/** One artifact: drawn as what it is, with everything that can be done with it, and its conversation with Maker beside it. */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Announce, Button, FullWindow, Loading, Problem, errorText, newId, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { PluginIcon } from "./icon";
import { useAct, useContent, useMadeWith, useNames, useOne, useSay, useStart, useWords } from "./api";
import { Chat, type Asked } from "./chat";
import { Beside, useBeside } from "./beside";
import { MakerForm } from "./maker";
import { CommentsPanel, useComments } from "./comments-view";
import { exactly, Menu, settleOn, Sign, useEscape, when, type Choice } from "./bits";
import { CompareView, type Pair } from "./compare-view";
import { boardPage } from "./design";
import { svgFile } from "./drawing-view";
import { dropDraft, Edit, readDraft, type Draft } from "./edit";
import { copyFormatted, copyText, download, downloadPng, htmlOf, printDesign, printDocument, printDrawing } from "./export";
import { standalone, webPage, wordFile } from "./files";
import { Drawn, useKinds } from "./kinds";
import { Passage } from "./passage";
import { fileName, latest, partCalled, type Artifact, type Version } from "./rules";
import { SaveTemplate } from "./template-view";
import { shortModel } from "./templates";
import { LearnFrom, USER_VOICE } from "./user-voice-view";
import { Full, History, Join, Rename } from "./viewer-parts";

export interface ViewerProps extends Partial<WorkstationLinks> {
  /** The artifact, or none while it is still being made in conversation `session`. */
  readonly id?: string;
  readonly session?: string;
  /** Something was saved in the conversation that has no artifact yet. */
  readonly onMade?: () => void;
  /** The version to open at. Without one, the newest. */
  readonly version?: number;
  /** Back to the list, when there is one behind this. */
  readonly onBack?: () => void;
  /** Show another artifact in this one's place. */
  readonly onOpen?: (id: string) => void;
  /** Drawn over the whole window from the start, and gone when that closes. */
  readonly onClose?: () => void;
}

const SIDE = "artifacts.side";
/** What is on screen and what stands beside it, which the artifact and its conversation both change. */
interface Bench {
  readonly picked: number | undefined;
  readonly pick: (n: number | undefined) => void;
  readonly pair: Pair | undefined;
  readonly compare: (pair: Pair | undefined) => void;
  /** Puts words in the box for Maker and the keyboard behind them. */
  readonly ask: (text: string) => void;
  /** Where the panels beside the artifact are drawn, by their tab. */
  readonly places: Places;
  /** Opens a tab beside the artifact. */
  readonly turn: (tab: string) => void;
  /** Shows the conversation, or puts it away. */
  readonly toggle: ReactNode;
}

const CHAT = "chat";
const COMMENTS = "comments";
const VERSIONS = "versions";

export function Viewer({ id, session, version: wanted, ...props }: ViewerProps) {
  const { artifact, failed, refresh } = useOne(id);
  const [picked, pick] = useState(wanted);
  const [pair, compare] = useState<Pair>();
  const [asked, setAsked] = useState<Asked>({ text: "", n: 0 });
  const [tab, setTab] = useState(CHAT);
  const [side, setSide] = useState(() => localStorage.getItem(SIDE) !== "closed");
  /** Where only one of the two fits, whether that is the conversation. */
  const [over, setOver] = useState(id === undefined);
  const [places, setPlaces] = useState<Places>({});
  const added = useBeside(artifact?.kind);
  // An artifact that just came is what the user waited for.
  const waited = useRef(id === undefined);
  useEffect(() => {
    if (artifact == null || !waited.current) return;
    waited.current = false;
    setOver(false);
  }, [artifact]);

  const show = (open: boolean) => {
    setSide(open);
    if (open) localStorage.removeItem(SIDE);
    else localStorage.setItem(SIDE, "closed");
  };
  const turn = (to: string) => {
    show(true);
    setOver(true);
    setTab(to);
  };
  const ask = (text: string) => {
    turn(CHAT);
    setAsked(({ n }) => ({ text, n: n + 1 }));
  };
  const around = (children: ReactNode) =>
    props.onClose === undefined ? (
      children
    ) : (
      <FullWindow icon={<PluginIcon size={24} />} accent="teal" className="af-root" closeLabel="Exit full window" title={artifact?.title ?? "Artifact"} onClose={props.onClose}>
        {children}
      </FullWindow>
    );
  const back = props.onBack === undefined ? null : (
    <Button look="quiet" className="af-back" onClick={props.onBack}>
      ‹ All artifacts
    </Button>
  );
  const alone = (what: ReactNode) =>
    around(
      <div className="af-alone">
        {back}
        {what}
      </div>,
    );
  if (artifact === null) return alone(<p className="af-quiet">This artifact was deleted.</p>);
  if (artifact === undefined && session === undefined) return alone(failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This didn’t load.</Problem>);

  const newest = artifact === undefined ? undefined : latest(artifact);
  const older = picked === undefined || picked === newest?.n || !artifact?.versions.some((one) => one.n === picked) ? undefined : picked;
  const tabs = [
    { key: CHAT, title: "Maker" },
    ...(artifact === undefined || artifact.sample || artifact.kind !== "document" ? [] : [{ key: COMMENTS, title: "Comments" }]),
    ...(artifact === undefined || artifact.versions.length === 1 ? [] : [{ key: VERSIONS, title: "Versions" }]),
    ...(artifact === undefined || artifact.sample ? [] : added.map((fill) => ({ key: fill.key, title: fill.title ?? fill.key }))),
  ];
  const open = tabs.some((one) => one.key === tab) ? tab : CHAT;
  const toggle = (
    <>
      <Button className="af-if-wide" aria-pressed={side} aria-label={side ? "Hide the conversation" : "Show the conversation"} title={side ? "Hide the conversation" : "Show the conversation"} onClick={() => show(!side)}>
        <SideIcon />
      </Button>
      <Button className="af-if-narrow" onClick={() => setOver(true)}>
        Maker
      </Button>
    </>
  );
  const bench: Bench = { picked, pick, pair, compare, ask, turn, places, toggle };
  return around(
    <div className="af-wide" data-side={side ? "open" : "closed"} data-over={over || undefined}>
      <div className="af-work">
        {artifact === undefined ? (
          <>
            {back}
            <Making toggle={toggle} />
          </>
        ) : (
          <Opened {...props} bench={bench} artifact={artifact} refresh={refresh} back={back} stale={failed !== undefined} />
        )}
      </div>
      <aside className="af-beside" aria-label="Maker and versions">
        <header>
          <Button look="quiet" className="af-if-narrow" onClick={() => setOver(false)}>
            ‹ Artifact
          </Button>
          <div role="tablist" aria-label="Beside the artifact" onKeyDown={walk}>
            {tabs.map((one) => (
              <button key={one.key} type="button" role="tab" aria-selected={one.key === open} tabIndex={one.key === open ? 0 : -1} onClick={() => setTab(one.key)}>
                {one.title}
              </button>
            ))}
          </div>
        </header>
        {/* Each stays where it is while another is on top: words half written, and marks a panel made in the document. */}
        {tabs.map(({ key, title }) => (
          <div key={key} role="tabpanel" aria-label={title} hidden={key !== open} className={key === CHAT ? "af-chat" : "af-panels"}>
            {key !== CHAT || artifact?.sample ? (
              <Place name={key} onPlace={setPlaces} />
            ) : (
              <Chat
                session={session ?? artifact?.chat}
                artifact={artifact}
                older={older}
                hint={artifact === undefined ? "Tell Maker more" : (HINTS[artifact.kind] ?? "Say what should be different")}
                asked={asked}
                onVersion={(n) => {
                  compare(undefined);
                  pick(n === newest?.n ? undefined : n);
                  setOver(false);
                }}
                onChanges={(n) => {
                  const at = artifact!.versions.findIndex((one) => one.n === n);
                  compare({ from: artifact!.versions[at - 1]!.n, to: n });
                  setOver(false);
                }}
                openTask={props.openTask}
                onSaved={id === undefined ? (props.onMade ?? refresh) : refresh}
                onSent={() => {
                  pick(undefined);
                  compare(undefined);
                }}
              />
            )}
          </div>
        ))}
      </aside>
    </div>,
  );
}

type Places = Readonly<Record<string, HTMLElement | null>>;
/** Where a panel goes that is drawn from elsewhere. */
function Place({ name, onPlace }: { name: string; onPlace: (change: (now: Places) => Places) => void }) {
  const at = useCallback((node: HTMLElement | null) => onPlace((now) => ({ ...now, [name]: node })), [name, onPlace]);
  return <div ref={at} />;
}

const SideIcon = () => (
  <svg viewBox="0 0 16 16" width="16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
    <rect x="1.7" y="2.7" width="12.6" height="10.6" rx="2" />
    <path d="M10 2.7v10.6" />
  </svg>
);

/** Arrow keys go along the tabs. */
function walk(event: KeyboardEvent<HTMLElement>) {
  const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  if (by === undefined) return;
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")];
  const next = all[all.indexOf(document.activeElement as HTMLElement) + by];
  if (next === undefined) return;
  event.preventDefault();
  next.click();
  next.focus();
}

/** In the place of something Maker hasn't saved yet. */
const Making = ({ toggle }: { toggle: ReactNode }) => (
  <>
    <div className="af-bar af-end">{toggle}</div>
    <div className="af-making">
      <p>What Maker makes shows up here.</p>
    </div>
  </>
);

type Panel = "template" | "rename" | "join" | "delete";

function Opened({ bench, artifact, refresh, back, stale, onBack, onOpen, onClose, openTeammate }: Omit<ViewerProps, "id" | "session" | "version"> & { bench: Bench; artifact: Artifact; refresh: () => void; back: ReactNode; stale: boolean }) {
  const kinds = useKinds();
  const names = useNames();
  const act = useAct();
  const client = useClient();
  const { picked, pick: setPicked, pair, compare: setPair } = bench;
  const newest = latest(artifact);
  /** The newest version when this was opened. One after it is news. */
  const [first] = useState(newest.n);
  const kind = kinds.find((one) => one.id === artifact.kind);

  const [panel, setPanel] = useState<Panel>();
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  /** The artifact alone, over the whole window. */
  const [full, setFull] = useState(false);
  const [editing, setEditing] = useState<Draft & { content: string }>();
  const [kept, setKept] = useState(() => readDraft(artifact.id));
  /** The version the user just saved over a teammate's, which may show how they write. */
  const [learn, setLearn] = useState<number>();
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<Element>(null);
  const [trouble, setTrouble] = useState<{ key: string; text: string }>();
  /** Where the link leads that was pressed last in the app. */
  const [link, setLink] = useState<{ key: string; address: string }>();
  const body = useRef<HTMLDivElement>(null);

  const version = artifact.versions.find((one) => one.n === (editing?.from ?? picked)) ?? newest;
  const gone = editing === undefined && picked !== undefined && version.n !== picked;
  const { text: content, failed, retry } = useContent(version.key);
  const madeWith = useMadeWith(artifact.id, version);
  const problem = trouble?.key === version.key ? trouble.text : undefined;

  // What had the keyboard goes away when something opens, closes or is replaced. It must not land nowhere.
  const toHeading = () =>
    setTimeout(() => {
      heading.current?.focus({ preventScroll: true });
      // A full window names itself in its bar and hides the heading.
      if (document.activeElement === document.body) heading.current?.closest<HTMLElement>("[role=dialog]")?.focus();
    });
  const remember = () => {
    opener.current = document.activeElement;
  };
  const giveBack = () =>
    setTimeout(() => {
      if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus();
      if (document.activeElement === document.body) toHeading();
    });
  useEffect(() => {
    const timer = settleOn(() => heading.current);
    return () => clearTimeout(timer);
  }, []);
  const openPanel = (next: Panel) => {
    remember();
    setPanel(next);
  };
  const closePanel = () => {
    setPanel(undefined);
    giveBack();
  };
  useEscape(panel !== undefined, closePanel);
  const compareWith = (next: Pair) => {
    remember();
    setPair(next);
  };
  const stopComparing = () => {
    setPair(undefined);
    giveBack();
  };
  const stopEditing = () => {
    setEditing(undefined);
    setKept(readDraft(artifact.id));
  };
  const ask = (text: string) => {
    setFull(false);
    bench.ask(text);
  };

  const run = async (work: () => Promise<unknown>, done?: string) => {
    setSaid(undefined);
    try {
      await work();
      refresh();
      if (done !== undefined) setSaid({ text: done });
      return true;
    } catch (error) {
      setSaid({ text: errorText(error), bad: true });
      return false;
    }
  };
  // "Copied" and the like need no pressing away.
  useEffect(() => {
    if (said === undefined || said.bad) return;
    const timer = setTimeout(() => setSaid(undefined), 4_000);
    return () => clearTimeout(timer);
  }, [said]);

  /** From the press on Send until Maker has them. */
  const [sending, setSending] = useState(false);
  const comments = useComments(artifact, version, sending, run);
  const [words, setWords] = useWords(`comments.${artifact.id}`);
  const start = useStart();
  const say = useSay();
  /** Every comment that waits, and what stands in the box as one more on the whole document. */
  const sendComments = async (text: string) => {
    setSending(true);
    try {
      const extra = text === "" ? [] : [{ id: newId("comment"), text }];
      for (const one of extra) await act("comment", { artifact: artifact.id, comment: { ...one, on: newest.key, quote: "" } });
      // It is a comment by now, so it must not be sent twice.
      setWords("");
      const { message } = await act("sendComments", { artifact: artifact.id, ids: [...comments.waiting, ...extra].map((one) => one.id) });
      if (artifact.chat === undefined) await start(message!, artifact);
      else await say(artifact.chat, message!);
      refresh();
    } finally {
      setSending(false);
      comments.refresh();
    }
  };

  const drawn = () => body.current?.querySelector("[data-document]") ?? undefined;
  const name = (extension: string) => fileName(artifact.title, version.n, extension);
  const ways = (text: string): Choice[] => {
    const save = (extension: string, content: () => BlobPart, mime: string) => () => {
      download(name(extension), content(), mime);
      setSaid({ text: `Downloaded ${name(extension)}.` });
    };
    const source = (label: string, hint: string): Choice => ({ label, hint, run: save(kind?.extension ?? "txt", () => text, kind?.mime ?? "text/plain") });
    const copy: Choice = { label: "Copy source", run: () => void run(() => copyText(text), "Copied.") };
    const pdf = (work: () => Promise<void>, hint = ""): Choice => ({ label: "PDF", hint: `${hint}Choose “Save as PDF” in the print window.`, run: () => void run(work) });
    switch (artifact.kind) {
      case "document":
        return [
          pdf(() => printDocument(drawn()!, artifact.title)),
          { label: "Word", hint: "A .docx to go on writing in.", run: save("docx", () => wordFile(text), "application/vnd.openxmlformats-officedocument.wordprocessingml.document") },
          { label: "Web page", hint: "One .html file for any browser.", run: save("html", () => webPage(htmlOf(drawn()!), artifact.title), "text/html") },
          source("Markdown", "The .md it is written in."),
          { label: "Copy with formatting", run: () => void run(() => copyFormatted(drawn()!, text), "Copied. Paste it into a document or a mail.") },
          { label: "Copy as Markdown", run: copy.run },
        ];
      case "app":
        return [{ label: "Runnable app", hint: "One .html file. Open it in any browser.", run: save("html", () => standalone(text, artifact.title), "text/html") }, copy];
      case "design":
        return [
          pdf(() => printDesign(text, artifact.title), "A page for each screen. "),
          { label: "Web page", hint: "All screens in one .html file.", run: save("html", () => boardPage(text, artifact.title), "text/html") },
          { label: "Source", hint: "The .html it is written in, to build from.", run: () => download(name("source.html"), text, "text/html") },
          copy,
        ];
      case "drawing":
        return [
          pdf(() => printDrawing(text, artifact.title)),
          { label: "PNG", hint: "A picture for slides and documents.", run: () => void run(() => downloadPng(name("png"), text), `Downloaded ${name("png")}.`) },
          { label: "SVG", hint: "To edit in a drawing tool.", run: save("svg", () => svgFile(text), "image/svg+xml") },
          copy,
        ];
      default:
        return [source(`.${kind?.extension ?? "txt"} file`, "As it is written."), copy];
    }
  };

  const edit = (from: Draft) => {
    setPair(undefined);
    setPanel(undefined);
    setEditing({ ...from, content: content! });
  };

  const keepCopy = () =>
    void run(async () => {
      const { id } = await act("save", { title: artifact.title, kind: artifact.kind, content, note: "", by: "" });
      onOpen?.(id!);
    });

  const at = artifact.versions.indexOf(version);
  const step = (by: number) => setPicked(at + by === artifact.versions.length - 1 ? undefined : artifact.versions[at + by]!.n);
  const still = editing !== undefined || pair !== undefined;
  const notice = pair !== undefined || editing !== undefined ? null : link?.key === version.key ? (
    <div className="wsp-note" role="status">
      <span>{link.address === "" ? "That link doesn’t lead to a web page." : <>This link leads to <span className="af-address">{link.address}</span></>}</span>
      {link.address === "" ? null : (
        <a className="wsp-btn" href={link.address} target="_blank" rel="noopener noreferrer" onClick={() => setLink(undefined)}>
          Open it
        </a>
      )}
      <Button look="quiet" onClick={() => setLink(undefined)}>
        Close
      </Button>
    </div>
  ) : problem === undefined ? null : (
    <div className="wsp-note" data-tone="problem" role="status">
      <span>{problem}</span>
      {artifact.sample ? null : <Button onClick={() => ask(`Fix this problem. ${problem}`)}>Ask for a fix</Button>}
    </div>
  );
  const escape = full ? () => setFull(false) : onClose;
  const work = (
    <>
      {back}
      <header className="af-head">
        <Sign kind={artifact.kind} />
        <div>
          {panel === "rename" ? (
            <Rename
              title={artifact.title}
              onClose={closePanel}
              onSave={(title) =>
                run(async () => {
                  await act("rename", { id: artifact.id, title });
                  // Its conversation goes by the same name in Sessions.
                  if (artifact.chat !== undefined) await client.sessions.updateMetadata(artifact.chat, { title }).catch(() => undefined);
                })
              }
            />
          ) : (
            <h2 ref={heading} tabIndex={-1} title={artifact.title}>
              {artifact.sample ? (
                artifact.title
              ) : (
                <button type="button" title="Rename" onClick={() => openPanel("rename")}>
                  {artifact.title}
                </button>
              )}
            </h2>
          )}
          <p className="af-quiet">
            {kind?.title ?? "Unknown kind"} by {openTeammate !== undefined && version.by !== "" ? <button type="button" className="af-link" onClick={() => openTeammate(version.by)}>{names(version.by)}</button> : names(version.by)},{" "}
            <time dateTime={new Date(version.at).toISOString()} title={exactly(version.at)}>
              {when(version.at)}
            </time>
            {madeWith === undefined || madeWith === "" ? "" : `, with ${shortModel(madeWith)}`}
          </p>
        </div>
        <div className="af-line af-end">
          {artifact.versions.length === 1 ? (
            <span className="af-quiet">Version {version.n}</span>
          ) : (
            <span className="af-pick" role="group" aria-label="Versions">
              <button type="button" aria-label="Older version" disabled={still || at === 0} onClick={() => step(-1)}>
                <Turn to="M10 3.5L5.5 8l4.5 4.5" />
              </button>
              <select aria-label="Version" value={version.n} disabled={still} onChange={(event) => setPicked(Number(event.target.value) === newest.n ? undefined : Number(event.target.value))}>
                {[...artifact.versions].reverse().map((one) => (
                  <option key={one.n} value={one.n}>
                    Version {one.n}
                    {one === newest ? ", newest" : ""}
                  </option>
                ))}
              </select>
              <button type="button" aria-label="Newer version" disabled={still || version === newest} onClick={() => step(1)}>
                <Turn to="M6 3.5l4.5 4.5L6 12.5" />
              </button>
            </span>
          )}
          {artifact.sample ? null : <Menu label="More" choices={[...(content === undefined || editing !== undefined ? [] : [{ label: "Save as template", hint: "To make another that looks and works like it.", run: () => openPanel("template") }]), { label: "Rename", run: () => openPanel("rename") }, { label: "Make this a version of…", run: () => openPanel("join") }, { label: "Delete", danger: true, run: () => openPanel("delete") }]} />}
          {bench.toggle}
        </div>
      </header>
      {stale ? <Problem onRetry={refresh}>This may be out of date.</Problem> : null}

      <div className="af-bar">
        {artifact.versions.length === 1 ? null : (
          <Button aria-pressed={pair !== undefined} disabled={editing !== undefined} onClick={() => (pair === undefined ? compareWith(besides(artifact, version)) : stopComparing())}>
            Compare
          </Button>
        )}
        <Button disabled={content === undefined || editing !== undefined || pair !== undefined || artifact.sample} title={artifact.sample ? "The sample can’t be changed." : undefined} onClick={() => edit(kept ?? { from: version.n, text: content!, note: "" })}>
          Edit
        </Button>
        <Menu label="Export" disabled={content === undefined || editing !== undefined || pair !== undefined} choices={content === undefined ? [] : ways(content)} />
        <Button disabled={content === undefined || editing !== undefined} onClick={() => setFull(true)}>
          Full window
        </Button>
      </div>

      {said === undefined ? null : said.bad ? <Problem>{said.text}</Problem> : <p className="af-quiet" role="status">{said.text}</p>}
      {kept === undefined || editing !== undefined || pair !== undefined || artifact.sample ? null : (
        <div className="wsp-note">
          <span>You have unsaved changes to version {kept.from}.</span>
          <Button disabled={content === undefined} onClick={() => edit(kept)}>
            Continue editing
          </Button>
          <Button
            look="quiet"
            onClick={() => {
              dropDraft(kept);
              // Another window may have left some too.
              setKept(readDraft(artifact.id));
              toHeading();
            }}
          >
            Discard them
          </Button>
        </div>
      )}
      {gone ? (
        <div className="wsp-note">
          <span>
            Version {picked} isn’t kept any more. This is version {newest.n}, the newest.
          </span>
        </div>
      ) : null}
      {panel === "template" ? (
        <SaveTemplate
          key={version.key}
          artifact={artifact}
          version={version}
          madeWith={madeWith}
          onClose={closePanel}
          onSaved={(id) => {
            closePanel();
            if (onOpen === undefined) setSaid({ text: "Saved. Your templates are in Artifacts." });
            else onOpen(id);
          }}
        />
      ) : null}
      {panel === "join" ? (
        <Join
          artifact={artifact}
          onClose={closePanel}
          onJoin={(into) =>
            run(async () => {
              await act("moveInto", { id: artifact.id, into });
              (onOpen ?? onClose)?.(into);
            })
          }
        />
      ) : null}
      {panel === "delete" ? (
        <div className="wsp-note" role="group" aria-label="Delete">
          <span>Delete “{artifact.title}”{artifact.versions.length === 1 ? "" : ` and its ${artifact.versions.length} versions`}? This can’t be undone.</span>
          <Button
            look="danger"
            onClick={() =>
              void run(async () => {
                await act("remove", { id: artifact.id });
                (onBack ?? onClose)?.();
              })
            }
          >
            Delete
          </Button>
          <Button autoFocus onClick={closePanel}>
            Keep it
          </Button>
        </div>
      ) : null}

      {version === newest || pair !== undefined || editing !== undefined ? null : (
        <div className="wsp-note">
          <span>
            This is an older version. The newest is version {newest.n}.
          </span>
          {artifact.sample ? null : (
            <Button
              onClick={() =>
                void run(() => act("restore", { id: artifact.id, version: version.n }), "Saved as the newest version.").then((done) => {
                  if (!done) return;
                  setPicked(undefined);
                  toHeading();
                })
              }
            >
              Make it the newest
            </Button>
          )}
        </div>
      )}
      {version.note === "" || pair !== undefined || editing !== undefined ? null : (
        <p className="af-changed">
          <strong>In version {version.n}:</strong> {version.note}
        </p>
      )}

      {learn === undefined || version !== newest || editing !== undefined ? null : <LearnFrom key={learn} artifact={artifact.id} version={learn} onOpen={onOpen && (() => onOpen(USER_VOICE))} onClose={() => setLearn(undefined)} />}
      {full ? null : notice}

      <Full full={full} title={artifact.title} onExit={() => setFull(false)}>
        {full ? notice : null}
        <div ref={body} className="af-body">
          {editing !== undefined ? (
            <Edit
              id={artifact.id}
              draft={editing}
              content={editing.content}
              newest={newest.n}
              preview={(text) => <Drawn kinds={kinds} kind={artifact.kind} id={`preview-${artifact.id}`} content={text} title={`Preview of ${artifact.title}`} version={newest.n + 1} fill onEscape={escape} />}
              onClose={() => {
                stopEditing();
                toHeading();
              }}
              onSave={(text, note) =>
                run(async () => {
                  const saved = await act("save", { artifact: artifact.id, title: "", kind: artifact.kind, content: text, note, by: "" });
                  // Only what stands right on top of a teammate's version is an edit of their words.
                  if (artifact.kind === "document" && newest.by !== "" && editing.from === newest.n) setLearn(saved.version);
                }, "Saved as a new version.").then((done) => {
                  if (done) setPicked(undefined);
                  return done;
                })
              }
            />
          ) : pair !== undefined ? (
            <CompareView artifact={artifact} kinds={kinds} pair={pair} onPair={setPair} onDone={stopComparing} onEscape={escape} />
          ) : failed !== undefined ? (
            <Problem onRetry={retry}>{failed}</Problem>
          ) : content === undefined ? (
            <Loading />
          ) : (
            <>
              {comments.takes ? (
                <Passage
                  within={body}
                  label={comments.isNewest ? "Comment" : "Change this part"}
                  onPick={(text, place) => {
                    if (!comments.isNewest) return ask(`${partCalled(text, place)}: `);
                    setFull(false);
                    bench.turn(COMMENTS);
                    comments.start(text, place);
                  }}
                />
              ) : null}
              <Drawn key={version.key} kinds={kinds} kind={artifact.kind} id={version.key} content={content} title={artifact.title} version={version.n} fill onEscape={escape} onLink={(address) => setLink({ key: version.key, address })} onAsk={artifact.sample ? undefined : (part) => ask(`${part}: `)} onProblem={(text) => setTrouble((now) => (now?.key === version.key ? now : { key: version.key, text }))} />
            </>
          )}
        </div>
      </Full>
      <Announce>{newest.n > first && newest.by !== "" ? `Version ${newest.n} is here.` : ""}</Announce>
    </>
  );
  const { [CHAT]: chat, [COMMENTS]: commented, [VERSIONS]: versions, ...added } = bench.places;
  return (
    <>
      {work}
      {artifact.sample && chat
        ? createPortal(
            <div className="af-empty">
              <strong>Work on this with Maker</strong>
              <p>Here you would ask Maker for a change. A sample stays as it is, so keep a copy to try one.</p>
              {onOpen === undefined ? null : (
                <Button disabled={content === undefined} onClick={keepCopy}>
                  Keep a copy
                </Button>
              )}
            </div>,
            chat,
          )
        : null}
      {commented && comments.takes && content !== undefined
        ? createPortal(
            <CommentsPanel key={version.key} comments={comments} content={content} drawn={body} onPick={() => bench.turn(COMMENTS)}>
              {comments.working ? (
                <p className="af-quiet">
                  Maker is working.{" "}
                  <button type="button" className="af-link" onClick={() => bench.turn(CHAT)}>
                    See the conversation
                  </button>
                </p>
              ) : comments.isNewest && comments.waiting.length > 0 ? (
                <MakerForm label="Anything else about the document" hint="Leave it empty to send only your comments" button={comments.waiting.length === 1 ? "Send your comment to Maker" : `Send ${comments.waiting.length} comments to Maker`} text={words} onText={setWords} onSend={sendComments} ready named />
              ) : null}
            </CommentsPanel>,
            commented,
          )
        : null}
      {versions
        ? createPortal(
            <History
              artifact={artifact}
              at={pair === undefined ? version.n : undefined}
              names={names}
              disabled={editing !== undefined}
              onPick={(one) => {
                setPair(undefined);
                setPicked(one === newest ? undefined : one.n);
              }}
            />,
            versions,
          )
        : null}
      {artifact.sample || content === undefined ? null : <Beside places={added} artifact={artifact} version={version.n} content={content} drawn={body} ask={ask} onShow={bench.turn} />}
    </>
  );
}

const Turn = ({ to }: { to: string }) => (
  <svg viewBox="0 0 16 16" width="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={to} />
  </svg>
);

const HINTS: Record<string, string> = {
  document: "Cut it to one page and make the opening plainer",
  app: "Add a button that copies the result",
  design: "Add an empty state to the first screen, and make the buttons larger on the phone",
  drawing: "Move the payment step to the left and use fewer colours",
};

/** The version, and the one before it. */
function besides(artifact: Artifact, version: Version): Pair {
  const at = artifact.versions.indexOf(version);
  return at === 0 ? { from: version.n, to: artifact.versions[1]!.n } : { from: artifact.versions[at - 1]!.n, to: version.n };
}
