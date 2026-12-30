/** The tab in the panel beside the conversation: Listen, what is under way in a picture and in words, and what happened (`workstation.panelTabs`). It is about the whole team, whoever's panel it is in.. */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useClient } from "@flow-state-dev/react";
import { Announce, Button, Loading, Problem, SampleNote, Screen, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { answer, answerWith, type Reply } from "./answer";
import { usePlayer } from "./feed";
import { Glyph, PAUSE, PLAY } from "./glyph";
import { player, type Happened } from "./player";
import { Scene, SoundMark } from "./scene";
import { HEARD } from "./score";
import { inWords, type Question, type Voice } from "./work";
import "./soundscape.css";

export default function SoundscapePanel(links: WorkstationLinks) {
  const heard = usePlayer();
  const { playing, elsewhere, volume, muted, music, log, work, sample, problem, lost, staying, said } = heard;
  const root = useRef<HTMLDivElement>(null);
  // Folded, the panel keeps this mounted and out of sight. Read the team's work only while it is seen.
  useEffect(() => {
    let away: (() => void) | undefined;
    const watch = new IntersectionObserver((entries) => {
      const seen = entries.at(-1)!.isIntersecting;
      if (seen) away ??= player().look();
      else {
        away?.();
        away = undefined;
      }
    });
    watch.observe(root.current!);
    return () => {
      watch.disconnect();
      away?.();
    };
  }, []);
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
  // With nothing to hear yet, the sample is the first thing to try.
  const idle = work !== undefined && voices.length === 0 && !lost && !playing;
  const level = muted ? 0 : volume;

  return (
    <Screen
      accent="teal"
      className="ss-root"
      ref={root}
      onFocus={(event) => (lastFocus.current = event.target)}
    >
      {sample === undefined ? null : (
        <SampleNote onRemove={() => player().endSample(false)}>
          {sample === "working" ? "Three invented teammates at work. One will finish, and then one gets stuck." : sample === "stuck" ? "Writer's tune now stops before its last note. Answer the question to hear it land." : "That last note was the answer. This is what your own team will sound like."}
        </SampleNote>
      )}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {lost ? <Problem>Workstation isn't answering. The sound rests until it's back.</Problem> : null}
      {playing || sample !== undefined ? null : <p className="ss-lead">Hear when work finishes or needs you, without watching the screen.</p>}
      <div className="ss-controls">
        {playing ? (
          <Button className="ss-play" onClick={() => (sample === undefined ? player().pause() : player().endSample(false))}>
            <Glyph d={PAUSE} />
            Pause
          </Button>
        ) : (
          <Button look="primary" className="ss-play" onClick={() => player().play()}>
            <Glyph d={PLAY} />
            {elsewhere ? "Listen here instead" : "Listen"}
          </Button>
        )}
        {sample === "answered" ? (
          <Button look="primary" className="ss-play" onClick={() => player().endSample(true)}>
            Listen to my own team
          </Button>
        ) : null}
        <div className="ss-volume">
          <Button look="quiet" className="ss-mute" aria-pressed={muted} aria-label="Mute" title={muted ? "Sound on" : "Mute, and keep the picture"} onClick={() => player().mute(!muted)}>
            <Glyph d={muted ? "M2 6v4h2.5L8 13V3L4.5 6zM10.3 6l4 4M14.3 6l-4 4" : "M2 6v4h2.5L8 13V3L4.5 6zM10.5 5.7a3.2 3.2 0 0 1 0 4.6M12.3 3.8a6 6 0 0 1 0 8.4"} line />
          </Button>
          <input type="range" min={0} max={100} step={5} value={Math.round(level * 100)} aria-label="Volume" style={{ "--ss-level": `${level * 100}%` } as never} onChange={(event) => player().volume(Number(event.target.value) / 100)} />
        </div>
        <fieldset className="ss-modes">
          <legend>What you hear</legend>
          {([["Signals only", false], ["With music", true]] as const).map(([label, on]) => (
            <label key={label}>
              <input type="radio" name="soundscape-hear" checked={music === on} onChange={() => player().music(on)} />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        <span className="ss-count">
          {elsewhere ? "Listening in another window" : voices.length === 0 || lost ? "" : inWords(voices)}
        </span>
      </div>

      {work === undefined && !lost ? <Loading /> : null}
      {voices.length + staying.length > 0 || (work === undefined && !lost) ? null : (
        <div className="ss-quiet">
          <p>{lost ? "Can't see your team right now. Trying again." : playing ? "Nobody is working. You'll hear it when something finishes or needs you." : "Nobody is working right now."}</p>
          {playing || lost ? null : (
            <Button onClick={() => player().startSample()}>
              Hear a sample
            </Button>
          )}
        </div>
      )}

      {voices.length === 0 ? null : (
        <ul className="ss-list" aria-label="What you hear">
          {voices.slice(0, HEARD).map((voice, index) => (
            <Entry key={voice.id} voice={voice} links={links} sample={sample !== undefined} first={playing && index === 0} />
          ))}
          {more > 0 ? <li className="ss-more">{more} more, not heard. The first {HEARD} are enough to listen to.</li> : null}
        </ul>
      )}

      {voices.length + staying.length > 0 ? <Scene voices={voices} staying={staying} playing={playing} /> : null}

      {sample !== undefined || (log.length === 0 && !playing) ? null : <Log log={log} links={links} />}

      <section className="ss-legend" aria-label="How to listen">
        <dl>
          {music ? (
            <div>
              <dt>
                <SoundMark of="tune" />
                A tune
              </dt>
              <dd>Someone is working. Each teammate has their own.</dd>
            </div>
          ) : null}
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
              A tune without its last note
            </dt>
            <dd>Something needs you. {music ? "It returns, with quiet around it," : "It returns now and then"} until you sort it out. Then the last note lands.</dd>
          </div>
        </dl>
        {sample === undefined ? (
          <div className="ss-legend-foot">
            {idle ? null : <Button onClick={() => player().startSample()}>Hear a sample</Button>}
            <span>It goes on when you fold this panel.</span>
          </div>
        ) : null}
      </section>
      <Announce>{said}</Announce>
    </Screen>
  );
}

const lasted = (ms: number) => {
  const passed = Math.floor(ms / 60_000);
  return passed < 1 ? "under a minute" : passed < 60 ? `${passed} min` : passed < 1_440 ? `${Math.floor(passed / 60)} h` : `${Math.floor(passed / 1_440)} d`;
};
const minutes = (since: number | null, now: number) => (since === null || now - since < 60_000 ? "" : `, ${lasted(now - since)}`);
function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** What opens a voice's task or teammate. The sample's have neither. */
const opens = (voice: Voice, { openTask, openTeammate }: WorkstationLinks) => (voice.task ? () => openTask(voice.task!) : voice.teammate ? () => openTeammate(voice.teammate!) : undefined);

function What({ voice, words = voice.what, links }: { voice: Voice; words?: string; links: WorkstationLinks }) {
  const open = opens(voice, links);
  if (open === undefined) return <span className="ss-what">{words}</span>;
  return (
    <button type="button" className="ss-what ss-link" onClick={open}>
      {words}
    </button>
  );
}

const clockTime = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const LOG_SHOWN = 6;
const isReply = ({ how, voice }: Pick<Happened, "how" | "voice">) => how === "finished" && voice.id.startsWith("talk ");
const howOf = ({ how, voice, waited }: Happened) => {
  const after = waited === undefined ? "" : ` after ${lasted(waited)}`;
  if (how === "stuck") return voice.failed ? "Failed" : "Needed you";
  return isReply({ how, voice }) ? "Replied" : how === "finished" ? "Finished" : `Went on${after}`;
};

/** What finished and what needed you while this window listened or had this tab open. */
function Log({ log, links }: { log: readonly Happened[]; links: WorkstationLinks }) {
  const [all, setAll] = useState(false);
  const replies = log.filter(isReply).length;
  const finished = log.filter((one) => one.how === "finished").length - replies;
  const waited = log.reduce((sum, one) => sum + (one.waited ?? 0), 0);
  return (
    <section className="ss-log" aria-label="What happened">
      <header>
        <h3>What happened</h3>
        {log.length === 0 ? null : (
          <>
            <span>
              {[finished > 0 && `${finished} finished`, replies > 0 && `${replies} ${replies === 1 ? "reply" : "replies"}`, waited >= 60_000 && `waited on you ${lasted(waited)}`].filter(Boolean).join(" · ")}
            </span>
            <Button look="quiet" onClick={() => player().clearLog()}>
              Clear
            </Button>
          </>
        )}
      </header>
      {log.length === 0 ? (
        <p>Nothing yet. What finishes or needs you while you listen is listed here, until you reload.</p>
      ) : (
        <ol>
          {(all ? log : log.slice(0, LOG_SHOWN)).map((one) => (
            <li key={one.id} data-how={one.how}>
              <time dateTime={new Date(one.at).toISOString()}>{clockTime(one.at)}</time>
              <span className="ss-who">{one.voice.who}</span>
              <What voice={one.voice} words={isReply(one) ? "In a conversation" : one.voice.what} links={links} />
              <span className="ss-how">{howOf(one)}</span>
            </li>
          ))}
        </ol>
      )}
      {all || log.length <= LOG_SHOWN ? null : (
        <Button look="quiet" onClick={() => setAll(true)}>
          Show all {log.length}
        </Button>
      )}
    </section>
  );
}

/** One piece of work in words, and the way to unstick it. */
function Entry({ voice, links, sample, first }: { voice: Voice; links: WorkstationLinks; sample: boolean; /** Its answer is the one primary button. */ first: boolean }) {
  const now = useNow();
  const isStuck = voice.state === "stuck";
  const elsewhere = isStuck && !sample && !voice.questions.some((question) => answerWith(question) !== undefined);
  return (
    <li className="ss-entry" data-state={voice.state}>
      <div className="ss-entry-head">
        <span className="ss-who">{voice.who}</span>
        <What voice={voice} links={links} />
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
  const client = useClient();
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
          <input className="wsp-field" aria-label={`Answer: ${question.prompt}`} placeholder="Your answer" value={words} readOnly={busy} onChange={(event) => setWords(event.target.value)} />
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
