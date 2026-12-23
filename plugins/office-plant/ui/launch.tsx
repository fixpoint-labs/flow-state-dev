/** The plant in the sidebar (`teammates.sectionItems`), and the card that says why it looks that way. */
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePlant } from "./api";
import { Plant } from "./plant";
import { lineOf, whyOf } from "./rules";
import "./shared/shared.css";
import "./office-plant.css";

export default function LaunchEntry() {
  const { look, now, failed } = usePlant();
  const body = useRef<HTMLSpanElement>(null);
  const why = look === undefined ? undefined : whyOf(look, now);
  const reason = failed !== undefined ? "This may be out of date. Teammates isn’t answering." : why?.reason;
  const reasonId = useId();
  // Teammates draws the button around this, so the reason is tied to it from here.
  useEffect(() => {
    const button = body.current?.closest("button");
    button?.setAttribute("aria-describedby", reasonId);
    return () => button?.removeAttribute("aria-describedby");
  }, [reasonId]);
  return (
    <span ref={body} className="op-launch">
      <Plant look={look} width={44} />
      <span className="op-launch-words">
        <span className="op-launch-name">Office Plant</span>
        <span className="op-launch-line">{failed !== undefined ? "May be out of date" : look === undefined ? "" : lineOf(look)}</span>
      </span>
      {why === undefined || reason === undefined ? null : <Why near={body} id={reasonId} title={why.title} reason={reason} />}
    </span>
  );
}

const WIDTH = 248;

/** Shown while the pointer or the keyboard is on the row. On the page's body, since the list it is in would cut it off. */
function Why({ near, id, title, reason }: { near: { readonly current: HTMLElement | null }; id: string; title: string; reason: string }) {
  const [at, setAt] = useState<{ left: number; top: number }>();
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = near.current?.closest<HTMLElement>("button") ?? near.current;
    if (row == null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hide = () => {
      clearTimeout(timer);
      setAt(undefined);
    };
    const show = () => {
      const box = row.getBoundingClientRect();
      // Beside the row, or over it where there is no room beside.
      const beside = box.right + 8 + WIDTH <= innerWidth;
      setAt({ left: beside ? box.right + 8 : Math.max(8, Math.min(box.left, innerWidth - WIDTH - 8)), top: beside ? box.top : box.bottom + 4 });
    };
    const over = (event: PointerEvent) => {
      if (event.pointerType === "touch") return; // A tap opens the sheet, which says it all.
      clearTimeout(timer);
      timer = setTimeout(show, 250);
    };
    const focus = () => row.matches(":focus-visible") && show();
    // Only when the list itself moves: a conversation scrolls on its own while teammates write.
    const moved = (event: Event) => event.target instanceof Node && event.target.contains(row) && hide();
    const key = (event: KeyboardEvent) => event.key === "Escape" && hide();
    row.addEventListener("pointerenter", over);
    row.addEventListener("pointerleave", hide);
    row.addEventListener("click", hide);
    row.addEventListener("focus", focus);
    row.addEventListener("blur", hide);
    document.addEventListener("keydown", key);
    document.addEventListener("scroll", moved, true);
    return () => {
      hide();
      row.removeEventListener("pointerenter", over);
      row.removeEventListener("pointerleave", hide);
      row.removeEventListener("click", hide);
      row.removeEventListener("focus", focus);
      row.removeEventListener("blur", hide);
      document.removeEventListener("keydown", key);
      document.removeEventListener("scroll", moved, true);
    };
  }, [near]);
  // Kept inside the window when the row is near its end.
  useLayoutEffect(() => {
    if (at === undefined || card.current === null) return;
    const past = card.current.getBoundingClientRect().bottom + 8 - innerHeight;
    if (past > 0) setAt({ left: at.left, top: at.top - past });
  }, [at]);
  return (
    <>
      <span id={id} hidden>
        {title}. {reason}
      </span>
      {at === undefined
        ? null
        : createPortal(
            <div ref={card} role="tooltip" className="op-why" style={{ width: WIDTH, ...at }}>
              <strong>{title}</strong>
              <span>{reason}</span>
            </div>,
            document.body,
          )}
    </>
  );
}
