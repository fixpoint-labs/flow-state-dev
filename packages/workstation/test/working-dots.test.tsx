// @vitest-environment happy-dom
/**
 * The working dots say by how they move what a turn is doing, so a search
 * reads differently from a command. Every move starts and ends as the same
 * straight row and a new one waits for the loop under way, so the dots never
 * jump. They are decorative, hold still under reduced motion, and give way to
 * the highlighter while the turn waits on you.
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Conversation } from "../src/components/Conversation";
import { MOVES, WorkingDots } from "../src/components/WorkingDots";
import type { ConversationView } from "../src/lib/conversation";
import { lookOf } from "../src/lib/looks";
import { moveOf, type WorkingMove } from "../src/lib/working-move";
import { call, linesOf, message, parked } from "./lines";
import { rosterEntry } from "./scripted-server";
import { standInFollower, TestProvider } from "./stub-server";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("every move", () => {
  it.each(Object.keys(MOVES) as WorkingMove[])("%s starts and ends as the same straight row", (move) => {
    for (const t of [0, 1]) {
      // Which dot stands where may change (one hops over the others); the row they make doesn't.
      const dots = [...MOVES[move][1](t)].sort((a, b) => a[0] - b[0]);
      dots.forEach(([x, y, size], i) => {
        expect(x).toBeCloseTo([0, 9.5, 19][i]!, 1);
        expect(y).toBeCloseTo(0, 1);
        expect(size).toBeCloseTo(1, 1);
      });
    }
  });
});

describe("the dots on screen", () => {
  /** The browser's animations, stood in for: each call's length, and the first dot's, whose end is the loop's. */
  const played = () => {
    const loops: { ms: number; end: () => void }[] = [];
    vi.spyOn(Element.prototype, "animate").mockImplementation(function (this: Element, _frames, ms) {
      const animation = { onfinish: null as null | (() => void) };
      if (this === this.parentElement!.firstElementChild) loops.push({ ms: ms as number, end: () => animation.onfinish?.() });
      return animation as unknown as Animation;
    });
    return loops;
  };

  it("finish the loop under way before they make a new move", () => {
    const loops = played();
    const view = render(<WorkingDots move="lens" />);
    view.rerender(<WorkingDots move="belt" />);
    expect(loops.map((loop) => loop.ms)).toEqual([MOVES.lens[0]]);
    loops[0]!.end();
    expect(loops.map((loop) => loop.ms)).toEqual([MOVES.lens[0], MOVES.belt[0]]);
    // Gone from the page, they start no other.
    view.unmount();
    loops[1]!.end();
    expect(loops).toHaveLength(2);
  });

  it("hold still under reduced motion, also when it is turned on or off while they move", () => {
    const loops = played();
    let changed = () => {};
    const still = { matches: true, addEventListener: (_: string, listener: () => void) => void (changed = listener), removeEventListener: () => void (changed = () => {}) };
    vi.stubGlobal("matchMedia", () => still);
    const turn = (on: boolean) => {
      still.matches = on;
      changed();
    };
    const view = render(<WorkingDots />);
    expect(view.container.querySelectorAll("[data-working] > *")).toHaveLength(3);
    expect(loops).toHaveLength(0);
    turn(false);
    expect(loops).toHaveLength(1);
    turn(true);
    loops[0]!.end();
    expect(loops).toHaveLength(1);
    // Gone from the page, they no longer listen.
    view.unmount();
    turn(false);
    expect(loops).toHaveLength(1);
  });
});

describe("what the dots say in a conversation", () => {
  const shown = (initial: ConversationView) => {
    const follower = standInFollower("s1", initial);
    const view = render(
      <TestProvider>
        <follower.Follower />
        <Conversation worker={rosterEntry({ id: "lead", name: "Lead", description: "Coordinates work" })} sessionId="s1" nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => false} onFire={async () => {}} onOpen={() => {}} />
      </TestProvider>,
    );
    const activity = () => view.container.querySelector("[data-chat-activity]");
    return { ...follower, activity, dots: () => activity()?.querySelector("[data-working]") };
  };
  const turn = (...items: object[]): ConversationView => ({ lines: linesOf(items), running: true, stopping: false, backgroundRunning: 0 });

  it("go by the step under way, from its first to its last, and rest between steps", () => {
    const { show, activity, dots } = shown(turn(message("u", "r1", "user", "Go")));
    const saying = () => dots()?.getAttribute("data-working");
    expect(saying()).toBe("dots");
    expect(dots()?.getAttribute("aria-hidden")).toBe("true");
    for (const [tool, move] of [["createTask", "gather"], ["grep", "lens"], ["read_file", "run"], ["edit_file", "keys"], ["bash", "belt"], ["listTasks", "hop"]] as const) {
      act(() => show(turn(call("c", "r1", tool, {}, "in_progress"))));
      expect([tool, saying()]).toEqual([tool, move]);
    }
    act(() => show(turn(call("c", "r1", "bash", {}, "failed"))));
    expect(saying()).toBe("bounce");
    // The words still say who is answering; the dots add none.
    expect(activity()?.textContent).toMatch(/^Lead · /);
  });

  it("give way to the highlighter while the turn waits on you", () => {
    const { activity, dots } = shown(turn(parked("read", "r1", "readProjectSource")));
    expect(activity()?.textContent).toBe("Lead · waiting on you");
    expect(dots()).toBeNull();
  });

  it("make one move for every tool that does the same thing, and hop for one nobody knows", () => {
    expect(["Bash", "shell", "command_execution"].map(moveOf)).toEqual(["belt", "belt", "belt"]);
    expect(moveOf("a_plugins_own_tool")).toBe("hop");
  });
});
