/**
 * A test that needs vitest's node environment can still make a DOM of its own and draw on it, as a plugin's
 * screen test does beside the real host. It works only while nothing in the shared set-up has loaded
 * testing-library or React's DOM before then: both settle on whether there is a DOM when they load.
 */
import { expect, it } from "vitest";
import { builtinEnvironments } from "vitest/environments";

it("draws and answers a press on a DOM the test makes itself", async () => {
  expect(typeof document).toBe("undefined");
  const dom = await builtinEnvironments["happy-dom"].setup(globalThis, {});
  try {
    const { cleanup, fireEvent, render, screen } = await import("@testing-library/react");
    const { useState } = await import("react");
    const Counter = () => {
      const [count, setCount] = useState(0);
      return <button onClick={() => setCount(count + 1)}>Pressed {count}</button>;
    };
    render(<Counter />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button").textContent).toBe("Pressed 1");
    cleanup();
  } finally {
    await dom.teardown(globalThis);
  }
});
