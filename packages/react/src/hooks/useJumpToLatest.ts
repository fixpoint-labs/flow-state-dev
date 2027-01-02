/**
 * The one scroll rule every app's conversation shares, as ChatGPT and Claude
 * scroll: a line you send rises to near the top of the view and its reply
 * streams in below it; after that, nothing you didn't do moves the view.
 *
 * - **Your line rises.** Call {@link JumpToLatest.sent} when the person sends,
 *   and mark each of their lines with {@link JumpToLatest.mine}. When the line
 *   lands (or if it is already drawn, for an app that learns of the send after
 *   it), the feed scrolls it to near its top, once, smoothly, wherever the
 *   reader was. A scroll by the person before it lands cancels the move.
 * - **Space below it.** So that line can reach the top under a short reply, the
 *   feed keeps space at its end, as bottom padding on the scrolling element.
 *   The space shrinks as the reply grows and is gone once the reply fills the
 *   view. It stays until the next send, open or switch: taking it away sooner
 *   would move the view. What sticks to the bottom of the view stands above that
 *   padding, so the element's `--feed-space` says how much to go down by.
 * - **New content stays below.** A reply growing past the bottom edge, a card
 *   landing, a line from someone else: none of it scrolls the feed, even while
 *   the reader is at the end. `atEnd` turns `false` instead, so the app can
 *   show a jump-to-latest button that calls {@link JumpToLatest.jump}. Both
 *   look at content only: the kept space is not "more below".
 * - **Or it brings it into view.** With `follow`, a feed whose reader is at the
 *   end shows them what arrives, moving as little as it can. What fits in view
 *   moves nothing. What runs past the bottom edge is scrolled up to, smoothly,
 *   but never so far that its first words leave the view: a reply taller than
 *   the view rests with its top near the top, or stays where it is when half
 *   the view already shows it, and the rest waits behind the jump-to-latest
 *   button. A reader who goes to the end of such a reply is kept there as it
 *   grows. One who has scrolled up, or has just opened something in the feed,
 *   is left where they are.
 * - **Any scroll by the person is theirs**, in any direction: wheel, touch,
 *   scroll keys, or a press on the scrollbar. A move the hook makes itself is
 *   not.
 * - **Opening is not an animation.** A feed that opens, whether mounted, shown
 *   for a different conversation (`resetKey`), or filled by its first read, is
 *   already at its end on the first frame anyone sees.
 */
import { useCallback, useLayoutEffect, useRef, useState } from "react";

/** How close to the end, in pixels, still counts as at the end. */
const AT_END_SLACK = 32;

/** The gap, in pixels, a risen line keeps between its top and the feed's top edge. */
const DEFAULT_GAP_ABOVE_LINE = 16;

/** The attribute {@link JumpToLatest.mine} puts on the person's lines. */
const MINE = "data-sent-line";

/** The attribute {@link JumpToLatest.line} puts on every line. */
const ANY = "data-feed-line";

/** How much of the view must already show a reply too tall for it, for the view to stay where it is. */
const SHOWN_ENOUGH = 0.5;

/** Keys a feed's scroll by: what a person does to scroll it themselves. */
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

export type JumpToLatestOptions = {
  /**
   * Open at the end (the default). `false` opens where the element starts, such
   * as a feed with a lead above its turns.
   */
  startAtEnd?: boolean;
  /**
   * What the feed shows, such as a session id. When it changes, a feed that
   * starts at the end opens at the end again, instantly, whatever the reader
   * had scrolled to in the last one. Replacing the scrolling element with the
   * same key leaves the reader where they were. Either way, the space kept
   * under the last conversation's line, and a send still waiting for its line,
   * do not carry over. A key that arrives where there was none (`null`) after
   * the person sent is the conversation that send created: the line still
   * rises, or keeps its rise.
   */
  resetKey?: string | null;
  /**
   * How far below the feed's top edge a risen user line rests, in pixels.
   * Larger when a header floats over the feed, such as Workstation's
   * conversation notch.
   */
  gapAboveLine?: number;
  /**
   * Show a reader who is at the end what arrives, without taking its top out
   * of view. Off by default: new content stays below, behind the
   * jump-to-latest button. Mark each line with {@link JumpToLatest.line}, so
   * the feed knows where one starts.
   */
  follow?: boolean;
};

/** What {@link JumpToLatest.mine} returns: spread it on the element that is the person's line. */
export type SentLineMark = { [MINE]: string };

/** What {@link JumpToLatest.line} returns: spread it on the element that is a line. */
export type FeedLineMark = { [ANY]: string };

export type JumpToLatest = {
  /** Attach to the scrolling element. */
  ref: (node: HTMLElement | null) => void;
  /** Whether the reader is at the end of the content. `false` when there is more below: show the jump-to-latest button. */
  atEnd: boolean;
  /** To the end of the content, smoothly. What the jump-to-latest button calls. */
  jump: () => void;
  /**
   * The person sent a line: when their line lands, it rises to near the top of
   * the feed, with space kept below it for the reply. Call it as the line goes
   * out, or after it is drawn (an effect on a send counter): either way the
   * line marked with {@link JumpToLatest.mine} that the feed had not shown yet
   * is the one that rises.
   */
  sent: () => void;
  /**
   * Mark an element as one of the person's own lines. `key` names the line and
   * stays the same while it is redrawn, such as its entry id:
   * `<div {...feed.mine(line.id)}>`.
   */
  mine: (key: string) => SentLineMark;
  /** Mark an element as one line of the feed, whoever's it is, for `follow`. `key` is as for {@link JumpToLatest.mine}. */
  line: (key: string) => FeedLineMark;
  /** Bring the line marked `key` near the top, smoothly, as the reader's own scroll: nothing follows until they are back at the end. */
  show: (key: string) => void;
};

/** Move `el` to `top`. `scrollTo` where there is one, so `behavior` holds over a CSS `scroll-behavior`. */
function scrollToTop(el: HTMLElement, top: number, behavior: "instant" | "smooth") {
  if (typeof el.scrollTo === "function") el.scrollTo({ top, behavior });
  else el.scrollTop = top;
}

const mine = (key: string): SentLineMark => ({ [MINE]: key });
const line = (key: string): FeedLineMark => ({ [ANY]: key });

/** What the scrolling element's hook does, for the calls that come from outside its effect. */
type Feed = { claim: () => void; jump: () => void; show: (key: string) => void; reset: (toEnd: boolean) => void };

/**
 * Keep the scrolling element `ref` is attached to where the reader put it,
 * bring the person's own line near its top, and offer the way to its end. See
 * the module header for the rule.
 */
export function useJumpToLatest(options: JumpToLatestOptions = {}): JumpToLatest {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const startAtEnd = options.startAtEnd ?? true;
  const gapAboveLine = options.gapAboveLine ?? DEFAULT_GAP_ABOVE_LINE;
  const follow = options.follow ?? false;
  const [atEnd, setAtEnd] = useState(true);
  // Until the feed first has something to scroll, and for the frame after, it is still opening:
  // what it reads lands at the end instantly. Only a feed that opens at the end opens.
  const opening = useRef(startAtEnd);
  const frame = useRef<number | undefined>(undefined);
  const feed = useRef<Feed | undefined>(undefined);
  // Armed by `sent`: the next of the person's lines the feed shows rises, once. Kept across a replaced
  // element and across the element first attaching, so a send made as it is replaced, or before there is
  // one, still rises. A send that fails before its line draws stays armed until the person scrolls; the
  // hook is told of no failure to disarm it on.
  const waiting = useRef(false);
  // The person's lines the feed has shown already, by key: none of them is the one a send waits for. Kept
  // across a replaced element, so its lines are not taken for the line a send waits for.
  const shownLines = useRef(new Set<string>());
  // Whether the person has sent in the conversation shown: in one that arrives where there was none, the send created it.
  const sentHere = useRef(false);

  // Before paint, so the first frame of a feed that opens at the end is already there.
  useLayoutEffect(() => {
    if (node === null) return;
    const shown = shownLines.current;
    let settling: number | undefined;
    // The line the space is kept for, the space in pixels, and the padding the element had before it.
    let anchor: string | undefined;
    let space = 0;
    let padding: { inline: string; px: number } | undefined;
    // Where a move the hook is making is headed: scrolls on the way are its own, not the reader's.
    let gliding: number | undefined;
    // Where the view last was, and whether the person has scrolled since their line rose.
    let lastTop = node.scrollTop;
    let held = false;
    // For `follow`: whether the reader is at the end, so what arrives is shown to them, and the frame that ends
    // the wait after a press in the feed, whose own growth (a fold opening) is not new content.
    let pinned = startAtEnd;
    let pressed: number | undefined;
    // What a reader at the end has been shown: the last line of it, where that line's top was, and where the content ended.
    let read: { last: string | undefined; top: number; end: number } = { last: undefined, top: 0, end: 0 };

    const marked = () => Array.from(node.querySelectorAll<HTMLElement>(`[${MINE}]`));
    const showAll = () => {
      for (const el of marked()) shown.add(el.getAttribute(MINE)!);
    };
    /** The newest of the person's lines not shown before. */
    const unshown = () => marked().reverse().find((el) => !shown.has(el.getAttribute(MINE)!));
    const topOf = (el: HTMLElement) => el.getBoundingClientRect().top - node.getBoundingClientRect().top - node.clientTop + node.scrollTop;
    /** How tall the content is, without the kept space. */
    const contentHeight = () => {
      const height = node.scrollHeight - space;
      if (height > node.clientHeight) return height;
      // Shorter than the view, `scrollHeight` is the view's height: measure where the content ends.
      let end = 0;
      for (const child of Array.from(node.children) as HTMLElement[]) end = Math.max(end, topOf(child) + child.getBoundingClientRect().height);
      const below = padding?.px ?? (Number.parseFloat(getComputedStyle(node).paddingBottom) || 0);
      return Math.min(height, end + below);
    };
    const near = () => contentHeight() - node.scrollTop - node.clientHeight <= AT_END_SLACK;

    /**
     * Read what a scroll says of whether the reader is at the end. Up means away, however little, unless content
     * that shrank left the view at the very end; only a move down to the end comes back to it.
     */
    const readPinned = () => {
      const top = node.scrollTop;
      if (top < lastTop - 0.5) pinned &&= node.scrollHeight - top - node.clientHeight <= 1;
      else if (top > lastTop + 0.5) pinned ||= near();
    };
    /** The lines drawn: a hidden one, such as a reply with no words yet, is nowhere. */
    const lines = () => Array.from(node.querySelectorAll<HTMLElement>(`[${ANY}]`)).filter((el) => el.getBoundingClientRect().height > 0);
    /** All there is now has been shown to the reader. */
    const caughtUp = (last = lines().at(-1), end = contentHeight()) => {
      if (follow) read = { last: last?.getAttribute(ANY) ?? undefined, top: last === undefined ? 0 : topOf(last), end };
    };
    /** What grew above the last line shown, such as an image loading, is not new: the view keeps its place on what is below it. */
    const shiftDown = () => {
      const last = lines().find((el) => el.getAttribute(ANY) === read.last);
      const by = last === undefined ? 0 : topOf(last) - read.top;
      if (by === 0) return;
      read = { ...read, top: read.top + by, end: read.end + by };
      const back = read.end - node.clientHeight;
      if (by > 0 && back > node.scrollTop + 0.5) scrollToTop(node, back, "instant");
    };
    /**
     * Where what the reader has not been shown starts: the top of the first line past the last one shown, or of
     * the first that runs past the bottom edge, or the last one, such as a reply still being written. A reply
     * starts at the person's line it answers, while that is in view and leaves the reply most of it. A line whose
     * top the reader has already left behind goes on from where it ended.
     */
    const newFrom = () => {
      const all = lines();
      const past = all.findIndex((el) => el.getAttribute(ANY) === read.last) + 1;
      const bottom = node.scrollTop + node.clientHeight;
      const first = all.find((el, i) => (past > 0 && i >= past) || topOf(el) + el.getBoundingClientRect().height > bottom + 0.5) ?? all.at(-1);
      if (first === undefined) return read.end;
      const top = topOf(first);
      const passed = (at: number) => at < node.scrollTop + gapAboveLine - 1;
      const asked = all[all.indexOf(first) - 1];
      if (asked?.hasAttribute(MINE) && !passed(topOf(asked)) && top - topOf(asked) < node.clientHeight * SHOWN_ENOUGH) return topOf(asked);
      return passed(top) ? Math.max(top, read.end) : top;
    };
    /** Show a reader at the end what has arrived: down as far as it needs, never past where it starts. */
    const keepUp = () => {
      if (!follow || pressed !== undefined || gliding !== undefined || waiting.current) return;
      // What held the view back has gone, and the reader has not moved: they are at the end again.
      if (!pinned && !held && near()) pinned = true;
      if (!pinned) return;
      shiftDown();
      const end = contentHeight() - node.clientHeight;
      if (end > node.scrollTop + 0.5) {
        const from = newFrom();
        const fits = end <= from - gapAboveLine;
        const shown = node.scrollTop + node.clientHeight - from;
        // Too tall to show whole: the reader starts at its top, and the rest is theirs to scroll to.
        if (!fits) pinned = near();
        if (fits || shown < node.clientHeight * SHOWN_ENOUGH) glide(Math.min(end, from - gapAboveLine), "smooth");
      }
      if (pinned) caughtUp();
    };

    /**
     * End the opening a frame after the feed overflows, or, for one that follows, after it has a line: a reply that lands
     * in a short conversation is shown from its top. A feed emptied before then, such as one switching conversations, keeps opening.
     */
    const closeOpening = () => {
      if (node.scrollHeight <= node.clientHeight && !(follow && lines().length > 0)) {
        if (frame.current !== undefined) cancelAnimationFrame(frame.current);
        frame.current = undefined;
        return;
      }
      if (frame.current !== undefined) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = undefined;
        opening.current = false;
      });
    };

    /** A line of the person's drawn while nothing waits for one counts as shown two frames on: long enough for a send learned of in an effect to claim it. */
    const settleLater = () => {
      if (settling !== undefined) return;
      settling = requestAnimationFrame(() => {
        settling = requestAnimationFrame(() => {
          settling = undefined;
          if (!waiting.current) showAll();
        });
      });
    };

    /** Size the space so the anchored line can sit near the top, whatever is below it. */
    const fitSpace = () => {
      if (anchor === undefined) return;
      const line = marked().find((el) => el.getAttribute(MINE) === anchor);
      if (line === undefined) return;
      const needed = Math.max(0, topOf(line) - gapAboveLine + node.clientHeight - contentHeight());
      if (Math.abs(needed - space) < 0.5) return;
      if (padding === undefined) {
        padding = { inline: node.style.paddingBottom, px: Number.parseFloat(getComputedStyle(node).paddingBottom) || 0 };
      }
      space = needed;
      node.style.paddingBottom = `${padding.px + space}px`;
      node.style.setProperty("--feed-space", `${space}px`);
    };
    const dropSpace = () => {
      anchor = undefined;
      if (padding !== undefined) node.style.paddingBottom = padding.inline;
      node.style.removeProperty("--feed-space");
      padding = undefined;
      space = 0;
    };

    /** Move to `top`, as the hook's own move. */
    const glide = (top: number, behavior: "instant" | "smooth") => {
      const target = Math.max(0, Math.min(top, node.scrollHeight - node.clientHeight));
      if (Math.abs(target - node.scrollTop) <= 1) return;
      gliding = target;
      scrollToTop(node, target, behavior);
      if (Math.abs(node.scrollTop - target) <= 1) gliding = undefined;
      lastTop = node.scrollTop;
    };

    /** The person's line landed: space below it, and up it goes. */
    const bring = (line: HTMLElement) => {
      // A feed short enough never to have overflowed is still opening; the person writing in it ends that.
      opening.current = false;
      waiting.current = false;
      held = false;
      pinned = true;
      anchor = line.getAttribute(MINE)!;
      showAll();
      fitSpace();
      glide(topOf(line) - gapAboveLine, "smooth");
      // Only the line itself: a reply that landed with it is still to be shown.
      caughtUp(line, topOf(line) + line.getBoundingClientRect().height);
      setAtEnd(near());
    };

    /**
     * The one place a send claims its line: as it is made, as the element attaches, and on every change
     * after. `added`: the change put new elements in the feed, such as the line just sent.
     */
    const onChange = (added = false) => {
      const line = unshown();
      // Before the opening, so a line sent before the feed had anything to open on rises rather than opens.
      if (waiting.current && line !== undefined) return bring(line);
      if (opening.current) {
        dropSpace();
        showAll();
        scrollToTop(node, node.scrollHeight, "instant");
        lastTop = node.scrollTop;
        pinned = true;
        caughtUp();
        closeOpening();
        setAtEnd(true);
        return;
      }
      if (line !== undefined && added) settleLater();
      // Content under the line that shrinks, such as a working line going away, pulls the end up past
      // where the view is, and the browser moves the view to it before the space grows back. Until the
      // person scrolls, the view goes back where it was, before anyone sees a frame of it.
      const was = lastTop;
      // A scroll up whose event has not come yet still counts.
      if (held && gliding === undefined) readPinned();
      fitSpace();
      if (anchor !== undefined && !held && gliding === undefined && node.scrollTop < was - 0.5) scrollToTop(node, was, "instant");
      keepUp();
      lastTop = node.scrollTop;
      if (gliding === undefined) setAtEnd(near());
    };
    // The person's lines already drawn when the element attaches, such as a feed that opens at its start or a
    // replaced element, came before any send this element sees, unless a send waits: then the newest of them
    // not shown before is its line, such as the first one sent into an empty conversation.
    if (!waiting.current) showAll();
    onChange();

    /** The hook's own move is over: catch up with what arrived on the way. */
    const arrive = () => {
      gliding = undefined;
      if (!pinned && near()) {
        pinned = true;
        caughtUp();
      }
      keepUp();
      lastTop = node.scrollTop;
    };
    const onScroll = () => {
      if (gliding === undefined) {
        const was = pinned;
        readPinned();
        if (pinned && !was) caughtUp();
      }
      lastTop = node.scrollTop;
      if (gliding !== undefined) {
        if (Math.abs(node.scrollTop - gliding) > 1) return;
        arrive();
      }
      setAtEnd(near());
    };
    const onScrollEnd = () => {
      if (gliding !== undefined) arrive();
      setAtEnd(near());
    };
    // The person scrolls: what the hook was about to do, or doing, stops for this response.
    const theirs = () => {
      waiting.current = false;
      gliding = undefined;
      held = true;
    };
    // The wheel turned up is away from the end at once: a browser that eases its scrolling moves only frames later.
    const onWheel = (event: WheelEvent) => {
      theirs();
      if (event.deltaY < 0 && node.scrollTop > 0) pinned = false;
    };
    // What a press in the feed opens grows under the reader's eyes: it is not new content to follow. Read again two
    // frames on, so something opened past the bottom edge leaves the view on it.
    const onPress = () => {
      if (!follow) return;
      if (pressed !== undefined) cancelAnimationFrame(pressed);
      pressed = requestAnimationFrame(() => {
        pressed = requestAnimationFrame(() => {
          pressed = undefined;
          if (gliding === undefined) pinned &&= near();
          setAtEnd(near());
        });
      });
    };
    // Not a key typed into a text field the feed holds, such as a composer that scrolls with it.
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.isContentEditable || target.matches("input, textarea, select")) return;
      if (SCROLL_KEYS.has(event.key)) theirs();
    };
    // Only a press on the element itself, not on what it holds: its scrollbar.
    const onPointer = (event: PointerEvent) => {
      if (event.target === node) theirs();
    };
    node.addEventListener("scroll", onScroll, { passive: true });
    node.addEventListener("scrollend", onScrollEnd, { passive: true });
    node.addEventListener("wheel", onWheel, { passive: true });
    node.addEventListener("click", onPress);
    node.addEventListener("touchstart", theirs, { passive: true });
    node.addEventListener("keydown", onKey);
    node.addEventListener("pointerdown", onPointer);

    // Content that grows without changing the tree, such as an image loading, and the view itself
    // resizing: the feed and each of its children, watched again as they are replaced.
    const sizes = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => onChange());
    const watchSizes = () => {
      sizes?.disconnect();
      sizes?.observe(node);
      for (const child of Array.from(node.children)) sizes?.observe(child);
    };
    watchSizes();
    const mutations = new MutationObserver((records) => {
      if (records.some((record) => record.target === node)) watchSizes();
      onChange(records.some((record) => Array.from(record.addedNodes).some((added) => added.nodeType === Node.ELEMENT_NODE)));
    });
    mutations.observe(node, { childList: true, subtree: true, characterData: true });

    feed.current = {
      claim: () => onChange(),
      jump: () => {
        waiting.current = false;
        held = true;
        pinned = true;
        caughtUp();
        setAtEnd(true);
        glide(contentHeight() - node.clientHeight, "smooth");
      },
      show: (key) => {
        const line = marked().find((el) => el.getAttribute(MINE) === key);
        if (line === undefined) return;
        opening.current = false;
        theirs();
        pinned = false;
        glide(topOf(line) - gapAboveLine, "smooth");
      },
      reset: (toEnd) => {
        gliding = undefined;
        dropSpace();
        pinned = toEnd;
        if (toEnd) scrollToTop(node, node.scrollHeight, "instant");
        else setAtEnd(near());
        caughtUp();
      },
    };
    return () => {
      feed.current = undefined;
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined;
      if (settling !== undefined) cancelAnimationFrame(settling);
      if (pressed !== undefined) cancelAnimationFrame(pressed);
      dropSpace();
      node.removeEventListener("scroll", onScroll);
      node.removeEventListener("scrollend", onScrollEnd);
      node.removeEventListener("wheel", onWheel);
      node.removeEventListener("click", onPress);
      node.removeEventListener("touchstart", theirs);
      node.removeEventListener("keydown", onKey);
      node.removeEventListener("pointerdown", onPointer);
      mutations.disconnect();
      sizes?.disconnect();
    };
  }, [node, gapAboveLine, follow, startAtEnd]);

  // A different thing shown opens at the end again; the same thing in a new element leaves the reader be.
  const shownKey = useRef(options.resetKey);
  useLayoutEffect(() => {
    if (shownKey.current === options.resetKey) return;
    const was = shownKey.current;
    shownKey.current = options.resetKey;
    // No conversation, then one, after the person sent: the send created it, and its line keeps its rise.
    if (was == null && sentHere.current) return;
    // Nothing kept for the last conversation carries over: a send waiting for its line, or the space kept under one.
    sentHere.current = false;
    waiting.current = false;
    feed.current?.reset(startAtEnd);
    if (!startAtEnd) return;
    opening.current = true;
    setAtEnd(true);
    // Not closed here: what the element holds may still be the last conversation. The new one's content closes it.
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
  }, [options.resetKey, startAtEnd, node]);

  const jump = useCallback(() => {
    setAtEnd(true);
    feed.current?.jump();
  }, []);

  const sent = useCallback(() => {
    sentHere.current = true;
    waiting.current = true;
    // With no scrolling element yet, such as a view drawing an empty state until the first request, the
    // element claims the line when it attaches.
    feed.current?.claim();
  }, []);

  const show = useCallback((key: string) => feed.current?.show(key), []);

  return { ref: setNode, atEnd, jump, sent, mine, line, show };
}
