/** The Office (`teammates.sheets`): the request box, the drawn office under it, and the desk you opened. */
import { type Dispatch, type FormEvent, type RefObject, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorText, type Links, messageTeammate, usePageClient, useReducedMotion, useStartAtTop } from "./shared/page";
import { Button, FullWindow, Loading, Problem, SampleNote } from "./shared/parts";
import { type Office, PresenceOf, useKept, useOffice } from "./api";
import { DeskPanel } from "./panel";
import { type Facts, type Flight, headline, LEAD } from "./rules";
import { SAMPLE_ANSWER, SAMPLE_REQUEST, useSample } from "./sample";
import { Stage, useDesks } from "./stage";
import "./the-office.css";

export default function OfficeSheet(links: Links) {
  const office = useOffice();
  const [sample, setSample] = useState(false);
  const [size, setSize] = useKept("the-office.size", "sheet");
  const full = size === "full";
  const top = useStartAtTop();
  const { facts, failed, refresh, setPresence } = office;
  // Kept up here so they last when the office moves into the full window and back.
  const opened = useOpenDesk();
  const request = useState<Request>();
  const body = (
    <>
      {failed === undefined ? null : <Problem onRetry={refresh}>{facts === undefined ? "The office didn't load." : "This may be out of date. Teammates isn't answering."}</Problem>}
      {sample ? (
        <SampleOffice full={full} onEnd={() => setSample(false)} />
      ) : facts === undefined ? (
        failed === undefined ? <Loading label="Loading the office" /> : null
      ) : (
        <RealOffice office={office} facts={facts} opened={opened} request={request} full={full} onFull={() => setSize("full")} onSample={() => setSample(true)} {...links} />
      )}
    </>
  );
  return (
    <div className="of-root" ref={top}>
      {facts?.team.map((one) => <PresenceOf key={one.id} worker={one.id} onChange={setPresence} />)}
      {full ? (
        <>
          <p className="of-elsewhere">The office is open over the whole window.</p>
          <FullWindow title="The Office" onClose={() => setSize("sheet")}>
            {body}
          </FullWindow>
        </>
      ) : (
        body
      )}
    </div>
  );
}

/** Which desk is open, and the way back to it for the keyboard. */
function useOpenDesk() {
  const [open, setOpen] = useState<string>();
  const opener = useRef<HTMLElement>(null);
  const choose = useCallback((id: string, from: HTMLElement) => {
    opener.current = from;
    setOpen((now) => (now === id ? undefined : id));
  }, []);
  const close = useCallback(() => {
    setOpen(undefined);
    // The keyboard goes back to the desk it came from.
    if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
  }, []);
  return { open, setOpen, choose, close };
}

/** A request made here: on its way to Chief of Staff, or being worked on. */
type Request = { readonly flight?: Flight; readonly stage: "sent" | "busy" };
interface RealProps extends Links {
  readonly office: Office;
  readonly facts: Facts;
  readonly opened: ReturnType<typeof useOpenDesk>;
  readonly request: [Request | undefined, Dispatch<SetStateAction<Request | undefined>>];
  readonly full: boolean;
  readonly onFull: () => void;
  readonly onSample: () => void;
}
function RealOffice({ office, facts, opened, request: [asked, setAsked], full, onFull, onSample, ...links }: RealProps) {
  const still = useReducedMotion();
  const { desks, air, land, now } = useDesks(facts, still);
  const { open, setOpen, choose, close } = opened;
  const doorway = useRef<HTMLFormElement>(null);
  const lead = desks.find((desk) => desk.who.id === LEAD);
  const busy = lead !== undefined && lead.state !== "free";
  // When the request you made here is through, its answer opens on Chief of Staff's desk.
  useEffect(() => {
    if (asked === undefined) return;
    if (asked.stage === "sent") {
      if (busy) setAsked((was) => was && { ...was, stage: "busy" });
      return;
    }
    if (busy) return;
    const timer = setTimeout(() => {
      setAsked(undefined);
      setOpen((now) => now ?? LEAD);
    }, 1_500);
    return () => clearTimeout(timer);
  }, [asked, busy, setOpen]);
  const flying = useMemo(() => (asked?.flight === undefined ? air : [asked.flight, ...air]), [asked, air]);
  const onLand = useCallback((key: string) => (key.startsWith("ask/") ? setAsked((was) => was && { stage: was.stage }) : land(key)), [land]);
  const chosen = desks.find((desk) => desk.who.id === open);
  const panel = chosen === undefined ? null : <DeskPanel key={chosen.who.id} desk={chosen} team={facts.team} presence={office.presence[chosen.who.id]} now={now} onOpen={setOpen} onClose={close} {...links} />;
  return (
    <div className="of-office" data-full={full || undefined}>
      <div className="of-main">
        <header className="of-top">
          <h2>{headline(desks)}</h2>
          <Button look="quiet" onClick={onSample}>
            Watch a sample
          </Button>
          {full ? null : (
            <Button className="of-wide-only" onClick={onFull}>
              Full window
            </Button>
          )}
        </header>
        {lead === undefined ? (
          <p className="of-quiet">Chief of Staff isn’t on your team, so there is nobody to hand out work. Press a desk to ask that teammate directly.</p>
        ) : (
          <RequestBox
            form={doorway}
            conversation={office.presence[LEAD]?.conversation}
            onSent={(title) => setAsked({ stage: "sent", ...(still ? {} : { flight: { key: `ask/${Date.now()}`, title, from: "you", to: LEAD, kind: "handout" } }) })}
          />
        )}
        <Stage desks={desks} air={flying} onLand={onLand} now={now} chosen={open} onChoose={choose} doorway={doorway} panel={full ? null : panel} />
      </div>
      {full ? panel : null}
    </div>
  );
}

function RequestBox({ form, conversation, onSent }: { form: RefObject<HTMLFormElement | null>; conversation: string | undefined; onSent: (title: string) => void }) {
  const client = usePageClient();
  const [text, setText] = useKept("the-office.request", "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const send = async (event: FormEvent) => {
    event.preventDefault();
    const message = text.trim();
    if (message === "" || busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      await messageTeammate(client, LEAD, message, conversation);
      setText("");
      onSent(message);
    } catch (error) {
      setProblem(`Chief of Staff didn't get that. ${errorText(error)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <form ref={form} className="of-request" onSubmit={(event) => void send(event)}>
        <label htmlFor="of-request">Hand the team something big and watch the lamps come on.</label>
        <input id="of-request" className="of-field" placeholder="Compare our three rivals, then draft a post about it" value={text} onChange={(event) => setText(event.target.value)} />
        <Button type="submit" look="primary" disabled={busy || text.trim() === ""}>
          {busy ? "Handing it over" : "Hand it over"}
        </Button>
      </form>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </>
  );
}

function SampleOffice({ full, onEnd }: { full: boolean; onEnd: () => void }) {
  const still = useReducedMotion();
  const { facts, asked, over, again } = useSample();
  const { desks, air, land, now } = useDesks(facts, still);
  const { open, choose, close, setOpen } = useOpenDesk();
  const doorway = useRef<HTMLDivElement>(null);
  const [sent, setSent] = useState(false);
  const flying = useMemo(() => (asked && !sent && !still ? [{ key: "ask/sample", title: "Get launch week ready", from: "you", to: "sample.juno", kind: "handout" } as const, ...air] : air), [asked, sent, still, air]);
  const onLand = useCallback((key: string) => (key === "ask/sample" ? setSent(true) : land(key)), [land]);
  useEffect(() => void (over && setOpen((was) => was ?? "sample.juno")), [over, setOpen]);
  const chosen = desks.find((desk) => desk.who.id === open);
  const panel = chosen === undefined ? null : <DeskPanel key={chosen.who.id} desk={chosen} team={facts.team} now={now} sample={over && chosen.who.id === "sample.juno" ? { said: SAMPLE_ANSWER } : {}} onOpen={setOpen} onClose={close} />;
  return (
    <div className="of-office" data-full={full || undefined}>
      <div className="of-main">
        <SampleNote onRemove={onEnd}>{over ? "That’s the whole idea. Now try it with your own team." : "An invented team on an invented job. Yours is untouched."}</SampleNote>
        <header className="of-top">
          <h2>{headline(desks)}</h2>
          {over ? (
            <Button
              onClick={() => {
                setSent(false);
                setOpen(undefined);
                again();
              }}
            >
              Play again
            </Button>
          ) : null}
        </header>
        <div ref={doorway} className="of-request" data-sample>
          <p className="of-field">{SAMPLE_REQUEST}</p>
        </div>
        <Stage desks={desks} air={flying} onLand={onLand} now={now} chosen={open} onChoose={choose} doorway={doorway} panel={full ? null : panel} />
      </div>
      {full ? panel : null}
    </div>
  );
}
