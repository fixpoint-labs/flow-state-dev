/**
 * Moving an item of one group of the left rail (the pins, or the tabs) among the others: dragged
 * onto another, it takes that one's place, and Alt+Shift+↑/↓ moves the item with the cursor one
 * place. Each group has its own, so an item is never dropped in the other.
 */
import { useState, type DragEvent, type KeyboardEvent } from "react";
import { cn } from "../lib/utils";

/** What a movable item's button takes, its class included. `items` are the group's ids, in their order. */
export function useRailMove(items: readonly string[], move: (item: string, place: string) => void) {
  const [dragged, setDragged] = useState<string>();
  const step = (item: string, event: KeyboardEvent<HTMLButtonElement>) => {
    if (!event.altKey || !event.shiftKey || event.metaKey || event.ctrlKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    const place = items[items.indexOf(item) + (event.key === "ArrowUp" ? -1 : 1)];
    if (place === undefined) return;
    move(item, place);
    // Redrawn in its new place, the button can lose the cursor; under More, it is gone and More takes it.
    const button = event.currentTarget;
    requestAnimationFrame(() => (button.isConnected ? button : document.querySelector<HTMLElement>("[data-rail-more]"))?.focus());
  };
  return (item: string, className: string) => ({
    draggable: true,
    "aria-keyshortcuts": "Alt+Shift+ArrowUp Alt+Shift+ArrowDown",
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => step(item, event),
    onDragStart: (event: DragEvent) => {
      // A type of its own, so a text box it is dropped on takes nothing.
      event.dataTransfer?.setData("application/x-rail-item", item);
      setDragged(item);
    },
    onDragEnd: () => setDragged(undefined),
    onDragOver: (event: DragEvent) => {
      if (dragged !== undefined) event.preventDefault();
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      if (dragged !== undefined && dragged !== item) move(dragged, item);
      setDragged(undefined);
    },
    className: cn(className, dragged === item && "opacity-50"),
  });
}
