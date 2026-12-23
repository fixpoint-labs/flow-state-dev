/** The sheet: the picture, Play, and the same thing in words (`teammates.sheets`). */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { answer, answerWith, type Reply } from "./answer";
import { usePlayer } from "./feed";
import { player } from "./player";
import { Scene, SoundMark } from "./scene";
import { HEARD } from "./score";
import { Announce, Button, Loading, Problem, SampleNote } from "./shared/parts";
import { errorText, usePageClient, useStartAtTop, type Links } from "./shared/page";
import { inWords, type Question, type Voice } from "./work";
import "./soundscape.css";

export default function ListenSheet(links: Links) {
  const heard = usePlayer();
  const { playing, elsewhere, volume, muted, work, sample, problem, lost, staying, said } = heard;
  useEffect(() => player().look(), []);
  const top = useStartAtTop();
  const root = useRef<HTMLDivElement>(null);
  const frame = useCallback(
    (node: HTMLDivElement | null) => {
      root.current = node;
      top(node);
    },
    [top],
  );
  const lastFocus = useRef<Element | null>(null);
  // A control that is done takes itself away. Send the keyboard on to the next thing to answer, or to Play.
  useEffect(() => {
    const active = document.activeElement;
    if (root.current === null || lastFocus.current === null || lastFocus.current.isConnected) return;
    if (active === null || active.contains(root.current)) root.current.querySelector<HTMLElement>('.ss-entry[data-state="stuck"] :is(input, button), .ss-play')?.focus({ preventScroll: true });
    lastFocus.current = null;
  });
  const voices = work?.voices ?? [];
  const more = voices.length - HEARD;
  const stuck = voices.filter((voice) => voice.state === "stuck");
  // With nothing to hear yet, the sample is the first thing to try.
  const idle = work !== undefined && voices.length === 0 && !lost && !playing;
  const level = muted ? 0 : volume;

  return (
    <div
      className="ss-root"
      ref={frame}
      onFocus={(event) => (lastFocus.current = event.target)}
    >
      {sample === undefined ? null : (
        <SampleNote onRemove={() => player().endSample(false)}>
          {sample === "working" ? "Three invented teammates at work. One will finish, and then one gets stuck." : sample === "stuck" ? "Writer's tune now stops before its last note. Answer the question to hear it land." : "That last note was the answer. This is what your own team will sound like."}
        </SampleNote>
      )}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {lost ? <Problem>Teammates isn't answering. The sound rests until it's back.</Problem> : null}
      {playing || sample !== undefined ? null : <p className="ss-lead">Hear your team work. A missing last note means something needs you.</p>}
      {work === undefined && !lost ? (
        <Loading />
      ) : (
        <div className="ss-stage">
          <Scene voices={voices} staying={staying} playing={playing} />
          {voices.length + staying.length > 0 || (lost && work !== undefined) ? null : (
            <div className="ss-quiet">
              <p>{lost ? "Can't see your team right now. Trying again." : playing ? "Nobody is working. Rest a while." : "Nobody is working right now."}</p>
              {playing || lost ? null : (
                <Button look="primary" onClick={() => player().startSample()}>
                  Hear a sample
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      <div className="ss-controls">
        {playing ? (
          <Button className="ss-play" onClick={() => (sample === undefined ? player().pause() : player().endSample(false))}>
            <Glyph d="M4 2.5h3v11H4zM9 2.5h3v11H9z" />
            Pause
          </Button>
        ) : (
          <Button look={idle ? undefined : "primary"} className="ss-play" onClick={() => player().play()}>
            <Glyph d="M4 2.2v11.6L13.5 8z" />
            {elsewhere ? "Play here instead" : "Play"}
          </Button>
        )}
        {sample === "answered" ? (
          <Button look="primary" className="ss-play" onClick={() => player().endSample(true)}>
            Play my own team
          </Button>
        ) : null}
        <div className="ss-volume">
          <Button look="quiet" className="ss-mute" aria-pressed={muted} aria-label="Mute" title={muted ? "Sound on" : "Mute, and keep the picture"} onClick={() => player().mute(!muted)}>
            <Glyph d={muted ? "M2 6v4h2.5L8 13V3L4.5 6zM10.3 6l4 4M14.3 6l-4 4" : "M2 6v4h2.5L8 13V3L4.5 6zM10.5 5.7a3.2 3.2 0 0 1 0 4.6M12.3 3.8a6 6 0 0 1 0 8.4"} line />
          </Button>
          <input type="range" min={0} max={100} step={5} value={Math.round(level * 100)} aria-label="Volume" style={{ "--ss-level": `${level * 100}%` } as never} onChange={(event) => player().volume(Number(event.target.value) / 100)} />
        </div>
        <span className="ss-count" data-stuck={stuck.length > 0}>
          {elsewhere ? "Playing in another window" : voices.length === 0 || lost ? "" : inWords(voices)}
        </span>
      </div>

      {voices.length === 0 ? null : (
        <ul className="ss-list" aria-label="What you hear">
          {voices.slice(0, HEARD).map((voice, index) => (
            <Entry key={voice.id} voice={voice} links={links} sample={sample !== undefined} first={playing && index === 0} />
          ))}
          {more > 0 ? <li className="ss-more">{more} more, not heard. The first {HEARD} are enough to listen to.</li> : null}
        </ul>
      )}

      <section className="ss-legend" aria-label="How to listen">
        <dl>
          <div>
            <dt>
              <SoundMark of="tune" />
              A tune
            </dt>
            <dd>Someone is working. Each teammate has their own.</dd>
          </div>
          <div>
            <dt>
              <SoundMark of="chime" />
              A chime
            </dt>
            <dd>Something is finished.</dd>
          </div>
          <div>
            <dt>
              <SoundMark of="stuck" />
              No last note, then quiet
            </dt>
            <dd>Something needs you. Sort it out, and the last note lands.</dd>
          </div>
        </dl>
        {sample === undefined ? (
          <div className="ss-legend-foot">
            {idle ? null : <Button onClick={() => player().startSample()}>Hear a sample</Button>}
            <span>Once it plays, you can close this sheet.</span>
          </div>
        ) : null}
      </section>
      <Announce>{said}</Announce>
    </div>
  );
}

function Glyph({ d, line }: { d: string; line?: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill={line ? "none" : "currentColor"} stroke={line ? "currentColor" : "none"} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

const minutes = (since: number | null, now: number) => {
  if (since === null) return "";
  const passed = Math.max(0, Math.floor((now - since) / 60_000));
  return passed < 1 ? "" : passed < 60 ? `, ${passed} min` : passed < 1_440 ? `, ${Math.floor(passed / 60)} h` : `, ${Math.floor(passed / 1_440)} d`;
};
function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** One piece of work in words, and the way to unstick it. */
function Entry({ voice, links, sample, first }: { voice: Voice; links: Links; sample: boolean; /** Its answer is the one primary button. */ first: boolean }) {
  const now = useNow();
  const { openTask, openTeammate } = links;
  const open = voice.task && openTask ? () => openTask(voice.task!) : voice.teammate && openTeammate ? () => openTeammate(voice.teammate!) : undefined;
  const isStuck = voice.state === "stuck";
  const elsewhere = isStuck && !sample && !voice.questions.some((question) => answerWith(question) !== undefined);
  return (
    <li className="ss-entry" data-state={voice.state}>
      <div className="ss-entry-head">
        <span className="ss-who">{voice.who}</span>
        {open === undefined ? (
          <span className="ss-what">{voice.what}</span>
        ) : (
          <button type="button" className="ss-what ss-link" onClick={open}>
            {voice.what}
          </button>
        )}
        <span className="ss-state" data-state={voice.failed ? "failed" : voice.state}>
          {voice.failed ? "Failed" : isStuck ? "Waiting on you" : "Working"}
          {minutes(voice.since, now)}
        </span>
      </div>
      {voice.questions.map((question, index) => (
        <QuestionBox key={question.id} voice={voice} question={question} sample={sample} first={first && index === 0} />
      ))}
      {isStuck && !sample ? (
        <div className="ss-entry-foot">
          {elsewhere ? <span>{voice.failed ? "Try it again from its task." : "Answer it in its conversation."}</span> : null}
          <Button look="quiet" onClick={() => player().leaveOut(voice)}>
            Stop hearing this
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function QuestionBox({ voice, question, sample, first }: { voice: Voice; question: Question; sample: boolean; first: boolean }) {
  const client = usePageClient();
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const send = async (reply: Reply) => {
    setBusy(true);
    setProblem(undefined);
    player().answering(voice);
    try {
      await answer(client, question, reply);
    } catch (error) {
      player().answering(voice, true);
      if (here.current) {
        setProblem(errorText(error));
        setBusy(false);
      }
    }
  };
  const how = answerWith(question);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (words.trim() !== "" && !busy) void send({ words: words.trim() });
  };
  return (
    <div className="ss-question">
      <p>{question.prompt}</p>
      {sample ? (
        <Button look="primary" onClick={() => player().answerSample()}>
          Answer Writer
        </Button>
      ) : how === "words" ? (
        <form onSubmit={submit}>
          <input className="ss-field" aria-label={`Answer: ${question.prompt}`} placeholder="Your answer" value={words} readOnly={busy} onChange={(event) => setWords(event.target.value)} />
          <Button type="submit" look={first ? "primary" : undefined} disabled={busy || words.trim() === ""}>
            {busy ? "Sending" : "Answer"}
          </Button>
        </form>
      ) : how === "yes or no" ? (
        <div className="ss-yes-no">
          <Button look={first ? "primary" : undefined} disabled={busy} onClick={() => void send({ yes: true })}>
            Approve
          </Button>
          <Button look="quiet" disabled={busy} onClick={() => void send({ yes: false })}>
            Decline
          </Button>
        </div>
      ) : null}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </div>
  );
}
