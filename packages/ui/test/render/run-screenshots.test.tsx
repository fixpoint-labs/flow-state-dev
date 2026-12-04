// @vitest-environment happy-dom
/**
 * A reviewer sees what a run did to each screen it touched, before and after,
 * without opening the app: every pair in the review, the first changed one on
 * a feed card with "+N more", and one muted line when the capture kept none.
 * Each image is read from the server's read route and opens full size.
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunScreenshots, type RunScreenshotList } from "../../registry/components/run-screenshots";

afterEach(cleanup);

const shots: RunScreenshotList = {
  screens: [
    { name: "sidebar", change: "changed", before: "fsd-blob:b_shot0001", after: "fsd-blob:b_shot0002" },
    { name: "popup", change: "added", before: null, after: "fsd-blob:b_shot0003" },
    { name: "conversation", change: "unchanged", before: "fsd-blob:b_shot0004", after: "fsd-blob:b_shot0004" },
  ],
  leftOut: 0,
  problem: null,
};

const pairs = (root: ParentNode) => [...root.querySelectorAll("[data-screenshot-pair]")].map((pair) => pair.getAttribute("data-screenshot-pair"));

describe("a run's screenshots", () => {
  it("draws every screen as Before and After, each read from the read route and opening full size", () => {
    const { container } = render(<RunScreenshots screenshots={shots} readBase="/base" />);
    expect(pairs(container)).toEqual(["sidebar", "popup", "conversation"]);
    const before = screen.getByRole("img", { name: "sidebar, before" });
    const after = screen.getByRole("img", { name: "sidebar, after" });
    expect(before.getAttribute("src")).toBe("/base/api/flows/blobs/b_shot0001");
    expect(after.getAttribute("src")).toBe("/base/api/flows/blobs/b_shot0002");
    expect(after.closest("a")?.getAttribute("href")).toBe("/base/api/flows/blobs/b_shot0002");
    // A new screen has nothing on the base side.
    expect(container.querySelector('[data-screenshot-pair="popup"] [data-screenshot-side="before"]')?.textContent).toContain("Not on the base");
  });

  it("on a card, draws only the first changed screen and says how many more changed", () => {
    const { container } = render(<RunScreenshots screenshots={shots} changedOnly limit={1} />);
    expect(pairs(container)).toEqual(["sidebar"]);
    expect(screen.getByText("+1 more")).toBeTruthy();
  });

  it("draws nothing on a card when no screen changed", () => {
    const { container } = render(<RunScreenshots screenshots={{ ...shots, screens: [shots.screens[2]!] }} changedOnly limit={1} />);
    expect(container.innerHTML).toBe("");
  });

  it("says why there are none when the capture kept none, and nothing when none were taken", () => {
    render(<RunScreenshots screenshots={{ screens: [], leftOut: 0, problem: "`pnpm screenshots` exited 1 at the head" }} />);
    expect(screen.getByText("No screenshots: `pnpm screenshots` exited 1 at the head")).toBeTruthy();
    cleanup();
    const { container } = render(<RunScreenshots screenshots={null} />);
    expect(container.innerHTML).toBe("");
  });

  it("reads each image through readImage where an <img> can't authenticate", async () => {
    const readImage = vi.fn(async () => new Blob(["png"], { type: "image/png" }));
    const created = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:shot");
    render(<RunScreenshots screenshots={{ ...shots, screens: [shots.screens[0]!] }} readImage={readImage} />);
    await waitFor(() => expect(screen.getByRole("img", { name: "sidebar, after" }).getAttribute("src")).toBe("blob:shot"));
    expect(readImage).toHaveBeenCalledWith("fsd-blob:b_shot0002", "/api/flows/blobs/b_shot0002");
    created.mockRestore();
  });
});
