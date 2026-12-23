/** The picture of the sound: one group of five bars per piece of work. A bar is a note, its height the pitch, and it lights as it sounds. */
import { useEffect, useRef } from "react";
import { player } from "./player";
import { useReducedMotion } from "./shared/page";
import { HEARD, LAST, TUNES } from "./score";
import type { Voice } from "./work";

const LONGEST_STEP = 7;
const height = (step: number) => `${26 + (step / LONGEST_STEP) * 62}%`;

/** The groups in one order that a change of state doesn't shuffle, with work that just went held for a moment. */
const drawnOf = (voices: readonly Voice[], staying: readonly Voice[]) =>
  [...voices.slice(0, HEARD), ...staying.filter((one) => !voices.some((voice) => voice.id === one.id))].sort((a, b) => a.id.localeCompare(b.id)).slice(0, HEARD + 1);

export function Scene({ voices, staying, playing }: { voices: readonly Voice[]; staying: readonly Voice[]; playing: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const drawn = drawnOf(voices, staying);
  const stuck = voices.slice(0, HEARD).some((voice) => voice.state === "stuck");
  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const stop = player().onNote((note, inMs) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        const root = frame.current;
        if (root === null || document.hidden) return;
        const group = [...root.querySelectorAll<HTMLElement>("[data-voice]")].find((one) => one.dataset.voice === note.voice);
        if (note.kind === "chime") {
          if (note.place !== 0) return;
          const spark = root.querySelector<HTMLElement>("[data-chime]")!;
          if (group !== undefined) spark.style.left = `${group.offsetLeft + group.parentElement!.offsetLeft + group.offsetWidth / 2 - 7}px`;
          const rise = reduced ? [{ opacity: 0.2 }, { opacity: 1 }, { opacity: 0 }] : [{ transform: "translateY(0)", opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: "translateY(-90px)", opacity: 0 }];
          spark.animate?.(rise, { duration: 1_800, easing: "ease-out" });
          root.querySelector("[data-sun]")?.animate?.([{ filter: "brightness(1)" }, { filter: "brightness(1.35)" }, { filter: "brightness(1)" }], { duration: 1_600 });
          return;
        }
        const bar = group?.querySelectorAll("i")[note.place];
        const land = note.kind === "landing";
        const lit = { filter: "brightness(1.55) saturate(0.8)" };
        bar?.animate?.(
          reduced ? [lit, { filter: "none" }] : [{ transform: land ? "scaleY(0)" : "scaleY(1)", filter: "none" }, { ...lit, transform: land ? "scaleY(1.22)" : "scaleY(1.12)", offset: land ? 0.18 : 0.08 }, { transform: "scaleY(1)", filter: "none" }],
          { duration: land ? 2_400 : 1_300, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" },
        );
      }, inMs);
      timers.add(timer);
    });
    return () => {
      stop();
      for (const timer of timers) clearTimeout(timer);
    };
  }, [reduced]);

  return (
    // The list under it says the same in words.
    <div ref={frame} className="ss-scene" data-playing={playing} data-stuck={stuck} data-many={drawn.length > 2} aria-hidden="true">
      <div className="ss-sun" data-sun />
      <span className="ss-chime" data-chime />
      <div className="ss-bars">
        {drawn.map((voice) => (
          <div key={voice.id} className="ss-group" data-voice={voice.id} data-state={voice.state}>
            <div className="ss-tune">
              {TUNES[voice.tune]!.map((step, place) => (
                <i key={place} data-missing={voice.state === "stuck" && place === LAST} style={{ height: height(step) }} />
              ))}
            </div>
          </div>
        ))}
      </div>
      <svg className="ss-water" viewBox="0 0 800 60" preserveAspectRatio="none">
        <path d="M0 16q100-20 200-4t200-3 200 4 200-4v51H0z" />
      </svg>
      {/* On the water, in front of what the bars stand behind. */}
      <div className="ss-names">
        {drawn.map((voice) => (
          <span key={voice.id} data-state={voice.state}>
            {voice.who}
          </span>
        ))}
      </div>
    </div>
  );
}

/** What each sound looks like, small: a whole tune, a chime, and a tune without its last note. */
export function SoundMark({ of }: { of: "tune" | "chime" | "stuck" }) {
  return (
    <svg className="ss-mark" viewBox="0 0 44 28" width="44" height="28" aria-hidden="true">
      {of === "chime"
        ? [[8, 21], [21, 14], [34, 7]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="4.5" className="ss-mark-chime" />)
        : [10, 15, 19, 23].map((tall, index) => <rect key={tall} x={2 + index * 8.5} y={28 - tall} width="5" height={tall + 3} rx="2.5" className="ss-mark-bar" />)}
      {of === "tune" ? <rect x="36" y="2" width="5" height="29" rx="2.5" className="ss-mark-bar" /> : of === "stuck" ? <rect x="36.7" y="2.7" width="4.6" height="30" rx="2.3" className="ss-mark-gap" /> : null}
    </svg>
  );
}
