/**
 * The one player on the page. The sidebar row and the sheet are built apart, so each has its own copy
 * of this file: whichever comes first puts its player on the page, and the other uses that one.
 * Closing the sheet doesn't stop it. Only one window makes sound at a time.
 */
import { begin, chime, compose, HEARD, landing, type Note, type Score } from "./score";
import { createInstrument, type Instrument } from "./sound";
import { changes, markOf, type Voice, type Work } from "./work";

export interface Heard {
  readonly playing: boolean;
  /** Another window of this browser is playing. */
  readonly elsewhere: boolean;
  readonly volume: number;
  readonly muted: boolean;
  /** Undefined until the first read. */
  readonly work: Work | undefined;
  /** The sample is on, and how far it has come. */
  readonly sample: "working" | "stuck" | "answered" | undefined;
  readonly leftOut: readonly string[];
  readonly problem: string | undefined;
  /** Teammates stopped answering, so what the team is doing isn't known. */
  readonly lost: boolean;
  /** Something on the page draws or plays the team's work, so it has to be read. */
  readonly wanted: boolean;
}

const SETTINGS = "soundscape.settings";
const PLAYING = "soundscape.playing";
/** A window that stopped saying it plays this long ago is gone. */
const GONE = 12_000;
const LEFT_OUT = 60;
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
type Settings = Pick<Heard, "volume" | "muted" | "leftOut">;
function settings(): Settings {
  const read = stored<Settings>(SETTINGS);
  return {
    volume: typeof read.volume === "number" && read.volume >= 0 && read.volume <= 1 ? read.volume : 0.6,
    muted: read.muted === true,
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
const STOPPED = "The browser stopped the sound. Press Play to go on.";

export function createPlayer() {
  const id = `${Math.random()}`;
  let state: Heard = { playing: false, elsewhere: false, ...settings(), work: undefined, sample: undefined, problem: undefined, lost: false, wanted: false };
  const watchers = new Set<() => void>();
  const noteWatchers = new Set<(note: Note, inMs: number) => void>();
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
  let script: ReturnType<typeof setTimeout>[] = [];

  const clock = () => performance.now() / 1000;
  const set = (next: Partial<Heard>) => {
    state = { ...state, ...next };
    state = { ...state, wanted: state.playing || looking > 0 };
    for (const watcher of [...watchers]) watcher();
  };
  const onContext = (at: number) => Math.max(ctx!.currentTime + 0.02, ctx!.currentTime + (at - clock()));
  const sound = (notes: readonly Note[]) => {
    for (const note of notes) {
      if (ctx !== undefined) instrument!.note(note, onContext(note.at));
      for (const watcher of noteWatchers) watcher(note, Math.max(0, (note.at - clock()) * 1000));
    }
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
    const written = compose(score!, voices, now, now + (document.hidden ? 2.5 : 1));
    score = written.score;
    sound(written.notes);
    if (ctx !== undefined) for (const chord of written.chords) instrument!.chord(chord, onContext(chord.at));
  };

  /** Draw `work`, and sound what changed since the last read. `ended` takes the conversations that are over. */
  const take = (work: Work): Voice[] => {
    const before = state.work;
    set({ work });
    if (before === undefined || !state.playing) return [];
    const { landed, finished, ended } = changes(before, work, state.leftOut);
    const at = clock() + 0.15;
    // The ground first, so the note lands on it.
    tick();
    sound(landed.map((voice) => landing(voice, at)));
    sound(finished.slice(0, 3).flatMap((voice, index) => chime(voice, at + (landed.includes(voice) ? 1.4 : 0.2) + index * 0.9)));
    return ended;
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
    setTimeout(() => void closing.close().catch(() => undefined), 1_500);
  };
  const pause = (more: Partial<Heard> = {}) => {
    if (!state.playing) return;
    unscript();
    set({ playing: false, ...more });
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
    store(SETTINGS, { volume: state.volume, muted: state.muted, leftOut: state.leftOut });
    volume();
  };
  const checkElsewhere = () => {
    const other = stored<{ id: string; at: number }>(PLAYING);
    const elsewhere = other.id !== undefined && other.id !== id && Date.now() - (other.at ?? 0) < GONE;
    if (elsewhere && state.playing) pause({ elsewhere });
    else if (elsewhere !== state.elsewhere) set({ elsewhere });
    if (elsewhere) setTimeout(checkElsewhere, GONE + 500);
  };
  window.addEventListener("storage", (event) => {
    if (event.key === SETTINGS) {
      const { leftOut, ...rest } = settings();
      set({ ...rest, leftOut });
      volume();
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
    /** Hear of each note, with the milliseconds until it sounds. */
    onNote(watcher: (note: Note, inMs: number) => void) {
      noteWatchers.add(watcher);
      return () => void noteWatchers.delete(watcher);
    },
    /** The sheet is open. */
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
    /** Don't sound `voice` until something new holds it. */
    leaveOut(voice: Voice) {
      save({ leftOut: [...state.leftOut, markOf(voice)].slice(-LEFT_OUT) });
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
    /** A conversation ended well: it chimes, after its missing note when it was stuck. */
    ended(voice: Voice, done: boolean) {
      if (!state.playing || state.sample !== undefined) return;
      const at = clock() + 0.15;
      if (voice.state === "stuck") sound([landing(voice, at)]);
      if (done) sound(chime(voice, at + (voice.state === "stuck" ? 1.4 : 0.1)));
    },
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
      set({ sample: "working", work: sampleWork([WRITER, RESEARCHER, CODER]), lost: false });
      play();
      volume(1);
      script = [
        setTimeout(() => {
          if (state.playing) sound(chime(RESEARCHER, clock() + 0.1));
          set({ work: sampleWork([WRITER, CODER]) });
        }, 9_000),
        setTimeout(() => set({ sample: "stuck", work: sampleWork([{ ...WRITER, ...STUCK, since: Date.now() }, CODER]) }), 15_000),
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
      set({ sample: undefined, work: team });
      if (!listen) pause();
      else if (!state.playing) play();
    },
  };
}
export type Player = ReturnType<typeof createPlayer>;

const PLACE = Symbol.for("soundscape.player/1");
/** The page's player. */
export const player = (): Player => ((globalThis as unknown as Record<symbol, Player | undefined>)[PLACE] ??= createPlayer());
