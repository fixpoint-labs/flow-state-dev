// @vitest-environment happy-dom
/**
 * Each sidebar section remembers whether it is open in one shared browser key. Folding one
 * section must not forget what another section's earlier fold remembered.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SidebarSection } from "../src/components/SidebarSection";

const KEY = "workstation.sidebarSections";

function Two() {
  return (
    <>
      <SidebarSection sectionId="a" title="Alpha">a</SidebarSection>
      <SidebarSection sectionId="b" title="Beta">b</SidebarSection>
    </>
  );
}

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe("a section's remembered fold", () => {
  it("keeps another section's fold when this one folds, so both are still folded after a reload", () => {
    render(<Two />);
    fireEvent.click(screen.getByRole("button", { name: "Alpha" }));
    fireEvent.click(screen.getByRole("button", { name: "Beta" }));
    expect(JSON.parse(window.localStorage.getItem(KEY) ?? "{}")).toEqual({ a: false, b: false });
    cleanup();
    render(<Two />);
    expect(screen.getByRole("button", { name: "Alpha" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("button", { name: "Beta" }).getAttribute("aria-expanded")).toBe("false");
  });
});

describe("a section's header button", () => {
  it("names the section's body as what it opens, not itself", () => {
    render(<SidebarSection sectionId="a" title="Alpha">the body</SidebarSection>);
    const body = document.getElementById(screen.getByRole("button", { name: "Alpha" }).getAttribute("aria-controls")!);
    expect(body?.textContent).toBe("the body");
  });
});
