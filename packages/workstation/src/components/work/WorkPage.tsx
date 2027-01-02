// FIX-3539.
/**
 * The *Work* page: one item, or *New issue* when it's opened on none. Everything it shows of an item
 * is the shared record, read live, so what anyone does to it shows by itself. Each button is the
 * server's to refuse, and a refusal is said in its words.
 */
import { useState, type ReactNode } from "react";
import { BanIcon, CircleCheckIcon, CircleDashedIcon, CircleXIcon, PencilIcon, PlusIcon, XIcon } from "lucide-react";
import type { PullRequestFacts } from "@flow-state-dev/github/browser";
import { conversationLines, useSessionFeed, useView } from "@flow-state-dev/react";
import type { OutputItem } from "@flow-state-dev/core/items";
import { workItemConversationView, workItemView, type WorkItem, type WorkItemList, type WorkItemRef } from "@flow-state-dev/work-items/browser";
import { MarkdownText } from "@flow-state-dev/ui/components/message-response.tsx";
import { Loading, Problem } from "../../../plugin-ui/parts";
import { useTeam } from "../../../plugin-ui/data";
import { useAppClient } from "../../app";
import { displayName } from "../../lib/roster";
import { age, useNow } from "../../lib/use-watch";
import { holderWords, isOpenItem, itemIdOf, milestoneLabel, nameOfItem, numberOfItem, refOf, statusWord, titleOfItem, typeLabel, useItemActions, useItemTasks, useWorkList, WORK_PAGE } from "../../lib/work-items";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import type { WorkstationPageProps } from "../fill-props";
import { useLineRenderers } from "../lines";
import { AttentionDot } from "../marks";
import { PanelSection } from "../PanelSection";
import { Steps } from "../Steps";
import { NoteBox } from "../task-parts";
import { PullRequestPanel, usePullRequestLooks } from "../TaskPullRequest";
import { field } from "../TeammateForms";
import { ItemQuestion, ProposedGoal } from "./ItemQuestion";
import { linesOf, NewIssue, PRIORITIES } from "./NewIssue";

const anyItemView = workItemView();

export function WorkPage({ item, openPage, openTask }: WorkstationPageProps) {
  if (item === undefined) return <NewIssue onAdded={(id) => openPage(WORK_PAGE, id)} />;
  const ref = refOf(item);
  return ref === undefined ? <NotThere /> : <ItemPage key={item} of={ref} openPage={openPage} openTask={openTask} />;
}

const NotThere = () => <p className="px-6 py-6 text-sm text-text-2">There's no such item here.</p>;

type Opens = Pick<WorkstationPageProps, "openPage" | "openTask">;

function ItemPage({ of, openPage, openTask }: { of: WorkItemRef } & Opens) {
  const { client, pollIntervalMs } = useAppClient();
  const { value: item, stale, failure, refresh } = useView(anyItemView, of, { client, pollIntervalMs });
  const list = useWorkList().value;
  if (item === undefined) return <div className="px-6 py-6">{stale ? <Problem onRetry={() => void refresh()}>It couldn't be read{failure === undefined ? "." : `: ${failure.message}`}</Problem> : <Loading label="Loading the item" />}</div>;
  if (item === null) return <NotThere />;
  const type = list?.types.find(({ name }) => name === of.type);
  return (
    <article aria-label={nameOfItem(item)} data-item-page={itemIdOf(item)} data-item-status={item.status} className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-6">
      {stale ? <Problem onRetry={() => void refresh()}>It couldn't be read just now. What's here may be old.</Problem> : null}
      {list !== undefined && type === undefined ? (
        <>
          <h2 className="text-lg font-semibold">{nameOfItem(item)}</h2>
          <p className="text-sm text-text-2">This app no longer has the type "{item.type}", so nothing can be done with it here.</p>
          <History item={item} open />
        </>
      ) : (
        <Item item={item} list={list} type={type} openPage={openPage} openTask={openTask} />
      )}
    </article>
  );
}

type ItemType = WorkItemList["types"][number];

function Item({ item, list, type, openPage, openTask }: { item: WorkItem; list: WorkItemList | undefined; type: ItemType | undefined } & Opens) {
  const me = useAppClient().client.userId;
  const mine = item.forUser === me;
  return (
    <>
      <Top item={item} type={type} me={me} />
      <Editable title="Goal" value={item.goal?.text ?? ""} item={item} save={(goal) => ({ goal })} {...(item.forUser === null || !isOpenItem(item) ? { fixed: true } : mine ? {} : { note: `It's for ${item.forUser}, so this is sent to them as a proposal.` })}>
        {item.goal === null ? <p className="text-sm text-text-3">None yet.</p> : <MarkdownText compact text={item.goal.text} />}
      </Editable>
      {item.question === null || !isOpenItem(item) ? null : (
        <Waiting title={mine && item.holder !== null ? "Waits for you" : "A question"} dot={mine && item.holder !== null}>
          <ItemQuestion item={item} me={me} />
        </Waiting>
      )}
      {item.proposedGoal === null || !isOpenItem(item) ? null : (
        <Waiting title={mine ? "A new goal waits for your yes" : "A new goal"} dot={mine}>
          <ProposedGoal item={item} me={me} />
        </Waiting>
      )}
      {item.type === "pull-request" ? <OnGitHub item={item as WorkItem<PullRequestFacts>} /> : null}
      <Milestones item={item} type={type} />
      <Criteria item={item} fixed={!mine || !isOpenItem(item)} />
      <Tasks item={item} me={me} openTask={openTask} />
      <Links item={item} list={list} onOpen={(ref) => openPage(WORK_PAGE, itemIdOf(ref))} />
      <History item={item} />
      <Conversation item={item} me={me} />
    </>
  );
}

const HEADING = "text-xs font-medium tracking-wide text-text-2 uppercase";

function Part({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h3 className={HEADING}>{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** What's waiting on the item's user, set apart from the rest. */
function Waiting({ title, dot, children }: { title: string; dot: boolean; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2 rounded-lg border border-border-strong bg-card px-4 py-3 shadow-(--shadow-card)">
      <h3 className={cn(HEADING, "flex items-center gap-2")}>
        {dot ? <AttentionDot /> : null}
        {title}
      </h3>
      {children}
    </section>
  );
}

const PENCIL = "rounded-sm p-1 text-text-3 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

/** A part the user can write anew in its place. `save` makes the one change it sends from what was typed. */
function Editable({ title, value, item, save, fixed = false, note, children }: { title: string; value: string; item: WorkItem; save: (text: string) => Record<string, unknown>; fixed?: boolean; note?: string; children: ReactNode }) {
  const [words, setWords] = useState<string>();
  const { act, busy, problem } = useItemActions();
  const send = (text: string) => void act("edit", { type: item.type, key: item.key, ...save(text) }).then((saved) => saved !== undefined && setWords(undefined));
  const pencil = fixed || words !== undefined ? null : (
    <button type="button" aria-label={`Edit ${title.toLowerCase()}`} onClick={() => setWords(value)} className={PENCIL}>
      <PencilIcon aria-hidden className="size-3.5" />
    </button>
  );
  return (
    <Part title={title} actions={pencil}>
      {words === undefined ? (
        children
      ) : (
        <NoteBox words={words} setWords={setWords} label={title} pending={busy} error={problem} send={() => send(words.trim())}>
          <Button size="sm" disabled={busy || words.trim() === "" || words.trim() === value} onClick={() => send(words.trim())}>
            Save
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setWords(undefined)}>
            Keep it as it was
          </Button>
          {note === undefined ? null : <span className="text-xs text-text-2">{note}</span>}
        </NoteBox>
      )}
    </Part>
  );
}

/** The title, where it is and who has it, and what can be done with it as a whole. */
function Top({ item, type, me }: { item: WorkItem; type: ItemType | undefined; me: string }) {
  const { act, busy, problem } = useItemActions();
  // With the item as it was when the dialog opened: what's agreed to is what was read, whatever has changed since.
  const [confirm, setConfirm] = useState<{ press: "start" | "takeOver" | "cancel"; item: WorkItem }>();
  const [title, setTitle] = useState<string>();
  const ref = { type: item.type, key: item.key };
  const press = async (what: string, more: Record<string, unknown> = {}) => {
    const pressed = await act("press", { ...ref, press: what, ...more });
    if (pressed !== undefined) setConfirm(undefined);
  };
  const edit = (change: Record<string, unknown>) => act("edit", { ...ref, ...change });
  const open = isOpenItem(item);
  // Starting somebody else's work makes its goal and criteria yours, so they're read first.
  const theirs = item.forUser !== null && item.forUser !== me;
  const name = nameOfItem(item);
  const saveTitle = () => void edit({ title: title!.trim() }).then((saved) => saved !== undefined && setTitle(undefined));
  return (
    <header className="flex flex-col gap-2">
      <div className="flex flex-wrap items-start gap-3">
        {title === undefined ? (
          <h2 className="min-w-0 flex-1 basis-64 text-lg leading-snug font-semibold">
            {name}
            {open && type?.hasSource === false ? (
              <button type="button" aria-label="Edit title" onClick={() => setTitle(item.title ?? "")} className={cn(PENCIL, "ml-1 align-middle")}>
                <PencilIcon aria-hidden className="size-3.5" />
              </button>
            ) : null}
          </h2>
        ) : (
          <form
            className="flex flex-1 basis-64 gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (title.trim() !== "") saveTitle();
            }}
          >
            <input autoFocus aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setTitle(undefined)} className={cn(field, "min-w-0 flex-1")} />
            <Button type="submit" size="sm" disabled={busy || title.trim() === ""}>
              Save
            </Button>
          </form>
        )}
        <div role="group" aria-label="Actions" className="flex flex-wrap gap-2">
          {open && item.status === "proposed" && item.holder === null ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void press("agree")}>
              Agree
            </Button>
          ) : null}
          {open && item.holder === null && !item.blocked ? (
            <Button size="sm" disabled={busy} onClick={() => (theirs ? setConfirm({ press: "start", item }) : void press("start"))}>
              Start
            </Button>
          ) : null}
          {open && item.holder === me ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void press("stop")}>
              Stop
            </Button>
          ) : null}
          {open && item.holder !== null && item.holder !== me ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirm({ press: "takeOver", item })}>
              Take over
            </Button>
          ) : null}
          {open ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm({ press: "cancel", item })}>
              Cancel
            </Button>
          ) : item.status === "cancelled" || type?.hasSource === false ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void press("reopen")}>
              Reopen
            </Button>
          ) : null}
        </div>
      </div>
      <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-text-2">
        <span>{typeLabel(item.type)}</span>
        <span aria-hidden>·</span>
        <select aria-label="Priority" value={item.priority ?? ""} disabled={busy || !open} onChange={(e) => void edit({ priority: e.target.value === "" ? null : e.target.value })} className="field-sizing-content cursor-pointer rounded-sm bg-transparent hover:bg-accent disabled:cursor-default disabled:opacity-100 focus-visible:outline-2 focus-visible:outline-ring">
          <option value="">No priority</option>
          {PRIORITIES.map((each) => (
            <option key={each}>{each}</option>
          ))}
        </select>
        <span aria-hidden>·</span>
        <span data-item-state>{statusWord(item)}</span>
        {open ? (
          <>
            <span aria-hidden>·</span>
            <span data-item-holder>{holderWords(item, me)}</span>
          </>
        ) : null}
      </p>
      {open && item.holder === null && item.blocked ? <p className="text-sm text-text-2">It can start once what it waits on is closed.</p> : null}
      {item.note === null || !open ? null : <p className="text-sm text-text-2">{item.note.text}</p>}
      {problem === null || confirm !== undefined ? null : (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      <Dialog open={confirm !== undefined} onOpenChange={(shown) => !shown && setConfirm(undefined)}>
        {confirm === undefined ? null : (
          <DialogContent className="max-h-[85vh] overflow-y-auto">
            <DialogTitle>{confirm.press === "cancel" ? "Cancel this?" : confirm.press === "start" ? "Start this?" : `Take over from ${confirm.item.holder}?`}</DialogTitle>
            <DialogDescription>
              {confirm.press === "cancel"
                ? `${confirm.item.holder === null ? "Nobody is working on it now." : confirm.item.holder === me ? "Its work stops." : `${confirm.item.holder}'s work on it stops.`} You can open it again later${type?.hasSource === true ? ". Nothing changes at its source" : ""}.`
                : `${confirm.press === "takeOver" ? `${confirm.item.holder}'s work on it stops. ` : ""}It's for ${confirm.item.forUser}. From now on it runs as you, for this goal:`}
            </DialogDescription>
            {confirm.press === "cancel" ? null : (
              <div className="flex flex-col gap-3 text-sm">
                {confirm.item.goal === null ? null : <MarkdownText compact text={confirm.item.goal.text} />}
                {confirm.item.criteria === null ? null : (
                  <ul className="list-disc pl-5">
                    {confirm.item.criteria.items.map((each) => (
                      <li key={each}>{each}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {problem === null ? null : (
              <p role="alert" className="text-sm text-destructive">
                {problem}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setConfirm(undefined)}>
                {confirm.press === "cancel" ? "Keep it" : "Leave it"}
              </Button>
              <Button
                size="sm"
                variant={confirm.press === "cancel" ? "destructive" : "default"}
                disabled={busy}
                onClick={() => void press(confirm.press, confirm.press === "cancel" ? {} : { seen: { goal: confirm.item.goal?.version ?? 0, criteria: confirm.item.criteria?.version ?? 0 } })}
              >
                {confirm.press === "cancel" ? "Cancel it" : confirm.press === "start" ? "Start" : "Take over"}
              </Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </header>
  );
}

/** What GitHub says of a pull request: the panel a task's sheet has. */
function OnGitHub({ item }: { item: WorkItem<PullRequestFacts> }) {
  const { looks, look } = usePullRequestLooks();
  const number = Number(numberOfItem(item.key));
  if (item.facts === null || Number.isNaN(number)) return null;
  return <PullRequestPanel pr={{ number, url: item.facts.url }} looks={looks} look={look} />;
}

/** Each milestone, with the rounds it has run and what was last said of the one it's at. */
function Milestones({ item, type }: { item: WorkItem; type: ItemType | undefined }) {
  if (type === undefined || type.milestones.length === 0) return null;
  const at = type.milestones.findIndex(({ name }) => name === item.milestone);
  return (
    <Part title="Milestones">
      <ol className="flex flex-col gap-2 text-sm">
        {type.milestones.map(({ name, rounds }, n) => {
          const ran = item.rounds[name] ?? 0;
          const here = n === at && isOpenItem(item);
          const said = item.judged?.milestone === name ? item.judged : null;
          const left = item.movedOn[name];
          return (
            <li key={name} data-milestone={name} aria-current={here ? "step" : undefined} className="flex flex-col">
              <span className={cn(here ? "font-medium" : "text-text-2")}>
                {milestoneLabel(name)}
                {ran === 0 ? null : <span className="font-normal text-text-3"> · round {ran} of {Math.max(rounds, ran)}</span>}
              </span>
              {left !== undefined ? <span className="text-xs text-text-2">Gone on without: {left}</span> : said !== null ? <span className="text-xs text-text-2">{said.verdict === "met" ? "Met" : "Not yet"}: {said.reason}</span> : null}
            </li>
          );
        })}
      </ol>
    </Part>
  );
}

const VERDICTS = { met: { Icon: CircleCheckIcon, tone: "text-success-text", word: "Met" }, notYet: { Icon: CircleXIcon, tone: "text-destructive", word: "Not yet" }, cantBeMet: { Icon: BanIcon, tone: "text-destructive", word: "Can't be met" } } as const;

/** How anyone can tell it's done, each with what the finished work was last found to be. */
function Criteria({ item, fixed }: { item: WorkItem; fixed: boolean }) {
  const items = item.criteria?.items ?? [];
  if (items.length === 0 && fixed) return null;
  return (
    <Editable title="Criteria" value={items.join("\n")} item={item} fixed={fixed} note="One a line." save={(text) => ({ criteria: linesOf(text) })}>
      {items.length === 0 ? (
        <p className="text-sm text-text-3">None yet.</p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {items.map((each) => {
            const result = item.results.find(({ criterion, counts }) => counts && criterion === each);
            const look = result === undefined ? { Icon: CircleDashedIcon, tone: "text-text-3", word: "Not looked at yet" } : VERDICTS[result.verdict];
            return (
              <li key={each} data-criterion={result?.verdict ?? "open"} className="flex items-start gap-2">
                <look.Icon role="img" aria-label={look.word} className={cn("mt-0.5 size-4 shrink-0", look.tone)} />
                <span className="flex min-w-0 flex-col">
                  {each}
                  {result === undefined || result.reason === "" ? null : <span className="text-xs text-text-2">{result.reason}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Editable>
  );
}

const TASK_WORDS: Readonly<Record<string, string>> = { queued: "Queued", active: "Running", running: "Running", in_progress: "Running", done: "Done", completed: "Done", failed: "Failed", errored: "Failed", cancelled: "Cancelled" };

/** The user's own tasks for it, and a line for each that's somebody else's, which only they can open. */
function Tasks({ item, me, openTask }: { item: WorkItem; me: string } & Pick<Opens, "openTask">) {
  const tasks = useItemTasks()?.filter(({ items }) => items.some(({ type, key }) => type === item.type && key === item.key)) ?? [];
  const others = Object.entries(item.filed).flatMap(([line, filing]) => ("task" in filing && filing.by !== me ? [{ line, by: filing.by }] : []));
  if (tasks.length === 0 && others.length === 0) return null;
  return (
    <Part title="Tasks">
      <ul className="flex flex-col gap-1 text-sm">
        {tasks.map(({ task, session, title, status }) => (
          <li key={`${session}:${task}`}>
            <button type="button" data-item-task={task} onClick={() => openTask({ sessionId: session, taskId: task })} className="flex w-full items-baseline gap-2 rounded-md px-2 py-1 -mx-2 text-left hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
              <span className="min-w-0 flex-1">{title}</span>
              <span className="shrink-0 text-xs text-text-2">{TASK_WORDS[status] ?? status}</span>
            </button>
          </li>
        ))}
        {others.map(({ line, by }) => (
          <li key={line} className="flex items-baseline gap-2 text-text-2">
            <span className="min-w-0 flex-1">{line}</span>
            <span className="shrink-0 text-xs">{by}'s task</span>
          </li>
        ))}
      </ul>
    </Part>
  );
}

type Link = WorkItem["links"][number];
/** What a link says of the item at its other end: one this item names, and one that names it. */
const NAMES: Record<Link["link"], string> = { parent: "This is for it", blockedBy: "This waits on it", relates: "Related" };
const NAMED_BY: Record<Link["link"], string> = { parent: "Under this", blockedBy: "Waits on this", relates: "Related" };

/** What it touches, and a way to add to it. */
function Links({ item, list, onOpen }: { item: WorkItem; list: WorkItemList | undefined; onOpen: (ref: WorkItemRef) => void }) {
  const { act, busy, problem } = useItemActions();
  const [adding, setAdding] = useState<Link["link"]>();
  const link = (name: Link["link"], to: WorkItemRef, remove = false) =>
    void act("link", { type: item.type, key: item.key, link: name, to: { type: to.type, key: to.key }, ...(remove ? { remove } : {}) }).then((done) => done !== undefined && setAdding(undefined));
  const entry = (other: Link, says: string, remove?: () => void) => (
    <li key={`${says}:${itemIdOf(other)}`} className="flex items-baseline gap-2">
      <button type="button" data-item-link={itemIdOf(other)} onClick={() => onOpen(other)} className="min-w-0 flex-1 rounded-sm text-left hover:underline focus-visible:outline-2 focus-visible:outline-ring">
        {titleOfItem(other)}
      </button>
      <span className="shrink-0 text-xs text-text-2">{says}</span>
      {remove === undefined ? null : (
        <button type="button" disabled={busy} aria-label={`Unlink ${titleOfItem(other)}`} onClick={remove} className={cn(PENCIL, "self-center")}>
          <XIcon aria-hidden className="size-3.5" />
        </button>
      )}
    </li>
  );
  const id = itemIdOf(item);
  const open = isOpenItem(item);
  return (
    <Part
      title="Touches"
      actions={
        !open || adding !== undefined ? null : (
          <button type="button" aria-label="Link another item" onClick={() => setAdding("relates")} className={PENCIL}>
            <PlusIcon aria-hidden className="size-3.5" />
          </button>
        )
      }
    >
      {item.links.length + item.linkedFrom.length === 0 ? <p className="text-sm text-text-3">Nothing yet.</p> : null}
      <ul className="flex flex-col gap-1 text-sm">
        {item.links.map((each) => entry(each, NAMES[each.link], open ? () => link(each.link, each, true) : undefined))}
        {item.linkedFrom.map((each) => entry(each, NAMED_BY[each.link]))}
      </ul>
      {adding === undefined ? null : (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <select aria-label="How it's linked" value={adding} onChange={(e) => setAdding(e.target.value as Link["link"])} className={field}>
            <option value="relates">Related to</option>
            <option value="blockedBy">Waits on</option>
            <option value="parent">Is for</option>
          </select>
          <select aria-label="Which item" value="" disabled={busy} onChange={(e) => link(adding, refOf(e.target.value)!)} className={cn(field, "min-w-0 flex-1")}>
            <option value="">Choose an open item</option>
            {(list?.open ?? [])
              .filter((each) => itemIdOf(each) !== id)
              .map((each) => (
                <option key={itemIdOf(each)} value={itemIdOf(each)}>
                  {titleOfItem(each)}
                </option>
              ))}
          </select>
          <Button size="sm" variant="ghost" onClick={() => setAdding(undefined)}>
            Close
          </Button>
        </div>
      )}
      {problem === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </Part>
  );
}

/** What changed and who did it, the latest first. */
function History({ item, open = false }: { item: WorkItem; open?: boolean }) {
  const [shown, setShown] = useState(open);
  const now = useNow();
  return (
    <PanelSection id="item-history" section="history" label="History" count={item.history.length} open={shown} onToggle={() => setShown(!shown)}>
      <ol className="flex flex-col gap-1.5 text-sm">
        {[...item.history].reverse().map(({ by, at, what }, n) => (
          <li key={item.history.length - n} className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1">
              {by === null ? null : <span className="text-text-2">{by} </span>}
              {what}
            </span>
            <time dateTime={at} className="shrink-0 font-mono text-xs text-text-3">
              {age(Date.parse(at), now)}
            </time>
          </li>
        ))}
      </ol>
    </PanelSection>
  );
}

/** The talk with its orchestrator: read only once it's opened. */
function Conversation({ item, me }: { item: WorkItem; me: string }) {
  const [shown, setShown] = useState(false);
  return (
    <PanelSection id="item-conversation" section="conversation" label="Conversation" count="" open={shown} onToggle={() => setShown(!shown)}>
      <Talk item={item} me={me} />
    </PanelSection>
  );
}

function Talk({ item, me }: { item: WorkItem; me: string }) {
  const { client, pollIntervalMs } = useAppClient();
  const talk = useView(workItemConversationView, { type: item.type, key: item.key }, { client, pollIntervalMs }).value;
  const feed = useSessionFeed(talk?.session ?? null, { client });
  const renderers = useLineRenderers();
  const team = useTeam();
  const { act, busy, problem } = useItemActions();
  const [words, setWords] = useState("");
  if (talk === undefined) return <Loading label="Loading the conversation" />;
  const nameOf = (id: string) => {
    const found = team?.find((each) => each.id === id);
    return found === undefined ? id : displayName(found);
  };
  const lines = conversationLines((feed?.items ?? []) as readonly OutputItem[], [], { renderers });
  const send = () => void act("message", { type: item.type, key: item.key, text: words.trim() }).then((sent) => sent !== undefined && setWords(""));
  return (
    <div className="flex flex-col gap-3">
      <Steps lines={lines} nameOf={nameOf} empty={talk === null ? "You haven't run it, so there's no conversation with it yet." : "Nothing said yet."} />
      {item.holder === me ? (
        <NoteBox words={words} setWords={setWords} label="Message its orchestrator" placeholder="Say what should go differently" pending={busy} error={problem} send={send}>
          <Button size="sm" disabled={busy || words.trim() === ""} onClick={send}>
            Send
          </Button>
        </NoteBox>
      ) : (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-text-2">{!isOpenItem(item) ? "It's closed, so nobody is there to read a message." : item.holder === null ? "Nobody runs it, so nobody is there to read a message." : `${item.holder} runs it. Ask them, or take it over.`}</p>
          {isOpenItem(item) && item.holder === null && !item.blocked && (item.forUser ?? me) === me ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void act("press", { type: item.type, key: item.key, press: "start" })}>
              Start it
            </Button>
          ) : null}
          {problem === null ? null : <p role="alert" className="text-sm text-destructive">{problem}</p>}
        </div>
      )}
    </div>
  );
}
