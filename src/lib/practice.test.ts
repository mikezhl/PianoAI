import { describe, expect, it } from "vitest";
import type { Hand, NoteGroup, ParsedNote, ScoreData } from "../types";
import {
  buildLoopSteps,
  buildScorePlaybackSteps,
  getSelectedIds,
  moveSelectedGroup,
  selectBoxGroups,
  selectGroup,
  setSelectionBoundary,
  setSelectionHands,
  shouldShowPracticePositionCursor,
} from "./practice";

function note(id: string, midi: number, hand: Hand, tick: number): ParsedNote {
  return {
    id,
    scoreRef: {
      partId: "P1",
      measureIndex: 0,
      offsetQuarter: { numerator: tick, denominator: 480 },
      staff: hand === "left" ? 2 : 1,
      voice: hand === "left" ? "5" : "1",
      writtenPitch: `${midi}`,
      ordinalAtPosition: 0,
    },
    midi,
    name: `${midi}`,
    hand,
    staff: hand === "left" ? 2 : 1,
    measureIndex: 0,
    startTick: tick,
    absoluteTick: tick,
    durationTicks: 480,
    playbackEvents: [{ midis: [midi], offsetTicks: 0, durationTicks: 480 }],
  };
}

function group(id: string, hand: Hand, tick: number, midi: number): NoteGroup {
  const parsedNote = note(`n-${id}`, midi, hand, tick);
  return {
    id,
    hand,
    measureIndex: 0,
    startTick: tick,
    absoluteTick: tick,
    durationTicks: 480,
    notes: [parsedNote],
    playbackEvents: [...parsedNote.playbackEvents],
  };
}

const score: ScoreData = {
  title: "selection fixture",
  xml: "",
  noteGroups: [
    group("r0", "right", 0, 60),
    group("l0", "left", 0, 48),
    group("r1", "right", 480, 62),
    group("l1", "left", 480, 50),
    group("r2", "right", 960, 64),
  ],
  measureStarts: [0],
  measureDurations: [1920],
  measureTimeSignatures: [{ beats: 4, beatType: 4 }],
  totalTicks: 1920,
  canSeparateHands: true,
  hasLeftHand: true,
  hasRightHand: true,
};

describe("practice selection", () => {
  it("selects a single group as a one-tick, one-hand range", () => {
    const selection = selectGroup(score, { range: null, loopIndex: 0 }, "r1", false);

    expect(selection.range).toEqual({ startTick: 480, endTick: 480, hands: ["right"] });
    expect(getSelectedIds(score, selection)).toEqual(["r1"]);
  });

  it("expands an existing range to both hands without changing its time boundaries", () => {
    const rightRange = selectBoxGroups(score, ["r0", "r1"]);
    const bothHands = setSelectionHands(score, rightRange, ["right", "left"]);

    expect(bothHands.range).toEqual({ startTick: 0, endTick: 480, hands: ["right", "left"] });
    expect(getSelectedIds(score, bothHands)).toEqual(["r0", "l0", "r1", "l1"]);
  });

  it("resizes the selected time range while preserving valid hands", () => {
    const bothHands = setSelectionHands(score, selectBoxGroups(score, ["r0", "r2"]), ["right", "left"]);
    const trimmedStart = setSelectionBoundary(score, bothHands, "start", 480);
    const collapsedEnd = setSelectionBoundary(score, trimmedStart, "end", 0);

    expect(trimmedStart.range).toEqual({ startTick: 480, endTick: 960, hands: ["right", "left"] });
    expect(getSelectedIds(score, trimmedStart)).toEqual(["r1", "l1", "r2"]);
    expect(collapsedEnd.range).toEqual({ startTick: 480, endTick: 480, hands: ["right", "left"] });
    expect(getSelectedIds(score, collapsedEnd)).toEqual(["r1", "l1"]);
  });

  it("builds one loop step per tick and combines both hands at the same tick", () => {
    const selection = setSelectionHands(score, selectBoxGroups(score, ["r0", "r1"]), ["right", "left"]);
    const steps = buildLoopSteps(score, selection);

    expect(steps.map((step) => step.tick)).toEqual([0, 480]);
    expect(steps.map((step) => step.groups.map((group) => group.id))).toEqual([
      ["r0", "l0"],
      ["r1", "l1"],
    ]);
  });

  it("unfolds repeated measures into occurrence-aware playback steps", () => {
    const repeatedScore: ScoreData = {
      ...score,
      measurePlaybackOrder: [
        { measureIndex: 0, playbackOccurrence: 0, timelineStartTick: 0, durationTicks: 1920 },
        { measureIndex: 0, playbackOccurrence: 1, timelineStartTick: 1920, durationTicks: 1920 },
      ],
      timelineTotalTicks: 3840,
    };

    expect(buildScorePlaybackSteps(repeatedScore).map((step) => ({
      timelineTick: step.timelineTick,
      writtenTick: step.writtenTick,
      playbackOccurrence: step.playbackOccurrence,
      groups: step.groups.map((group) => group.id),
    }))).toEqual([
      { timelineTick: 0, writtenTick: 0, playbackOccurrence: 0, groups: ["r0", "l0"] },
      { timelineTick: 480, writtenTick: 480, playbackOccurrence: 0, groups: ["r1", "l1"] },
      { timelineTick: 960, writtenTick: 960, playbackOccurrence: 0, groups: ["r2"] },
      { timelineTick: 1920, writtenTick: 0, playbackOccurrence: 1, groups: ["r0", "l0"] },
      { timelineTick: 2400, writtenTick: 480, playbackOccurrence: 1, groups: ["r1", "l1"] },
      { timelineTick: 2880, writtenTick: 960, playbackOccurrence: 1, groups: ["r2"] },
    ]);
  });

  it("moves within a selected range and wraps without replacing the range", () => {
    const selection = selectBoxGroups(score, ["r0", "r2"]);

    const previous = moveSelectedGroup(score, selection, -1, score.noteGroups[0]);
    const wrappedNext = moveSelectedGroup(score, previous, 1, score.noteGroups[0]);

    expect(previous.range).toEqual(selection.range);
    expect(previous.loopIndex).toBe(2);
    expect(getSelectedIds(score, previous)).toEqual(["r0", "r1", "r2"]);
    expect(wrappedNext).toEqual(selection);
  });

  it("returns an empty selection for an empty box selection", () => {
    expect(selectBoxGroups(score, [])).toEqual({ range: null, loopIndex: 0 });
  });
});

describe("practice position cursor", () => {
  it("keeps the cursor visible during playback", () => {
    expect(shouldShowPracticePositionCursor(true, 480, 480)).toBe(true);
  });

  it("uses a paused single-note selection as the position marker", () => {
    expect(shouldShowPracticePositionCursor(false, 480, 480)).toBe(false);
  });

  it("shows the paused cursor when playback has moved beyond the selection", () => {
    expect(shouldShowPracticePositionCursor(false, 480, 960)).toBe(true);
    expect(shouldShowPracticePositionCursor(false, null, 960)).toBe(true);
  });
});
