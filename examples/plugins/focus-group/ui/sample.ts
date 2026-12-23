/** The sample: an invoicing app, three releases in the past and a fourth ready to show. Written by hand, run by the same rules, never stored. */
import { PEOPLE } from "./people";
import { apply, type Feeling, type Group, monthOf, NO_GROUP, type Reply, type Show } from "./rules";

const DAY = 86_400_000;
/** The local day `ago` days before `now`. */
export function day(now: number, ago = 0): string {
  const date = new Date(now - ago * DAY);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}

const WORK: Readonly<Record<string, readonly [string, string]>> = {
  marge: ["Bookkeeper for three cafés", "sends 60 invoices on the last Friday of the month"],
  theo: ["Freelance developer", "bills eleven clients without touching the mouse"],
  ines: ["Caterer for local offices", "chases the ones who pay late"],
  walt: ["Piano teacher", "sends six invoices a month, carefully"],
  otto: ["Runs a repair shop", "invoices from the workshop, where the signal is bad"],
  bea: ["Wedding photographer", "sends deposits and final bills to couples"],
};

type Said = readonly [said: string, feeling: Feeling, ask?: readonly [topic: string, want: string], proof?: string];
const reply = ([said, feeling, ask, proof]: Said): Reply => ({ said, feeling, about: proof === undefined ? "absent" : "fixed", proof: proof ?? "", ask: ask === undefined ? null : { topic: ask[0], want: ask[1] } });

const AGO = [105, 70, 35, 0] as const;

function told(now: number): readonly { readonly show: Pick<Show, "id" | "name" | "date" | "kind" | "text">; readonly said: Readonly<Record<string, Said>> }[] {
  const on = AGO.map((ago) => day(now, ago));
  const [first, second, , today] = on.map(monthOf);
  const show = (i: number, name: string, text: string) => ({ id: `sample-${i}`, name, date: on[i]!, kind: "release" as const, text });
  return [
    {
      show: show(0, "Reminders", "Late payers now get a reminder by themselves, after 7, 14 or 30 days."),
      said: {
        marge: ["Seven, fourteen or thirty days. That is clear, and it is what I would have chosen.", "fine"],
        theo: ["reminders on a timer. good, one less tab", "fine"],
        ines: ["So it does my Friday afternoon for me? Lovely.", "keen"],
        walt: ["I set one, and I think it worked. Is there somewhere I can check?", "unsure"],
        otto: ["Fine until the signal drops. My spreadsheet works in the workshop.", "unsure", ["offline", "write an invoice without a signal"]],
        bea: ["My couples will pay on time and I never have to be the bad guy!", "keen"],
      },
    },
    {
      show: show(1, "Fresh colours", "Six new invoice templates, and search is twice as fast."),
      said: {
        marge: ["Six colours. What I need is my invoices in a file, for the accountant.", "unsure", ["export", "export my invoices to a file"]],
        theo: ["search is fast now. let me send all eleven in one go", "fine", ["batch sending", "send many invoices in one go"]],
        ines: ["Pretty. Does pretty get me paid sooner?", "fine"],
        walt: ["I chose the green one. Then I couldn't find the old one again.", "fine"],
        otto: ["Colours. I'd have been worried if it worked offline.", "unsure"],
        bea: ["The sage one is going on EVERY wedding from now on.", "keen"],
      },
    },
    {
      show: show(2, "Get paid faster", "Your customers can pay by card, straight from the invoice. The new dashboard shows what you're owed."),
      said: {
        marge: [`I have a note from ${second}: export. I see a dashboard.`, "unsure"],
        theo: ["card payments, sure. still sending eleven by hand btw", "fine"],
        ines: ["Paid by card, lovely. And what does each one cost me?", "unsure", ["card fees", "see the card fee before I send"]],
        walt: ["Sorry, what is a “dashboard”? Mine has a number on it and I don't know if it's good.", "unsure", ["plain words", "see what each number means"]],
        otto: [`I asked for offline in ${first}. I now ask the way people ask about the weather.`, "against"],
        bea: ["A couple paid me from the CAR on the way home from the wedding!", "keen"],
      },
    },
    {
      show: show(3, `The ${today} release`, "Dark mode. Invoices in eight languages. You can now send up to 100 invoices in one go. What each number on the dashboard means, in plain words."),
      said: {
        marge: [`You still haven't fixed export. I asked in ${second}.`, "against"],
        theo: ["eleven invoices, one go. took you long enough. we're good", "keen", undefined, "send up to 100 invoices in one go"],
        ines: ["Eight languages, and I still find out the card fee after it's gone. Who budgets like that?", "unsure"],
        walt: ["Oh! It says “money you're owed” now. So it was good news all along.", "keen", undefined, "What each number on the dashboard means, in plain words"],
        otto: [`Offline, asked for in ${first}, never seen. The spreadsheet sends its regards.`, "against"],
        bea: ["My cousin in Lisbon can finally READ her invoice. I sent it to her twice!", "keen"],
      },
    },
  ];
}

export const sampleShow = (now: number) => told(now)[3]!.show;
export const sampleReplies = (now: number): Readonly<Record<string, Reply>> => Object.fromEntries(Object.entries(told(now)[3]!.said).map(([who, said]) => [who, reply(said)]));

/** The group as it stands before the last release. */
export function sampleGroup(now: number): Group {
  const start = apply(NO_GROUP, { do: "start", product: "Tally, which sends invoices and chases late payers", people: PEOPLE.map(({ id }) => ({ id, job: WORK[id]![0], uses: WORK[id]![1], model: "" })) }, now);
  return told(now)
    .slice(0, 3)
    .reduce((held, { show, said }) => PEOPLE.reduce((group, { id }) => apply(group, { do: "answer", show: show.id, who: id, run: "sample", reply: reply(said[id]!) }, now), apply(held, { do: "show", show, run: "sample" }, now)), start);
}
