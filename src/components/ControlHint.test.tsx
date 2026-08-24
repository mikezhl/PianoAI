import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import ControlHint from "./ControlHint";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

  it("dismisses immediately when the control activates", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const onClick = vi.fn();
    await act(async () => root.render(createElement(
      ControlHint,
      {
        title: "导入谱子",
        description: "从本机打开乐谱。",
        dismissOnActivate: true,
        children: createElement("button", {
          type: "button",
          className: "import-fixture",
          onClick,
        }, "导入"),
      },
    )));

    const button = container.querySelector("button")!;
    await act(async () => button.click());
    expect(button.classList.contains("control-hint-suppressed")).toBe(true);
    expect(onClick).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });
});
