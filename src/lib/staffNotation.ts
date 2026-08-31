import type { Hand, NoteGroup, ParsedNote, ScoreClefEvent, ScoreData } from "../types";
import type { ScoreGroupLayout, ScoreStaffGeometry, StaffGeometry } from "./scoreOverlay";

export interface MidiScoreMarker {
  midi: number;
  hand: Hand;
  x: number;
  y: number;
  ledgerLines: number[];
}

interface BuildMidiScoreMarkersOptions {
  pressedNotes: number[];
  score: ScoreData;
  activeGroups: NoteGroup[];
  layouts: ScoreGroupLayout[];
  staffGeometry: ScoreStaffGeometry;
  progressX: number;
}

const PITCH_CLASS_TO_DIATONIC_STEP = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const MIDI_MARKER_X_OFFSET = 18;
const CHROMATIC_COLLISION_OFFSET = 8;
const STEP_TO_DIATONIC_INDEX: Record<string, number> = {
  C: 0,
  D: 1,
  E: 2,
  F: 3,
  G: 4,
  A: 5,
  B: 6,
};

interface MarkerContext {
  hand: Hand;
  partId: string;
  staff: number;
  measureIndex: number;
  startTick: number;
  writtenPitch?: string;
}

function midiToDiatonicIndex(midi: number): number {
  const octave = Math.floor(midi / 12) - 1;
  const pitchClass = ((midi % 12) + 12) % 12;
  return octave * 7 + PITCH_CLASS_TO_DIATONIC_STEP[pitchClass];
}

function writtenPitchToDiatonicIndex(writtenPitch: string | undefined): number | null {
  const match = writtenPitch?.match(/^([A-G])(?:#{1,2}|b{1,2})?(-?\d+)$/);
  if (!match) return null;
  return Number.parseInt(match[2], 10) * 7 + STEP_TO_DIATONIC_INDEX[match[1]];
}

function contextFromNote(group: NoteGroup, note: ParsedNote, includeWrittenPitch: boolean): MarkerContext {
  return {
    hand: group.hand,
    partId: note.scoreRef.partId,
    staff: note.staff,
    measureIndex: group.measureIndex,
    startTick: group.startTick,
    writtenPitch: includeWrittenPitch ? note.scoreRef.writtenPitch : undefined,
  };
}

function fallbackContext(group: NoteGroup | undefined, hand: Hand): MarkerContext {
  const note = group?.notes[0];
  return {
    hand,
    partId: note?.scoreRef.partId ?? "",
    staff: note?.staff ?? (hand === "left" ? 2 : 1),
    measureIndex: group?.measureIndex ?? 0,
    startTick: group?.startTick ?? 0,
  };
}

function resolveMarkerContext(
  midi: number,
  score: ScoreData,
  activeGroups: NoteGroup[],
  layoutsByGroupId: Map<string, ScoreGroupLayout>,
  progressX: number,
): MarkerContext {
  for (const group of activeGroups) {
    const note = group.notes.find((candidate) => candidate.midi === midi);
    if (note) {
      return contextFromNote(group, note, true);
    }
  }

  const nearestScoreMatch = score.noteGroups
    .flatMap((group) => {
      const note = group.notes.find((candidate) => candidate.midi === midi);
      const layout = layoutsByGroupId.get(group.id);
      return note && layout ? [{ group, note, layout }] : [];
    })
    .sort((a, b) => Math.abs(a.layout.centerX - progressX) - Math.abs(b.layout.centerX - progressX))[0];
  if (nearestScoreMatch) {
    return contextFromNote(nearestScoreMatch.group, nearestScoreMatch.note, true);
  }

  const hand: Hand = midi < 60 ? "left" : "right";
  const activeFallback = activeGroups.find((group) => group.hand === hand);
  if (activeFallback) {
    return fallbackContext(activeFallback, hand);
  }

  const nearestHandGroup = score.noteGroups
    .filter((group) => group.hand === hand && layoutsByGroupId.has(group.id))
    .sort((a, b) =>
      Math.abs(layoutsByGroupId.get(a.id)!.centerX - progressX)
      - Math.abs(layoutsByGroupId.get(b.id)!.centerX - progressX))[0];
  return fallbackContext(nearestHandGroup, hand);
}

function getGeometryForHand(hand: Hand, staffGeometry: ScoreStaffGeometry): StaffGeometry | null {
  return staffGeometry[hand] ?? staffGeometry.right ?? staffGeometry.left;
}

function eventIsAtOrBefore(event: ScoreClefEvent, context: MarkerContext): boolean {
  return event.measureIndex < context.measureIndex
    || (event.measureIndex === context.measureIndex && event.startTick <= context.startTick);
}

function activeClef(score: ScoreData, context: MarkerContext): ScoreClefEvent {
  const matchingEvents = (score.clefEvents ?? []).filter((event) =>
    event.staff === context.staff
    && (!context.partId || event.partId === context.partId)
    && eventIsAtOrBefore(event, context));
  const latest = matchingEvents.reduce<ScoreClefEvent | null>((current, event) => {
    if (!current) return event;
    if (event.measureIndex > current.measureIndex) return event;
    if (event.measureIndex === current.measureIndex && event.startTick >= current.startTick) return event;
    return current;
  }, null);
  if (latest) return latest;

  return {
    partId: context.partId,
    staff: context.staff,
    measureIndex: 0,
    startTick: 0,
    sign: context.hand === "right" ? "G" : "F",
    line: context.hand === "right" ? 2 : 4,
    octaveChange: 0,
  };
}

function clefBottomLineDiatonicIndex(clef: ScoreClefEvent, hand: Hand): number {
  const reference = clef.sign === "G"
    ? 4 * 7 + STEP_TO_DIATONIC_INDEX.G
    : clef.sign === "F"
      ? 3 * 7 + STEP_TO_DIATONIC_INDEX.F
      : clef.sign === "C"
        ? 4 * 7 + STEP_TO_DIATONIC_INDEX.C
        : hand === "right"
          ? 4 * 7 + STEP_TO_DIATONIC_INDEX.G
          : 3 * 7 + STEP_TO_DIATONIC_INDEX.F;
  return reference + clef.octaveChange * 7 - (clef.line - 1) * 2;
}

function markerY(
  midi: number,
  context: MarkerContext,
  clef: ScoreClefEvent,
  geometry: StaffGeometry,
): number {
  const pitchIndex = writtenPitchToDiatonicIndex(context.writtenPitch) ?? midiToDiatonicIndex(midi);
  const diatonicDistance = pitchIndex - clefBottomLineDiatonicIndex(clef, context.hand);
  return geometry.bottom - (diatonicDistance * geometry.spacing) / 2;
}

function ledgerLinesForY(y: number, geometry: StaffGeometry): number[] {
  const ledgerLines: number[] = [];
  const aboveCount = Math.floor((geometry.top - y) / geometry.spacing + 0.25);
  const belowCount = Math.floor((y - geometry.bottom) / geometry.spacing + 0.25);

  for (let index = 1; index <= aboveCount; index += 1) {
    ledgerLines.push(geometry.top - index * geometry.spacing);
  }

  for (let index = 1; index <= belowCount; index += 1) {
    ledgerLines.push(geometry.bottom + index * geometry.spacing);
  }

  return ledgerLines;
}

export function buildMidiScoreMarkers({
  pressedNotes,
  score,
  activeGroups,
  layouts,
  staffGeometry,
  progressX,
}: BuildMidiScoreMarkersOptions): MidiScoreMarker[] {
  const layoutsByGroupId = new Map(layouts.map((layout) => [layout.groupId, layout]));
  const collisionCounts = new Map<string, number>();

  return pressedNotes.flatMap((midi) => {
    const context = resolveMarkerContext(midi, score, activeGroups, layoutsByGroupId, progressX);
    const geometry = getGeometryForHand(context.hand, staffGeometry);
    if (!geometry) {
      return [];
    }

    const y = markerY(midi, context, activeClef(score, context), geometry);
    const collisionKey = `${context.hand}:${Math.round(y)}`;
    const collisionIndex = collisionCounts.get(collisionKey) ?? 0;
    collisionCounts.set(collisionKey, collisionIndex + 1);

    return [{
      midi,
      hand: context.hand,
      x: progressX + MIDI_MARKER_X_OFFSET + collisionIndex * CHROMATIC_COLLISION_OFFSET,
      y,
      ledgerLines: ledgerLinesForY(y, geometry),
    }];
  });
}
