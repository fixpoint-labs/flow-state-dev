// @vitest-environment happy-dom
/**
 * Where the keyboard is when a sheet opens over the conversation: in the sheet, when what had it is
 * covered now, and back there once the sheet closes. A card in the panel beside keeps it, as a
 * second press closes its sheet again.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { SessionOverlay, SessionOverlayArea, SessionOverlayProvider } from "@flow-state-dev/ui/components/session-overlay.tsx";

afterEach(cleanup);

function Page() {
  const [open, setOpen] = useState(false);
  return (
    <SessionOverlayProvider>
      <SessionOverlayArea>
        <button onClick={() => setOpen(true)}>under a reply</button>
      </SessionOverlayArea>
      <button onClick={() => setOpen((was) => !was)}>in the panel</button>
      {open ? (
        <SessionOverlay variant="sheet" label="Note" title="Note" onClose={() => setOpen(false)}>
          body
        </SessionOverlay>
      ) : null}
    </SessionOverlayProvider>
  );
}
const press = (name: string) => {
  const button = screen.getByRole("button", { name });
  button.focus();
  fireEvent.click(button);
  return button;
};

it("goes into the sheet from what it covers, and back when it closes", () => {
  render(<Page />);
  const under = press("under a reply");
  expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "Note" }));
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(document.activeElement).toBe(under);
});

it("stays on what opened the sheet from beside it", () => {
  render(<Page />);
  const beside = press("in the panel");
  expect(screen.getByRole("dialog", { name: "Note" })).toBeTruthy();
  expect(document.activeElement).toBe(beside);
});
