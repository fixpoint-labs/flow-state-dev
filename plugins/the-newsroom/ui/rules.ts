/**
 * The rules of the newsroom: the desks, what each may do with a story, and when one goes back.
 *
 * Pure, and shared: the server (`kit/`) applies an edit here to the stored stories, and the sample
 * plays through the same rules in the page. It lives in `ui/` because a screen can't import from `kit/`.
 */

/** The desks, in the order a story takes them. */
export const DESKS = ["pitch", "report", "write", "check", "copy"] as const;
export type Desk = (typeof DESKS)[number];
/** Where a story is: on a desk, or finished and with the user. */
export type Place = Desk | "done";

/** Each desk: the step on the route, who sits there, the teammate's id and what it does while it has a story. */
export const DESK: Readonly<Record<Desk, { step: string; who: string; worker: string; doing: string }>> = {
  pitch: { step: "Pitch", who: "Pitch editor", worker: "teammates.the-newsroom-pitch", doing: "is finding the angle" },
  report: { step: "Report", who: "Reporter", worker: "teammates.the-newsroom-reporter", doing: "is gathering facts" },
  write: { step: "Write", who: "Story writer", worker: "teammates.the-newsroom-writer", doing: "is writing the draft" },
  check: { step: "Fact-check", who: "Fact-checker", worker: "teammates.the-newsroom-checker", doing: "is checking every fact" },
  copy: { step: "Copy-edit", who: "Copy editor", worker: "teammates.the-newsroom-copy", doing: "is tidying the words" },
};

export interface Fact {
  readonly id: string;
  readonly text: string;
  /** Where it comes from: an address, a file's path, or "You told me". */
  readonly source: string;
  /** What the fact-checker found, once it looked. */
  readonly check: { readonly holds: boolean; readonly note: string } | null;
}
/** One time a story was sent back. */
export interface Return {
  readonly from: Desk | "you";
  readonly to: Desk;
  /** The words of the draft it is about, exactly as they stood. Empty when there was no draft. */
  readonly quote: string;
  readonly reason: string;
  /** What the desk it went to did about it. */
  readonly fix: string | null;
}
/** The start of the desk's turn. It belongs to one landing on a desk, so it is gone when the story moves. */
export interface Run {
  /** 1, then 2 for the one reminder. */
  readonly tries: number;
  /** When a window took the hand-over. */
  readonly at: number;
  /** The teammate's turn, once it was sent: how any window can watch it. */
  readonly sent: { readonly flow: string; readonly requestId: string } | null;
}
export interface Story {
  readonly id: string;
  readonly tip: string;
  readonly at: number;
  readonly place: Place;
  /** Goes up each time the story lands on a desk, so a late window can't start a desk it has left. */
  readonly landing: number;
  readonly run: Run | null;
  /** Why nobody is working on it: the user stopped it, or its desk couldn't finish. */
  readonly halt: { readonly by: "you" | "desk"; readonly why: string } | null;
  readonly pitch: { readonly headline: string; readonly angle: string; readonly questions: readonly string[] } | null;
  readonly facts: readonly Fact[];
  readonly draft: { readonly headline: string; readonly body: string; readonly by: "write" | "copy" } | null;
  readonly returns: readonly Return[];
  /** What a desk passed on unsettled. */
  readonly open: readonly { readonly desk: Desk; readonly text: string }[];
}
export interface Newsroom {
  /** Newest first. */
  readonly stories: readonly Story[];
  /** Goes up by one with every change, so a late read is told from a newer one. */
  readonly version: number;
}
/** A newsroom nobody has sent a tip to. */
export const EMPTY: Newsroom = { stories: [], version: 0 };

/** How much of each a newsroom holds. `returns` is how often teammates may send one story back. */
export const MOST = { stories: 12, running: 3, facts: 8, questions: 4, returns: 3, tries: 2 } as const;
/** How long each text may be, in characters. */
export const LONGEST = { tip: 400, headline: 90, angle: 240, question: 140, fact: 240, source: 300, body: 4000, quote: 160, reason: 200, fix: 200, note: 200 } as const;
/** How long a window has to start a teammate before another may, in milliseconds. */
export const PATIENCE = 20_000;

export type NewFact = Pick<Fact, "text" | "source">;
/** What a desk hands on, by desk. */
export type HandOn =
  | { readonly desk: "pitch"; readonly headline: string; readonly angle: string; readonly questions: readonly string[] }
  | { readonly desk: "report"; readonly facts: readonly NewFact[] }
  | { readonly desk: "write" | "copy"; readonly headline: string; readonly body: string }
  | { readonly desk: "check"; readonly checks: readonly { readonly fact: string; readonly holds: boolean; /** The draft says nothing about it. */ readonly unused?: boolean; readonly note?: string }[] };

export type Edit =
  | { readonly do: "send"; readonly id: string; readonly tip: string }
  /** A window takes the start of the desk's turn. `after` is the turn it saw end, or null for the first. */
  | { readonly do: "take"; readonly id: string; readonly landing: number; readonly after: string | null }
  | { readonly do: "sent"; readonly id: string; readonly landing: number; readonly flow: string; readonly requestId: string }
  /** The desk's turn ended, or never started, with the story still there. */
  | { readonly do: "stall"; readonly id: string; readonly landing: number; readonly after: string | null; readonly why: string }
  | { readonly do: "stop"; readonly id: string }
  | { readonly do: "resume"; readonly id: string }
  | { readonly do: "change"; readonly id: string; readonly to: "report" | "write"; readonly reason: string }
  | { readonly do: "remove"; readonly id: string }
  | { readonly do: "handOn"; readonly id: string; readonly fix?: string; readonly open?: string; readonly work: HandOn }
  | { readonly do: "sendBack"; readonly id: string; readonly from: Desk; readonly to: string; readonly quote?: string; readonly reason: string };

/** An edit the rules turned down, in words for whoever made it. */
export class Refused extends Error {}
const refuse = (why: string): never => {
  throw new Refused(why);
};

const oneLine = (text: string) => text.replaceAll("**", "").replace(/\s+/g, " ").trim();
/** `text` on one line, or a refusal when there is none or too much. Never cut: half a reason is a wrong one. */
function words(text: string | undefined, what: keyof typeof LONGEST, name: string): string {
  const line = oneLine(text ?? "");
  if (line === "") refuse(`${name} needs a few words.`);
  if (line.length > LONGEST[what]) refuse(`${name} is too long: ${line.length} characters, and ${LONGEST[what]} fit.`);
  return line;
}
/** A story's text: paragraphs of plain words. */
function paragraphs(text: string): string {
  const body = text
    .replaceAll("**", "")
    .split(/\n\s*\n/)
    .map((part) => part.replace(/^\s*#+\s*/, "").replace(/\s+/g, " ").trim())
    .filter((part) => part !== "")
    .join("\n\n");
  if (body === "") refuse("The story has no text.");
  if (body.length > LONGEST.body) refuse(`The story is too long: ${body.length} characters, and ${LONGEST.body} fit.`);
  return body;
}

const plain = (text: string) => text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/\u00a0/g, " ");
/** Where `quote` stands in `text`, whatever kind of quotation marks, dashes and spaces either uses. */
export function locate(text: string, quote: string): readonly [number, number] | null {
  const wanted = plain(oneLine(quote)).replace(/^"(.+)"$/, "$1");
  if (wanted === "") return null;
  const found = new RegExp(wanted.split(" ").map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+")).exec(plain(text));
  return found === null ? null : [found.index, found.index + found[0].length];
}

export const inPlay = (story: Story) => story.place !== "done";
/** The send-backs teammates have made since the user last asked for a change: what the limit counts. */
export const sentBack = (story: Story) => story.returns.reduce((count, one) => (one.from === "you" ? 0 : count + 1), 0);
/** The send-backs the desk that has the story still has to answer. */
export const owed = (story: Story) => story.returns.filter((one) => one.to === story.place && one.fix === null);
export const next = (desk: Desk): Place => DESKS[DESKS.indexOf(desk) + 1] ?? "done";
export const nameOf = (who: Desk | "you") => (who === "you" ? "You" : DESK[who].who);

/** Put `story` on `place`, with nobody started on it yet. */
const land = (story: Story, place: Place): Story => ({ ...story, place, landing: story.landing + 1, run: null, halt: null });
/** Refuse unless `desk` has the story now. */
function mustHave(story: Story, desk: Desk): void {
  if (story.halt?.by === "you") refuse("The user stopped this story. Leave it.");
  if (story.place !== desk) refuse(story.place === "done" ? "This story is finished." : `This story isn't on your desk. ${DESK[story.place].who} has it.`);
}

function handOn(story: Story, edit: Extract<Edit, { do: "handOn" }>): Story {
  const { work } = edit;
  mustHave(story, work.desk);
  const owing = owed(story);
  if (owing.length > 0 && oneLine(edit.fix ?? "") === "") refuse(`Say in \`fix\` what you did about this: “${owing.at(-1)!.reason}”`);
  const fix = owing.length > 0 ? words(edit.fix, "fix", "The fix") : null;
  // Only the reporter may pass on a gap while the story can still go back. The other desks would repeat it, and have a better way.
  if (work.desk !== "report" && sentBack(story) < MOST.returns && oneLine(edit.open ?? "") !== "")
    refuse("This story can still be sent back. Do that if something is wrong. If the reporter has already said what is missing, hand it on without `stillOpen`.");
  const note = oneLine(edit.open ?? "") === "" ? [] : [{ desk: work.desk, text: words(edit.open, "note", "The open point") }];
  const moved = land(
    {
      ...story,
      returns: story.returns.map((one) => (owing.includes(one) ? { ...one, fix } : one)),
      // A desk that passes it on again says afresh what is open.
      open: [...story.open.filter((one) => one.desk !== work.desk), ...note],
    },
    next(work.desk),
  );
  switch (work.desk) {
    case "pitch": {
      if (work.questions.length === 0 || work.questions.length > MOST.questions) refuse(`A pitch asks 1 to ${MOST.questions} questions.`);
      return {
        ...moved,
        pitch: { headline: words(work.headline, "headline", "The headline"), angle: words(work.angle, "angle", "The angle"), questions: work.questions.map((one) => words(one, "question", "A question")) },
      };
    }
    case "report": {
      if (work.facts.length === 0) refuse("File at least one fact, or send the story back to pitch and say why there is none.");
      if (work.facts.length > MOST.facts) refuse(`A story takes at most ${MOST.facts} facts. File the ones it needs.`);
      return { ...moved, facts: work.facts.map((one, i) => ({ id: `f${i + 1}`, text: words(one.text, "fact", `Fact ${i + 1}`), source: words(one.source, "source", `The source of fact ${i + 1}`), check: null })) };
    }
    case "check": {
      const facts = story.facts.flatMap((fact): Fact[] => {
        const found = work.checks.find((one) => one.fact === fact.id) ?? refuse(`You haven't said whether ${fact.id} holds: “${fact.text}”`);
        // A wrong fact the story doesn't use is dropped with it. One it does use goes back while it still can.
        if (!found.holds && found.unused === true) return [];
        if (!found.holds && sentBack(story) < MOST.returns)
          refuse(`${fact.id} doesn't hold, and this story can still be sent back. Send it back with the words of the draft that rest on it, or say it is \`unused\` when the draft says nothing about it.`);
        return [{ ...fact, check: { holds: found.holds, note: found.holds && oneLine(found.note ?? "") === "" ? "" : words(found.note, "note", `The note on ${fact.id}`) } }];
      });
      return { ...moved, facts };
    }
    default:
      return { ...moved, draft: { headline: words(work.headline, "headline", "The headline"), body: paragraphs(work.body), by: work.desk } };
  }
}

function sendBack(story: Story, edit: Extract<Edit, { do: "sendBack" }>): Story {
  mustHave(story, edit.from);
  const to = DESKS.find((desk) => desk === edit.to);
  if (to === undefined || DESKS.indexOf(to) >= DESKS.indexOf(edit.from)) return refuse(edit.from === "pitch" ? "Pitch is the first desk." : `Send it to a desk before yours: ${DESKS.slice(0, DESKS.indexOf(edit.from)).join(", ")}.`);
  if (sentBack(story) >= MOST.returns) refuse(`This story has been sent back ${MOST.returns} times, which is the limit. Hand it on, and say in \`stillOpen\` what isn't settled.`);
  const about = oneLine(edit.quote ?? "");
  // From the check on there is always a draft to point at. Before that, only when the story has been round already.
  const mustQuote = edit.from === "check" || edit.from === "copy";
  if (mustQuote && about === "") refuse("Give the exact words of the draft this is about, in `quote`.");
  let quote = "";
  if (about !== "" && story.draft !== null) {
    if (about.length > LONGEST.quote) refuse(`The quote is too long: ${about.length} characters, and ${LONGEST.quote} fit. Give only the words that are wrong.`);
    const place = locate(story.draft.body, about);
    if (place !== null) quote = oneLine(story.draft.body.slice(...place));
    else if (locate(story.draft.headline, about) !== null) quote = about;
    else if (mustQuote) refuse("Those words aren't in the draft. Copy them exactly as they stand there.");
  }
  return land({ ...story, returns: [...story.returns, { from: edit.from, to, quote, reason: words(edit.reason, "reason", "The reason"), fix: null }] }, to);
}

/** `room` after `edit`, made at `now`. Throws {@link Refused} when the rules turn it down. */
export function apply(room: Newsroom, edit: Edit, now: number): Newsroom {
  const version = room.version + 1;
  if (edit.do === "send") {
    if (room.stories.some((one) => one.id === edit.id)) refuse("That story is already in.");
    if (room.stories.filter(inPlay).length >= MOST.running) refuse(`The desks have ${MOST.running} stories already. Send this one in when one is finished.`);
    if (room.stories.length >= MOST.stories) refuse(`The newsroom keeps ${MOST.stories} stories. Remove one first.`);
    const story: Story = { id: edit.id, tip: words(edit.tip, "tip", "The tip"), at: now, place: "pitch", landing: 1, run: null, halt: null, pitch: null, facts: [], draft: null, returns: [], open: [] };
    return { stories: [story, ...room.stories], version };
  }
  const story = room.stories.find((one) => one.id === edit.id) ?? refuse("That story isn't in the newsroom any more.");
  if (edit.do === "remove") return { stories: room.stories.filter((one) => one !== story), version };
  const changed = (): Story => {
    switch (edit.do) {
      case "take": {
        const { run } = story;
        if (!inPlay(story) || story.halt !== null || story.landing !== edit.landing) return refuse("The story has moved on.");
        if (run === null && edit.after === null) return { ...story, run: { tries: 1, at: now, sent: null } };
        // The window that took it never sent anything.
        if (run !== null && run.sent === null && edit.after === null && now - run.at > PATIENCE) return { ...story, run: { ...run, at: now } };
        if (run !== null && run.sent !== null && run.sent.requestId === edit.after && run.tries < MOST.tries) return { ...story, run: { tries: run.tries + 1, at: now, sent: null } };
        return refuse("Another window has it.");
      }
      case "sent":
        if (story.landing !== edit.landing || story.run === null) refuse("The story has moved on.");
        return { ...story, run: { ...story.run!, sent: { flow: edit.flow, requestId: edit.requestId } } };
      case "stall":
        if (story.landing !== edit.landing || story.run === null || (story.run.sent?.requestId ?? null) !== edit.after || story.halt !== null) refuse("The story has moved on.");
        return { ...story, halt: { by: "desk", why: oneLine(edit.why).slice(0, 300) } };
      case "stop":
        if (!inPlay(story)) refuse("This story is finished.");
        return { ...story, halt: { by: "you", why: "" } };
      case "resume":
        if (!inPlay(story) || story.halt === null) refuse("Nothing is stopped here.");
        return land(story, story.place);
      case "change": {
        if (story.place !== "done") refuse("The story is still going round. Stop it or wait until it is finished.");
        if (room.stories.filter(inPlay).length >= MOST.running) refuse(`The desks have ${MOST.running} stories already. Send this one back when one is finished.`);
        return land({ ...story, returns: [...story.returns, { from: "you", to: edit.to, quote: "", reason: words(edit.reason, "reason", "Your note"), fix: null }] }, edit.to);
      }
      case "handOn":
        return handOn(story, edit);
      case "sendBack":
        return sendBack(story, edit);
    }
  };
  const after = changed();
  return { stories: room.stories.map((one) => (one === story ? after : one)), version };
}

/** What the page tells a teammate when a story lands on its desk. */
export function assignment(story: Story, reminder: boolean): string {
  if (story.place === "done") return "";
  if (reminder) return `The story is still on your desk (story ${story.id}). Finish your part now, then hand it on or send it back with your tools. Words alone don't move it.`;
  const back = owed(story).map((one) => `${nameOf(one.from)} sent it back to you: “${one.reason}”${one.quote === "" ? "" : ` It is about these words in the draft: “${one.quote}”.`}`);
  return [`A story is on your desk (story ${story.id}). The tip: “${story.tip}”.`, ...back, "Read it first, do your part, then hand it on."].join("\n");
}

/** A story's title: its newest headline, or the tip before it has one. */
export const titleOf = (story: Story) => story.draft?.headline ?? story.pitch?.headline ?? story.tip;

/** Who has the story and what is happening, in one line. */
export function nowOn(story: Story): string {
  if (story.place === "done") {
    const doubts = story.open.length + story.facts.filter((one) => one.check?.holds === false).length;
    return doubts === 0 ? "Finished" : `Finished. Check ${doubts === 1 ? "one thing" : "a few things"} first`;
  }
  const { who, doing } = DESK[story.place];
  if (story.halt !== null) return story.halt.by === "you" ? `You stopped it at ${who}` : `${who} got stuck`;
  return story.run?.sent ? `${who} ${owed(story).length > 0 ? "is fixing it" : doing}` : `${who} is up next`;
}
