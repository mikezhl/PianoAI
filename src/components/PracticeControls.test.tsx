import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import PracticeControls from "./PracticeControls";

describe("PracticeControls", () => {
  it("explains the four controls surrounding playback", () => {
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(createElement(PracticeControls, {
      isPlaying: false,
      followLeft: true,
      followRight: false,
      onTogglePlay: vi.fn(),
    }));

    expect(Array.from(container.querySelectorAll(".control-hint-title")).map((hint) => hint.textContent))
      .toEqual(["左手跟弹", "上一个音", "下一个音", "右手跟弹"]);
    const handButtons = container.querySelectorAll<HTMLButtonElement>(".practice-hand-button");
    expect(handButtons[0]?.getAttribute("aria-label")).toBe("左手");
    expect(handButtons[1]?.getAttribute("aria-label")).toBe("右手");
    expect(handButtons[0]?.querySelector(".control-hint-status")?.textContent)
      .toBe("开启");
    expect(container.querySelector('button[aria-label="上一个音"] .control-hint-description')?.textContent)
      .toContain("上一个音组");
    expect(container.querySelector('button[aria-label="下一个音"] .control-hint-description')?.textContent)
      .toContain("下一个音组");
  });
});
