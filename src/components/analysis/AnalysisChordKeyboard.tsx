import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";
import { useMemo } from "react";
import type { AnalysisViewItem, ScoreRange } from "../../analysis/types";
import { scoreRangeToTickBounds } from "../../lib/scoreIdentity";
import type { NoteGroup, ScoreData } from "../../types";
import ControlHint from "../ControlHint";
import PianoKeyboard from "../PianoKeyboard";

interface AnalysisChordKeyboardProps {
  item: AnalysisViewItem | null;
  score: ScoreData | null;
  range: ScoreRange | null;
  stepIndex: number;
  expanded: boolean;
  onToggle: () => void;
  onSelectStep: (stepIndex: number) => void;
}

export function chordGroupsInRange(score: ScoreData, range: ScoreRange): NoteGroup[] {
  const { startTick, endTick } = scoreRangeToTickBounds(score, range);
  const attacks = score.noteGroups.filter((group) => (
    group.hand === "left"
    && group.absoluteTick >= startTick
    && group.absoluteTick < endTick
  ));
  if (attacks.length > 0) {
    return attacks;
  }
  return score.noteGroups.filter((group) => (
    group.hand === "left"
    && group.absoluteTick < endTick
    && group.absoluteTick + group.durationTicks > startTick
  ));
}

export default function AnalysisChordKeyboard({
  item,
  score,
  range,
  stepIndex,
  expanded,
  onToggle,
  onSelectStep,
}: AnalysisChordKeyboardProps) {
  const groups = useMemo(
    () => score && range ? chordGroupsInRange(score, range) : [],
    [range, score],
  );

  if (item?.kind !== "chord" || groups.length === 0) {
    return null;
  }

  const selectedIndex = Math.min(Math.max(0, stepIndex), groups.length - 1);
  const group = groups[selectedIndex];
  const targetNotes = group.notes.map((note) => note.midi);
  const noteNames = group.notes.map((note) => note.writtenName ?? note.name).join("、");

  if (!expanded) {
    return (
      <div className="analysis-chord-keyboard-dock collapsed">
        <div className="practice-controls analysis-chord-keyboard-controls" aria-label="左手和弦键盘控制">
          <ControlHint title="展开左手和弦键盘" placement="top">
            <button
              type="button"
              className="practice-play-button analysis-chord-keyboard-toggle"
              onClick={onToggle}
              aria-label="展开左手和弦键盘"
            >
              <ChevronUp size={25} aria-hidden="true" />
            </button>
          </ControlHint>
        </div>
      </div>
    );
  }

  return (
    <div className="analysis-chord-keyboard-dock expanded">
      <div className="practice-controls analysis-chord-keyboard-controls" aria-label="左手和弦键盘控制">
        <ControlHint title="上一个和弦" placement="top">
          <button
            type="button"
            className="practice-step-button"
            onClick={() => onSelectStep(selectedIndex - 1)}
            disabled={selectedIndex === 0}
            aria-label="上一个和弦"
          >
            <ChevronLeft size={21} aria-hidden="true" />
          </button>
        </ControlHint>
        <ControlHint title="收回左手和弦键盘" placement="top">
          <button
            type="button"
            className="practice-play-button analysis-chord-keyboard-toggle"
            onClick={onToggle}
            aria-label="收回左手和弦键盘"
          >
            <ChevronDown size={25} aria-hidden="true" />
          </button>
        </ControlHint>
        <ControlHint title="下一个和弦" placement="top-end">
          <button
            type="button"
            className="practice-step-button"
            onClick={() => onSelectStep(selectedIndex + 1)}
            disabled={selectedIndex === groups.length - 1}
            aria-label="下一个和弦"
          >
            <ChevronRight size={21} aria-hidden="true" />
          </button>
        </ControlHint>
      </div>
      <div className="analysis-chord-keyboard-surface">
        <PianoKeyboard
          targetNotes={targetNotes}
          pressedNotes={[]}
          readOnly
          ariaLabel={`左手和弦键盘，${noteNames}`}
        />
      </div>
    </div>
  );
}
