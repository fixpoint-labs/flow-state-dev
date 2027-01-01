/** A made-up hub, a week into planning a small product, so that the screens can be tried with nothing kept. */
import type { Capture, Chart, Desk, Note, Work } from "./rules";

const DAY = 24 * 60 * 60_000;

export function sample(now: number): { captures: Capture[]; notes: Note[]; work: Work[]; last: Desk["last"]; chart: Pick<Chart, "topics" | "links"> } {
  const capture = (n: number, kind: Capture["kind"], ago: number, text: string, situation: string, more: Partial<Capture> = {}): Capture => ({
    id: `sample-c${n}`, kind, text, situation, conversation: "", topic: "", by: "you", name: "You", at: Math.round(now - ago * DAY), occurred: null, state: "waiting", notes: [], why: "", sample: true, ...more,
  });
  const note = (n: number, type: Note["type"], ago: number, title: string, about: string, tags: string[], body: string, sources: number[], links: number[], more: Partial<Note> = {}): Note => ({
    id: `sample-n${n}`, title, type, about, tags, body, links: links.map((one) => `sample-n${one}`), sources: sources.map((one) => `sample-c${one}`), made: Math.round(now - 6 * DAY), changed: Math.round(now - ago * DAY), by: "librarian", version: 1, past: [], confirmed: false, sample: true, ...more,
  });
  const filed = (...notes: number[]): Partial<Capture> => ({ state: "filed", notes: notes.map((one) => `sample-n${one}`) });
  const first = "The booking app costs **€12 a month**, one plan.\n\n- One price is easier to explain on the phone.\n- Studios with one teacher are the first customers.";
  return {
    captures: [
      capture(1, "decision", 0.05, "Let's drop the calendar sync from the first version. Two of the three studios don't use Google Calendar at all.", "Going over what has to be ready for the pilot."),
      capture(2, "thought", 0.2, "Maybe the reminder should go out the evening before and not in the morning. Lena said her early class forgets.", "After a call with Lena.", { by: "outside", name: "Claude", topic: "Pilot feedback" }),
      capture(3, "goal", 0.4, "I want three studios paying before the end of March.", "", { by: "reply", name: "Chief of Staff" }),
      capture(4, "decision", 5, "One plan, 12 euros a month. I don't want to explain tiers on the phone.", "Working out pricing.", filed(1)),
      capture(5, "decision", 1.2, "Yearly for 120 as well. Two people asked for an invoice they only have to deal with once.", "After the second demo.", filed(1)),
      capture(6, "memory", 3, "Lena runs Studio Nord, two rooms, 80 regulars. She keeps the waiting list on paper and hates it.", "First call with Lena.", filed(2, 3)),
      capture(7, "topic", 2, "Look at how other small booking tools handle no-shows. Some charge a card, some block the next booking.", "Lena asked what happens when somebody doesn't turn up.", filed(3)),
      capture(8, "thought", 2.1, "testing testing", "", { state: "aside", why: "Only a test." }),
    ],
    notes: [
      note(1, "decision", 1, "Pricing", "One plan at €12 a month, or €120 a year.", ["pricing", "launch"], "The booking app has **one plan: €12 a month or €120 a year**.\n\n- One price is easier to explain on the phone than tiers.\n- The yearly price came later: two people wanted a single invoice for the year.\n- Studios with one teacher are the first customers.", [5, 4], [3], {
        version: 2,
        past: [{ version: 1, title: "Pricing", body: first, at: Math.round(now - 5 * DAY), by: "librarian" }],
      }),
      note(2, "person", 3, "Lena, Studio Nord", "Runs a studio with two rooms and 80 regulars. In the pilot.", ["pilot", "customer"], "Lena runs **Studio Nord**: two rooms, about 80 regulars.\n\nShe keeps the waiting list on paper, and hates it. She is in the pilot.", [6], [3]),
      note(3, "topic", 2, "Waiting lists and no-shows", "What studios need when a class is full, or somebody doesn't turn up.", ["product", "pilot"], "## Waiting list\n\nStudio Nord keeps it on paper today. Moving up by itself when a place opens is what they want most.\n\n## No-shows\n\nOpen question. Other tools either charge a card or block the next booking.", [7, 6], [2]),
      note(4, "goal", 6, "What the pilot has to show", "Three studios run their real classes on it for a month.", ["pilot", "launch"], "- Three studios use it for **all** their classes for a month.\n- Nobody goes back to paper.\n- I can set up a new studio in under an hour.", [], [2, 1], { by: "you" }),
      note(5, "topic", 2.5, "Reminders", "When a reminder goes out, and what it says.", ["product"], "Lena's early class forgets, so a reminder the evening before may work better than one in the morning. Not decided.", [], []),
      note(6, "decision", 4, "Phone first", "Studios book on a phone, at the desk, between two classes.", ["product"], "Every screen has to work with one hand on a phone. The desk computer comes second.", [], []),
      note(7, "person", 3.5, "Studio Süd", "One teacher, 35 regulars. The second studio in the pilot.", ["pilot", "customer"], "One teacher and 35 regulars. Wants **one invoice a year** and no subscription to think about.", [], []),
      note(8, "memory", 4.5, "What setting up a studio takes", "An hour and ten minutes the first time, most of it importing regulars.", ["pilot"], "The first setup took an hour and ten minutes. Typing in the regulars took forty of them.", [], []),
      note(9, "topic", 1.5, "How other tools charge", "Most charge by the number of teachers, from €29 a month.", ["pricing", "market"], "Found while comparing seven booking tools: five charge by teacher, and the cheapest starts at €29 a month.", [], []),
    ],
    work: [
      { id: "sample-w1", title: "Compare how small booking tools handle no-shows", goal: "Say which small booking tools charge a card for a no-show, which block the next booking, and what their customers say about it. Studios with one or two rooms are the ones that matter.", who: "", captures: ["sample-c7"], at: Math.round(now - 1.9 * DAY), state: "open", task: null, sample: true },
      { id: "sample-w2", title: "Send the two pilot studios their yearly invoice", goal: "Both get one invoice of €120 for the year.", who: "", captures: ["sample-c5"], at: Math.round(now - 1 * DAY), state: "done", task: null, sample: true },
    ],
    last: { at: Math.round(now - 1 * DAY), captures: 2, aside: 0, notes: [{ id: "sample-n1", title: "Pricing", fresh: false }], work: 1, trouble: "" },
    chart: {
      topics: [
        { id: "sample-t1", name: "Pilot", notes: ["sample-n4", "sample-n2", "sample-n7", "sample-n8"], own: true },
        { id: "sample-t2", name: "Product", notes: ["sample-n3", "sample-n5", "sample-n6"], own: true },
        { id: "sample-t3", name: "Money", notes: ["sample-n1", "sample-n9"], own: true },
      ],
      links: [
        { a: "sample-n2", b: "sample-n3", why: "Lena's paper waiting list is where this began" },
        { a: "sample-n4", b: "sample-n1", why: "The pilot has to show that studios pay this price" },
        { a: "sample-n7", b: "sample-n1", why: "Their wish for one invoice led to the yearly price" },
        { a: "sample-n9", b: "sample-n1", why: "Others charge by teacher, this is one price" },
        { a: "sample-n2", b: "sample-n5", why: "Lena's early class is the one that forgets" },
        { a: "sample-n8", b: "sample-n4", why: "The setup has to get under an hour" },
      ],
    },
  };
}
