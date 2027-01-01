// @vitest-environment happy-dom
/**
 * `<details>` and `<summary>` in a message: an agent asked to be brief puts
 * the rest in a fold, and the reader opens it. So the fold has to be one
 * however the model spaces its tags, hold real Markdown, stay as the reader
 * left it while the reply streams, and never let other HTML through.
 */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MarkdownText, MessageResponse } from "../../registry/components/message-response";

afterEach(cleanup);

const draw = async (text: string) => {
  const { container } = render(<MarkdownText text={text} />);
  await waitFor(() => expect(container.querySelector("details > summary")).not.toBeNull());
  return container;
};
const foldIn = (el: ParentNode) => el.querySelector("details")!;
const summaryIn = (el: ParentNode) => el.querySelector("summary")!.textContent;
const bodyIn = (el: ParentNode) => el.querySelector<HTMLElement>("details > div")!;

describe("a fold in a message", () => {
  it.each([
    ["spaced as GitHub asks", "Done.\n\n<details>\n<summary>What changed</summary>\n\n- **one**\n- two\n\n</details>\n\nNext?"],
    ["with no blank lines", "Done.\n<details>\n<summary>What changed</summary>\n- **one**\n- two\n</details>\nNext?"],
    ["on as few lines as it can be", "Done.\n<details><summary>What changed</summary>\n- **one**\n- two</details>\nNext?"],
    ["with its tags indented", "Done.\n\n<details>\n    <summary>What changed</summary>\n\n- **one**\n- two\n    </details>\n\nNext?"],
  ])("is closed and holds its Markdown, %s", async (_how, text) => {
    const container = await draw(text);
    expect(foldIn(container).open).toBe(false);
    expect(summaryIn(container)).toBe("What changed");
    expect([...bodyIn(container).querySelectorAll("li")].map((li) => li.textContent)).toEqual(["one", "two"]);
    expect(bodyIn(container).querySelector('[data-streamdown="strong"]')?.textContent).toBe("one");
    expect(bodyIn(container).textContent).not.toContain("Next?");
    expect(container.textContent).toContain("Next?");
    expect(container.textContent).not.toMatch(/<\/?(details|summary)/);
  });

  it("starts open when the text says `open`", async () => {
    expect(foldIn(await draw("<details open>\n<summary>S</summary>\n\nbody\n\n</details>")).open).toBe(true);
  });

  it("draws a summary's emphasis and code, written as Markdown or as HTML", async () => {
    const container = await draw("<details>\n<summary><b>Checks</b> on `main` and <code>dev</code></summary>\n\nbody\n\n</details>");
    expect(summaryIn(container)).toBe("Checks on main and dev");
    expect(container.querySelector('summary [data-streamdown="strong"]')?.textContent).toBe("Checks");
    expect(container.querySelectorAll("summary code").length).toBe(2);
  });

  it("is labelled Details when it has no summary", async () => {
    const container = await draw("<details>\n\nbody\n\n</details>");
    expect(summaryIn(container)).toBe("Details");
  });

  it("holds a fold of its own, and sits inside a list item", async () => {
    const nested = await draw("<details>\n<summary>Outer</summary>\n\nabove\n\n<details>\n<summary>Inner</summary>\n\ndeep\n\n</details>\n\nbelow\n\n</details>\n\nafter");
    expect(nested.querySelector("details details > summary")?.textContent).toBe("Inner");
    expect(nested.querySelector("details details")?.textContent).not.toContain("below");
    expect(foldIn(nested).textContent).toContain("below");
    expect(foldIn(nested).textContent).not.toContain("after");
    cleanup();

    const listed = await draw("1. First\n   <details>\n   <summary>Why</summary>\n   because\n   </details>\n2. Second");
    expect(listed.querySelector("li details > summary")?.textContent).toBe("Why");
    expect(listed.querySelectorAll("ol").length).toBe(1);
    expect(listed.querySelectorAll("li").length).toBe(2);
  });

  it("keeps a code block in it whole, blank lines and all, and the tags it shows", async () => {
    const container = await draw("<details>\n<summary>Code</summary>\n```html\n<details>\n\n</details>\n```\n</details>\n\nafter");
    await waitFor(() => expect(bodyIn(container).querySelector("pre code")?.textContent).toContain("</details>"));
    expect(container.querySelectorAll("details").length).toBe(1);
    expect(foldIn(container).textContent).not.toContain("after");
  });
});

describe("what is not a fold", () => {
  it("leaves the tags as words in a sentence, in code, and in a code block", async () => {
    const { container } = render(<MarkdownText text={"Use `<details>` or a <details> tag.\n\n```html\n<details>\n<summary>x</summary>\n</details>\n```"} />);
    await waitFor(() => expect(container.querySelector("pre code")?.textContent).toContain("<summary>x</summary>"));
    expect(container.querySelector("details")).toBeNull();
    expect(container.querySelector("p")?.textContent).toBe("Use <details> or a <details> tag.");
  });

  it("still shows every other tag as text, in the fold and its summary, and carries over no attribute", async () => {
    const container = await draw('<details onclick="alert(1)" style="position:fixed">\n<summary>S <img src="x" onerror="alert(1)"></summary>\n\n<script>alert(2)</script>\n\n<b>bold</b> ![x](https://images.example/p.png)\n\n</details>');
    expect(container.querySelector("img, script, b")).toBeNull();
    expect(foldIn(container).textContent).toContain("<script>alert(2)</script>");
    expect(summaryIn(container)).toContain("<img");
    expect(foldIn(container).getAttribute("onclick")).toBeNull();
    expect(foldIn(container).getAttribute("style")).toBeNull();
  });
});

it("keeps a `<` that ends a sentence", async () => {
  const { container } = render(<MarkdownText text="Less than is written <" />);
  await waitFor(() => expect(container.textContent).toBe("Less than is written <"));
});

describe("a fold while its reply streams", () => {
  const FULL = "Done.\n\n<details>\n<summary>What changed</summary>\n\n- **one**\n- two\n\n</details>\n\nNext?";

  it("never shows a piece of a tag, at any point of the stream", async () => {
    const { container, rerender } = render(<MarkdownText text="" />);
    for (let end = 1; end <= FULL.length; end += 1) {
      rerender(<MarkdownText text={FULL.slice(0, end)} />);
      await waitFor(() => expect(container.textContent, `after ${JSON.stringify(FULL.slice(0, end))}`).not.toMatch(/[<>]/));
    }
    await waitFor(() => expect(container.textContent).toContain("Next?"));
    expect(foldIn(container).textContent).not.toContain("Next?");
  });

  it("stays open once the reader opened it, as more arrives and the fold ends", async () => {
    const { container, rerender } = render(<MarkdownText text={FULL.slice(0, FULL.indexOf("- two"))} />);
    await waitFor(() => expect(bodyIn(container).textContent).toContain("one"));
    const fold = foldIn(container);
    fold.open = true;
    rerender(<MarkdownText text={FULL} />);
    await waitFor(() => expect(container.textContent).toContain("Next?"));
    expect(foldIn(container)).toBe(fold);
    expect(fold.open).toBe(true);
    expect(bodyIn(container).textContent).toContain("two");
  });
});

it("draws the same fold in a chat message that allows HTML", async () => {
  const { container } = render(<MessageResponse>{"<details>\n<summary>S</summary>\n- one\n</details>"}</MessageResponse>);
  await waitFor(() => expect(container.querySelector('details[data-part="details"] > div li')?.textContent).toBe("one"));
});
