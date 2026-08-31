import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import type { Hand } from "../types";
import ControlHint from "./ControlHint";

interface PracticeControlsProps {
  isPlaying: boolean;
  followLeft: boolean;
  followRight: boolean;
  showHands?: boolean;
  showStepControls?: boolean;
  className?: string;
  ariaLabel?: string;
  playAriaLabel?: string;
  playTitle?: string;
  previousDisabled?: boolean;
  playDisabled?: boolean;
  nextDisabled?: boolean;
  onPrevious?: () => void;
  onTogglePlay: () => void;
  onNext?: () => void;
  onToggleHand?: (hand: Hand) => void;
}

export default function PracticeControls({
  isPlaying,
  followLeft,
  followRight,
  showHands = true,
  showStepControls = true,
  className = "",
  ariaLabel = "练习控制",
  playAriaLabel,
  playTitle,
  previousDisabled = false,
  playDisabled = false,
  nextDisabled = false,
  onPrevious,
  onTogglePlay,
  onNext,
  onToggleHand,
}: PracticeControlsProps) {
  return (
    <div className={`practice-controls ${className}`.trim()} aria-label={ariaLabel}>
      {showHands ? (
        <ControlHint
          title="左手跟弹"
          description="开启后，左手声部需要由你弹奏；关闭时由应用播放。"
          status={followLeft ? "开启" : "关闭"}
          statusTone={followLeft ? "active" : "neutral"}
          placement="top"
        >
          <button
            type="button"
            className={`practice-hand-button ${followLeft ? "active" : ""}`}
            onClick={() => onToggleHand?.("left")}
            aria-label="左手"
            aria-pressed={followLeft}
          >
            左手
          </button>
        </ControlHint>
      ) : null}

      {showStepControls ? (
        <ControlHint
          title="上一个音"
          description="将当前练习位置移到上一个音组。"
          placement="top"
        >
          <button
            type="button"
            className="practice-step-button"
            onClick={onPrevious}
            disabled={previousDisabled}
            aria-label="上一个音"
          >
            <ChevronLeft size={21} aria-hidden="true" />
          </button>
        </ControlHint>
      ) : null}

      <ControlHint title={playTitle ?? (isPlaying ? "暂停" : "开始练习")} placement="top">
        <button
          type="button"
          className="practice-play-button"
          onClick={onTogglePlay}
          disabled={playDisabled}
          aria-label={playAriaLabel ?? (isPlaying ? "暂停" : "开始")}
        >
          {isPlaying ? <Pause size={25} fill="currentColor" /> : <Play size={25} fill="currentColor" />}
        </button>
      </ControlHint>

      {showStepControls ? (
        <ControlHint
          title="下一个音"
          description="将当前练习位置移到下一个音组。"
          placement="top"
        >
          <button
            type="button"
            className="practice-step-button"
            onClick={onNext}
            disabled={nextDisabled}
            aria-label="下一个音"
          >
            <ChevronRight size={21} aria-hidden="true" />
          </button>
        </ControlHint>
      ) : null}

      {showHands ? (
        <ControlHint
          title="右手跟弹"
          description="开启后，右手声部需要由你弹奏；关闭时由应用播放。"
          status={followRight ? "开启" : "关闭"}
          statusTone={followRight ? "active" : "neutral"}
          placement="top-end"
        >
          <button
            type="button"
            className={`practice-hand-button ${followRight ? "active" : ""}`}
            onClick={() => onToggleHand?.("right")}
            aria-label="右手"
            aria-pressed={followRight}
          >
            右手
          </button>
        </ControlHint>
      ) : null}
    </div>
  );
}
