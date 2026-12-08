// @vitest-environment happy-dom
/**
 * The key list an app opens with `?`, and the focus rules its dialogs share.
 *
 * A dialog opened from a key has no trigger for Radix to give focus back to,
 * so without `useFocusReturn` focus lands on the page body and the person has
 * to reach for the mouse to carry on. And a dialog's Esc is its own: if it
 * reached the document, a popup or sheet underneath would close with it.
 *
 * Renders registry source through the vitest aliases, as the other render
 * tests here do.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { KeysSheet } from "../../registry/components/keys-sheet";

afterEach(cleanup);

const KEYS = [
  ["⌘K / Ctrl+K", "Find anything"],
  ["?", "These keys"],
] as const;

/** A page with one focusable field and the sheet, opened from outside it as a key would. */
function Page({ initiallyOpen = false }: { initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        list
      </button>
      <KeysSheet open={open} onOpenChange={setOpen} keys={KEYS} />
    </>
  );
}

describe("KeysSheet", () => {
  it("lists every key it is given, under the title Keys", async () => {
    render(<Page initiallyOpen />);
    const sheet = await screen.findByRole("dialog", { name: "Keys" });
    expect([...sheet.querySelectorAll("[data-key-row]")].map((entry) => [entry.querySelector("dt")?.textContent, entry.querySelector("dd")?.textContent])).toEqual(KEYS.map(([key, what]) => [key, what]));
  });

  it("puts focus back where it was when Esc closes it", async () => {
    render(<Page />);
    const from = screen.getByRole("button", { name: "list" });
    from.focus();
    act(() => void fireEvent.click(from));
    const sheet = await screen.findByRole("dialog", { name: "Keys" });
    act(() => void fireEvent.keyDown(sheet, { key: "Escape" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(from));
  });

  it("keeps its Esc: a listener on the document underneath never sees it", async () => {
    const under: string[] = [];
    const listen = (event: KeyboardEvent) => void under.push(event.key);
    document.addEventListener("keydown", listen);
    try {
      render(<Page initiallyOpen />);
      const sheet = await screen.findByRole("dialog", { name: "Keys" });
      act(() => void fireEvent.keyDown(sheet, { key: "Escape" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(under).not.toContain("Escape");
    } finally {
      document.removeEventListener("keydown", listen);
    }
  });
});
