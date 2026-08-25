import type { MeasurePlaybackOccurrence, NoteGroup, ParsedNote, ScoreData } from "../types";
import { parseMusicXml } from "./musicXml";
import { scoreNoteRefId } from "./scoreIdentity";

function directChildren(parent: Element, localName: string): Element[] {
  return Array.from(parent.children).filter((child) => child.localName === localName);
}

function identityPlaybackOrder(score: ScoreData): MeasurePlaybackOccurrence[] {
  return score.measureStarts.map((timelineStartTick, measureIndex) => ({
    measureIndex,
    playbackOccurrence: 0,
    timelineStartTick,
    durationTicks: score.measureDurations[measureIndex] ?? 0,
  }));
}

function hasExpandedPlayback(score: ScoreData, order: MeasurePlaybackOccurrence[]): boolean {
  return order.length !== score.measureStarts.length
    || order.some((occurrence, index) => (
      occurrence.measureIndex !== index
      || occurrence.playbackOccurrence !== 0
      || occurrence.timelineStartTick !== score.measureStarts[index]
    ));
}

function repeatRanges(order: MeasurePlaybackOccurrence[]): Array<{
  startMeasureIndex: number;
  endMeasureIndex: number;
}> {
  return order.flatMap((occurrence, index) => {
    const previous = order[index - 1];
    return previous && occurrence.measureIndex < previous.measureIndex
      ? [{
          startMeasureIndex: occurrence.measureIndex,
          endMeasureIndex: previous.measureIndex,
        }]
      : [];
  });
}

function assertNoRepeatBoundarySustains(
  score: ScoreData,
  order: MeasurePlaybackOccurrence[],
): void {
  for (const range of repeatRanges(order)) {
    const startTick = score.measureStarts[range.startMeasureIndex] ?? 0;
    const endTick = (score.measureStarts[range.endMeasureIndex] ?? 0)
      + (score.measureDurations[range.endMeasureIndex] ?? 0);
    const crossesBoundary = score.noteGroups.some((group) =>
      group.notes.some((note) => {
        const noteEndTick = note.absoluteTick + note.durationTicks;
        return (note.absoluteTick < startTick && noteEndTick > startTick)
          || (note.absoluteTick < endTick && noteEndTick > endTick);
      }));
    if (crossesBoundary) {
      throw new Error("当前不支持跨越反复边界的延音线，请先在制谱软件中展开谱面。");
    }
  }
}

function removeRepeatMarkup(measure: Element): void {
  for (const localName of ["repeat", "ending"]) {
    for (const element of Array.from(measure.getElementsByTagNameNS("*", localName))) {
      const parent = element.parentElement;
      element.remove();
      if (parent?.localName === "barline" && parent.children.length === 0) {
        parent.remove();
      }
    }
  }
}

const PERSISTENT_ATTRIBUTE_ORDER = [
  "divisions",
  "key",
  "time",
  "staves",
  "part-symbol",
  "instruments",
  "clef",
  "staff-details",
  "transpose",
];

function persistentAttributeKey(element: Element): string | null {
  const order = PERSISTENT_ATTRIBUTE_ORDER.indexOf(element.localName);
  if (order < 0) return null;
  return `${element.localName}:${element.getAttribute("number") ?? ""}`;
}

function attributeStatesByMeasure(measures: Element[]): Array<Map<string, Element>> {
  const state = new Map<string, Element>();
  return measures.map((measure) => {
    for (const attributes of directChildren(measure, "attributes")) {
      for (const child of Array.from(attributes.children)) {
        const key = persistentAttributeKey(child);
        if (key) state.set(key, child.cloneNode(true) as Element);
      }
    }
    return new Map(state);
  });
}

function restorePersistentAttributes(
  document: Document,
  measure: Element,
  state: Map<string, Element>,
): void {
  if (state.size === 0) return;
  const existing = directChildren(measure, "attributes")[0];
  const attributes = document.createElement("attributes");
  const persistentChildren = [...state.values()].sort((left, right) => {
    const order = PERSISTENT_ATTRIBUTE_ORDER.indexOf(left.localName)
      - PERSISTENT_ATTRIBUTE_ORDER.indexOf(right.localName);
    return order || Number(left.getAttribute("number") ?? 0)
      - Number(right.getAttribute("number") ?? 0);
  });
  attributes.append(...persistentChildren.map((child) => child.cloneNode(true)));
  if (existing) {
    const localChildren = Array.from(existing.children)
      .filter((child) => persistentAttributeKey(child) == null)
      .map((child) => child.cloneNode(true));
    attributes.append(...localChildren);
    existing.replaceWith(attributes);
    return;
  }
  const firstTimedElement = Array.from(measure.children).find((child) =>
    child.localName === "note" || child.localName === "backup" || child.localName === "forward");
  measure.insertBefore(attributes, firstTimedElement ?? null);
}

function insertPassLabel(
  document: Document,
  measure: Element,
  playbackOccurrence: number,
): void {
  const direction = document.createElement("direction");
  direction.setAttribute("placement", "above");
  const directionType = document.createElement("direction-type");
  const words = document.createElement("words");
  words.setAttribute("font-weight", "bold");
  words.textContent = `第 ${playbackOccurrence + 1} 遍`;
  directionType.append(words);
  direction.append(directionType);
  const staff = document.createElement("staff");
  staff.textContent = "1";
  direction.append(staff);
  const firstTimedElement = Array.from(measure.children).find((child) =>
    child.localName === "note" || child.localName === "backup" || child.localName === "forward");
  measure.insertBefore(direction, firstTimedElement ?? null);
}

function canonicalGroupKey(measureIndex: number, hand: NoteGroup["hand"], startTick: number): string {
  return `${measureIndex}:${hand}:${startTick}`;
}

function canonicalNoteKey(note: ParsedNote): string {
  return JSON.stringify([
    note.staff,
    note.scoreRef.voice,
    note.scoreRef.writtenPitch,
    note.scoreRef.ordinalAtPosition,
    note.startTick,
  ]);
}

function expandedGroupId(
  canonicalGroupId: string,
  occurrence: MeasurePlaybackOccurrence,
): string {
  return `playback:${occurrence.timelineStartTick}:${canonicalGroupId}`;
}

export function buildUnfoldedScore(score: ScoreData): ScoreData {
  const order = score.measurePlaybackOrder?.length
    ? score.measurePlaybackOrder
    : identityPlaybackOrder(score);
  if (!hasExpandedPlayback(score, order)) {
    return score;
  }
  assertNoRepeatBoundarySustains(score, order);

  const document = new DOMParser().parseFromString(score.xml, "application/xml");
  if (document.getElementsByTagNameNS("*", "parsererror").length > 0) {
    throw new Error("Cannot unfold invalid MusicXML");
  }
  const root = document.documentElement;
  const parts = directChildren(root, "part");
  const occurrenceCountByMeasure = new Map<number, number>();
  for (const occurrence of order) {
    occurrenceCountByMeasure.set(
      occurrence.measureIndex,
      (occurrenceCountByMeasure.get(occurrence.measureIndex) ?? 0) + 1,
    );
  }

  parts.forEach((part, partIndex) => {
    const writtenMeasures = directChildren(part, "measure");
    const attributeStates = attributeStatesByMeasure(writtenMeasures);
    const unfoldedMeasures = order.map((occurrence, displayMeasureIndex) => {
      const sourceMeasure = writtenMeasures[occurrence.measureIndex];
      if (!sourceMeasure) {
        throw new Error(`Missing written measure ${occurrence.measureIndex}`);
      }
      const measure = sourceMeasure.cloneNode(true) as Element;
      removeRepeatMarkup(measure);
      const previous = order[displayMeasureIndex - 1];
      if (previous && previous.measureIndex + 1 !== occurrence.measureIndex) {
        restorePersistentAttributes(
          document,
          measure,
          attributeStates[occurrence.measureIndex] ?? new Map(),
        );
      }
      const continuesRepeatedPass = previous
        && (occurrenceCountByMeasure.get(previous.measureIndex) ?? 0) > 1
        && previous.measureIndex + 1 === occurrence.measureIndex
        && previous.playbackOccurrence === occurrence.playbackOccurrence;
      if (
        partIndex === 0
        && (occurrenceCountByMeasure.get(occurrence.measureIndex) ?? 0) > 1
        && !continuesRepeatedPass
      ) {
        insertPassLabel(document, measure, occurrence.playbackOccurrence);
      }
      return measure;
    });
    part.replaceChildren(...unfoldedMeasures);
  });

  const xml = new XMLSerializer().serializeToString(document);
  const unfolded = parseMusicXml(xml, score.title);
  const canonicalGroups = new Map(score.noteGroups.map((group) => [
    canonicalGroupKey(group.measureIndex, group.hand, group.startTick),
    group,
  ]));

  for (const group of unfolded.noteGroups) {
    const occurrence = order[group.measureIndex];
    if (!occurrence) {
      throw new Error(`Missing playback occurrence for display measure ${group.measureIndex}`);
    }
    const canonicalGroup = canonicalGroups.get(
      canonicalGroupKey(occurrence.measureIndex, group.hand, group.startTick),
    );
    if (!canonicalGroup) {
      throw new Error(
        `Cannot map display group at measure ${group.measureIndex}, tick ${group.startTick}`,
      );
    }
    const canonicalNotes = new Map(canonicalGroup.notes.map((note) => [
      canonicalNoteKey(note),
      note,
    ]));
    for (const note of group.notes) {
      const canonicalNote = canonicalNotes.get(canonicalNoteKey(note));
      if (!canonicalNote) {
        throw new Error(`Cannot map display note ${note.scoreRef.writtenPitch}`);
      }
      note.scoreRef = {
        ...canonicalNote.scoreRef,
        playbackOccurrence: occurrence.playbackOccurrence,
      };
      note.id = scoreNoteRefId(note.scoreRef);
      note.measureIndex = group.measureIndex;
      note.absoluteTick = occurrence.timelineStartTick + note.startTick;
    }
    group.id = expandedGroupId(canonicalGroup.id, occurrence);
    group.absoluteTick = occurrence.timelineStartTick + group.startTick;
  }

  const timelineTotalTicks = score.timelineTotalTicks
    ?? order.reduce(
      (maximum, occurrence) => Math.max(
        maximum,
        occurrence.timelineStartTick + occurrence.durationTicks,
      ),
      0,
    );
  return {
    ...unfolded,
    title: score.title,
    xml,
    measureNumbers: order.map((occurrence) =>
      score.measureNumbers?.[occurrence.measureIndex] ?? String(occurrence.measureIndex + 1)),
    measureStarts: order.map((occurrence) => occurrence.timelineStartTick),
    measureDurations: order.map((occurrence) => occurrence.durationTicks),
    measureTimeSignatures: order.map((occurrence) =>
      score.measureTimeSignatures[occurrence.measureIndex] ?? { beats: 4, beatType: 4 }),
    totalTicks: timelineTotalTicks,
    measurePlaybackOrder: order.map((occurrence, displayMeasureIndex) => ({
      measureIndex: displayMeasureIndex,
      playbackOccurrence: 0,
      timelineStartTick: occurrence.timelineStartTick,
      durationTicks: occurrence.durationTicks,
    })),
    timelineTotalTicks,
  };
}
