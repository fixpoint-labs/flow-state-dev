/** Security Review's main screen: the first screen, the findings, the coverage and the report. */
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Announce, Button, Loading, Problem, SampleNote, Welcome, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { PluginIcon } from "./icon";
import { type Held, useSample, useStored } from "./api";
import { Coverage } from "./coverage";
import { FindingPage } from "./finding";
import { ReportPage } from "./report-page";
import { type Compare, type Finding, foundIn, GROUPS, groupOf, LOOKS_FIXED_NOTE, foundBy, type Past, reviewsOf, SEVERITIES, sorted, STATE_WORDS } from "./rules";
import { canRead, NewReview } from "./new-review";
import { SAMPLE, SAMPLE_MODELS, SAMPLE_PROJECT } from "./sample";
import { count, modelName, moment, namesOf, readersOf, readWords, SEVERITY_WORDS } from "./words";
import "./security-review.css";

/** What is open, as the page's address says. */
export interface Place {
  /** The review whose findings are listed, or nothing for all of them. */
  readonly review: string | undefined;
  /** A finding's id, `coverage`, `report`, or nothing for the list. */
  readonly item: string | undefined;
  /** Open `item` among all findings. */
  readonly onItem: (item: string | undefined) => void;
  /** Open `item`, or the list, of one review. */
  readonly onReview: (run: string, item: string | undefined) => void;
}
interface Shared {
  readonly held: Held;
  readonly links: WorkstationLinks;
  readonly place: Place;
}

export function SecurityReview({ links, place }: Omit<Shared, "held">) {
  const [sample, setSample] = useState(false);
  const stored = useStored();
  const played = useSample(SAMPLE, SAMPLE_PROJECT, SAMPLE_MODELS);
  const all = { links, place };
  const remove = () => {
    setSample(false);
    played.startOver();
    place.onItem(undefined);
  };
  if (sample) return <Opened {...all} held={played} onRemove={remove} />;
  return (
    <>
      {stored.failed === undefined ? null : <Problem onRetry={stored.refresh}>{stored.held === undefined ? "This didn’t load." : "This may be out of date. Workstation isn’t answering."}</Problem>}
      {stored.held === undefined ? stored.failed === undefined ? <Loading /> : null : <Opened {...all} held={stored.held} onSample={() => setSample(true)} />}
    </>
  );
}

function Opened({ onSample, ...all }: Shared & { onSample?: () => void; onRemove?: () => void }) {
  const { held } = all;
  if (held.register.review === null && !held.running) return <First held={held} onSample={onSample!} />;
  return <Register {...all} />;
}

function First({ held, onSample }: { held: Held; onSample: () => void }) {
  const { project } = held;
  const cant = project.problem !== "" ? project.problem : project.files === 0 ? `There is no source code in ${project.folder}. Open Workstation on your project’s folder.` : !canRead(held) ? "No model here can read code yet. Add a key in Settings, then come back." : undefined;
  return (
    <>
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      <Welcome
        icon={<PluginIcon size={64} />}
        title="Find the security holes in your project, and see them closed"
        actions={
          <Button look={cant === undefined ? "quiet" : "primary"} onClick={onSample}>
            Show me a sample
          </Button>
        }
        body={
          cant === undefined ? (
            <NewReview held={held} first />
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

function Register({ held, links, place, onRemove }: Shared & { onRemove?: () => void }) {
  const [body, wide] = useWide();
  const { item } = place;
  // A review that isn't on record any more leaves all findings.
  const review = reviewsOf(held.register).find((one) => one.run === place.review);
  const found = review === undefined ? undefined : foundIn(held.register, review.run);
  const findings = sorted(found === undefined ? held.register.findings : [...found.fresh, ...found.back, ...found.known], held.standing);
  const inReview = (id: string | undefined) => review !== undefined && (id === undefined || findings.some((finding) => finding.id === id));
  const onItem = (next: string | undefined) => (inReview(next) ? place.onReview(review!.run, next) : place.onItem(next));
  const chosen = findings.find((finding) => finding.id === item);
  const tab: Tab = review === undefined && (item === "coverage" || item === "report") ? item : "findings";
  const list = useRef<HTMLDivElement>(null);
  // The finding to come back to from another tab.
  const last = useRef<string>(undefined);
  useEffect(() => {
    if (chosen !== undefined) last.current = chosen.id;
  }, [chosen]);
  const onTab = (next: Tab) => onItem(next === "findings" ? (wide ? last.current : undefined) : next);
  // With space beside the list, there is always one to look at.
  const groups = review?.compare
    ? byModel(review, review.compare, findings)
    : GROUPS.map((group) => ({ ...group, folded: group.id === "aside" || group.id === "closed" || group.id === "out", findings: findings.filter((finding) => groupOf(held.standing.get(finding.id)!) === group.id) }));
  const inOrder = groups.flatMap((group) => group.findings);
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
  const one = (finding: Finding, onBack?: () => void) => <FindingPage key={finding.id} held={held} finding={finding} links={links} onBack={onBack} backTo={review === undefined ? "All findings" : "The review"} onOpen={onItem} />;
  // Where there is less space, a finding takes the list's place.
  const alone = !wide && tab === "findings" && chosen !== undefined;
  const listed =
    findings.length === 0 ? (
      <Empty held={held} review={review} />
    ) : (
      <div className="sr-split">
        <div ref={list} className="sr-list">
          {groups.map((group) => (
            <GroupPart key={group.id} name={group.name} findings={group.findings} held={held} open={wide ? beside?.id : undefined} onOpen={open} folded={group.folded} compared={review?.compare ?? undefined} />
          ))}
        </div>
        {wide && beside !== undefined ? <div className="sr-beside" ref={pane}>{one(beside)}</div> : null}
      </div>
    );
  return (
    <div className="sr-body" data-wide={wide || undefined} ref={body}>
      {onRemove === undefined ? null : <SampleNote onRemove={onRemove}>A made-up project. Nothing is read or sent, and the answers are made up too.</SampleNote>}
      {held.problem === undefined ? null : (
        <div role="alert" className="wsp-note sr-problem" data-tone="problem">
          <span>{held.problem}</span>
          <Button onClick={held.dismiss}>Dismiss</Button>
        </div>
      )}
      {alone ? (
        one(chosen, () => back(chosen.id))
      ) : review !== undefined ? (
        <>
          <ReviewHead review={review} {...found!} held={held} onAll={() => place.onItem(undefined)} />
          <div className="sr-panel">{listed}</div>
        </>
      ) : (
        <>
          <Progress held={held} onCompare={(run) => place.onReview(run, undefined)} />
          <Tabs tab={tab} onTab={onTab} />
          <div role="tabpanel" id="sr-panel" aria-labelledby={`sr-tab-${tab}`} className="sr-panel">
            {tab === "coverage" ? <Coverage held={held} /> : tab === "report" ? <ReportPage held={held} /> : listed}
          </div>
        </>
      )}
    </div>
  );
}

/** Above one review's findings: what it read and found, and what is left of that now. */
function ReviewHead({ review, fresh, back, known, held, onAll }: { review: Past; fresh: readonly Finding[]; back: readonly Finding[]; known: readonly Finding[]; held: Held; onAll: () => void }) {
  if (held.running && held.register.review?.run === review.run) return <Progress held={held} />;
  const all = [...fresh, ...back, ...known];
  const open = all.filter((finding) => ["open", "again"].includes(groupOf(held.standing.get(finding.id)!))).length;
  return (
    <section className="sr-progress" aria-label="This review">
      <div className="sr-progress-words">
        <strong>
          Review of {moment(review.at)}: {fresh.length === 0 ? "nothing new" : count(fresh.length, "new finding")}
          {back.length === 0 ? "" : `, ${back.length} came back`}
          {known.length === 0 ? "" : `, ${known.length} known before`}
        </strong>
        <span>
          {review.done < review.files ? "It stopped early. " : ""}
          {readWords(review)} read by {readersOf(review)}
          {review.compare !== null || review.second === review.reader ? "" : `, checked by ${modelName(review.second)}`}.{all.length === 0 ? "" : ` ${open === 0 ? "None" : open === all.length ? "All" : open} still open now.`}
          {review.failed > 0 && review.compare === null ? ` The model didn’t answer for ${count(review.failed, "file")}.` : ""}
          {review.full > 0 ? ` The list was full, so ${count(review.full, "finding")} had no room.` : ""}
        </span>
        {review.left.length === 0 ? null : <span>Left out: {namesOf(review.left)}.</span>}
        {review.note === "" ? null : <span className="sr-told">Your instructions: “{review.note}”</span>}
      </div>
      <div className="sr-progress-actions">
        <Button onClick={onAll}>All findings</Button>
      </div>
      {review.compare === null ? null : <Comparison review={review} compare={review.compare} findings={all} held={held} />}
    </section>
  );
}

/** The findings of a comparison, by who found them. */
const byModel = ({ reader, second }: Past, compare: Compare, findings: readonly Finding[]) =>
  (
    [
      ["both", "Both found"],
      ["mine", `Only ${modelName(reader)}`],
      ["theirs", `Only ${modelName(second)}`],
      [null, "Found by an exact rule, not a model"],
    ] as const
  ).map(([by, name]) => ({ id: by ?? "rule", name, folded: false, findings: findings.filter((finding) => foundBy(compare, finding.id) === by) }));

/** Two models side by side. What a test or the user settled since says which of them was right. */
function Comparison({ review, compare, findings, held }: { review: Past; compare: Compare; findings: readonly Finding[]; held: Held }) {
  const models = [review.reader, review.second] as const;
  const said = (id: string) => compare.said.find((one) => one.id === id)?.says;
  const columns = (["mine", "theirs"] as const).map((side) => {
    const own = findings.filter((finding) => compare[side].includes(finding.id));
    const alone = own.filter((finding) => foundBy(compare, finding.id) === side);
    const state = (...states: string[]) => own.filter((finding) => states.includes(held.standing.get(finding.id)!.state)).length;
    return [own.length, alone.length, alone.filter((finding) => said(finding.id) === "holds").length, alone.filter((finding) => said(finding.id) === "wrong").length, state("confirmed", "looksFixed", "fixed"), state("not")];
  });
  const missed = models.flatMap((model, at) => (compare.missed[at]! > 0 ? [`${modelName(model)} didn’t answer for ${count(compare.missed[at]!, "file")}, so what the other found there counts as its own.`] : []));
  return (
    <div className="sr-compare">
      <table>
        <thead>
          <tr>
            <th scope="col">
              <span className="wsp-hidden">Result</span>
            </th>
            {models.map((model) => (
              <th key={model} scope="col">
                {modelName(model)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {["Found", "Only this one found", "The other agreed when asked", "The other said it isn’t a hole", "Confirmed since, by a test or by you", "You said it isn’t a problem"].map((name, row) => (
            <tr key={name}>
              <th scope="row" data-part={row === 2 || row === 3 || undefined}>
                {name}
              </th>
              {columns.map((column, at) => (
                <td key={models[at]}>{column[row]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {missed.map((text) => (
        <p key={text}>{text}</p>
      ))}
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
function Progress({ held, onCompare }: { held: Held; onCompare?: (run: string) => void }) {
  const { review } = held.register;
  const { project, running } = held;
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
            : `${[changed > 0 ? `${count(changed, "file")} changed since the last review` : "", unread > 0 ? `${count(unread, "file")} not read yet` : ""].filter(Boolean).join(", ")}.`}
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
        ) : (
          <Button aria-expanded={choosing} onClick={() => setChoosing((now) => !now)}>
            {cut ? "Carry on" : "New review"}
          </Button>
        )}
        {!running && review !== null && review.compare !== null && onCompare !== undefined ? <Button onClick={() => onCompare(review.run)}>Compare the two models</Button> : null}
      </div>
      {choosing && !running && !held.sample ? (
        <div className="sr-options">
          {canRead(held) ? <NewReview held={held} onStarted={() => setChoosing(false)} /> : <p>No model here can read code. Add a key in Settings.</p>}
        </div>
      ) : null}
    </section>
  );
}
function Empty({ held, review }: { held: Held; review: Past | undefined }) {
  if (held.running && (review === undefined || review.run === held.register.review?.run)) return <p className="sr-empty">Findings appear here as files are read.</p>;
  if (review !== undefined) return <p className="sr-empty">This review found nothing new. Holes from earlier reviews are under All findings.</p>;
  const read = held.project.files - held.project.changedCount - held.project.unreadCount;
  if (read <= 0) return <p className="sr-empty">Nothing was read yet, so there is nothing to show.</p>;
  return (
    <div className="sr-empty">
      <strong>Nothing found in {count(read, "file")}</strong>
      <p>That is good news, not a guarantee. Coverage shows what was checked and what wasn’t.</p>
    </div>
  );
}

function GroupPart({ name, findings, held, open, onOpen, folded, compared }: { name: string; findings: readonly Finding[]; held: Held; open: string | undefined; onOpen: (id: string, byKeyboard: boolean) => void; folded: boolean; compared: Compare | undefined }) {
  if (findings.length === 0) return null;
  const items = (
    <ul>
      {findings.map((finding) => (
        <Item key={finding.id} finding={finding} held={held} current={finding.id === open} short={open !== undefined} said={compared?.said.find((one) => one.id === finding.id)} onOpen={(byKeyboard) => onOpen(finding.id, byKeyboard)} />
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
function Item({ finding, held, current, short, said, onOpen }: { finding: Finding; held: Held; current: boolean; short: boolean; said: Compare["said"][number] | undefined; onOpen: (byKeyboard: boolean) => void }) {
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
          {said !== undefined ? (
            <span className="sr-item-note" title={said.why}>
              {modelName(said.by)} {{ holds: "agrees", wrong: "says it isn’t a hole", unsure: "couldn’t tell" }[said.says]}: {said.why}
            </span>
          ) : state === "unconfirmed" && finding.second?.says === "unsure" ? <span className="sr-item-note">The second model couldn’t tell</span> : null}
          {state === "looksFixed" && again === null ? <span className="sr-item-note">{LOOKS_FIXED_NOTE}</span> : null}
        </span>
        <span className="sr-state" data-state={state}>
          {again !== null && state === "fixed" ? "Was fixed" : again !== null && state === "looksFixed" ? "Looked fixed" : checking ? "Being checked" : back ? `${STATE_WORDS[state]}, came back` : STATE_WORDS[state]}
        </span>
      </button>
    </li>
  );
}
