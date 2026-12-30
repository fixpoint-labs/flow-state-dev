/**
 * The one player on the page. The sidebar row and the panel tab are built apart, so each has its own copy
 * of this file: whichever comes first puts its player on the page, and the other uses that one.
 * Folding the panel doesn't stop it. Only one window makes sound at a time.
 */
import { begin, chime, compose, HEARD, landing, type Note, type Score } from "./score";
import { createInstrument, type Instrument } from "./sound";
import { changes, marksOf, type Voice, type Work } from "./work";

export interface Heard {
  readonly playing: boolean;
  /** Another window of this browser is playing. */
  readonly elsewhere: boolean;
  readonly volume: number;
  readonly muted: boolean;
  /** Work makes music. Without it, only what is finished or stuck is heard. */
  readonly music: boolean;
  /** Undefined until the first read. */
  readonly work: Work | undefined;
  /** The sample is on, and how far it has come. */
  readonly sample: "working" | "stuck" | "answered" | undefined;
  readonly leftOut: readonly string[];
  readonly problem: string | undefined;
  /** Workstation stopped answering, so what the team is doing isn't known. */
  readonly lost: boolean;
  /** Answered or finished work the picture still holds for a moment, so its last note and chime have a place. */
  readonly staying: readonly Voice[];
  /** What happened to the team's work while this window read it, newest first. */
  readonly log: readonly Happened[];
  /** The last change, for a screen reader. */
  readonly said: string;
  /** Something on the page draws or plays the team's work, so it has to be read. */
  readonly wanted: boolean;
}

export interface Happened {
  readonly id: number;
  /** In ms, on the computer's clock. */
  readonly at: number;
  readonly voice: Voice;
  readonly how: "finished" | "stuck" | "went on";
  /** How long it had been stuck, in ms. */
  readonly waited?: number;
}

const SETTINGS = "soundscape.settings";
const PLAYING = "soundscape.playing";
/** A window that stopped saying it plays this long ago is gone. */
const GONE = 12_000;
/** How many left-out marks are kept, so the browser's store doesn't grow for ever. The oldest go first. */
const LEFT_OUT = 60;
/** How long work that went stays in the picture after its last sound, in ms: a chime's rise and a little more. */
const STAY = 2_600;
/** How much of what happened is kept. */
const LOG = 50;
/** The sidebar row can be drawn again from scratch; only a longer absence means the plugin was removed. */
const UNFED = 1_500;

const stored = <T,>(key: string): Partial<T> => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "{}") ?? {}) as Partial<T>;
  } catch {
    return {};
  }
};
const store = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // A full or blocked store: it still works, and forgets.
  }
};
type Settings = Pick<Heard, "volume" | "muted" | "music" | "leftOut">;
function settings(): Settings {
  const read = stored<Settings>(SETTINGS);
  return {
    volume: typeof read.volume === "number" && read.volume >= 0 && read.volume <= 1 ? read.volume : 0.6,
    muted: read.muted === true,
    music: read.music === true,
    leftOut: Array.isArray(read.leftOut) ? read.leftOut.filter((one) => typeof one === "string") : [],
  };
}

const invented = (id: string, who: string, what: string, tune: number, more: Partial<Voice> = {}): Voice => ({ id: `sample ${id}`, who, what, tune, state: "working", since: null, failed: false, questions: [], ...more });
const WRITER = invented("writer", "Writer", "Draft the launch note", 1);
const RESEARCHER = invented("researcher", "Researcher", "Compare three prices", 9);
const CODER = invented("coder", "Coder", "Fix the export button", 5);
const STUCK: Partial<Voice> = { state: "stuck", questions: [{ id: "sample", kind: "question", prompt: "Do we name the price in the first line?", source: undefined }] };
const sampleWork = (voices: Voice[]): Work => ({ voices, tasks: new Map() });

const NO_SOUND = "This browser can't make sound here. The picture still shows everything.";
const STOPPED = "The browser stopped the sound. Press Listen to go on.";

/** Hears of a note, with the milliseconds until it sounds. What it returns is called if the note is dropped before that. */
type NoteWatcher = (note: Note, inMs: number) => void | (() => void);

export function createPlayer() {
  const id = `${Math.random()}`;
  let state: Heard = { playing: false, elsewhere: false, ...settings(), work: undefined, sample: undefined, problem: undefined, lost: false, staying: [], log: [], said: "", wanted: false };
  const watchers = new Set<() => void>();
  const noteWatchers = new Set<NoteWatcher>();
  let looking = 0;
  let feeds = 0;
  /** The team's work as last read, kept while the sample is on. */
  let team: Work | undefined;
  let ctx: AudioContext | undefined;
  let instrument: Instrument | undefined;
  let score: Score | undefined;
  let hushed: boolean | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let beat = 0;
  let recheck: ReturnType<typeof setTimeout> | undefined;
  /** When the last note written so far for a voice starts. */
  let written = new Map<string, number>();
  /** Tunes written out but not yet begun, note by note, and what drops each. */
  let due: { note: Note; drop: () => void }[] = [];
  /** Since when the stuck work is stuck, in ms. */
  const waiting = new Map<string, number>();
  /** Work answered in this window: when it goes, it went on. */
  const answered = new Set<string>();
  /** Conversations that ended, until how is known. One that starts again is taken out. */
  const over = new Map<string, Voice>();
  let count = 0;
  let script: ReturnType<typeof setTimeout>[] = [];

  const clock = () => performance.now() / 1000;
  const set = (next: Partial<Heard>) => {
    state = { ...state, ...next };
    state = { ...state, wanted: state.playing || looking > 0 };
    // Nobody reads from here on, so what is known goes stale: the next read starts afresh.
    if (!state.wanted && (state.work !== undefined || state.staying.length > 0)) {
      team = undefined;
      over.clear();
      waiting.clear();
      state = { ...state, work: undefined, staying: [], said: "" };
    }
    for (const watcher of [...watchers]) watcher();
  };
  const onContext = (at: number) => Math.max(ctx!.currentTime + 0.02, ctx!.currentTime + (at - clock()));
  const sound = (notes: readonly Note[]) => {
    due = due.filter(({ note }) => note.at > clock());
    for (const note of notes) {
      const silence = ctx === undefined ? undefined : instrument!.note(note, onContext(note.at));
      const forget = [...noteWatchers].map((watcher) => watcher(note, Math.max(0, (note.at - clock()) * 1000)));
      if (note.kind === "tune") due.push({ note, drop: () => [silence, ...forget].forEach((one) => one?.()) });
    }
  };
  /** A tune is written out whole. Drop what is still to come of `voices`' tunes. */
  const cut = (voices: readonly Voice[]) => {
    const ids = new Set(voices.map((voice) => voice.id));
    due = due.filter(({ note, drop }) => {
      if (!ids.has(note.voice) || note.at <= clock()) return true;
      drop();
      return false;
    });
    for (const id of ids) written.delete(id);
  };
  const volume = (seconds?: number) => ctx && instrument!.level(state.playing && !state.muted && !state.lost ? state.volume : 0, ctx.currentTime, seconds);

  const tick = () => {
    if (!state.playing) return;
    if (Date.now() - beat > 3_000) store(PLAYING, { id, at: (beat = Date.now()) });
    const now = clock();
    const voices = state.lost ? [] : (state.work?.voices ?? []);
    const stuck = voices.slice(0, HEARD).some((voice) => voice.state === "stuck");
    if (ctx !== undefined && stuck !== hushed) instrument!.stuck(stuck, ctx.currentTime);
    hushed = stuck;
    // A hidden page's timers run once a second, so it writes further ahead.
    const { score: after, notes, chords } = compose(score!, voices, now, now + (document.hidden ? 2.5 : 1), state.music);
    score = after;
    for (const note of notes) written.set(note.voice, note.at);
    sound(notes);
    if (ctx !== undefined) for (const chord of chords) instrument!.chord(chord, onContext(chord.at));
  };

  const record = (voices: readonly Voice[], how: Happened["how"]) => {
    if (state.sample !== undefined || voices.length === 0) return;
    const at = Date.now();
    const happened = voices.map((voice): Happened => ({ id: (count += 1), at, voice, how, ...(how !== "stuck" && waiting.has(voice.id) ? { waited: Math.max(0, at - waiting.get(voice.id)!) } : {}) }));
    for (const voice of how === "stuck" ? [] : voices) waiting.delete(voice.id);
    set({ log: [...happened.reverse(), ...state.log].slice(0, LOG) });
  };
  /** Keep drawing work that just went, for `ms`. */
  const hold = (gone: readonly Voice[], ms: number) => {
    const kept = gone.map((voice): Voice => ({ ...voice, state: "working", questions: [] }));
    set({ staying: [...state.staying.filter((one) => !kept.some((voice) => voice.id === one.id)), ...kept] });
    setTimeout(() => set({ staying: state.staying.filter((one) => !kept.includes(one)) }), ms);
  };
  /** Land the missing notes of `landed` and chime for `finished`. A tune already written out ends first, so the last note is last. */
  const payoff = (landed: readonly Voice[], finished: readonly Voice[]) => {
    if (landed.length + finished.length === 0) return;
    const now = clock() + 0.15;
    const landsAt = new Map(landed.map((voice) => [voice.id, Math.max(now, (written.get(voice.id) ?? 0) + 0.6)]));
    const gone = [...landed, ...finished.filter((voice) => !landsAt.has(voice.id))];
    const said = gone.map((voice) => (finished.some((one) => one.id === voice.id) ? `${voice.who} finished: ${voice.what}.` : `${voice.who} goes on: ${voice.what}.`)).join(" ");
    set({ said });
    record(landed.filter((voice) => !finished.some((one) => one.id === voice.id)), "went on");
    record(finished, "finished");
    const notes = [
      ...landed.map((voice) => landing(voice, landsAt.get(voice.id)!)),
      ...finished.slice(0, 3).flatMap((voice, index) => chime(voice, (landsAt.get(voice.id) ?? now - 1.2) + 1.4 + index * 0.9)),
    ];
    hold(gone, Math.max(...notes.map((note) => note.at - now)) * 1000 + STAY);
    sound(notes);
  };

  /** Draw `work`, and sound what changed since the last read. `ended` takes the conversations that are over. */
  const take = (work: Work): Voice[] => {
    const before = state.work;
    // Kept until they have sounded, also for work that is gone: its last note may still come.
    written = new Map([...written].filter(([, at]) => at + 1 > clock()));
    const { landed, finished, ended } = before === undefined ? { landed: [], finished: [], ended: [] } : changes(before, work, state.leftOut);
    const known = new Set(before?.voices.filter((voice) => voice.state === "stuck").map((voice) => voice.id));
    const stuck = before === undefined ? [] : work.voices.filter((voice) => voice.state === "stuck" && !known.has(voice.id));
    // Its tune was under way: the last note is the one that must not sound.
    cut(stuck);
    set({ work, ...(stuck.length === 0 ? {} : { said: stuck.map((voice) => `${voice.who} is stuck: ${voice.what}.`).join(" ") }) });
    for (const voice of work.voices) if (voice.state === "stuck" && (stuck.includes(voice) || !waiting.has(voice.id))) waiting.set(voice.id, voice.since ?? Date.now());
    record(stuck, "stuck");
    // The ground first, so the note lands on it.
    tick();
    // Answered here and gone: it went on, even where its ending can't be read.
    const here = ended.filter((voice) => voice.state === "stuck" && answered.has(voice.id));
    // How a conversation ended takes one more read, and its bars wait for it.
    if (ended.length > 0) hold(ended, STAY);
    payoff([...landed, ...here], finished);
    for (const voice of [...landed, ...here]) answered.delete(voice.id);
    const left = ended.map((voice) => (here.includes(voice) ? { ...voice, state: "working" as const } : voice));
    for (const voice of work.voices) over.delete(voice.id);
    for (const voice of left) over.set(voice.id, voice);
    return left;
  };

  const unscript = () => {
    for (const one of script) clearTimeout(one);
    script = [];
  };
  const close = () => {
    clearInterval(timer);
    timer = undefined;
    const closing = ctx;
    if (closing === undefined) return;
    instrument!.level(0, closing.currentTime, 0.6);
    closing.onstatechange = null;
    ctx = undefined;
    instrument = undefined;
    hushed = undefined;
    due = [];
    setTimeout(() => void closing.close().catch(() => undefined), 1_500);
  };
  const pause = (more: Partial<Heard> = {}) => {
    if (!state.playing) return;
    unscript();
    // A sample that was cut off would go on without its story, so it is over.
    set({ playing: false, ...(state.sample === undefined ? {} : { sample: undefined, work: team, staying: [] }), ...more });
    close();
    if (stored<{ id: string }>(PLAYING).id === id) localStorage.removeItem(PLAYING);
  };
  /** Call it from a press: a browser lets a page start sound only then. */
  const play = () => {
    if (state.playing) return;
    score = begin(clock(), Date.now() >>> 0);
    let problem: string | undefined;
    try {
      const made = new AudioContext();
      ctx = made;
      instrument = createInstrument(made);
      instrument.music(state.music, made.currentTime);
      // Locked phones and taken-over speakers suspend it.
      made.onstatechange = () => ctx === made && made.state !== "running" && pause({ problem: STOPPED });
      void made.resume().catch(() => undefined);
      setTimeout(() => ctx === made && made.state !== "running" && pause({ problem: STOPPED }), 2_000);
    } catch {
      ctx = undefined;
      problem = NO_SOUND;
    }
    store(PLAYING, { id, at: (beat = Date.now()) });
    set({ playing: true, elsewhere: false, problem });
    volume(1.5);
    tick();
    timer = setInterval(tick, 400);
  };

  const save = (next: Partial<Settings>) => {
    set(next);
    store(SETTINGS, { volume: state.volume, muted: state.muted, music: state.music, leftOut: state.leftOut });
    volume();
  };
  /** Let the sound follow `state.music`. */
  const tune = () => {
    if (!state.music) cut((state.work?.voices ?? []).filter((voice) => voice.state === "working"));
    if (ctx !== undefined) instrument!.music(state.music, ctx.currentTime);
    tick();
  };
  const checkElsewhere = () => {
    const other = stored<{ id: string; at: number }>(PLAYING);
    const elsewhere = other.id !== undefined && other.id !== id && Date.now() - (other.at ?? 0) < GONE;
    if (elsewhere && state.playing) pause({ elsewhere });
    else if (elsewhere !== state.elsewhere) set({ elsewhere });
    clearTimeout(recheck);
    if (elsewhere) recheck = setTimeout(checkElsewhere, GONE + 500);
  };
  window.addEventListener("storage", (event) => {
    if (event.key === SETTINGS) {
      const { leftOut, ...rest } = settings();
      set({ ...rest, leftOut });
      volume();
      tune();
    }
    if (event.key === PLAYING) checkElsewhere();
  });
  window.addEventListener("pagehide", () => pause());
  checkElsewhere();

  return {
    get: () => state,
    watch(watcher: () => void) {
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },
    onNote(watcher: NoteWatcher) {
      noteWatchers.add(watcher);
      return () => void noteWatchers.delete(watcher);
    },
    /** The panel tab is in sight. */
    look() {
      looking += 1;
      set({});
      return () => {
        looking -= 1;
        set({});
      };
    },
    play,
    pause: () => pause(),
    volume: (to: number) => save({ volume: to, muted: false }),
    mute: (muted: boolean) => save({ muted }),
    music(music: boolean) {
      save({ music });
      tune();
    },
    clearLog: () => set({ log: [] }),
    /** Don't sound `voice` until something new holds it. */
    leaveOut(voice: Voice) {
      save({ leftOut: [...state.leftOut, ...marksOf(voice)].slice(-LEFT_OUT) });
      if (state.work !== undefined) set({ work: { ...state.work, voices: state.work.voices.filter((one) => one.id !== voice.id) } });
    },
    /** One read of the team's work. Returns the conversations that ended since the last. */
    read(work: Work): Voice[] {
      team = work;
      if (state.lost) {
        set({ lost: false });
        volume(1.5);
      }
      return state.sample === undefined ? take(work) : [];
    },
    lose() {
      if (state.lost || state.sample !== undefined) return;
      set({ lost: true });
      volume(1.5);
    },
    /** `voice`, as `read` returned it, ended well: it chimes, after its missing note when it was stuck. */
    ended(voice: Voice, done: boolean) {
      // Late news: it has started again since, or asked again.
      if (over.get(voice.id) !== voice) return;
      over.delete(voice.id);
      if (!state.wanted || state.sample !== undefined) return;
      payoff(voice.state === "stuck" ? [voice] : [], done ? [voice] : []);
    },
    /** `voice` is being answered in this window, or `not` after all. */
    answering: (voice: Voice, not = false) => void (not ? answered.delete(voice.id) : answered.add(voice.id)),
    /** Something reads the team's work. Once nothing does, as when the plugin was removed, the player stops. */
    feed() {
      feeds += 1;
      return () => {
        feeds -= 1;
        setTimeout(() => {
          if (feeds > 0) return;
          unscript();
          pause();
          team = undefined;
          set({ work: undefined, sample: undefined });
        }, UNFED);
      };
    },
    startSample() {
      unscript();
      set({ sample: "working", work: sampleWork([WRITER, RESEARCHER, CODER]), staying: [], lost: false });
      play();
      volume(1);
      script = [
        setTimeout(() => {
          set({ work: sampleWork([WRITER, CODER]) });
          payoff([], [RESEARCHER]);
        }, 5_000),
        setTimeout(() => {
          set({ sample: "stuck" });
          take(sampleWork([{ ...WRITER, ...STUCK, since: Date.now() }, CODER]));
        }, 9_000),
      ];
    },
    answerSample() {
      if (state.sample !== "stuck") return;
      set({ sample: "answered" });
      take(sampleWork([WRITER, CODER]));
    },
    /** Back to the team, and still playing when `listen`. */
    endSample(listen: boolean) {
      unscript();
      set({ sample: undefined, work: team, staying: [], said: "" });
      if (!listen) pause();
      else if (!state.playing) play();
    },
  };
}
export type Player = ReturnType<typeof createPlayer>;

const PLACE = Symbol.for("soundscape.player/1");
/** The page's player. */
export const player = (): Player => ((globalThis as unknown as Record<symbol, Player | undefined>)[PLACE] ??= createPlayer());
