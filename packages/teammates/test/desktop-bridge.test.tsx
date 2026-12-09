// @vitest-environment happy-dom
/**
 * Inside the Mac app, the page listens to its preload's bridge: a kit file opened from Finder (or
 * picked with Install Kit…) reaches the Kits screen as the file it was, bytes and name, and the
 * menu's Settings and Kits open those screens. In a browser there is no bridge and nothing listens.
 */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { DESKTOP_GLOBAL, type DesktopBridge } from "../src/lib/desktop";
import { takeOfferedKit } from "../src/lib/incoming-kit";
import { scriptedServer, ScriptedProvider } from "./scripted-server";

/** A bridge the test drives, as the preload would: each `on…` keeps its handler until stopped. */
function fakeBridge() {
  const files = new Set<(name: string, bytes: Uint8Array) => void>();
  const screens = new Set<(screen: string) => void>();
  const bridge: DesktopBridge = {
    onKitFile: (handler) => (files.add(handler), () => files.delete(handler)),
    onOpenScreen: (handler) => (screens.add(handler), () => screens.delete(handler)),
  };
  return { bridge, files, screens };
}

afterEach(() => {
  cleanup();
  delete (globalThis as Record<string, unknown>)[DESKTOP_GLOBAL];
  window.history.replaceState(null, "", "/");
  takeOfferedKit();
});

const opened = () => new URLSearchParams(window.location.search).get("screen");

describe("the Mac app's bridge", () => {
  it("hands a kit file from Finder to the Kits screen, bytes and name as they were", async () => {
    const { bridge, files } = fakeBridge();
    (globalThis as Record<string, unknown>)[DESKTOP_GLOBAL] = bridge;
    render(<ScriptedProvider server={scriptedServer({ speed: 0.05 })}><App /></ScriptedProvider>);
    await screen.findByLabelText("Message Lead");
    expect(files.size).toBe(1);
    act(() => [...files][0]!("standup-0.1.0.teammates-kit", new Uint8Array([1, 2, 3])));
    await waitFor(() => expect(opened()).toBe("kits"));
    const file = takeOfferedKit()!;
    expect(file.name).toBe("standup-0.1.0.teammates-kit");
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([1, 2, 3]);
  });

  it("opens the screen the menu names, and stops listening when the page goes", async () => {
    const { bridge, files, screens } = fakeBridge();
    (globalThis as Record<string, unknown>)[DESKTOP_GLOBAL] = bridge;
    render(<ScriptedProvider server={scriptedServer({ speed: 0.05 })}><App /></ScriptedProvider>);
    await screen.findByLabelText("Message Lead");
    act(() => [...screens][0]!("settings"));
    await waitFor(() => expect(opened()).toBe("settings"));
    cleanup();
    expect(files.size + screens.size).toBe(0);
  });
});
