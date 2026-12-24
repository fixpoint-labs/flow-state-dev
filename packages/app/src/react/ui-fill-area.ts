/**
 * The error boundary that outlives a slot's fills. The one round each fill
 * ({@link UiFill}, `ui-slot.ts`) goes when the fill does, so it can't catch what
 * the fill throws on its way out; {@link UiFillArea} stays, and can.
 */
// FIX-3415.
import { Component, type ReactNode } from "react";

/** How many times in a second an area is drawn afresh, on the same children, before what it catches is taken for the page's own fault. */
const MOST_REDRAWS = 5;

interface AreaState {
  /** What was caught, while the area stands empty. */
  readonly caught?: { readonly error: unknown };
  readonly givenUp?: boolean;
}

/**
 * A part of the page whose fills come and go, such as an area that shows one
 * fill at a time. A fill can throw as it goes away, in an effect's cleanup. Its
 * own boundary goes with it, so React hands that error to the nearest one that
 * stays, and with none it removes the whole page. This one stays: it draws its
 * children afresh, and React logs the error. Put it around the part, not inside
 * what comes and goes, and around no more than you'd have drawn afresh. What
 * throws every time it is drawn goes on up, as if this weren't here.
 */
export class UiFillArea extends Component<{ children?: ReactNode }, AreaState> {
  override state: AreaState = {};
  private redraws: number[] = [];
  static getDerivedStateFromError(error: unknown): AreaState {
    return { caught: { error } };
  }
  override componentDidMount() {
    this.drawAfresh();
  }
  override componentDidUpdate(before: { children?: ReactNode }) {
    if (before.children !== this.props.children) this.redraws = [];
    this.drawAfresh();
  }
  // Emptied first, then drawn: drawing afresh takes away what is there, which can throw as it goes too.
  // In one step, that would be caught here and drawn afresh again, without end.
  private drawAfresh() {
    if (this.state.caught === undefined) return;
    const now = Date.now();
    this.redraws = [...this.redraws.filter((at) => now - at < 1000), now];
    this.setState(this.redraws.length > MOST_REDRAWS ? { givenUp: true } : { caught: undefined });
  }
  override render() {
    const { caught, givenUp } = this.state;
    if (caught === undefined) return this.props.children;
    if (givenUp) throw caught.error;
    return null;
  }
}
