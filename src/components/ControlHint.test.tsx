import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import ControlHint from "./ControlHint";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function pointerEvent(type: string, init: {
  pointerId?: number;
  pointerType: "mouse" | "touch" | "pen";
  clientX?: number;
  clientY?: number;
}) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    pointerId: { value: init.pointerId ?? 1 },
    pointerType: { value: init.pointerType },
    clientX: { value: init.clientX ?? 0 },
    clientY: { value: init.clientY ?? 0 },
  });
  return event;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("ControlHint", () => {
  it("keeps the control in place and exposes a structured description", () => {
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(createElement(
      ControlHint,
      {
        title: "Detailed control",
        description: "A concise explanation.",
        status: "On",
        statusTone: "active",
        placement: "top-end",
        children: createElement("button", { type: "button", className: "fixture", title: "Old title" }, "Action"),
      },
    ));

    const button = container.querySelector("button")!;
    const hint = button.querySelector('[role="tooltip"]')!;
    expect(container.children).toHaveLength(1);
    expect(button.className).toBe("fixture control-hint-trigger");
    expect(button.getAttribute("title")).toBeNull();
    expect(button.getAttribute("aria-describedby")).toBe(hint.id);
    expect(hint.getAttribute("data-placement")).toBe("top-end");
    expect(hint.querySelector(".control-hint-title")?.textContent).toBe("Detailed control");
    expect(hint.querySelector(".control-hint-description")?.textContent).toBe("A concise explanation.");
    expect(hint.querySelector(".control-hint-status.active")?.textContent).toBe("On");
  });

  it("opens after a mouse hover delay and closes on pointer leave", async () => {
    vi.useFakeTimers();
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(createElement(
      ControlHint,
      {
        title: "导入谱子",
        description: "从本机打开乐谱。",
        children: createElement("button", { type: "button", className: "fixture" }, "导入"),
      },
    )));

    const button = container.querySelector("button")!;
    await act(async () => {
      button.dispatchEvent(pointerEvent("pointerover", { pointerType: "mouse" }));
      vi.advanceTimersByTime(400);
    });
    expect(button.classList.contains("control-hint-visible")).toBe(false);

    await act(async () => vi.advanceTimersByTime(100));
    expect(button.classList.contains("control-hint-visible")).toBe(true);

    await act(async () => {
      button.dispatchEvent(pointerEvent("pointerout", { pointerType: "mouse" }));
    });
    expect(button.classList.contains("control-hint-visible")).toBe(false);
    await act(async () => root.unmount());
  });

  it("closes immediately when the control activates", async () => {
    vi.useFakeTimers();
    const container = document.createElement("div");
    const root = createRoot(container);
    const onClick = vi.fn();
    await act(async () => root.render(createElement(
      ControlHint,
      {
        title: "导入谱子",
        description: "从本机打开乐谱。",
        children: createElement("button", {
          type: "button",
          className: "import-fixture",
          onClick,
        }, "导入"),
      },
    )));

    const button = container.querySelector("button")!;
    await act(async () => {
      button.dispatchEvent(pointerEvent("pointerover", { pointerType: "mouse" }));
      vi.advanceTimersByTime(500);
    });
    expect(button.classList.contains("control-hint-visible")).toBe(true);

    await act(async () => button.click());
    expect(button.classList.contains("control-hint-visible")).toBe(false);
    expect(onClick).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });

  it("keeps a normal touch tap free of hints", async () => {
    vi.useFakeTimers();
    const container = document.createElement("div");
    const root = createRoot(container);
    const onClick = vi.fn();
    await act(async () => root.render(createElement(
      ControlHint,
      {
        title: "下一步",
        children: createElement("button", { type: "button", onClick }, "下一步"),
      },
    )));

    const button = container.querySelector("button")!;
    await act(async () => {
      button.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch" }));
      vi.advanceTimersByTime(200);
      button.dispatchEvent(pointerEvent("pointerup", { pointerType: "touch" }));
      button.click();
    });

    expect(button.classList.contains("control-hint-visible")).toBe(false);
    expect(onClick).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });

  it("shows only while touch is held and does not activate after a long press", async () => {
    vi.useFakeTimers();
    const container = document.createElement("div");
    const root = createRoot(container);
    const onClick = vi.fn();
    await act(async () => root.render(createElement(
      ControlHint,
      {
        title: "下一步",
        children: createElement("button", { type: "button", onClick }, "下一步"),
      },
    )));

    const button = container.querySelector("button")!;
    await act(async () => {
      button.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch" }));
      vi.advanceTimersByTime(600);
    });
    expect(button.classList.contains("control-hint-visible")).toBe(true);

    await act(async () => {
      button.dispatchEvent(pointerEvent("pointerup", { pointerType: "touch" }));
      button.click();
    });
    expect(button.classList.contains("control-hint-visible")).toBe(false);
    expect(onClick).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it("cancels a touch hint when the pointer moves", async () => {
    vi.useFakeTimers();
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(createElement(
      ControlHint,
      {
        title: "下一步",
        children: createElement("button", { type: "button", className: "fixture" }, "下一步"),
      },
    )));

    const button = container.querySelector("button")!;
    await act(async () => {
      button.dispatchEvent(pointerEvent("pointerdown", {
        pointerType: "touch",
        clientX: 10,
        clientY: 10,
      }));
      button.dispatchEvent(pointerEvent("pointermove", {
        pointerType: "touch",
        clientX: 30,
        clientY: 10,
      }));
      vi.advanceTimersByTime(600);
    });
    expect(button.classList.contains("control-hint-visible")).toBe(false);
    await act(async () => root.unmount());
  });

  it("closes a grouped hint when one of its nested controls activates", async () => {
    vi.useFakeTimers();
    const container = document.createElement("div");
    const root = createRoot(container);
    const onClick = vi.fn();
    await act(async () => root.render(createElement(
      ControlHint,
      {
        title: "应用模式",
        children: createElement(
          "div",
          { className: "group" },
          createElement("button", { type: "button", onClick }, "练习"),
          createElement("button", { type: "button" }, "分析"),
        ),
      },
    )));

    const group = container.querySelector(".group")!;
    const button = group.querySelector("button")!;
    await act(async () => {
      group.dispatchEvent(pointerEvent("pointerover", { pointerType: "mouse" }));
      vi.advanceTimersByTime(500);
    });
    expect(group.classList.contains("control-hint-visible")).toBe(true);

    await act(async () => button.click());
    expect(group.classList.contains("control-hint-visible")).toBe(false);
    expect(onClick).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });
});
