import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { AnalysisViewItem, LeftHandChordOccurrence, ScoreRange } from "../../analysis/types";
import { midiToName } from "../../lib/piano";
import type { Hand, NoteGroup, ScoreData } from "../../types";
import AnalysisChordKeyboard, { chordGroupsInRange } from "./AnalysisChordKeyboard";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const range: ScoreRange = {
  start: { measureIndex: 0, offsetQuarter: { numerator: 0, denominator: 1 } },
  end: { measureIndex: 1, offsetQuarter: { numerator: 0, denominator: 1 } },
};

function group(id: string, absoluteTick: number, midis: number[], hand: Hand = "left"): NoteGroup {
  return {
    id,
    hand,
    measureIndex: 0,
    startTick: absoluteTick,
    absoluteTick,
    durationTicks: 120,
    notes: midis.map((midi, index) => ({
      id: `${id}-${index}`,
      scoreRef: {
        partId: "P1",
        measureIndex: 0,
        offsetQuarter: { numerator: absoluteTick, denominator: 480 },
        staff: hand === "left" ? 2 : 1,
        voice: "1",
        writtenPitch: midiToName(midi),
        ordinalAtPosition: index,
      },
      midi,
      name: midiToName(midi),
      hand,
      staff: hand === "left" ? 2 : 1,
      measureIndex: 0,
      startTick: absoluteTick,
      absoluteTick,
      durationTicks: 120,
      playbackEvents: [{ midis: [midi], offsetTicks: 0, durationTicks: 120 }],
    })),
    playbackEvents: [{ midis, offsetTicks: 0, durationTicks: 120 }],
  };
}

const score = {
  title: "fixture",
  xml: "",
  noteGroups: [
    group("first", 0, [48]),
    group("right", 0, [60], "right"),
    group("second", 120, [52, 55]),
    group("outside", 480, [59]),
  ],
  measureStarts: [0],
  measureDurations: [480],
  measureTimeSignatures: [{ beats: 4, beatType: 4 }],
  totalTicks: 480,
  canSeparateHands: true,
  hasLeftHand: true,
  hasRightHand: true,
} satisfies ScoreData;

const occurrence: LeftHandChordOccurrence = {
  id: "occurrence",
  range,
  measureIndex: 0,
  beatIndex: 0,
  absoluteStartTick: 0,
  absoluteEndTick: 480,
  symbol: "C",
  name: "C 大三和弦",
  alternatives: [],
  noteNames: ["C3", "E3", "G3"],
  pitchClasses: ["C", "E", "G"],
  bass: "C",
  pitchClassSignature: "0-4-7",
  voicingSignature: "48-52-55",
  relation: "representative",
};

const item: AnalysisViewItem = {
  kind: "chord",
  id: "c-major",
  label: "C",
  summary: "1 次",
  ranges: [range],
  entity: {
    id: "c-major",
    label: "C",
    summary: "1 次",
    pitchClasses: ["C", "E", "G"],
    occurrenceCount: 1,
    voicingVariantCount: 1,
    bassVariants: [{ bass: "C", count: 1 }],
    occurrences: [occurrence],
  },
};

describe("AnalysisChordKeyboard", () => {
  it("keeps only left-hand note groups whose attacks are inside the selected range", () => {
    expect(chordGroupsInRange(score, range).map((candidate) => candidate.id)).toEqual(["first", "second"]);
  });

  it("falls back to a sustaining left-hand group when the range has no new attack", () => {
    const sustainedRange: ScoreRange = {
      start: { measureIndex: 0, offsetQuarter: { numerator: 1, denominator: 4 } },
      end: { measureIndex: 0, offsetQuarter: { numerator: 1, denominator: 2 } },
    };
    const sustainedScore = {
      ...score,
      noteGroups: [{ ...group("sustained", 0, [48, 55]), durationTicks: 240 }],
    };
    expect(chordGroupsInRange(sustainedScore, sustainedRange).map((candidate) => candidate.id))
      .toEqual(["sustained"]);
  });

  it("expands from the floating practice-style control", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const onToggle = vi.fn();
    await act(async () => root.render(createElement(AnalysisChordKeyboard, {
      item,
      score,
      range,
      stepIndex: 0,
      expanded: false,
      onToggle,
      onSelectStep: vi.fn(),
    })));

    (container.querySelector('button[aria-label="展开左手和弦键盘"]') as HTMLButtonElement).click();
    expect(onToggle).toHaveBeenCalledOnce();
    await act(async () => root.unmount());
  });

  it("shows and navigates note groups inside one selected chord range", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const onSelectStep = vi.fn();
    await act(async () => root.render(createElement(AnalysisChordKeyboard, {
      item,
      score,
      range,
      stepIndex: 0,
      expanded: true,
      onToggle: vi.fn(),
      onSelectStep,
    })));

    expect(container.querySelector('.piano-key[aria-label="C3"]')?.classList.contains("key-target")).toBe(true);
    expect(container.querySelector('.piano-key[aria-label="E3"]')?.classList.contains("key-target")).toBe(false);
    expect((container.querySelector('button[aria-label="上一个和弦"]') as HTMLButtonElement).disabled).toBe(true);
    (container.querySelector('button[aria-label="下一个和弦"]') as HTMLButtonElement).click();
    expect(onSelectStep).toHaveBeenCalledWith(1);

    await act(async () => root.render(createElement(AnalysisChordKeyboard, {
      item,
      score,
      range,
      stepIndex: 1,
      expanded: true,
      onToggle: vi.fn(),
      onSelectStep,
    })));
    expect(container.querySelector('.piano-key[aria-label="E3"]')?.classList.contains("key-target")).toBe(true);
    expect(container.querySelector('.piano-key[aria-label="G3"]')?.classList.contains("key-target")).toBe(true);
    expect((container.querySelector('button[aria-label="下一个和弦"]') as HTMLButtonElement).disabled).toBe(true);
    expect(container.querySelector(".analysis-chord-keyboard-position")).toBeNull();
    expect(Array.from(container.querySelectorAll(".control-hint-title")).map((hint) => hint.textContent))
      .toEqual(["上一个和弦", "收回左手和弦键盘", "下一个和弦"]);
    await act(async () => root.unmount());
  });
});
