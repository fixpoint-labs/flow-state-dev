import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useDevtoolTheme } from "../src/react/hooks/use-devtool-theme";

describe("the panel's theme", () => {
  beforeEach(() => window.localStorage.clear());

  it("is the host's until the viewer picks one, and then the viewer's", () => {
    expect(renderHook(() => useDevtoolTheme()).result.current[0]).toBe("night");
    const { result } = renderHook(() => useDevtoolTheme("paper"));
    expect(result.current[0]).toBe("paper");
    act(() => result.current[1]("draft"));
    expect(renderHook(() => useDevtoolTheme("paper")).result.current[0]).toBe("draft");
  });
});
