/** The sample: one invented story, played through the newsroom's own rules. It lives in the page only. */
import { apply, type Edit, EMPTY, type HandOn, type Story } from "./rules";

const ID = "sample";
const TIP = "Harbor Bridge is opening again. Short piece for the neighborhood newsletter.";
const facts = (day: string, source: string) => [
  { text: `Harbor Bridge opens to cars and bikes on ${day}.`, source },
  { text: "It has been closed for repairs for 14 months.", source: "harbor.example/bridge/works" },
  { text: "The work replaced all 212 deck plates.", source: "harbor.example/bridge/works" },
];
const body = (day: string) =>
  [`Harbor Bridge reopens on ${day}, 14 months after it closed for repairs.`, "Cars and bikes can cross again from the first morning. Crews replaced all 212 plates of the bridge’s deck, some of them older than the harbor wall."].join("\n\n");

const hand = (work: HandOn, fix?: string): Edit => ({ do: "handOn", id: ID, work, fix });
const working: Edit[] = [
  { do: "send", id: ID, tip: TIP },
  hand({ desk: "pitch", headline: "Harbor Bridge is back", angle: "After 14 months of detours, the shortest way across the harbor opens again.", questions: ["Which day does it open, and to whom?", "What was repaired?"] }),
  hand({ desk: "report", facts: facts("Monday", "harbor.example/notices/last-spring") }),
  hand({ desk: "write", headline: "Harbor Bridge opens again on Monday", body: body("Monday") }),
];
const rest: Edit[] = [
  { do: "sendBack", id: ID, from: "check", to: "report", quote: "reopens on Monday", reason: "The city’s notice says Thursday. Monday comes from last spring’s notice, before the date moved." },
  hand({ desk: "report", facts: facts("Thursday", "harbor.example/notices/bridge-opening") }, "Right. The new notice says Thursday, so I use that one."),
  hand({ desk: "write", headline: "Harbor Bridge opens again on Thursday", body: body("Thursday") }),
  hand({ desk: "check", checks: ["f1", "f2", "f3"].map((fact) => ({ fact, holds: true })) }),
  hand({
    desk: "copy",
    headline: "Harbor Bridge opens again on Thursday",
    body: "Harbor Bridge reopens on Thursday, 14 months after it closed for repairs.\n\nCars and bikes can cross from the first morning. Crews replaced all 212 deck plates, some of them older than the harbor wall.",
  }),
];

/** The story at each step: with the fact-checker, sent back, fixed, and on to the end. */
export const FRAMES: readonly Story[] = (() => {
  let room = working.reduce((now, edit) => apply(now, edit, 0), EMPTY);
  // Everyone in the sample is at work the moment a story lands.
  const at = () => ({ ...room.stories[0]!, run: { tries: 1, at: 0, sent: { flow: "", requestId: "" } } });
  return [at(), ...rest.map((edit) => ((room = apply(room, edit, 0)), at()))];
})();
/** The step where the fact-checker has just sent it back. */
export const BOUNCED = 1;
