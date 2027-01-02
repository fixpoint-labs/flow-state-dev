// @vitest-environment happy-dom
/**
 * New content never moves a conversation: the reader may be reading, at the
 * end or further up, and a reply streaming in used to drag them along. What
 * arrives below turns `atEnd` off so the app can offer a jump to it. Opening a
 * conversation still lands at its end, with nothing animating. A line the
 * person sends rises to near the top, with space kept under it, so its reply
 * streams in where they can read it instead of below the fold.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useJumpToLatest, type JumpToLatest } from "../src/hooks/useJumpToLatest";

afterEach(() => {
  cleanup();
  moves.length = 0;
});

/** Every scroll the hook asked for, in order: how it moved, and where to. */
const moves: { behavior: ScrollBehavior | undefined; top: number }[] = [];

const VIEW = 100;
const LINE = 40;

/** What the hook last returned. */
let feed!: JumpToLatest;

/** A feed of `lines` lines, sized as a browser would: each line 40px in a 100px view. */
function Feed({
  lines,
  startAtEnd,
  resetKey,
  elementKey,
  mine = [],
  status,
  composer,
  gapAboveLine,
  follow,
  tall = {},
}: {
  lines: number;
  /** The lines, by index, that are the person's own: marked with {@link JumpToLatest.mine}. */
  mine?: number[];
  /** A line that isn't anyone's, drawn last, such as "… is answering". */
  status?: boolean;
  /** A text field inside the feed, after its lines, such as a composer that scrolls with the conversation. */
  composer?: boolean;
  startAtEnd?: boolean;
  /** What the feed shows; a change is a different thing to open at the end of. `null`: no conversation yet. */
  resetKey?: string | null;
  /** A new value replaces the scrolling element itself, with the same content. */
  elementKey?: string;
  gapAboveLine?: number;
  follow?: boolean;
  /** Lines, by index, taller than one: how many lines' height each is. */
  tall?: Record<number, number>;
}) {
  feed = useJumpToLatest({ startAtEnd, resetKey, gapAboveLine, follow });
  const ref = feed.ref;
  return createElement(
    "div",
    {
      key: elementKey,
      "data-testid": "feed",
      ref: (node: HTMLDivElement | null) => ref(node && layOut(node)),
    },
    ...Array.from({ length: lines }, (_, i) =>
      createElement(
        "p",
        { key: i, "data-tall": tall[i], ...feed.line(`line ${i}`), ...(mine.includes(i) ? feed.mine(`line ${i}`) : {}) },
        `line ${i}`,
        // Growing changes what the line holds, as writing does.
        tall[i] === undefined ? null : createElement("i", { key: tall[i] }),
      ),
    ),
    status ? createElement("p", { key: "status" }, "answering") : null,
    composer ? createElement("textarea", { key: "composer", "aria-label": "composer" }) : null,
  );
}

/** Size `node` as a browser would: each `p` 40px in a 100px view. Every scroll it is asked for is recorded. */
function layOut(node: HTMLElement): HTMLElement {
  if (Object.getOwnPropertyDescriptor(node, "scrollHeight")) return node;
  let top = 0;
  Object.defineProperties(node, {
    clientHeight: { get: () => VIEW },
    scrollHeight: { get: () => Math.max(VIEW, Array.from(node.querySelectorAll("p")).reduce((sum, p) => sum + heightOf(p), 0) + space(node)) },
    // As a browser does, a feed whose end comes up past the view is read at its new end.
    scrollTop: { get: () => (top = Math.max(0, Math.min(top, node.scrollHeight - VIEW))), set: (v: number) => (top = Math.max(0, Math.min(v, node.scrollHeight - VIEW))) },
  });
  // A smooth scroll lands at once here: what the tests read is how it was asked for.
  node.scrollTo = ((options: ScrollToOptions) => {
    moves.push({ behavior: options.behavior, top: options.top ?? 0 });
    node.scrollTop = options.top ?? 0;
  }) as typeof node.scrollTo;
  return node;
}

/** A line's height: one line, or as many as it says. */
const heightOf = (p: HTMLElement) => LINE * Number(p.dataset.tall ?? 1);

/** The space the hook keeps below the last line, as the bottom padding it set. */
const space = (node: HTMLElement) => Number.parseFloat(node.style.paddingBottom) || 0;

// Each line's box, as a browser lays it out: 40px tall, stacked, moved up by the feed's scroll. The feed's own top is 0.
HTMLParagraphElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
  const feedNode = this.parentElement!;
  const all = Array.from(feedNode.querySelectorAll("p"));
  const top = all.slice(0, all.indexOf(this as HTMLParagraphElement)).reduce((sum, p) => sum + heightOf(p), 0) - feedNode.scrollTop;
  const height = heightOf(this);
  // Not drawn, as `display: none` leaves it: nowhere at all.
  if (height === 0) return new DOMRect(0, 0, 0, 0);
  return { top, bottom: top + height, left: 0, right: 100, width: 100, height, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
};

/** Where line `i`'s top sits below the feed's top edge, in pixels. */
const lineTop = (i: number) => screen.getByText(`line ${i}`).getBoundingClientRect().top;

/** The person turns the wheel over the feed, then the feed scrolls to `top`. */
function wheelTo(top: number) {
  const el = screen.getByTestId("feed");
  act(() => {
    el.dispatchEvent(new Event("wheel"));
    el.scrollTop = top;
    el.dispatchEvent(new Event("scroll"));
  });
}

const feedElement = (props: Parameters<typeof Feed>[0]) => createElement(Feed, props);

/** Let the MutationObserver's callback run. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

/** Let a frame pass, as a browser paints one after the feed opened. */
const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

/** Scroll the feed to `top` as the user would. */
function scrollTo(top: number) {
  const el = screen.getByTestId("feed");
  act(() => {
    el.scrollTop = top;
    el.dispatchEvent(new Event("scroll"));
  });
}

/** Open a feed of `lines` lines and let it finish opening. */
async function opened(lines: number, props: Omit<Parameters<typeof Feed>[0], "lines"> = {}) {
  const rendered = render(feedElement({ lines, ...props }));
  await settle();
  await nextFrame();
  moves.length = 0;
  return rendered;
}

describe("new content in a conversation", () => {
  it("does not move a reader at the end when a line arrives, and offers the jump to it", async () => {
    const { rerender } = await opened(20);
    const el = screen.getByTestId("feed");
    expect(el.scrollTop).toBe(20 * LINE - VIEW);
    expect(feed.atEnd).toBe(true);
    rerender(feedElement({ lines: 21 }));
    await settle();
    expect(moves).toEqual([]);
    expect(el.scrollTop).toBe(20 * LINE - VIEW);
    expect(feed.atEnd).toBe(false);
  });

  it("does not move a reader who scrolled up when lines arrive", async () => {
    const { rerender } = await opened(20);
    scrollTo(100);
    expect(feed.atEnd).toBe(false);
    rerender(feedElement({ lines: 25 }));
    await settle();
    expect(moves).toEqual([]);
    expect(screen.getByTestId("feed").scrollTop).toBe(100);
  });

  it("jumps to the end smoothly when asked, and hides the jump there", async () => {
    const { rerender } = await opened(20);
    rerender(feedElement({ lines: 23 }));
    await settle();
    expect(feed.atEnd).toBe(false);
    act(() => feed.jump());
    expect(moves.at(-1)).toEqual({ behavior: "smooth", top: 23 * LINE - VIEW });
    expect(screen.getByTestId("feed").scrollTop).toBe(23 * LINE - VIEW);
    expect(feed.atEnd).toBe(true);
    // Back at the end is no promise to follow: the next line still stays below.
    moves.length = 0;
    rerender(feedElement({ lines: 24 }));
    await settle();
    expect(moves).toEqual([]);
    expect(feed.atEnd).toBe(false);
  });

  it("counts the reader at the end again once they scroll back down to it", async () => {
    const { rerender } = await opened(20);
    rerender(feedElement({ lines: 22 }));
    await settle();
    expect(feed.atEnd).toBe(false);
    scrollTo(22 * LINE - VIEW);
    expect(feed.atEnd).toBe(true);
  });
});

/** The line's top is near the feed's top: below the edge, by no more than the goal check's 48px. */
const nearTop = (i: number) => {
  const top = lineTop(i);
  return top >= 0 && top <= 48;
};

describe("sending a line", () => {
  it("brings the line the person sent near the top, wherever they had scrolled to, and keeps space under a short reply", async () => {
    const { rerender } = await opened(20);
    scrollTo(0);
    act(() => feed.sent());
    rerender(feedElement({ lines: 21, mine: [20] }));
    await settle();
    expect(moves.at(-1)?.behavior).toBe("smooth");
    expect(nearTop(20)).toBe(true);
    // A reply shorter than the view: the line stays where it rose to, and the space under the reply is not "more below".
    moves.length = 0;
    rerender(feedElement({ lines: 22, mine: [20] }));
    await settle();
    expect(moves).toEqual([]);
    expect(nearTop(20)).toBe(true);
    expect(feed.atEnd).toBe(true);
  });

  it("does not move as the reply grows past the bottom edge, and offers the jump to it", async () => {
    const { rerender } = await opened(20);
    act(() => feed.sent());
    rerender(feedElement({ lines: 21, mine: [20] }));
    await settle();
    const top = screen.getByTestId("feed").scrollTop;
    moves.length = 0;
    rerender(feedElement({ lines: 30, mine: [20] }));
    await settle();
    expect(moves).toEqual([]);
    expect(screen.getByTestId("feed").scrollTop).toBe(top);
    expect(feed.atEnd).toBe(false);
  });

  it("jumps to the reply's end, not into the space kept under it", async () => {
    const { rerender } = await opened(20);
    act(() => feed.sent());
    rerender(feedElement({ lines: 21, mine: [20] }));
    await settle();
    // No reply yet: all that is under the line is the space.
    act(() => feed.jump());
    // The last line's bottom is the view's bottom.
    expect(lineTop(20) + LINE).toBe(VIEW);
    expect(feed.atEnd).toBe(true);
  });

  it("brings up the person's line, not a status row drawn before it", async () => {
    const { rerender } = await opened(20);
    act(() => feed.sent());
    rerender(feedElement({ lines: 20, status: true }));
    await settle();
    expect(moves).toEqual([]);
    rerender(feedElement({ lines: 21, mine: [20], status: true }));
    await settle();
    expect(nearTop(20)).toBe(true);
  });

  it("keeps the risen line where it is when a working line under the reply goes away", async () => {
    const { rerender } = await opened(20);
    act(() => feed.sent());
    rerender(feedElement({ lines: 21, mine: [20], status: true }));
    await settle();
    expect(nearTop(20)).toBe(true);
    const risen = lineTop(20);
    // The turn ends: the working line goes, and what is under the line is shorter.
    rerender(feedElement({ lines: 21, mine: [20] }));
    await settle();
    expect(lineTop(20)).toBe(risen);
  });

  it("brings up a line already drawn when the send is learned of after it, as an effect does", async () => {
    const { rerender } = await opened(20);
    rerender(feedElement({ lines: 21, mine: [20] }));
    act(() => feed.sent());
    await settle();
    expect(nearTop(20)).toBe(true);
  });

  it("does not bring up an earlier line of the person's that was already on screen", async () => {
    const { rerender } = await opened(21, { mine: [10] });
    scrollTo(0);
    act(() => feed.sent());
    await settle();
    await nextFrame();
    expect(moves).toEqual([]);
    rerender(feedElement({ lines: 22, mine: [10, 21] }));
    await settle();
    expect(nearTop(21)).toBe(true);
  });

  it("does not move once the person scrolls, down as well as up, before the line lands", async () => {
    const { rerender } = await opened(20);
    scrollTo(0);
    act(() => feed.sent());
    wheelTo(200);
    moves.length = 0;
    rerender(feedElement({ lines: 21, mine: [20] }));
    await settle();
    expect(moves).toEqual([]);
    expect(screen.getByTestId("feed").scrollTop).toBe(200);
  });

  it("counts a scroll key pressed on the feed as theirs: the line does not rise", async () => {
    const { rerender } = await opened(20);
    scrollTo(0);
    act(() => feed.sent());
    fireEvent.keyDown(screen.getByTestId("feed"), { key: " " });
    moves.length = 0;
    rerender(feedElement({ lines: 21, mine: [20] }));
    await settle();
    expect(moves).toEqual([]);
  });

  it("does not count typing in a text field inside the feed as a scroll: a space typed there leaves the line to rise", async () => {
    const { rerender } = await opened(20, { composer: true });
    scrollTo(0);
    act(() => feed.sent());
    fireEvent.keyDown(screen.getByLabelText("composer"), { key: " " });
    rerender(feedElement({ lines: 21, mine: [20], composer: true }));
    await settle();
    expect(nearTop(20)).toBe(true);
  });

  it("brings the line near the top in a conversation still shorter than the view", async () => {
    const { rerender } = await opened(1);
    act(() => feed.sent());
    rerender(feedElement({ lines: 2, mine: [1] }));
    await settle();
    // Its gap above it, as in a feed that overflows: the space is sized from where the content ends, not from the view.
    expect(lineTop(1)).toBe(16);
  });

  it("uses gapAboveLine when a header floats over the feed", async () => {
    const gap = 64;
    const { rerender } = await opened(20, { gapAboveLine: gap });
    scrollTo(0);
    act(() => feed.sent());
    rerender(feedElement({ lines: 21, mine: [20], gapAboveLine: gap }));
    await settle();
    expect(lineTop(20)).toBe(gap);
  });

  it("brings up the new line, not one of the person's drawn before a feed that opens at its start mounted", async () => {
    const { rerender } = await opened(5, { startAtEnd: false, mine: [1] });
    await nextFrame();
    await nextFrame();
    act(() => feed.sent());
    rerender(feedElement({ lines: 6, startAtEnd: false, mine: [1, 5] }));
    await settle();
    expect(nearTop(5)).toBe(true);
  });

  it("brings up the new line, not an earlier one of the person's, after the scrolling element is replaced", async () => {
    const { rerender } = await opened(20, { elementKey: "one", mine: [10] });
    rerender(feedElement({ lines: 20, elementKey: "two", mine: [10] }));
    await settle();
    await nextFrame();
    await nextFrame();
    scrollTo(0);
    act(() => feed.sent());
    rerender(feedElement({ lines: 21, elementKey: "two", mine: [10, 20] }));
    await settle();
    expect(nearTop(20)).toBe(true);
  });

  it("counts a scroll the person makes with the wheel as theirs: the view is no longer at the end", async () => {
    const { rerender } = await opened(20);
    act(() => feed.sent());
    rerender(feedElement({ lines: 21, mine: [20] }));
    await settle();
    wheelTo(0);
    expect(feed.atEnd).toBe(false);
  });

  it("brings up the first line of a conversation the send itself creates, though the key arrives before the line", async () => {
    // Nothing to show yet (`null`), then the send opens the conversation: its id lands before its first line does.
    const { rerender } = await opened(20, { resetKey: null });
    act(() => feed.sent());
    rerender(feedElement({ lines: 20, resetKey: "created" }));
    await settle();
    rerender(feedElement({ lines: 21, mine: [20], resetKey: "created" }));
    await settle();
    expect(moves.at(-1)?.behavior).toBe("smooth");
    expect(nearTop(20)).toBe(true);
    expect(space(screen.getByTestId("feed"))).toBeGreaterThan(0);
  });

  it("says how much space it keeps, for what sticks to the bottom of the view, until it is dropped", async () => {
    const { rerender } = await opened(20, { resetKey: "a" });
    act(() => feed.sent());
    rerender(feedElement({ lines: 21, mine: [20], resetKey: "a" }));
    await settle();
    const node = screen.getByTestId("feed");
    expect(space(node)).toBeGreaterThan(0);
    expect(node.style.getPropertyValue("--feed-space")).toBe(`${space(node)}px`);
    rerender(feedElement({ lines: 30, resetKey: "b" }));
    await settle();
    expect(node.style.getPropertyValue("--feed-space")).toBe("");
  });

  it("keeps the rise of the first line of a conversation the send creates, though the line lands before the key", async () => {
    // A line drawn as it goes out, then the conversation's id from the reply.
    const { rerender } = await opened(20, { resetKey: null });
    act(() => feed.sent());
    rerender(feedElement({ lines: 21, mine: [20], resetKey: null }));
    await settle();
    rerender(feedElement({ lines: 21, mine: [20], resetKey: "created" }));
    await settle();
    expect(nearTop(20)).toBe(true);
    expect(space(screen.getByTestId("feed"))).toBeGreaterThan(0);
  });

  it("brings up the line sent while the scrolling element is replaced, in the same conversation", async () => {
    const { rerender } = await opened(20, { resetKey: "a", elementKey: "one" });
    act(() => feed.sent());
    rerender(feedElement({ lines: 20, resetKey: "a", elementKey: "two" }));
    await settle();
    rerender(feedElement({ lines: 21, mine: [20], resetKey: "a", elementKey: "two" }));
    await settle();
    expect(nearTop(20)).toBe(true);
  });

  it("brings up the line sent while the scrolling element is replaced, not an earlier one of the person's", async () => {
    const { rerender } = await opened(20, { resetKey: "a", elementKey: "one", mine: [10] });
    act(() => feed.sent());
    rerender(feedElement({ lines: 20, resetKey: "a", elementKey: "two", mine: [10] }));
    await settle();
    rerender(feedElement({ lines: 21, mine: [10, 20], resetKey: "a", elementKey: "two" }));
    await settle();
    expect(nearTop(20)).toBe(true);
  });

  it("drops the space on switching to another conversation, which opens at its end", async () => {
    const { rerender } = await opened(20, { resetKey: "a" });
    act(() => feed.sent());
    rerender(feedElement({ lines: 21, mine: [20], resetKey: "a" }));
    await settle();
    moves.length = 0;
    rerender(feedElement({ lines: 30, resetKey: "b" }));
    await settle();
    expect(screen.getByTestId("feed").style.paddingBottom).toBe("");
    expect(screen.getByTestId("feed").scrollTop).toBe(30 * LINE - VIEW);
    expect(moves.every((m) => m.behavior === "instant")).toBe(true);
  });
});

describe("a feed that follows", () => {
  const follow = true;
  const el = () => screen.getByTestId("feed");
  const END = (lines: number) => lines * LINE - VIEW;

  it("goes down to each line that arrives while the reader is at the end, smoothly and with no jump offered", async () => {
    const { rerender } = await opened(20, { follow });
    for (const lines of [21, 22, 23]) {
      rerender(feedElement({ lines, follow }));
      await settle();
      expect(el().scrollTop).toBe(END(lines));
    }
    expect(moves.map((m) => m.behavior)).toEqual(["smooth", "smooth", "smooth"]);
    expect(feed.atEnd).toBe(true);
  });

  // The whole point of not going to the end: a reply that lands at once is read from its first words.
  it("stops with a tall reply's top near the top when it lands at once, and offers the jump to the rest", async () => {
    const { rerender } = await opened(20, { follow });
    rerender(feedElement({ lines: 21, tall: { 20: 10 }, follow }));
    await settle();
    expect(nearTop(20)).toBe(true);
    expect(moves).toHaveLength(1);
    expect(moves[0]!.behavior).toBe("smooth");
    expect(feed.atEnd).toBe(false);
    // The reader is on it: what lands after stays below.
    rerender(feedElement({ lines: 23, tall: { 20: 10 }, follow }));
    await settle();
    expect(nearTop(20)).toBe(true);
    expect(moves).toHaveLength(1);
  });

  it("starts at the first of several lines that land together", async () => {
    const { rerender } = await opened(20, { follow });
    rerender(feedElement({ lines: 30, follow }));
    await settle();
    expect(nearTop(20)).toBe(true);
  });

  it("goes with a reply as it is written until its top is near the top, then holds", async () => {
    const { rerender } = await opened(20, { follow });
    for (const height of [1, 2, 3, 6, 12]) {
      rerender(feedElement({ lines: 21, tall: { 20: height }, follow }));
      await settle();
      expect(lineTop(20)).toBeGreaterThanOrEqual(0);
    }
    expect(feed.atEnd).toBe(false);
  });

  // What sits under the last line, such as padding, crosses the bottom edge before the line itself does.
  it("holds a growing reply's top in view with something that is no line under it", async () => {
    const { rerender } = await opened(20, { follow, status: true });
    act(() => feed.sent());
    rerender(feedElement({ lines: 21, mine: [20], status: true, follow }));
    await settle();
    for (const height of [1, 2, 3, 4, 5, 6, 7, 8]) {
      rerender(feedElement({ lines: 22, mine: [20], tall: { 21: height }, status: true, follow }));
      await settle();
      // The line it answers stays above it.
      expect(nearTop(20)).toBe(true);
    }
    expect(feed.atEnd).toBe(false);
  });

  // Workstation hides a line that draws nothing, such as a reply with no words yet.
  it("shows a reply from its top when its line was there, hidden, before it had words", async () => {
    const { rerender } = await opened(20, { follow });
    rerender(feedElement({ lines: 21, tall: { 20: 0 }, follow }));
    await settle();
    rerender(feedElement({ lines: 21, tall: { 20: 10 }, follow }));
    await settle();
    expect(nearTop(20)).toBe(true);
    expect(moves.every((m) => m.behavior === "smooth")).toBe(true);
  });

  it("shows what lands after a tall reply shrank back to the end", async () => {
    const { rerender } = await opened(20, { follow });
    rerender(feedElement({ lines: 21, tall: { 20: 10 }, follow }));
    await settle();
    rerender(feedElement({ lines: 21, tall: { 20: 2 }, follow }));
    await settle();
    expect(feed.atEnd).toBe(true);
    rerender(feedElement({ lines: 22, tall: { 20: 2 }, follow }));
    await settle();
    expect(el().scrollTop).toBe(END(23));
  });

  it("does not move at all for a reply too tall for the view when half the view already shows it", async () => {
    // Two lines in a view of two and a half: the reply starts 40px down, with 60px of it in view.
    const { rerender } = await opened(1, { follow });
    for (const height of [1, 6]) {
      rerender(feedElement({ lines: 2, tall: { 1: height }, follow }));
      await settle();
    }
    expect(el().scrollTop).toBe(0);
    expect(moves).toEqual([]);
    expect(feed.atEnd).toBe(false);
  });

  it("keeps the reader's place, at once, when something above what they have read grows", async () => {
    const { rerender } = await opened(20, { follow, tall: { 3: 1 } });
    rerender(feedElement({ lines: 20, tall: { 3: 10 }, follow }));
    await settle();
    expect(el().scrollTop).toBe(END(29));
    expect(moves.every((m) => m.behavior === "instant")).toBe(true);
    expect(feed.atEnd).toBe(true);
  });

  it("keeps a reader who went to the end of a tall reply there as it grows, never skipping past what they have not seen", async () => {
    const { rerender } = await opened(20, { follow });
    rerender(feedElement({ lines: 21, tall: { 20: 10 }, follow }));
    await settle();
    act(() => feed.jump());
    rerender(feedElement({ lines: 21, tall: { 20: 11 }, follow }));
    await settle();
    expect(el().scrollTop).toBe(END(31));
    const readTo = 31 * LINE;
    rerender(feedElement({ lines: 21, tall: { 20: 30 }, follow }));
    await settle();
    expect(readTo - el().scrollTop).toBeGreaterThanOrEqual(0);
    expect(readTo - el().scrollTop).toBeLessThan(VIEW);
  });

  it("leaves a reader who scrolled up where they are, however little they scrolled, and offers the jump", async () => {
    const { rerender } = await opened(20, { follow });
    // Still within the slack that counts as the end: up is up.
    scrollTo(END(20) - 10);
    rerender(feedElement({ lines: 23, follow }));
    await settle();
    expect(moves).toEqual([]);
    expect(el().scrollTop).toBe(END(20) - 10);
    expect(feed.atEnd).toBe(false);
  });

  it("lets go as the wheel turns up, before the browser has moved anything", async () => {
    const { rerender } = await opened(20, { follow });
    act(() => void el().dispatchEvent(new WheelEvent("wheel", { deltaY: -40 })));
    rerender(feedElement({ lines: 21, follow }));
    await settle();
    expect(moves).toEqual([]);
  });

  it("follows again once the reader scrolls back down to the end, or jumps there", async () => {
    const { rerender } = await opened(20, { follow });
    scrollTo(100);
    scrollTo(END(20));
    rerender(feedElement({ lines: 21, follow }));
    await settle();
    expect(el().scrollTop).toBe(END(21));
    scrollTo(100);
    act(() => feed.jump());
    rerender(feedElement({ lines: 22, follow }));
    await settle();
    expect(el().scrollTop).toBe(END(22));
  });

  it("raises a sent line and holds it while its reply is short, and through one too tall to show whole", async () => {
    const { rerender } = await opened(20, { follow });
    scrollTo(0);
    act(() => feed.sent());
    rerender(feedElement({ lines: 21, mine: [20], follow }));
    await settle();
    const risen = el().scrollTop;
    rerender(feedElement({ lines: 22, mine: [20], follow }));
    await settle();
    expect(el().scrollTop).toBe(risen);
    rerender(feedElement({ lines: 22, mine: [20], tall: { 21: 20 }, follow }));
    await settle();
    expect(nearTop(20)).toBe(true);
    expect(feed.atEnd).toBe(false);
  });

  it("shows the top of a reply that lands in the same change as the line it answers", async () => {
    const { rerender } = await opened(20, { follow });
    act(() => feed.sent());
    rerender(feedElement({ lines: 22, mine: [20], tall: { 21: 20 }, follow }));
    await settle();
    expect(nearTop(20)).toBe(true);
    expect(lineTop(21)).toBeLessThanOrEqual(VIEW / 2 + LINE);
  });

  it("does not take what a press in the feed opens for new content: the view stays on it, and stops following", async () => {
    const { rerender } = await opened(20, { follow });
    fireEvent.click(screen.getByText("line 19"));
    rerender(feedElement({ lines: 24, follow }));
    await settle();
    expect(el().scrollTop).toBe(END(20));
    await nextFrame();
    await nextFrame();
    expect(feed.atEnd).toBe(false);
    rerender(feedElement({ lines: 25, follow }));
    await settle();
    expect(el().scrollTop).toBe(END(20));
  });

  it("shows a line of the person's asked for by its key, and stays there as more arrives", async () => {
    const { rerender } = await opened(20, { follow, mine: [5] });
    act(() => feed.show("line 5"));
    expect(moves.at(-1)?.behavior).toBe("smooth");
    expect(nearTop(5)).toBe(true);
    const at = el().scrollTop;
    rerender(feedElement({ lines: 22, mine: [5], follow }));
    await settle();
    expect(el().scrollTop).toBe(at);
  });
});

/**
 * A view that draws an empty state in place of the feed until there is something in it, such as a
 * conversation with no requests yet: the hook runs, the scrolling element doesn't.
 */
function Late({ lines, mine = [], startAtEnd, resetKey }: { lines: number; mine?: number[]; startAtEnd?: boolean; resetKey?: string | null }) {
  feed = useJumpToLatest({ startAtEnd, resetKey });
  if (lines === 0) return createElement("span", null, "nothing yet");
  return createElement(
    "div",
    { "data-testid": "feed", ref: (node: HTMLDivElement | null) => feed.ref(node && layOut(node)) },
    Array.from({ length: lines }, (_, i) => createElement("p", { key: i, ...(mine.includes(i) ? feed.mine(`line ${i}`) : {}) }, `line ${i}`)),
  );
}
const late = (props: Parameters<typeof Late>[0]) => createElement(Late, props);

describe("sending before the feed exists", () => {
  // The first send into an empty conversation: the feed mounts with the line, then the reply streams in under it.
  for (const startAtEnd of [true, false]) {
    it(`brings up the first line, sent before the feed mounted, and keeps the reply below it (startAtEnd ${startAtEnd})`, async () => {
      const { rerender } = render(late({ lines: 0, startAtEnd }));
      act(() => feed.sent());
      rerender(late({ lines: 1, mine: [0], startAtEnd }));
      await settle();
      expect(space(screen.getByTestId("feed"))).toBeGreaterThan(0);
      // The reply grows past the bottom edge over several draws: the view stays on the line.
      for (const lines of [2, 4, 8, 12]) {
        rerender(late({ lines, mine: [0], startAtEnd }));
        await settle();
        await nextFrame();
      }
      expect(nearTop(0)).toBe(true);
      expect(feed.atEnd).toBe(false);
    });
  }

  it("brings up the first line of a conversation the send creates, when the feed mounts with the key", async () => {
    const { rerender } = render(late({ lines: 0, resetKey: null }));
    act(() => feed.sent());
    rerender(late({ lines: 1, mine: [0], resetKey: "created" }));
    await settle();
    rerender(late({ lines: 12, mine: [0], resetKey: "created" }));
    await settle();
    await nextFrame();
    expect(nearTop(0)).toBe(true);
    expect(feed.atEnd).toBe(false);
  });

  it("opens at the end of what the feed mounts with before the line, then brings the line up when it lands", async () => {
    const { rerender } = render(late({ lines: 0 }));
    act(() => feed.sent());
    rerender(late({ lines: 30 }));
    await settle();
    expect(screen.getByTestId("feed").scrollTop).toBe(30 * LINE - VIEW);
    rerender(late({ lines: 31, mine: [30] }));
    await settle();
    expect(nearTop(30)).toBe(true);
  });

  it("does not lift a line of another conversation switched to before the feed mounted: it opens at its end", async () => {
    const { rerender } = render(late({ lines: 0, resetKey: "a" }));
    act(() => feed.sent());
    rerender(late({ lines: 0, resetKey: "b" }));
    rerender(late({ lines: 20, mine: [15], resetKey: "b" }));
    await settle();
    expect(screen.getByTestId("feed").scrollTop).toBe(20 * LINE - VIEW);
    expect(space(screen.getByTestId("feed"))).toBe(0);
  });

  it("with no send, mounts at the end of what it holds, the person's lines included", async () => {
    const { rerender } = render(late({ lines: 0 }));
    rerender(late({ lines: 20, mine: [19] }));
    await settle();
    expect(screen.getByTestId("feed").scrollTop).toBe(20 * LINE - VIEW);
    expect(space(screen.getByTestId("feed"))).toBe(0);
  });
});

describe("opening a conversation", () => {
  it("opens already at the end: nothing animates on mount", async () => {
    render(feedElement({ lines: 20 }));
    await settle();
    expect(screen.getByTestId("feed").scrollTop).toBe(20 * LINE - VIEW);
    expect(moves.length).toBeGreaterThan(0);
    expect(moves.every((m) => m.behavior === "instant")).toBe(true);
  });

  it("lands a first read that fills an empty feed at the end at once, not gliding down from the top", async () => {
    const { rerender } = render(feedElement({ lines: 0 }));
    await settle();
    rerender(feedElement({ lines: 20 }));
    await settle();
    expect(screen.getByTestId("feed").scrollTop).toBe(20 * LINE - VIEW);
    expect(moves.every((m) => m.behavior === "instant")).toBe(true);
  });

  it("switches to another conversation already at its end, even from a reader scrolled up in the last one", async () => {
    const { rerender } = await opened(20, { resetKey: "a" });
    scrollTo(0);
    rerender(feedElement({ lines: 30, resetKey: "b" }));
    await settle();
    expect(screen.getByTestId("feed").scrollTop).toBe(30 * LINE - VIEW);
    expect(moves.length).toBeGreaterThan(0);
    expect(moves.every((m) => m.behavior === "instant")).toBe(true);
    expect(feed.atEnd).toBe(true);
    // Opened, the new conversation keeps the rule: what arrives stays below.
    await nextFrame();
    moves.length = 0;
    rerender(feedElement({ lines: 31, resetKey: "b" }));
    await settle();
    expect(moves).toEqual([]);
  });

  it("opens at the end of a conversation switched to that loads after the switch, even a frame or more later", async () => {
    const { rerender } = await opened(20, { resetKey: "a" });
    // The key moves while the old lines are still shown; then the feed empties while the new one is read.
    rerender(feedElement({ lines: 20, resetKey: "b" }));
    await settle();
    rerender(feedElement({ lines: 0, resetKey: "b" }));
    await settle();
    await nextFrame();
    await nextFrame();
    rerender(feedElement({ lines: 30, resetKey: "b" }));
    await settle();
    expect(screen.getByTestId("feed").scrollTop).toBe(30 * LINE - VIEW);
    expect(moves.every((m) => m.behavior === "instant")).toBe(true);
  });

  it("opens at the end of a conversation that arrives where there was none, when no send waits for it", async () => {
    const { rerender } = await opened(20, { resetKey: null });
    scrollTo(0);
    rerender(feedElement({ lines: 30, resetKey: "found" }));
    await settle();
    expect(screen.getByTestId("feed").scrollTop).toBe(30 * LINE - VIEW);
    expect(moves.every((m) => m.behavior === "instant")).toBe(true);
  });

  it("leaves a user who scrolled up where they are when only the scrolling element is replaced", async () => {
    const { rerender } = await opened(5, { resetKey: "a", elementKey: "one" });
    scrollTo(0);
    rerender(feedElement({ lines: 5, resetKey: "a", elementKey: "two" }));
    await settle();
    expect(screen.getByTestId("feed").scrollTop).toBe(0);
  });

  it("opened at the start, stays there as lines arrive, and brings the person's own line near the top", async () => {
    const { rerender } = await opened(5, { startAtEnd: false });
    const el = screen.getByTestId("feed");
    expect(el.scrollTop).toBe(0);
    rerender(feedElement({ lines: 6, startAtEnd: false }));
    await settle();
    expect(el.scrollTop).toBe(0);
    act(() => feed.sent());
    rerender(feedElement({ lines: 7, startAtEnd: false, mine: [6] }));
    await settle();
    expect(nearTop(6)).toBe(true);
  });

  it("opened at the start, drops the space kept for the last conversation's line on a switch", async () => {
    const { rerender } = await opened(20, { startAtEnd: false, resetKey: "a" });
    act(() => feed.sent());
    rerender(feedElement({ lines: 21, mine: [20], startAtEnd: false, resetKey: "a" }));
    await settle();
    expect(space(screen.getByTestId("feed"))).toBeGreaterThan(0);
    rerender(feedElement({ lines: 3, startAtEnd: false, resetKey: "b" }));
    await settle();
    expect(screen.getByTestId("feed").style.paddingBottom).toBe("");
  });

  it("opened at the start, does not lift a line of the next conversation for a send made in the last one", async () => {
    const { rerender } = await opened(5, { startAtEnd: false, resetKey: "a" });
    act(() => feed.sent());
    rerender(feedElement({ lines: 0, startAtEnd: false, resetKey: "b" }));
    await settle();
    moves.length = 0;
    rerender(feedElement({ lines: 20, mine: [15], startAtEnd: false, resetKey: "b" }));
    await settle();
    expect(screen.getByTestId("feed").scrollTop).toBe(0);
    expect(moves).toEqual([]);
  });

  it("does not open at the end for a changed key when it opens at the start", async () => {
    const { rerender } = await opened(5, { startAtEnd: false, resetKey: "a" });
    rerender(feedElement({ lines: 7, startAtEnd: false, resetKey: "b" }));
    await settle();
    expect(screen.getByTestId("feed").scrollTop).toBe(0);
  });
});
