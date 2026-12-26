/** Security Review's main screen: the first screen, the findings, the coverage and the report. Drawn by the page and by the sheet. */
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type Held, useKept, useSample, useStored } from "./api";
import { Coverage } from "./coverage";
import { FindingPage } from "./finding";
import { ReportPage } from "./report-page";
import { type Finding, GROUPS, groupOf, LOOKS_FIXED_NOTE, SEVERITIES, sorted, STATE_WORDS } from "./rules";
import { SAMPLE, SAMPLE_PROJECT } from "./sample";
import { Announce, Button, Loading, Problem, SampleNote, Welcome } from "./shared/parts";
import type { Links } from "./shared/page";
import { count, modelName, moment, SEVERITY_WORDS } from "./words";
import "./security-review.css";

/** What is open: a finding's id, `coverage`, `report`, or nothing for the list. A page keeps it in the address, the sheet in its own state. */
export interface Place {
  readonly item: string | undefined;
  readonly onItem: (item: string | undefined) => void;
}
interface Shared {
  readonly held: Held;
  readonly links: Links;
  readonly place: Place;
  /** Opens the full window, where this is drawn in something small. */
  readonly onWindow: (() => void) | undefined;
}

/** `frame` draws the screen in something bigger. What the user is doing lives here, so it stays through the change. */
export function SecurityReview({ links, place, onWindow, frame }: Omit<Shared, "held"> & { frame?: (screen: ReactNode) => ReactNode }) {
  const [sample, setSample] = useState(false);
  const stored = useStored();
  const played = useSample(SAMPLE, SAMPLE_PROJECT);
  const all = { links, place, onWindow };
  const remove = () => {
    setSample(false);
    played.startOver();
    place.onItem(undefined);
  };
  const screen = sample ? (
    <Opened {...all} held={played} onRemove={remove} />
  ) : (
    <>
      {stored.failed === undefined ? null : <Problem onRetry={stored.refresh}>{stored.held === undefined ? "This didn’t load." : "This may be out of date. Teammates isn’t answering."}</Problem>}
      {stored.held === undefined ? stored.failed === undefined ? <Loading /> : null : <Opened {...all} held={stored.held} onSample={() => setSample(true)} />}
    </>
  );
  return frame === undefined ? screen : frame(screen);
}

function Opened({ onSample, ...all }: Shared & { onSample?: () => void; onRemove?: () => void }) {
  const { held } = all;
  if (held.register.review === null && !held.running) return <First held={held} onSample={onSample!} />;
  return <Register {...all} />;
}

/** The models that may read the code, and where it goes. */
function Reader({ held, model, onModel }: { held: Held; model: string; onModel: (model: string) => void }) {
  const pair = held.project.readers.find((one) => one.model === model)!;
  return (
    <div className="sr-reader">
      <label>
        <span>Read by</span>
        <select className="sr-field" value={model} onChange={(event) => onModel(event.target.value)}>
          {held.project.readers.map((one) => (
            <option key={one.model} value={one.model}>
              {modelName(one.model)}
            </option>
          ))}
        </select>
      </label>
      <p>
        Your code is sent to {modelName(model)}
        {pair.second === model ? ", which also tries to knock down what it found" : `, then to ${modelName(pair.second)}, which tries to knock down what it found`}. Keys are hidden first, and .env files are never opened.
      </p>
    </div>
  );
}
function useReader(held: Held): [string | undefined, (model: string) => void] {
  const [kept, setKept] = useKept("security-review.reader", "");
  const { readers } = held.project;
  return [readers.find((one) => one.model === kept)?.model ?? readers[0]?.model, setKept];
}
/** What the next review costs, never too low: neighbours of a file go along with it. */
const costWords = ({ files, chars, requests }: Held["project"]["next"]) => `${count(files, "file")} in ${count(requests, "request")}, up to about ${(Math.max(1, Math.ceil(chars / 4_000)) * 1_000).toLocaleString("en-US")} tokens of code. Each finding takes one more request.`;

function First({ held, onSample }: { held: Held; onSample: () => void }) {
  const { project } = held;
  const [model, setModel] = useReader(held);
  const cant = project.problem !== "" ? project.problem : project.files === 0 ? `There is no source code in ${project.folder}. Open Teammates on your project’s folder.` : model === undefined ? "No model here can read code yet. Add a key in Settings, then come back." : undefined;
  return (
    <>
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      <Welcome
        title="Find the security holes in your project, and see them closed"
        actions={
          <>
            {cant === undefined ? (
              <Button look="primary" onClick={() => held.review(model!, false)}>
                Review {project.folder}
              </Button>
            ) : null}
            <Button look={cant === undefined ? "quiet" : "primary"} onClick={onSample}>
              Show me a sample
            </Button>
          </>
        }
        body={
          cant === undefined ? (
            <div className="sr-first">
              <p>
                <strong>{project.folder}</strong>: {costWords(project.next)}
                {project.next.files < project.files ? ` These are the most exposed of ${project.files.toLocaleString("en-US")} files.` : ""}
              </p>
              <Reader held={held} model={model!} onModel={setModel} />
            </div>
          ) : (
            <p className="sr-cant">{cant}</p>
          )
        }
      >
        It reads the code against eleven checks and keeps every finding until you say it’s closed.
      </Welcome>
    </>
  );
}

type Tab = "findings" | "coverage" | "report";
const TABS: readonly { readonly id: Tab; readonly name: string }[] = [
  { id: "findings", name: "Findings" },
  { id: "coverage", name: "Coverage" },
  { id: "report", name: "Report" },
];

/** Whether the drawn space fits a finding beside the list. */
function useWide(): [(node: HTMLElement | null) => void, boolean] {
  const [wide, setWide] = useState(false);
  const watching = useRef<ResizeObserver>(undefined);
  const ref = useCallback((node: HTMLElement | null) => {
    watching.current?.disconnect();
    if (node === null || typeof ResizeObserver === "undefined") return;
    const measure = () => setWide(node.clientWidth >= 820);
    watching.current = new ResizeObserver(measure);
    watching.current.observe(node);
    measure();
  }, []);
  return [ref, wide];
}

function Register({ held, links, place: { item, onItem }, onWindow, onRemove }: Shared & { onRemove?: () => void }) {
  const [body, wide] = useWide();
  const findings = sorted(held.register.findings, held.standing);
  const chosen = findings.find((finding) => finding.id === item);
  const tab: Tab = item === "coverage" || item === "report" ? item : "findings";
  const list = useRef<HTMLDivElement>(null);
  // The finding to come back to from another tab.
  const last = useRef<string>(undefined);
  useEffect(() => {
    if (chosen !== undefined) last.current = chosen.id;
  }, [chosen]);
  const onTab = (next: Tab) => onItem(next === "findings" ? (wide ? last.current : undefined) : next);
  // With space beside the list, there is always one to look at.
  const inOrder = GROUPS.flatMap((group) => findings.filter((finding) => groupOf(held.standing.get(finding.id)!) === group.id));
  // It stays the one, whatever moves around it.
  const kept = useRef<string>(undefined);
  const beside = chosen ?? findings.find((finding) => finding.id === kept.current) ?? inOrder[0];
  useEffect(() => {
    kept.current = beside?.id;
  }, [beside?.id]);
  const spot = beside === undefined ? "" : `${beside.id} ${groupOf(held.standing.get(beside.id)!)}`;
  // One opened from its address, or one that moved to another group, may be far down the list.
  useEffect(() => {
    if (wide && beside !== undefined) list.current?.querySelector(`[data-finding="${beside.id}"]`)?.scrollIntoView?.({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wide, spot]);
  const back = (id: string) => {
    onItem(undefined);
    // The address may take a moment to say so.
    setTimeout(() => {
      const item = list.current?.querySelector<HTMLElement>(`[data-finding="${id}"]`);
      // It may have moved into a folded group.
      const folded = item?.closest("details:not([open])");
      (folded?.querySelector("summary") ?? item)?.focus();
    }, 60);
  };
  const pane = useRef<HTMLDivElement>(null);
  const open = (id: string, byKeyboard: boolean) => {
    onItem(id);
    // The rest of the list would lie between the keyboard and what it opened.
    if (wide && byKeyboard) setTimeout(() => pane.current?.querySelector<HTMLElement>("h2")?.focus(), 60);
  };
  const one = (finding: Finding, onBack?: () => void) => <FindingPage key={finding.id} held={held} finding={finding} links={links} onBack={onBack} onOpen={(id) => onItem(id)} />;
  // Where there is less space, a finding takes the list's place.
  const alone = !wide && tab === "findings" && chosen !== undefined;
  return (
    <div className="sr-body" data-wide={wide || undefined} ref={body}>
      {onRemove === undefined ? null : <SampleNote onRemove={onRemove}>A made-up project. Nothing is read or sent, and the answers are made up too.</SampleNote>}
      {held.problem === undefined ? null : (
        <div role="alert" className="sr-note sr-problem" data-tone="problem">
          <span>{held.problem}</span>
          <Button onClick={held.dismiss}>Dismiss</Button>
        </div>
      )}
      {alone ? (
        one(chosen, () => back(chosen.id))
      ) : (
        <>
          <Progress held={held} />
          <div className="sr-bar">
            <Tabs tab={tab} onTab={onTab} />
            {onWindow === undefined ? null : (
              <Button look="quiet" onClick={onWindow} className="sr-to-window">
                Full window
              </Button>
            )}
          </div>
          <div role="tabpanel" id="sr-panel" aria-labelledby={`sr-tab-${tab}`} className="sr-panel">
            {tab === "coverage" ? (
              <Coverage held={held} />
            ) : tab === "report" ? (
              <ReportPage held={held} />
            ) : findings.length === 0 ? (
              <Empty held={held} />
            ) : (
              <div className="sr-split">
                <div ref={list} className="sr-list">
                  {GROUPS.map((group) => (
                    <GroupPart key={group.id} name={group.name} findings={inOrder.filter((finding) => groupOf(held.standing.get(finding.id)!) === group.id)} held={held} open={wide ? beside?.id : undefined} onOpen={open} folded={group.id === "aside" || group.id === "closed"} />
                  ))}
                </div>
                {wide && beside !== undefined ? <div className="sr-beside" ref={pane}>{one(beside)}</div> : null}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Tabs({ tab, onTab }: { tab: Tab; onTab: (tab: Tab) => void }) {
  const move = (event: KeyboardEvent) => {
    const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (by === 0) return;
    const next = TABS[(TABS.findIndex((one) => one.id === tab) + by + TABS.length) % TABS.length]!.id;
    onTab(next);
    document.getElementById(`sr-tab-${next}`)?.focus();
  };
  return (
    <div role="tablist" aria-label="Security Review" className="sr-tabs" onKeyDown={move}>
      {TABS.map((one) => (
        <button key={one.id} type="button" role="tab" id={`sr-tab-${one.id}`} aria-selected={one.id === tab} aria-controls="sr-panel" tabIndex={one.id === tab ? 0 : -1} onClick={() => onTab(one.id)}>
          {one.name}
        </button>
      ))}
    </div>
  );
}

/** Where the review stands, and what is due next. */
function Progress({ held }: { held: Held }) {
  const { review } = held.register;
  const { project, running } = held;
  const [model, setModel] = useReader(held);
  const [choosing, setChoosing] = useState(false);
  const due = project.changedCount + project.unreadCount;
  const cut = review !== null && review.ended === null && !running;
  const was = useRef(running);
  const [said, setSaid] = useState("");
  const [stopping, setStopping] = useState(false);
  useEffect(() => {
    if (was.current && !running && review !== null) setSaid(review.done < review.files ? `Review stopped. ${review.done} of ${count(review.files, "file")} read.` : `The review is done. ${count(review.found, "new finding")}.`);
    was.current = running;
    if (!running) setStopping(false);
  }, [running, review]);
  let words: ReactNode;
  if (running) {
    const [done, files] = [review?.done ?? 0, review?.files ?? 0];
    const mine = review === null ? [] : held.register.findings.filter((finding) => finding.by !== "" && finding.at >= review.at);
    const checked = mine.filter((finding) => finding.second !== null).length;
    const second = files > 0 && done >= files;
    const [part, whole] = second ? [checked, mine.length] : [done, files];
    words = (
      <>
        <div className="sr-progress-words">
          <strong>{files === 0 ? "Choosing files" : second ? "Checking the findings a second time" : `Reading ${count(files, "file")}`}</strong>
          <span>
            {second ? `${checked} of ${mine.length} checked` : `${done} of ${files} read, ${count(review?.found ?? 0, "new finding")}`}
          </span>
        </div>
        <div className="sr-meter" role="progressbar" aria-label={second ? "Findings checked" : "Files read"} aria-valuemin={0} aria-valuemax={whole} aria-valuenow={part}>
          <i style={{ transform: `scaleX(${whole === 0 ? 0 : part / whole})` }} />
        </div>
      </>
    );
  } else {
    const failed = review?.failed.length ?? 0;
    const open = held.register.findings.filter((finding) => ["open", "again"].includes(groupOf(held.standing.get(finding.id)!)));
    const each = SEVERITIES.map((severity) => [open.filter((finding) => finding.severity === severity).length, severity] as const).filter(([n]) => n > 0);
    const confirmed = open.filter((finding) => held.standing.get(finding.id)!.state === "confirmed").length;
    const { changedCount: changed, unreadCount: unread } = project;
    words = (
      <div className="sr-progress-words">
        <strong>{open.length === 0 ? "Nothing open" : `${open.length} open: ${each.map(([n, severity]) => `${n} ${severity}`).join(", ")}. ${confirmed} confirmed.`}</strong>
        <span>
          {cut ? "The last review was cut off. " : ""}
          {due === 0
            ? `All ${count(project.files, "file")} read${review === null ? "" : `, ${moment(review.at)}`}.`
            : `${[changed > 0 ? `${count(changed, "file")} changed since the last review` : "", unread > 0 ? `${count(unread, "file")} not read yet` : ""].filter(Boolean).join(", ")}. Next: ${costWords(project.next)}`}
          {failed > 0 ? ` The model didn’t answer for ${count(failed, "file")} last time.` : ""}
          {review !== null && review.full > 0 ? ` The list is full, so ${count(review.full, "finding")} had no room.` : ""}
        </span>
      </div>
    );
  }
  return (
    <section className="sr-progress" data-due={(!running && due > 0) || undefined}>
      <Announce>{said}</Announce>
      {words}
      <div className="sr-progress-actions">
        {held.sample ? null : running ? (
          <Button
            aria-disabled={stopping || undefined}
            onClick={() => {
              if (stopping) return;
              setStopping(true);
              held.stop();
            }}
          >
            {stopping ? "Stopping…" : "Stop"}
          </Button>
        ) : model === undefined ? (
          <span className="sr-quiet">No model here can read code. Add a key in Settings.</span>
        ) : (
          <>
            <Button look="quiet" aria-expanded={choosing} onClick={() => setChoosing((now) => !now)}>
              Options
            </Button>
            {due > 0 ? (
              <Button onClick={() => held.review(model, false)}>{cut ? "Carry on" : project.changedCount > 0 ? "Review what changed" : "Read them"}</Button>
            ) : null}
          </>
        )}
      </div>
      {choosing && !running && model !== undefined ? (
        <div className="sr-options">
          <Reader held={held} model={model} onModel={setModel} />
          <Button
            onClick={() => {
              setChoosing(false);
              held.review(model, true);
            }}
          >
            Read all {count(project.files, "file")} again
          </Button>
          <StartOver held={held} />
        </div>
      ) : null}
    </section>
  );
}
function StartOver({ held }: { held: Held }) {
  const [sure, setSure] = useState(false);
  if (!sure)
    return (
      <Button look="quiet" onClick={() => setSure(true)}>
        Delete all findings
      </Button>
    );
  return (
    <span className="sr-sure">
      This deletes the findings and their history. It can’t be undone.
      <Button autoFocus onClick={() => setSure(false)}>
        Keep them
      </Button>
      <Button look="danger" onClick={() => void held.edit({ do: "clear" })}>
        Delete {count(held.register.findings.length, "finding")}
      </Button>
    </span>
  );
}

function Empty({ held }: { held: Held }) {
  if (held.running) return <p className="sr-empty">Findings appear here as files are read.</p>;
  const read = held.project.files - held.project.changedCount - held.project.unreadCount;
  if (read <= 0) return <p className="sr-empty">Nothing was read yet, so there is nothing to show.</p>;
  return (
    <div className="sr-empty">
      <strong>Nothing found in {count(read, "file")}</strong>
      <p>That is good news, not a guarantee. Coverage shows what was checked and what wasn’t.</p>
    </div>
  );
}

function GroupPart({ name, findings, held, open, onOpen, folded }: { name: string; findings: readonly Finding[]; held: Held; open: string | undefined; onOpen: (id: string, byKeyboard: boolean) => void; folded: boolean }) {
  if (findings.length === 0) return null;
  const items = (
    <ul>
      {findings.map((finding) => (
        <Item key={finding.id} finding={finding} held={held} current={finding.id === open} short={open !== undefined} onOpen={(byKeyboard) => onOpen(finding.id, byKeyboard)} />
      ))}
    </ul>
  );
  const head = (
    <>
      {name} <span>{findings.length}</span>
    </>
  );
  return folded ? (
    <details className="sr-group" open={findings.some((finding) => finding.id === open) || undefined}>
      <summary>{head}</summary>
      {items}
    </details>
  ) : (
    <section className="sr-group">
      <h3>{head}</h3>
      {items}
    </section>
  );
}
/** `short`: beside a finding, where a long path would hide its line. */
function Item({ finding, held, current, short, onOpen }: { finding: Finding; held: Held; current: boolean; short: boolean; onOpen: (byKeyboard: boolean) => void }) {
  const { state, again, back } = held.standing.get(finding.id)!;
  const line = held.seen[finding.id]?.line;
  const checking = held.running && finding.second === null && finding.by !== "" && state === "unconfirmed";
  return (
    <li>
      <button type="button" data-finding={finding.id} className="sr-item" aria-current={current || undefined} onClick={(event) => onOpen(event.detail === 0)}>
        <span className="sr-severity" data-severity={finding.severity}>
          {SEVERITY_WORDS[finding.severity]}
        </span>
        <span className="sr-item-words">
          <span className="sr-item-title">{finding.title}</span>
          <span className="sr-item-where" title={finding.path}>
            {short ? finding.path.split("/").slice(-2).join("/") : finding.path}
            {line ? `:${line}` : ""}
          </span>
          {state === "unconfirmed" && finding.second?.says === "unsure" ? <span className="sr-item-note">The second model couldn’t tell</span> : null}
          {state === "looksFixed" && again === null ? <span className="sr-item-note">{LOOKS_FIXED_NOTE}</span> : null}
        </span>
        <span className="sr-state" data-state={state}>
          {again !== null && state === "fixed" ? "Was fixed" : again !== null && state === "looksFixed" ? "Looked fixed" : checking ? "Being checked" : back ? `${STATE_WORDS[state]}, came back` : STATE_WORDS[state]}
        </span>
      </button>
    </li>
  );
}
