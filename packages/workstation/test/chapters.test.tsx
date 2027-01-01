// @vitest-environment happy-dom
/**
 * The conversation's chapters: each line you sent is a place to go back to, named by its own first words,
 * so a long conversation can be found again without scrolling through it.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Chapters, chaptersOf, ticksAround, TICKS_MAX, type Chapter } from "../src/components/Chapters";
import { linesOf, message } from "./lines";

afterEach(cleanup);

const CHAPTERS: Chapter[] = ["Plan the launch", "Fix the sidebar", "Tighten the post"].map((title, i) => ({ id: `u${i}`, title }));
const ticks = () => [...document.querySelectorAll("[data-tick]")];
const draw = (chapters = CHAPTERS, picked: string[] = []) => {
  render(<Chapters chapters={chapters} scroller={null} gap={64} atEnd onPick={(id) => void picked.push(id)} />);
  return picked;
};

describe("chaptersOf", () => {
  it("starts a chapter at each line you sent, named by its first words, never at the worker's", () => {
    const lines = linesOf([message("a", "q1", "user", "\n  Plan the launch\n\nand the post"), message("b", "q1", "assistant", "Sure."), message("c", "q2", "user", "")]);
    expect(chaptersOf(lines).map((c) => c.title)).toEqual(["Plan the launch", "Attached files"]);
  });
});

describe("the chapters bar", () => {
  it("draws a tick for each, the one being read marked, and nothing for a conversation with one", () => {
    draw();
    expect(ticks().map((t) => t.getAttribute("data-current"))).toEqual([null, null, "true"]);
    cleanup();
    draw(CHAPTERS.slice(0, 1));
    expect(screen.queryByRole("navigation", { name: "Chapters" })).toBeNull();
  });

  it("opens its list on a pointer over it or from the keyboard, goes to the one picked, and closes", () => {
    const picked = draw();
    const nav = screen.getByRole("navigation", { name: "Chapters" });
    fireEvent.pointerEnter(nav, { pointerType: "mouse" });
    fireEvent.pointerLeave(nav, { pointerType: "mouse" });
    expect(screen.queryByRole("list")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Chapters" }));
    expect(screen.getByRole("button", { name: "Tighten the post" }).getAttribute("aria-current")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Fix the sidebar" }));
    expect(picked).toEqual(["u1"]);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("closes on Esc without the key reaching the conversation, where two of them stop the turn", () => {
    draw();
    const heard: string[] = [];
    const hear = (event: KeyboardEvent) => void heard.push(event.key);
    document.addEventListener("keydown", hear);
    const button = screen.getByRole("button", { name: "Chapters" });
    fireEvent.click(button);
    fireEvent.keyDown(button, { key: "Escape" });
    document.removeEventListener("keydown", hear);
    expect(screen.queryByRole("list")).toBeNull();
    expect(heard).toEqual([]);
  });

  it("keeps the ticks to a few around where you are, with every chapter still in the list", () => {
    expect(ticksAround(40, 0)).toEqual({ from: 0, to: TICKS_MAX });
    expect(ticksAround(40, 39)).toEqual({ from: 40 - TICKS_MAX, to: 40 });
    const { from, to } = ticksAround(40, 20);
    expect(from <= 20 && 20 < to).toBe(true);
    draw(Array.from({ length: 40 }, (_, i) => ({ id: `u${i}`, title: `Line ${i}` })));
    expect(ticks()).toHaveLength(TICKS_MAX);
    fireEvent.click(screen.getByRole("button", { name: "Chapters" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(40);
  });
});
