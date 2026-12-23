/** One artifact: drawn as what it is, with its versions and everything that can be done with it. */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { MAKER, useAct, useContent, useList, useMaker, useNames, useOne, useOther } from "./api";
import { MakerForm, Progress } from "./maker";
import { exactly, Menu, Sign, when, type Choice } from "./bits";
import { CompareView, type Pair } from "./compare-view";
import { copyFormatted, copyText, download, downloadPng, print } from "./export";
import { Drawn, useKinds } from "./kinds";
import { fileName, latest, LIMITS, type Artifact, type Version } from "./rules";
import type { MainScreenLinks } from "./shared/main-screen";
import { errorText, useRun, type Links } from "./shared/page";
import { Announce, Button, FullWindow, Loading, Problem } from "./shared/parts";

const REVIEW = "draft-review";

export interface ViewerProps extends Links, MainScreenLinks {
  readonly id: string;
  /** Drawn across the main area, not in a sheet. */
  readonly page?: boolean;
  /** Back to the list, when there is one behind this. */
  readonly onBack?: () => void;
  /** Show another artifact in this one's place. */
  readonly onOpen?: (id: string) => void;
  /** Drawn over the whole window from the start, and gone when that closes. */
  readonly onClose?: () => void;
}

export function Viewer({ id, ...props }: ViewerProps) {
  const { artifact, failed, refresh } = useOne(id);
  const around = (children: ReactNode) => (props.onClose === undefined ? children : <FullWindow title="Artifact" onClose={props.onClose}>{children}</FullWindow>);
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

type Panel = "rename" | "join" | "delete";

function Opened({ artifact, refresh, back, stale, onBack, onOpen, onClose, page = false, openTeammate, openPage, openSheet }: Omit<ViewerProps, "id"> & { artifact: Artifact; refresh: () => void; back: ReactNode; stale: boolean }) {
  const kinds = useKinds();
  const names = useNames();
  const act = useAct();
  const { order, send, forget } = useMaker(artifact.id);
  const newest = latest(artifact);
  const kind = kinds.find((one) => one.id === artifact.kind);

  // No number: the newest, whichever that is by then.
  const [picked, setPicked] = useState<number>();
  const [pair, setPair] = useState<Pair>();
  const [full, setFull] = useState(false);
  const [panel, setPanel] = useState<Panel>();
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [trouble, setTrouble] = useState<{ key: string; text: string }>();
  const body = useRef<HTMLDivElement>(null);

  const version = artifact.versions.find((one) => one.n === picked) ?? newest;
  const { text: content, failed, retry } = useContent(version.key);
  const openReview = useOther(REVIEW, { openPage, openSheet });
  const canReview = openReview !== undefined && artifact.kind === "document";
  const review = useRun(REVIEW);
  const problem = trouble?.key === version.key ? trouble.text : undefined;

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

  const drawn = () => body.current?.querySelector("[data-document]") ?? undefined;
  const name = (extension: string) => fileName(artifact.title, version.n, extension);
  const ways = (text: string): Choice[] => {
    const extension = kind?.extension ?? "txt";
    const file: Choice = { label: `Download .${extension}`, run: () => download(name(extension), text, kind?.mime ?? "text/plain") };
    if (artifact.kind === "document")
      return [
        { label: "Copy with formatting", run: () => void run(() => copyFormatted(drawn()!, text), "Copied. Paste it into a document or a mail.") },
        { label: "Copy as Markdown", run: () => void run(() => copyText(text), "Copied.") },
        file,
        { label: "Print or save as PDF", run: () => print(drawn()!, artifact.title) },
      ];
    return [
      { label: "Copy source", run: () => void run(() => copyText(text), "Copied.") },
      file,
      ...(artifact.kind === "drawing" ? [{ label: "Download .png", run: () => void run(() => downloadPng(name("png"), text)) }] : []),
    ];
  };

  const change = (text: string) =>
    send(text, `Change artifact ${artifact.id}, starting from ${version === newest ? `its newest version, ${version.n}` : `version ${version.n}, not the newest`}:\n\n${text}`, artifact.session).then(() => {
      setPicked(undefined);
      setPair(undefined);
    });

  const inWindow = full || onClose !== undefined;
  const shut = onClose ?? (() => setFull(false));
  const escape = inWindow ? shut : undefined;
  const wide = inWindow || page;

  const asking = (
    <>
      {artifact.sample ? (
        <p className="af-quiet">Here you would ask Maker for a change. This is a sample, so it stays as it is.</p>
      ) : (
        <>
          {order === undefined ? null : <Progress order={order} onForget={forget} onAgain={setDraft} />}
          <MakerForm label="Ask for a change" hint={HINTS[artifact.kind] ?? "Say what should be different"} button="Send to Maker" text={draft} onText={setDraft} onSend={change} busy={order?.state === "working"} />
        </>
      )}
    </>
  );
  const work = (
    <>
      {inWindow ? null : back}
      <header className="af-head">
        <Sign kind={artifact.kind} />
        <div>
          <h2>{artifact.title}</h2>
          <p className="af-quiet">
            {kind?.title ?? "Unknown kind"} by {openTeammate !== undefined && version.by !== "" ? <button type="button" className="af-link" onClick={() => openTeammate(version.by)}>{names(version.by)}</button> : names(version.by)},{" "}
            <time dateTime={new Date(version.at).toISOString()} title={exactly(version.at)}>
              {when(version.at)}
            </time>
          </p>
        </div>
      </header>
      {stale ? <Problem onRetry={refresh}>This may be out of date.</Problem> : null}

      <div className="af-bar">
        {artifact.versions.length === 1 ? (
          <span className="af-quiet">Version {version.n}</span>
        ) : (
          <select className="af-select" aria-label="Version" data-pick={wide || undefined} value={version.n} disabled={editing || pair !== undefined} onChange={(event) => setPicked(Number(event.target.value) === newest.n ? undefined : Number(event.target.value))}>
            {[...artifact.versions].reverse().map((one) => (
              <option key={one.n} value={one.n}>
                Version {one.n}
                {one === newest ? ", newest" : ""}
              </option>
            ))}
          </select>
        )}
        {artifact.versions.length === 1 ? null : (
          <Button aria-pressed={pair !== undefined} disabled={editing} onClick={() => setPair(pair === undefined ? besides(artifact, version) : undefined)}>
            Compare
          </Button>
        )}
        <Button disabled={content === undefined || editing || pair !== undefined || artifact.sample} title={artifact.sample ? "The sample can’t be changed." : undefined} onClick={() => setEditing(true)}>
          Edit
        </Button>
        {canReview ? (
          <Button
            disabled={content === undefined || artifact.sample}
            onClick={() =>
              void run(async () => {
                const opened = await review<{ id?: string; refused?: string }>("open", { title: artifact.title, text: content, // Someone has to answer the comments, and the user’s own document has no maker.
                  by: version.by || MAKER, source: { kind: "artifact", id: artifact.id } });
                if (opened.id === undefined) throw new Error(opened.refused ?? "Draft Review didn’t open it.");
                openReview(opened.id);
              })
            }
          >
            Review
          </Button>
        ) : null}
        <Menu label="Export" disabled={content === undefined || editing || pair !== undefined} choices={content === undefined ? [] : ways(content)} />
        <Menu
          label="More"
          choices={[
            ...(wide ? [] : [{ label: "Open in full window", run: () => setFull(true) }]),
            ...(artifact.sample ? [] : [{ label: "Rename", run: () => setPanel("rename") }, { label: "Add to another artifact", run: () => setPanel("join") }, { label: "Delete", danger: true, run: () => setPanel("delete") }]),
          ]}
        />
      </div>

      {said === undefined ? null : said.bad ? <Problem>{said.text}</Problem> : <p className="af-quiet" role="status">{said.text}</p>}
      {panel === "rename" ? <Rename title={artifact.title} onClose={() => setPanel(undefined)} onSave={(title) => run(() => act("rename", { id: artifact.id, title }))} /> : null}
      {panel === "join" ? (
        <Join
          artifact={artifact}
          onClose={() => setPanel(undefined)}
          onJoin={(into) =>
            run(async () => {
              await act("moveInto", { id: artifact.id, into });
              (onOpen ?? shut)(into);
            })
          }
        />
      ) : null}
      {panel === "delete" ? (
        <div className="af-note" role="group" aria-label="Delete">
          <span>Delete “{artifact.title}”{artifact.versions.length === 1 ? "" : ` and its ${artifact.versions.length} versions`}? This can’t be undone.</span>
          <Button
            look="danger"
            autoFocus
            onClick={() =>
              void run(async () => {
                await act("remove", { id: artifact.id });
                (onBack ?? shut)();
              })
            }
          >
            Delete
          </Button>
          <Button onClick={() => setPanel(undefined)}>Keep it</Button>
        </div>
      ) : null}

      {version === newest || pair !== undefined ? null : (
        <div className="af-note">
          <span>
            This is an older version. The newest is version {newest.n}.
          </span>
          {artifact.sample ? null : (
            <Button onClick={() => void run(() => act("restore", { id: artifact.id, version: version.n }), "Saved as the newest version.").then((done) => done && setPicked(undefined))}>Make it the newest</Button>
          )}
        </div>
      )}
      {version.note === "" || pair !== undefined || editing ? null : (
        <p className="af-changed">
          <strong>In version {version.n}:</strong> {version.note}
        </p>
      )}

      {problem === undefined || pair !== undefined || editing ? null : (
        <div className="af-note" data-tone="problem" role="status">
          <span>{problem}</span>
          {artifact.sample ? null : <Button onClick={() => setDraft(`Fix this. ${problem}`)}>Ask for a fix</Button>}
        </div>
      )}

      <div ref={body} className="af-body" data-fill={wide || undefined}>
        {pair !== undefined ? (
          <CompareView artifact={artifact} kinds={kinds} pair={pair} onPair={setPair} onDone={() => setPair(undefined)} onEscape={escape} />
        ) : failed !== undefined ? (
          <Problem onRetry={retry}>{failed}</Problem>
        ) : content === undefined ? (
          <Loading />
        ) : editing ? (
          <Edit
            id={artifact.id}
            from={version}
            content={content}
            onClose={() => setEditing(false)}
            onSave={(text, note) => run(() => act("save", { artifact: artifact.id, title: "", kind: artifact.kind, content: text, note, by: "" }), "Saved as a new version.").then((done) => {
              if (done) setPicked(undefined);
              return done;
            })}
          />
        ) : (
          <Drawn key={version.key} kinds={kinds} kind={artifact.kind} id={version.key} content={content} title={artifact.title} version={version.n} fill={wide} onEscape={escape} onProblem={(text) => setTrouble((now) => (now?.key === version.key ? now : { key: version.key, text }))} />
        )}
      </div>
      {wide ? null : asking}
      <Announce>{order?.state === "done" ? `Version ${newest.n} is here.` : ""}</Announce>
    </>
  );
  const inside = wide ? (
    <div className="af-wide">
      <div className="af-work">{work}</div>
      <aside className="af-beside" aria-label="Changes and versions">
        {asking}
        {artifact.versions.length === 1 ? null : (
          <History
            artifact={artifact}
            at={pair === undefined ? version.n : undefined}
            names={names}
            disabled={editing}
            onPick={(one) => {
              setPair(undefined);
              setPicked(one === newest ? undefined : one.n);
            }}
          />
        )}
      </aside>
    </div>
  ) : (
    work
  );
  return inWindow ? (
    <FullWindow title={artifact.title} onClose={shut}>
      {inside}
    </FullWindow>
  ) : (
    inside
  );
}

/** Every version with what changed in it, newest first. */
function History({ artifact, at, names, disabled, onPick }: { artifact: Artifact; at?: number; names: (id: string) => string; disabled: boolean; onPick: (version: Version) => void }) {
  return (
    <section className="af-history">
      <h3>Versions</h3>
      <ol>
        {[...artifact.versions].reverse().map((one) => (
          <li key={one.n}>
            <button type="button" aria-current={one.n === at || undefined} disabled={disabled} onClick={() => onPick(one)}>
              <span>
                Version {one.n}
                <time className="af-quiet" dateTime={new Date(one.at).toISOString()} title={exactly(one.at)}>
                  {when(one.at)}
                </time>
              </span>
              <span className="af-quiet">
                {names(one.by)}
                {one.note === "" ? "" : `: ${one.note}`}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

const HINTS: Record<string, string> = {
  document: "Cut it to one page and make the opening plainer",
  app: "Add a button that copies the result",
  drawing: "Move the payment step to the left and use fewer colours",
};

/** The version, and the one before it. */
function besides(artifact: Artifact, version: Version): Pair {
  const at = artifact.versions.indexOf(version);
  return at === 0 ? { from: version.n, to: artifact.versions[1]!.n } : { from: artifact.versions[at - 1]!.n, to: version.n };
}

function Rename({ title, onSave, onClose }: { title: string; onSave: (title: string) => Promise<boolean>; onClose: () => void }) {
  const [text, setText] = useState(title);
  return (
    <form
      className="af-line"
      onSubmit={(event) => {
        event.preventDefault();
        void onSave(text).then((done) => done && onClose());
      }}
    >
      <input className="af-field" aria-label="Title" value={text} maxLength={LIMITS.title} autoFocus onFocus={(event) => event.target.select()} onChange={(event) => setText(event.target.value)} />
      <Button type="submit" look="primary" disabled={text.trim() === ""}>
        Save title
      </Button>
      <Button onClick={onClose}>Cancel</Button>
    </form>
  );
}

/** This week's report becomes the next version of last week's. */
function Join({ artifact, onJoin, onClose }: { artifact: Artifact; onJoin: (into: string) => Promise<boolean>; onClose: () => void }) {
  const others = (useList().artifacts ?? []).filter((one) => one.id !== artifact.id && one.kind === artifact.kind && !one.sample);
  const [into, setInto] = useState("");
  const chosen = others.find((one) => one.id === into) ?? others[0];
  const id = useId();
  return (
    <form
      className="af-line"
      onSubmit={(event) => {
        event.preventDefault();
        if (chosen !== undefined) void onJoin(chosen.id).then((done) => done && onClose());
      }}
    >
      {chosen === undefined ? (
        <span className="af-quiet">There is no other artifact of this kind yet.</span>
      ) : (
        <>
          <label htmlFor={id}>Make it the next version of</label>
          <select id={id} className="af-select" value={chosen.id} autoFocus onChange={(event) => setInto(event.target.value)}>
            {others.map((one) => (
              <option key={one.id} value={one.id}>
                {one.title}
              </option>
            ))}
          </select>
          <Button type="submit" look="primary">
            Add it
          </Button>
        </>
      )}
      <Button onClick={onClose}>Cancel</Button>
    </form>
  );
}

const DRAFT = "artifacts.draft.";
/** The source, to change by hand. What is typed is kept until it is saved or dropped, since a reload closes the sheet. */
function Edit({ id, from, content, onSave, onClose }: { id: string; from: Version; content: string; onSave: (text: string, note: string) => Promise<boolean>; onClose: () => void }) {
  const [text, setText] = useState(() => localStorage.getItem(DRAFT + id) ?? content);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const drop = () => {
    localStorage.removeItem(DRAFT + id);
    onClose();
  };
  return (
    <form
      className="af-edit"
      onSubmit={(event) => {
        event.preventDefault();
        setSaving(true);
        void onSave(text, note).then((done) => {
          setSaving(false);
          if (done) drop();
        });
      }}
    >
      <textarea
        className="af-field"
        aria-label={`Source of version ${from.n}`}
        value={text}
        spellCheck={false}
        autoFocus
        onChange={(event) => {
          setText(event.target.value);
          localStorage.setItem(DRAFT + id, event.target.value);
        }}
      />
      <div className="af-line">
        <input className="af-field" aria-label="What changed" placeholder="What changed (optional)" value={note} maxLength={LIMITS.note} onChange={(event) => setNote(event.target.value)} />
        <Button type="submit" look="primary" disabled={saving || text === content}>
          {saving ? "Saving" : "Save as a new version"}
        </Button>
        <Button onClick={drop}>Discard</Button>
      </div>
    </form>
  );
}
