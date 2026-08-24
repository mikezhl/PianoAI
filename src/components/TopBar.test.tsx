import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MidiState } from "../types";
import TopBar from "./TopBar";

const midi = {
  status: "idle",
  inputs: [],
  selectedInputId: null,
  pressedNotes: [],
  eventId: 0,
  error: null,
} satisfies MidiState;

function topBarMarkup(mode: "practice" | "performance" = "practice"): string {
  const controlRef = createRef<HTMLDivElement>();
  return renderToStaticMarkup(createElement(TopBar, {
    title: "Fixture",
    mode,
    libraryItems: [],
    selectedLibraryItemId: null,
    midi,
    scoreZoom: 100,
    scoreZoomMax: 150,
    scoreZoomPanelOpen: false,
    playbackBpm: 92,
    tempoPanelOpen: false,
    libraryPanelOpen: false,
    selectedInputName: null,
    midiPanelOpen: false,
    scoreZoomControlRef: controlRef,
    tempoControlRef: controlRef,
    libraryControlRef: controlRef,
    midiControlRef: controlRef,
    onToggleScoreZoomPanel: vi.fn(),
    onModeChange: vi.fn(),
    onToggleTempoPanel: vi.fn(),
    onToggleLibraryPanel: vi.fn(),
    onScoreZoomChange: vi.fn(),
    onPlaybackBpmChange: vi.fn(),
    onImportScore: vi.fn(),
    onToggleMidiPanel: vi.fn(),
    onOpenAskAi: vi.fn(),
    onSelectLibraryItem: vi.fn(),
    onSelectMidiInput: vi.fn(),
  }));
}

describe("TopBar", () => {
  it("keeps the import action named when compact CSS hides its text", () => {
    const container = document.createElement("div");
    container.innerHTML = topBarMarkup();

    expect(container.querySelector(".import-button")?.getAttribute("aria-label")).toBe("Import score");
  });

  it("keeps compact dropdown actions named with their current values", () => {
    const container = document.createElement("div");
    container.innerHTML = topBarMarkup();

    expect(container.querySelector(".score-zoom-button")?.getAttribute("aria-label")).toBe("谱面缩放 100%");
    expect(container.querySelector(".tempo-button")?.getAttribute("aria-label")).toBe("播放速度 92 BPM");
  });

  it.each(["practice", "performance"] as const)(
    "places Ask AI immediately after GitHub in %s mode",
    (mode) => {
      const container = document.createElement("div");
      container.innerHTML = topBarMarkup(mode);
      const actions = container.querySelector(".topbar-external-actions");
      const items = Array.from(actions?.children ?? []);

      expect(items[0]?.classList.contains("github-link")).toBe(true);
      expect(items[1]?.classList.contains("ask-ai-button")).toBe(true);
      expect(items[1]?.getAttribute("aria-haspopup")).toBe("dialog");
    },
  );

  it("marks toolbar labels and groups the tempo reading consistently", () => {
    const container = document.createElement("div");
    container.innerHTML = topBarMarkup();

    expect(Array.from(container.querySelectorAll(".topbar-button-label")).map((label) => label.textContent)).toEqual([
      "Ask AI",
      "MIDI",
      "曲库",
      "导入谱子",
    ]);

    const tempoReading = container.querySelector(".tempo-button-reading");
    expect(tempoReading?.querySelector(".tempo-button-value")?.textContent).toBe("92");
    expect(tempoReading?.querySelector(".tempo-button-unit")?.textContent).toBe("BPM");
    expect(container.querySelector(".status-dot")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("provides unified explanations for compact toolbar controls", () => {
    const container = document.createElement("div");
    container.innerHTML = topBarMarkup();

    const zoom = container.querySelector(".score-zoom-button")!;
    const zoomHint = zoom.querySelector('[role="tooltip"]')!;
    expect(zoom.classList.contains("control-hint-trigger")).toBe(true);
    expect(zoom.getAttribute("aria-describedby")).toBe(zoomHint.id);
    expect(zoomHint.querySelector(".control-hint-title")?.textContent).toBe("谱面缩放");
    expect(zoomHint.querySelector(".control-hint-status")?.textContent).toBe("100%");

    expect(container.querySelector(".midi-button .control-hint-description")?.textContent)
      .toContain("MIDI 键盘");
    expect(container.querySelector(".library-button .control-hint-title")?.textContent).toBe("曲库");
    expect(container.querySelector(".import-button .control-hint-title")?.textContent).toBe("导入谱子");
    expect(container.querySelector(".github-link .control-hint-popover")).toBeNull();
    expect(container.querySelector(".mode-switch .control-hint-title")?.textContent).toBe("应用模式");
    expect(container.querySelector(".mode-switch .control-hint-status")?.textContent).toBe("当前：练习");
    expect(Array.from(container.querySelectorAll(".mode-switch .control-hint-list-row")).map((row) => row.textContent))
      .toEqual([
        "练习：跟随谱面练琴并使用 MIDI 输入。",
        "分析：查看曲式、主题与和声。",
        "演绎：对比专业演奏与不同播放来源。",
      ]);
    expect(Array.from(container.querySelectorAll(".mode-switch .control-hint-list-row strong")).map((name) => name.textContent))
      .toEqual(["练习", "分析", "演绎"]);
  });
});
