/** One artifact: drawn as what it is, with its versions and everything that can be done with it. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Announce, Button, FullWindow, Loading, Problem, errorText, newId, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { PluginIcon } from "./icon";
import { useAct, useContent, useMadeWith, useMaker, useNames, useOne, useWords } from "./api";
import { MakerForm, Progress } from "./maker";
import { Beside } from "./beside";
import { exactly, Menu, settleOn, Sign, useEscape, when, type Choice } from "./bits";
import { CommentsPanel, useComments } from "./comments-view";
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
import { LearnFrom, VOICE } from "./voice-view";
import { Full, History, Join, Rename } from "./viewer-parts";

export interface ViewerProps extends Partial<WorkstationLinks> {
  readonly id: string;
  /** The version to open at. Without one, the newest. */
  readonly version?: number;
  /** Back to the list, when there is one behind this. */
  readonly onBack?: () => void;
  /** Show another artifact in this one's place. */
  readonly onOpen?: (id: string) => void;
  /** Drawn over the whole window from the start, and gone when that closes. */
  readonly onClose?: () => void;
}

export function Viewer({ id, ...props }: ViewerProps) {
  const { artifact, failed, refresh } = useOne(id);
  const around = (children: ReactNode) => (props.onClose === undefined ? children : <FullWindow icon={<PluginIcon size={24} />} accent="teal" className="af-root" closeLabel="Exit full window" title="Artifact" onClose={props.onClose}>{children}</FullWindow>);
  const back = props.onBack === undefined ? null : (
    <Button look="quiet" className="af-back" onClick={props.onBack}>
      ‹ All artifacts
    </Button>
  );
  if (artifact === undefined)
    return around(
      <>
        {back}
        {failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This didn’t load.</Problem>}
      </>,
    );
  if (artifact === null)
    return around(
      <>
        {back}
        <p className="af-quiet">This artifact was deleted.</p>
      </>,
    );
  return <Opened {...props} artifact={artifact} refresh={refresh} back={back} stale={failed !== undefined} />;
}

type Panel = "template" | "rename" | "join" | "delete";

function Opened({ version: wanted, artifact, refresh, back, stale, onBack, onOpen, onClose, openTeammate, openTask }: Omit<ViewerProps, "id"> & { artifact: Artifact; refresh: () => void; back: ReactNode; stale: boolean }) {
  const kinds = useKinds();
  const names = useNames();
  const act = useAct();
  const { order, standing, send, stop } = useMaker(artifact.id);
  const newest = latest(artifact);
  const kind = kinds.find((one) => one.id === artifact.kind);

  // No number: the newest, whichever that is by then.
  const [picked, setPicked] = useState<number | undefined>(wanted === newest.n ? undefined : wanted);
  const [pair, setPair] = useState<Pair>();
  const [panel, setPanel] = useState<Panel>();
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  const [draft, setDraft] = useWords(artifact.id);
  /** Goes up each time something writes in the request, to bring the keyboard there. */
  const [start, setStart] = useState(0);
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
    setDraft(text);
    setStart((n) => n + 1);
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

  /** From the press on Send until Maker's task is there. */
  const [sending, setSending] = useState(false);
  const comments = useComments(artifact, version, sending, run);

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

  // What Maker saved since it was asked. The user, or another teammate, may have saved something too.
  const made = order?.from === undefined || standing?.state !== "done" ? undefined : artifact.versions.filter((one) => one.n > (order.newest ?? newest.n) && one.session === standing.ran).at(-1);
  const others = made !== undefined && artifact.versions.some((one) => one.n > order!.newest! && one.n < made.n && one.session !== made.session);
  const came = made === undefined ? undefined : { from: others ? artifact.versions[artifact.versions.indexOf(made) - 1]!.n : order!.from!, to: made.n };
  /** Maker answered without saving anything, so with a question or a reason. */
  const answered = standing?.state === "done" && made === undefined;

  /** Every comment that waits, and what stands in the box as one more on the whole document. */
  const sendComments = async (text: string) => {
    setSending(true);
    try {
      const extra = text === "" ? [] : [{ id: newId("comment"), text }];
      for (const one of extra) await act("comment", { artifact: artifact.id, comment: { ...one, on: newest.key, quote: "" } });
      // It is a comment by now, so it must not be sent twice.
      setDraft("");
      const all = [...comments.waiting, ...extra];
      const { message } = await act("sendComments", { artifact: artifact.id, ids: all.map((one) => one.id) });
      await send(all.length === 1 ? all[0]!.text : `${all.length} comments: ${all[0]!.text}`, message!, { ran: answered ? standing.ran : newest.session, from: newest.n, newest: newest.n });
      setPicked(undefined);
      setPair(undefined);
    } finally {
      setSending(false);
      comments.refresh();
    }
  };
  const change = (text: string) =>
    send(text, `Change artifact ${artifact.id}, starting from ${version === newest ? `its newest version, ${version.n}` : `version ${version.n}, not the newest`}:\n\n${text}`, { ran: answered ? standing.ran : version.session, from: version.n, newest: newest.n }).then(() => {
      setPicked(undefined);
      setPair(undefined);
    });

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

  const talking = comments.isNewest && comments.waiting.length > 0;
  const asking = artifact.sample ? (
    <div className="af-maker">
      <p className="af-quiet">Here you would ask Maker for a change. A sample stays as it is, so keep a copy to try one.</p>
      {onOpen === undefined ? null : (
        <Button className="af-copy" disabled={content === undefined} onClick={keepCopy}>
          Keep a copy
        </Button>
      )}
    </div>
  ) : (
    <MakerForm label={talking ? "Anything else about the document" : answered ? "Reply to Maker" : "Ask for a change"} hint={talking ? "Leave it empty to send only your comments" : answered ? "Your answer, or another change" : (HINTS[artifact.kind] ?? "Say what should be different")} button={talking ? (comments.waiting.length === 1 ? "Send your comment to Maker" : `Send ${comments.waiting.length} comments to Maker`) : "Send to Maker"} text={draft} onText={setDraft} onSend={talking ? sendComments : change} ready={talking} busy={order !== undefined && standing?.state !== "done" && standing?.state !== "failed"} start={start} />
  );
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
          <h2 ref={heading} tabIndex={-1} title={artifact.title}>
            {artifact.title}
          </h2>
          <p className="af-quiet">
            {kind?.title ?? "Unknown kind"} by {openTeammate !== undefined && version.by !== "" ? <button type="button" className="af-link" onClick={() => openTeammate(version.by)}>{names(version.by)}</button> : names(version.by)},{" "}
            <time dateTime={new Date(version.at).toISOString()} title={exactly(version.at)}>
              {when(version.at)}
            </time>
            {madeWith === undefined || madeWith === "" ? "" : `, with ${shortModel(madeWith)}`}
          </p>
        </div>
      </header>
      {stale ? <Problem onRetry={refresh}>This may be out of date.</Problem> : null}

      <div className="af-bar">
        {artifact.versions.length === 1 ? (
          <span className="af-quiet">Version {version.n}</span>
        ) : (
          <select className="af-select" aria-label="Version" data-pick value={version.n} disabled={editing !== undefined || pair !== undefined} onChange={(event) => setPicked(Number(event.target.value) === newest.n ? undefined : Number(event.target.value))}>
            {[...artifact.versions].reverse().map((one) => (
              <option key={one.n} value={one.n}>
                Version {one.n}
                {one === newest ? ", newest" : ""}
              </option>
            ))}
          </select>
        )}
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
        {artifact.sample ? null : (
          <Button look="quiet" className="af-jump" onClick={() => setStart((n) => n + 1)}>
            Ask for a change
          </Button>
        )}
        {artifact.sample ? null : <Menu label="More" choices={[...(content === undefined || editing !== undefined ? [] : [{ label: "Save as template", hint: "To make another that looks and works like it.", run: () => openPanel("template") }]), { label: "Rename", run: () => openPanel("rename") }, { label: "Make this a version of…", run: () => openPanel("join") }, { label: "Delete", danger: true, run: () => openPanel("delete") }]} />}
      </div>

      {said === undefined ? null : said.bad ? <Problem>{said.text}</Problem> : <p className="af-quiet" role="status">{said.text}</p>}
      {order === undefined || standing === undefined || artifact.sample || (came !== undefined && Date.now() - order.at > OLD) ? null : (
        <Progress order={order} standing={standing} saved={came !== undefined} onStop={stop} onAgain={comments.waiting.some((one) => one.state === "sent") ? () => setStart((n) => n + 1) : ask} onOpen={openTask && (() => openTask(order))}>
          {came === undefined ? null : (
            <Button look="primary" onClick={() => compareWith(came)}>
              See what changed
            </Button>
          )}
        </Progress>
      )}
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
      {panel === "rename" ? <Rename title={artifact.title} onClose={closePanel} onSave={(title) => run(() => act("rename", { id: artifact.id, title }))} /> : null}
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
                    comments.start(text, place);
                  }}
                />
              ) : null}
              <Drawn key={version.key} kinds={kinds} kind={artifact.kind} id={version.key} content={content} title={artifact.title} version={version.n} fill onEscape={escape} onLink={(address) => setLink({ key: version.key, address })} onAsk={artifact.sample ? undefined : (part) => ask(`${part}: `)} onProblem={(text) => setTrouble((now) => (now?.key === version.key ? now : { key: version.key, text }))} />
            </>
          )}
        </div>
      </Full>
      <Announce>{came !== undefined ? `Version ${came.to} is here.` : ""}</Announce>
    </>
  );
  const inside = (
    <div className="af-wide">
      <div className="af-work">{work}</div>
      <aside className="af-beside" aria-label="Changes and versions">
        {content === undefined ? null : <CommentsPanel key={version.key} comments={comments} content={content} drawn={body} />}
        {learn === undefined ? null : <LearnFrom key={learn} artifact={artifact.id} version={learn} onOpen={onOpen && (() => onOpen(VOICE))} onClose={() => setLearn(undefined)} />}
        {asking}
        {artifact.sample || content === undefined ? null : <Beside artifact={artifact} version={version.n} content={content} drawn={body} ask={ask} />}
        {artifact.versions.length === 1 ? null : (
          <History
            artifact={artifact}
            at={pair === undefined ? version.n : undefined}
            names={names}
            disabled={editing !== undefined}
            onPick={(one) => {
              setPair(undefined);
              setPicked(one === newest ? undefined : one.n);
            }}
          />
        )}
      </aside>
    </div>
  );
  return onClose === undefined ? (
    inside
  ) : (
    <FullWindow icon={<PluginIcon size={24} />} accent="teal" className="af-root" closeLabel="Exit full window" title={artifact.title} onClose={onClose}>
      {inside}
    </FullWindow>
  );
}

/** After this long, in milliseconds, a change Maker saved is no news. The list of versions still tells what it was. */
const OLD = 24 * 60 * 60 * 1_000;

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
