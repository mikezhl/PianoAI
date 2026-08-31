import { describe, expect, it } from "vitest";
import type { Hand, NoteGroup, ParsedNote, ScoreData } from "../types";
import type { ScoreGroupLayout, ScoreStaffGeometry, StaffGeometry } from "./scoreOverlay";
import { buildMidiScoreMarkers } from "./staffNotation";

function noteGroup(
  id: string,
  hand: Hand,
  staff: number,
  measureIndex: number,
  startTick: number,
  midi: number,
  writtenPitch: string,
): NoteGroup {
  const note: ParsedNote = {
    id: `note-${id}`,
    scoreRef: {
      partId: "P1",
      measureIndex,
      offsetQuarter: { numerator: startTick, denominator: 480 },
      staff,
      voice: hand === "left" ? "5" : "1",
      writtenPitch,
      ordinalAtPosition: 0,
    },
    midi,
    name: writtenPitch,
    writtenName: writtenPitch,
    hand,
    staff,
    measureIndex,
    startTick,
    absoluteTick: measureIndex * 1920 + startTick,
    durationTicks: 480,
    playbackEvents: [],
  };
  return {
    id,
    hand,
    measureIndex,
    startTick,
    absoluteTick: note.absoluteTick,
    durationTicks: 480,
    notes: [note],
    playbackEvents: [],
  };
}

function layout(group: NoteGroup, centerX: number): ScoreGroupLayout {
  return {
    groupId: group.id,
    hand: group.hand,
    measureIndex: group.measureIndex,
    measureX: centerX - 50,
    measureRight: centerX + 50,
    startTick: group.startTick,
    glyphX: centerX - 5,
    glyphY: 0,
    glyphWidth: 10,
    glyphHeight: 10,
    centerX,
    timeX: centerX,
    x: centerX - 20,
    y: 0,
    width: 40,
    height: 100,
    segmentX: centerX - 20,
    segmentWidth: 40,
    frameX: centerX - 20,
    frameY: 0,
    frameWidth: 40,
    frameHeight: 100,
  };
}

function geometry(hand: Hand, top: number): StaffGeometry {
  return {
    hand,
    lines: [top, top + 10, top + 20, top + 30, top + 40],
    spacing: 10,
    top,
    bottom: top + 40,
    noteTop: top - 20,
    noteBottom: top + 60,
    notationTop: top - 20,
    notationBottom: top + 60,
  };
}

const staffGeometry: ScoreStaffGeometry = {
  right: geometry("right", 40),
  left: geometry("left", 140),
};

function scoreWith(groups: NoteGroup[]): ScoreData {
  return {
    title: "clef fixture",
    xml: "",
    noteGroups: groups,
    measureStarts: [0],
    measureDurations: [1920],
    measureTimeSignatures: [{ beats: 4, beatType: 4 }],
    totalTicks: 1920,
    canSeparateHands: true,
    hasLeftHand: groups.some((group) => group.hand === "left"),
    hasRightHand: groups.some((group) => group.hand === "right"),
  };
}

describe("buildMidiScoreMarkers", () => {
  it("uses a mid-measure clef change on the active staff", () => {
    const bassClefGroup = noteGroup("bass", "left", 2, 0, 0, 60, "C4");
    const trebleClefGroup = noteGroup("treble", "left", 2, 0, 480, 60, "C4");
    const score = {
      ...scoreWith([bassClefGroup, trebleClefGroup]),
      clefEvents: [
        { partId: "P1", staff: 2, measureIndex: 0, startTick: 0, sign: "F", line: 4, octaveChange: 0 },
        { partId: "P1", staff: 2, measureIndex: 0, startTick: 480, sign: "G", line: 2, octaveChange: 0 },
      ],
    };
    const layouts = [layout(bassClefGroup, 100), layout(trebleClefGroup, 200)];

    const bassMarker = buildMidiScoreMarkers({
      pressedNotes: [60],
      score,
      activeGroups: [bassClefGroup],
      layouts,
      staffGeometry,
      progressX: 100,
    })[0];
    const trebleMarker = buildMidiScoreMarkers({
      pressedNotes: [60],
      score,
      activeGroups: [trebleClefGroup],
      layouts,
      staffGeometry,
      progressX: 200,
    })[0];

    expect(bassMarker).toMatchObject({ hand: "left", y: 130 });
    expect(trebleMarker).toMatchObject({ hand: "left", y: 190 });
  });

  it("uses the score spelling for enharmonic MIDI pitches", () => {
    const group = noteGroup("flat", "right", 1, 0, 0, 63, "Eb4");
    const score = {
      ...scoreWith([group]),
      clefEvents: [
        { partId: "P1", staff: 1, measureIndex: 0, startTick: 0, sign: "G", line: 2, octaveChange: 0 },
      ],
    };

    const marker = buildMidiScoreMarkers({
      pressedNotes: [63],
      score,
      activeGroups: [group],
      layouts: [layout(group, 100)],
      staffGeometry,
      progressX: 100,
    })[0];

    expect(marker).toMatchObject({ hand: "right", y: 80 });
  });

  it("applies clef octave changes to sounding MIDI pitches", () => {
    const group = noteGroup("octave", "right", 1, 0, 0, 72, "C5");
    const score = {
      ...scoreWith([group]),
      clefEvents: [
        { partId: "P1", staff: 1, measureIndex: 0, startTick: 0, sign: "G", line: 2, octaveChange: 1 },
      ],
    };

    const marker = buildMidiScoreMarkers({
      pressedNotes: [72],
      score,
      activeGroups: [group],
      layouts: [layout(group, 100)],
      staffGeometry,
      progressX: 100,
    })[0];

    expect(marker).toMatchObject({ hand: "right", y: 90 });
  });
});
