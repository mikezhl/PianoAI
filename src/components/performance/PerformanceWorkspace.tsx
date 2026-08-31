import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AudioWaveform, Focus } from "lucide-react";
import type { AnalysisSection, ScoreAnalysis, ScoreRange } from "../../analysis/types";
import type { AgentPerformanceContext } from "../../lib/agentPrompt";
import {
  cancelScheduledPlayback,
  PERFORMANCE_PLAYBACK_START_DELAY_MS,
  playPerformanceNotes,
} from "../../lib/audio";
import { getSelectedGroups } from "../../lib/practice";
import { formatPlaybackTime } from "../../lib/playbackTiming";
import {
  scoreRangeToTickBounds,
  tickBoundsToScoreRange,
  timelineTickBoundsToScoreRange,
} from "../../lib/scoreIdentity";
import {
  buildTempoProfile,
  interpolateScoreTickAtPerformanceTime,
  interpretationRangeTickBounds,
  interpolatePerformanceTime,
} from "../../performance/interpretation";
import { buildInterpretationPlaybackNotes } from "../../performance/interpretationPlayback";
import {
  buildReferencePerformanceSummary,
  getReferenceAnalysisCapabilities,
  type ReferencePerformanceSummary,
} from "../../performance/referenceAnalysis";
import {
  loadReferenceCatalogEntries,
  loadReferenceInterpretation,
} from "../../performance/referenceCatalog";
import { buildReferencePerformanceVisualization } from "../../performance/referenceVisualization";
import type { DynamicsScaleMode } from "../../performance/dynamicsScale";
import type {
  PerformancePlaybackNote,
  ReferenceInterpretation,
  ScoreIdentity,
} from "../../performance/types";
import type { ResolvedReferenceCatalogEntry } from "../../performance/referenceCatalog";
import type { Hand, NoteGroup, ScoreData, SelectionState } from "../../types";
import PracticeControls from "../PracticeControls";
import ScoreViewer from "../ScoreViewer";
import ControlHint from "../ControlHint";
import PerformanceMenu, { type PerformanceMenuOption } from "./PerformanceMenu";
import type { PerformanceScoreOverlayConfig } from "./PerformanceScoreOverlay";

type ReferenceLoadState = "idle" | "loading" | "ready" | "error";
type OpenMenu = "reference" | null;
type PlaybackMode = "score" | "standardized" | "original";
type StandardizedPlaybackSource = "rendered" | "sampler";
const EMPTY_PLAYBACK_TIMELINE = { originUs: 0, durationMs: 0 };
const EMPTY_GROUP_IDS: string[] = [];
const EMPTY_PRESSED_NOTES: number[] = [];
const PLAYBACK_UI_INTERVAL_MS = 33;
const DYNAMICS_SCALE_STORAGE_KEY = "pianoai.performance.dynamics-scale-mode";

export interface PerformanceWorkspaceSessionState {
  selectedReferenceId: string | null;
  playbackPositionMs: number;
  playbackMode: PlaybackMode;
  useRenderedStandardizedAudio: boolean;
  dynamicsScaleMode: DynamicsScaleMode;
  scoreScrollProgress: number;
}

function initialDynamicsScaleMode(): DynamicsScaleMode {
  try {
    return window.localStorage.getItem(DYNAMICS_SCALE_STORAGE_KEY) === "global" ? "global" : "local";
  } catch {
    return "local";
  }
}

interface PerformanceWorkspaceProps {
  score: ScoreData | null;
  displayScore?: ScoreData | null;
  scoreIdentity: ScoreIdentity | null;
  analysis: ScoreAnalysis | null;
  scoreZoom: number;
  allowBoxSelect: boolean;
  selectedIds: string[];
  selection: SelectionState;
  scorePlaybackActive: boolean;
  scorePlaybackGroups: NoteGroup[];
  scorePlaybackPositionMs: number;
  scorePlaybackDurationMs: number;
  onToggleScorePlayback: () => void;
  onSeekScorePlayback: (positionMs: number) => void;
  onStartScorePlaybackAt: (positionMs: number) => void;
  onScoreZoomLimitChange: (maxZoom: number) => void;
  onGroupSelect: (groupId: string, extend: boolean) => void;
  onBoxSelect: (groupIds: string[]) => void;
  onExpandSelectionToBothHands: () => void;
  onShrinkSelectionToHand: (hand: Hand) => void;
  onResizeSelectionBoundary: (edge: "start" | "end", tick: number) => void;
  onClearSelection: () => void;
  onDismissSelection: () => void;
  onPromptContextChange?: (context: AgentPerformanceContext | null) => void;
  active?: boolean;
  initialSessionState?: PerformanceWorkspaceSessionState;
  onSessionStateChange?: (state: PerformanceWorkspaceSessionState) => void;
}

function formatRange(range: ScoreRange): string {
  const start = range.start.measureIndex;
  const end = Math.max(start, range.end.measureIndex - 1);
  return start === end ? `m${start}` : `m${start}–${end}`;
}

function fallbackSection(range: ScoreRange, label: string): AnalysisSection {
  return {
    id: "performance-range",
    label,
    range,
    summary: "",
    confidence: "high",
    layer: "structure",
    kind: "theme",
    displayNumber: 1,
    tonality: "",
    understanding: "",
  };
}

function describeDurationTendency(durationRatio: number | undefined): string | null {
  if (durationRatio == null) return null;
  if (durationRatio >= 1.12) return "整体偏连奏";
  if (durationRatio <= 0.88) return "整体偏短奏";
  return "整体时值自然";
}

function describeTempoVariation(tempo: PerformanceScoreOverlayConfig["tempo"]): string | null {
  const values = tempo.flatMap((sample) =>
    sample.tempoMode === "free-time" || sample.normalizedTempoRatio == null
      ? []
      : [sample.normalizedTempoRatio],
  );
  if (values.length < 2) return null;
  const spread = Math.round((Math.max(...values) - Math.min(...values)) * 100);
  return spread < 4 ? "速度变化克制" : `速度跨度 ${spread}%`;
}

function buildPerformanceSummaryText(
  summary: ReferencePerformanceSummary,
  tempo: PerformanceScoreOverlayConfig["tempo"],
): string | null {
  const items = [
    summary.upperStaffBalance != null
      ? summary.upperStaffBalance > 0.06
        ? "右手更突出"
        : summary.upperStaffBalance < -0.06 ? "左手更突出" : "双手较均衡"
      : null,
    describeDurationTendency(summary.durationRatioMedian),
    summary.pedalDownRatio != null ? `踏板覆盖 ${Math.round(summary.pedalDownRatio * 100)}%` : null,
    describeTempoVariation(tempo),
  ].filter((item): item is string => item != null);
  return items.join(" · ") || null;
}

function buildPlaybackTimeline(notes: PerformancePlaybackNote[]) {
  if (notes.length === 0) return EMPTY_PLAYBACK_TIMELINE;
  const originUs = Math.min(...notes.map((note) => note.onsetUs));
  const endUs = Math.max(...notes.map((note) => note.offsetUs));
  return { originUs, durationMs: Math.max(0, (endUs - originUs) / 1000) };
}

function layoutOffsetWithinAncestor(element: HTMLElement, ancestor: HTMLElement): { x: number; y: number } {
  let x = 0;
  let y = 0;
  let current: HTMLElement | null = element;

  while (current && current !== ancestor) {
    x += current.offsetLeft;
    y += current.offsetTop;
    current = current.offsetParent as HTMLElement | null;
  }

  return { x, y };
}

interface PlaybackCursorFrame {
  tick: number;
  groupIds: string[];
}

function buildPlaybackCursorFrames(notes: PerformancePlaybackNote[]): PlaybackCursorFrame[] {
  const idsByTick = new Map<number, Set<string>>();
  for (const note of notes) {
    const ids = idsByTick.get(note.scoreTick) ?? new Set<string>();
    ids.add(note.scoreGroupId);
    idsByTick.set(note.scoreTick, ids);
  }
  return [...idsByTick]
    .map(([tick, groupIds]) => ({ tick, groupIds: [...groupIds] }))
    .sort((left, right) => left.tick - right.tick);
}

function cursorFrameAtTick(frames: PlaybackCursorFrame[], tick: number): PlaybackCursorFrame | null {
  let low = 0;
  let high = frames.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (frames[middle].tick <= tick) low = middle + 1;
    else high = middle;
  }
  return frames[Math.max(0, low - 1)] ?? null;
}

interface OriginalPlaybackWindow {
  startSeconds: number;
  endSeconds: number;
}

function buildOriginalPlaybackWindow(
  score: ScoreData,
  range: ScoreRange,
  reference: ReferenceInterpretation,
): OriginalPlaybackWindow | null {
  const { startTick, endTick } = interpretationRangeTickBounds(score, range, reference);
  const mappedStart = interpolatePerformanceTime(score, reference.timeMap, startTick)?.timeUs
    ?? reference.timeMap[0]?.timeUs;
  const mappedEnd = interpolatePerformanceTime(score, reference.timeMap, endTick)?.timeUs
    ?? reference.timeMap.at(-1)?.timeUs;
  if (mappedStart == null || mappedEnd == null) return null;
  const startUs = Math.max(0, Math.min(reference.audio.durationUs, mappedStart));
  const endUs = Math.max(startUs, Math.min(reference.audio.durationUs, mappedEnd));
  if (!reference.audio.url || endUs <= startUs) return null;
  return {
    startSeconds: startUs / 1_000_000,
    endSeconds: endUs / 1_000_000,
  };
}

async function waitForAudioMetadata(audio: HTMLAudioElement): Promise<void> {
  if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) return;
  await new Promise<void>((resolve, reject) => {
    const handleLoaded = () => {
      cleanup();
      resolve();
    };
    const handleError = () => {
      cleanup();
      reject(audio.error ?? new Error("原始录音加载失败"));
    };
    const cleanup = () => {
      audio.removeEventListener("loadedmetadata", handleLoaded);
      audio.removeEventListener("error", handleError);
    };
    audio.addEventListener("loadedmetadata", handleLoaded, { once: true });
    audio.addEventListener("error", handleError, { once: true });
    audio.load();
  });
}

export default function PerformanceWorkspace({
  score,
  displayScore = score,
  scoreIdentity,
  analysis,
  scoreZoom,
  allowBoxSelect,
  selectedIds,
  selection,
  scorePlaybackActive,
  scorePlaybackGroups,
  scorePlaybackPositionMs,
  scorePlaybackDurationMs,
  onToggleScorePlayback,
  onSeekScorePlayback,
  onStartScorePlaybackAt,
  onScoreZoomLimitChange,
  onGroupSelect,
  onBoxSelect,
  onExpandSelectionToBothHands,
  onShrinkSelectionToHand,
  onResizeSelectionBoundary,
  onClearSelection,
  onDismissSelection,
  onPromptContextChange,
  active = true,
  initialSessionState,
  onSessionStateChange,
}: PerformanceWorkspaceProps) {
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const playbackFrameRef = useRef<number | null>(null);
  const originalPlaybackFrameRef = useRef<number | null>(null);
  const playbackSessionRef = useRef(0);
  const originalPlaybackSessionRef = useRef(0);
  const standardizedPlaybackActiveRef = useRef(false);
  const standardizedPlaybackSourceRef = useRef<StandardizedPlaybackSource | null>(null);
  const originalPlaybackActiveRef = useRef(false);
  const playbackStartedAtRef = useRef<number | null>(null);
  const playbackStartPositionRef = useRef(0);
  const playbackPositionRef = useRef(initialSessionState?.playbackPositionMs ?? 0);
  const playbackDurationRef = useRef(0);
  const playbackLastUiUpdateRef = useRef(0);
  const scoreSeekPositionRef = useRef(0);
  const referenceRestoreTickRef = useRef<number | null>(null);
  const seekingRef = useRef(false);
  const originalAudioRef = useRef<HTMLAudioElement | null>(null);
  const standardizedAudioRef = useRef<HTMLAudioElement | null>(null);
  const scoreScrollProgressRef = useRef(initialSessionState?.scoreScrollProgress ?? 0);
  const previousScoreRef = useRef(score);
  const previousPlaybackRangeKeyRef = useRef<string | null>(null);
  const skipInitialSelectionPositionRef = useRef((initialSessionState?.playbackPositionMs ?? 0) > 0);
  const [topbarTarget, setTopbarTarget] = useState<HTMLElement | null>(null);
  const [referenceEntries, setReferenceEntries] = useState<ResolvedReferenceCatalogEntry[]>([]);
  const [selectedReference, setSelectedReference] = useState<ReferenceInterpretation | null>(null);
  const [catalogLoadState, setCatalogLoadState] = useState<ReferenceLoadState>("idle");
  const [interpretationLoadState, setInterpretationLoadState] = useState<ReferenceLoadState>("idle");
  const [referenceError, setReferenceError] = useState<string | null>(null);
  const [selectedReferenceId, setSelectedReferenceId] = useState<string | null>(
    initialSessionState?.selectedReferenceId ?? null,
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [isOriginalPlaying, setIsOriginalPlaying] = useState(false);
  const [playbackPositionMs, setPlaybackPositionMs] = useState(initialSessionState?.playbackPositionMs ?? 0);
  const [playbackMode, setPlaybackMode] = useState<PlaybackMode>(
    initialSessionState?.playbackMode ?? "standardized",
  );
  const [useRenderedStandardizedAudio, setUseRenderedStandardizedAudio] = useState(
    initialSessionState?.useRenderedStandardizedAudio ?? true,
  );
  const [dynamicsScaleMode, setDynamicsScaleMode] = useState<DynamicsScaleMode>(
    initialSessionState?.dynamicsScaleMode ?? initialDynamicsScaleMode,
  );
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const sessionStateRef = useRef<PerformanceWorkspaceSessionState>({
    selectedReferenceId,
    playbackPositionMs,
    playbackMode,
    useRenderedStandardizedAudio,
    dynamicsScaleMode,
    scoreScrollProgress: scoreScrollProgressRef.current,
  });
  sessionStateRef.current = {
    selectedReferenceId,
    playbackPositionMs,
    playbackMode,
    useRenderedStandardizedAudio,
    dynamicsScaleMode,
    scoreScrollProgress: scoreScrollProgressRef.current,
  };
  const handleScoreScrollProgressChange = useCallback((scoreScrollProgress: number) => {
    scoreScrollProgressRef.current = scoreScrollProgress;
    sessionStateRef.current = { ...sessionStateRef.current, scoreScrollProgress };
    onSessionStateChange?.(sessionStateRef.current);
  }, [onSessionStateChange]);

  useEffect(() => {
    setTopbarTarget(active ? document.getElementById("performance-topbar-controls") : null);
  }, [active]);

  useEffect(() => {
    try {
      window.localStorage.setItem(DYNAMICS_SCALE_STORAGE_KEY, dynamicsScaleMode);
    } catch {
      // The preference remains active for this session when storage is unavailable.
    }
  }, [dynamicsScaleMode]);

  useEffect(() => {
    onPromptContextChange?.(active && selectedReference ? {
      scoreId: selectedReference.score.scoreId,
      performerName: selectedReference.performerName,
      interpretationId: selectedReference.interpretationId,
    } : null);
    return () => onPromptContextChange?.(null);
  }, [active, onPromptContextChange, selectedReference]);

  useEffect(() => {
    onSessionStateChange?.(sessionStateRef.current);
  }, [
    dynamicsScaleMode,
    onSessionStateChange,
    playbackMode,
    playbackPositionMs,
    selectedReferenceId,
    useRenderedStandardizedAudio,
  ]);

  const selectedGroups = useMemo(
    () => displayScore ? getSelectedGroups(displayScore, selection) : [],
    [displayScore, selection],
  );
  const selectedStartGroup = selectedGroups.length === 1 ? selectedGroups[0] : null;
  const playbackTarget = useMemo(() => {
    if (!score || !displayScore) return null;
    const selectedRange = selection.range;
    if (selectedRange && selectedGroups.length > 1) {
      const endTick = selectedGroups.length > 0
        ? Math.max(...selectedGroups.map((group) => group.absoluteTick + Math.max(1, group.durationTicks)))
        : Math.min(score.totalTicks, selectedRange.endTick + 1);
      const range = timelineTickBoundsToScoreRange(score, selectedRange.startTick, endTick);
      return { range, label: formatRange(range) };
    }
    return { range: tickBoundsToScoreRange(score, 0, score.totalTicks), label: "全曲" };
  }, [displayScore, score, selectedGroups, selection.range]);
  const playbackRangeKey = playbackTarget ? JSON.stringify(playbackTarget.range) : "";
  const displaySections = useMemo<AnalysisSection[]>(() => {
    if (analysis?.sections.length) return analysis.sections;
    return playbackTarget ? [fallbackSection(playbackTarget.range, playbackTarget.label)] : [];
  }, [analysis, playbackTarget]);

  useEffect(() => {
    if (!openMenu) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!toolbarRef.current?.contains(event.target as Node)) setOpenMenu(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenu]);

  useEffect(() => {
    const controller = new AbortController();
    setReferenceEntries([]);
    setSelectedReference(null);
    setReferenceError(null);
    if (!scoreIdentity) {
      setCatalogLoadState("idle");
      setInterpretationLoadState("idle");
      return () => controller.abort();
    }
    setCatalogLoadState("loading");
    setInterpretationLoadState("idle");
    void loadReferenceCatalogEntries(scoreIdentity, controller.signal)
      .then((items) => {
        setReferenceEntries(items);
        setSelectedReferenceId((current) =>
          current && items.some((item) => item.interpretationId === current)
            ? current
            : items[0]?.interpretationId ?? null);
        setCatalogLoadState("ready");
        if (items.length === 0) setInterpretationLoadState("ready");
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setReferenceError(error instanceof Error ? error.message : "专业演绎加载失败");
        setCatalogLoadState("error");
        setInterpretationLoadState("error");
      });
    return () => controller.abort();
  }, [scoreIdentity]);

  const selectedReferenceEntry = useMemo(
    () => referenceEntries.find((reference) => reference.interpretationId === selectedReferenceId)
      ?? referenceEntries[0]
      ?? null,
    [referenceEntries, selectedReferenceId],
  );
  useEffect(() => {
    const controller = new AbortController();
    setSelectedReference(null);
    if (!selectedReferenceEntry) {
      return () => controller.abort();
    }
    setReferenceError(null);
    setInterpretationLoadState("loading");
    void loadReferenceInterpretation(selectedReferenceEntry, controller.signal)
      .then((reference) => {
        setSelectedReference(reference);
        setInterpretationLoadState("ready");
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setReferenceError(error instanceof Error ? error.message : "专业演绎加载失败");
        setInterpretationLoadState("error");
      });
    return () => controller.abort();
  }, [selectedReferenceEntry]);
  const originalPlaybackWindow = useMemo(
    () => score && playbackTarget && selectedReference
      ? buildOriginalPlaybackWindow(score, playbackTarget.range, selectedReference)
      : null,
    [playbackTarget, score, selectedReference],
  );
  const capabilities = useMemo(
    () => selectedReference ? getReferenceAnalysisCapabilities(selectedReference) : null,
    [selectedReference],
  );

  const referenceOptions = useMemo<PerformanceMenuOption[]>(() => {
    if (referenceEntries.length === 0) {
      return [{
        value: "",
        label: catalogLoadState === "loading" ? "加载中…" : "暂无参考",
        disabled: true,
      }];
    }
    return referenceEntries.map((reference) => ({
      value: reference.interpretationId,
      label: reference.performerName,
      sourceUrl: reference.source.url,
      sourceTitle: reference.source.title,
    }));
  }, [catalogLoadState, referenceEntries]);
  const referenceTempo = useMemo(
    () => score && selectedReference
      ? buildTempoProfile(score, selectedReference.timeMap, analysis)
      : [],
    [analysis, score, selectedReference],
  );
  const performanceSummary = useMemo(() => {
    if (!score || !playbackTarget || !selectedReference) return null;
    const summary = buildReferencePerformanceSummary(score, playbackTarget.range, selectedReference);
    const label = `${playbackTarget.label}演绎`;
    const detail = buildPerformanceSummaryText(summary, referenceTempo);
    if (!detail) return null;
    return { label, detail, title: `${label}摘要：${detail}` };
  }, [playbackTarget, referenceTempo, score, selectedReference]);
  const detailedVisualization = useMemo(
    () => score && displayScore && selectedReference
      ? buildReferencePerformanceVisualization(score, selectedReference, displayScore)
      : null,
    [displayScore, score, selectedReference],
  );
  const standardizedNotes = useMemo(
    () => score && playbackTarget && selectedReference
      ? buildInterpretationPlaybackNotes(score, playbackTarget.range, selectedReference)
      : [],
    [playbackTarget, score, selectedReference],
  );
  const playbackTimeline = useMemo(() => buildPlaybackTimeline(standardizedNotes), [standardizedNotes]);
  const playbackTickBounds = useMemo(
    () => score && playbackTarget
      ? selectedReference
        ? interpretationRangeTickBounds(score, playbackTarget.range, selectedReference)
        : scoreRangeToTickBounds(score, playbackTarget.range)
      : null,
    [playbackTarget, score, selectedReference],
  );
  const standardizedPlaybackEndUs = useMemo(() => {
    const timelineEndUs = playbackTimeline.originUs + playbackTimeline.durationMs * 1000;
    const renderedDurationUs = selectedReference?.renderedAudio?.durationUs;
    const isFullScore = score
      && playbackTickBounds
      && playbackTickBounds.startTick <= 0
      && playbackTickBounds.endTick >= score.totalTicks;
    return isFullScore && renderedDurationUs != null
      ? Math.max(timelineEndUs, renderedDurationUs)
      : timelineEndUs;
  }, [playbackTickBounds, playbackTimeline.durationMs, playbackTimeline.originUs, score, selectedReference]);
  const playbackCursorFrames = useMemo(
    () => buildPlaybackCursorFrames(standardizedNotes),
    [standardizedNotes],
  );
  const selectionPlaybackPositionMs = useMemo(() => {
    if (!selection.range) return 0;
    if (!selectedStartGroup || standardizedNotes.length === 0) return null;
    const groupNotes = standardizedNotes.filter((note) =>
      note.scoreTick === selectedStartGroup.absoluteTick);
    if (groupNotes.length === 0) return null;
    const firstGroupTick = Math.min(...groupNotes.map((note) => note.scoreTick));
    const firstGroupOnsetUs = Math.min(
      ...groupNotes
        .filter((note) => note.scoreTick === firstGroupTick)
        .map((note) => note.onsetUs),
    );
    return Math.max(0, (firstGroupOnsetUs - playbackTimeline.originUs) / 1000);
  }, [playbackTimeline.originUs, selectedStartGroup, selection.range, standardizedNotes]);
  playbackDurationRef.current = playbackTimeline.durationMs;
  scoreSeekPositionRef.current = scorePlaybackPositionMs;
  const transportPositionMs = playbackMode === "score" ? scorePlaybackPositionMs : playbackPositionMs;
  const transportDurationMs = playbackMode === "score" ? scorePlaybackDurationMs : playbackTimeline.durationMs;
  const playbackProgress = transportDurationMs > 0
    ? Math.min(1, transportPositionMs / transportDurationMs)
    : 0;
  const transportLabel = playbackMode === "score"
    ? "机械原谱"
    : playbackMode === "original" ? "原始录音" : "标准化演绎";
  const performancePositionAtTick = useCallback((tick: number) => {
    if (!score || !selectedReference || !playbackTickBounds || playbackTimeline.durationMs <= 0) return 0;
    if (tick <= playbackTickBounds.startTick) return 0;
    if (tick >= playbackTickBounds.endTick) return playbackTimeline.durationMs;
    const mapped = interpolatePerformanceTime(score, selectedReference.timeMap, tick);
    return Math.max(0, Math.min(
      playbackTimeline.durationMs,
      ((mapped?.timeUs ?? playbackTimeline.originUs) - playbackTimeline.originUs) / 1000,
    ));
  }, [playbackTickBounds, playbackTimeline.durationMs, playbackTimeline.originUs, score, selectedReference]);
  const performanceTickAtPosition = useCallback((positionMs: number) => {
    if (!score || !selectedReference || !playbackTickBounds || playbackTimeline.durationMs <= 0) return null;
    if (positionMs <= 0) return playbackTickBounds.startTick;
    if (positionMs >= playbackTimeline.durationMs) return playbackTickBounds.endTick;
    const timelineTick = interpolateScoreTickAtPerformanceTime(
      score,
      selectedReference.timeMap,
      playbackTimeline.originUs + positionMs * 1000,
    );
    if (timelineTick == null) return null;
    return Math.max(playbackTickBounds.startTick, Math.min(playbackTickBounds.endTick, timelineTick));
  }, [playbackTickBounds, playbackTimeline.durationMs, playbackTimeline.originUs, score, selectedReference]);
  const scorePositionAtTick = useCallback((tick: number) => {
    if (!playbackTickBounds || scorePlaybackDurationMs <= 0) return 0;
    const tickDuration = playbackTickBounds.endTick - playbackTickBounds.startTick;
    if (tickDuration <= 0) return 0;
    const ratio = (tick - playbackTickBounds.startTick) / tickDuration;
    return Math.max(0, Math.min(scorePlaybackDurationMs, ratio * scorePlaybackDurationMs));
  }, [playbackTickBounds, scorePlaybackDurationMs]);
  const scoreTickAtPosition = useCallback((positionMs: number) => {
    if (!playbackTickBounds || scorePlaybackDurationMs <= 0) return null;
    const ratio = Math.max(0, Math.min(1, positionMs / scorePlaybackDurationMs));
    return playbackTickBounds.startTick
      + ratio * (playbackTickBounds.endTick - playbackTickBounds.startTick);
  }, [playbackTickBounds, scorePlaybackDurationMs]);
  const renderedStandardizedPlaybackAvailable = Boolean(
    selectedReference?.renderedAudio?.url
    && playbackTimeline.durationMs > 0,
  );
  const samplerStandardizedPlaybackAvailable = standardizedNotes.length > 0
    && playbackTimeline.durationMs > 0;
  const standardizedPlaybackAvailable = useRenderedStandardizedAudio
    ? renderedStandardizedPlaybackAvailable
    : samplerStandardizedPlaybackAvailable;
  const playbackScoreTick = useMemo(() => {
    if (!score || !selectedReference) return null;
    const currentUs = playbackTimeline.originUs + playbackPositionMs * 1000;
    return interpolateScoreTickAtPerformanceTime(score, selectedReference.timeMap, currentUs);
  }, [playbackPositionMs, playbackTimeline.originUs, score, selectedReference]);
  const playbackCursorFrame = useMemo(
    () => playbackScoreTick == null ? null : cursorFrameAtTick(playbackCursorFrames, playbackScoreTick),
    [playbackCursorFrames, playbackScoreTick],
  );
  const playbackActiveGroups = useMemo(() => {
    if (!displayScore || !playbackCursorFrame) return [];
    return displayScore.noteGroups.filter((group) => group.absoluteTick === playbackCursorFrame.tick);
  }, [displayScore, playbackCursorFrame]);
  const cancelOriginalPlaybackFrame = useCallback(() => {
    if (originalPlaybackFrameRef.current != null) cancelAnimationFrame(originalPlaybackFrameRef.current);
    originalPlaybackFrameRef.current = null;
  }, []);

  const stopOriginalPlayback = useCallback(() => {
    originalPlaybackActiveRef.current = false;
    originalPlaybackSessionRef.current += 1;
    cancelOriginalPlaybackFrame();
    originalAudioRef.current?.pause();
    setIsOriginalPlaying(false);
  }, [cancelOriginalPlaybackFrame]);

  const updatePlaybackPosition = useCallback((positionMs: number) => {
    const nextPosition = Math.max(0, Math.min(playbackDurationRef.current, positionMs));
    playbackPositionRef.current = nextPosition;
    setPlaybackPositionMs(nextPosition);
  }, []);

  const pauseOriginalPlayback = useCallback(() => {
    const audio = originalAudioRef.current;
    if (audio && originalPlaybackWindow) {
      updatePlaybackPosition(
        Math.max(0, (audio.currentTime * 1_000_000 - playbackTimeline.originUs) / 1000),
      );
    }
    stopOriginalPlayback();
  }, [originalPlaybackWindow, playbackTimeline.originUs, stopOriginalPlayback, updatePlaybackPosition]);

  const cancelPlaybackFrame = useCallback(() => {
    if (playbackFrameRef.current != null) cancelAnimationFrame(playbackFrameRef.current);
    playbackFrameRef.current = null;
  }, []);

  const pausePlayback = useCallback(() => {
    const wasPlaying = standardizedPlaybackActiveRef.current;
    const source = standardizedPlaybackSourceRef.current;
    standardizedPlaybackActiveRef.current = false;
    playbackSessionRef.current += 1;
    cancelPlaybackFrame();
    const audio = standardizedAudioRef.current;
    if (source === "rendered" && audio && wasPlaying) {
      updatePlaybackPosition(
        Math.max(0, (audio.currentTime * 1_000_000 - playbackTimeline.originUs) / 1000),
      );
    } else if (source === "sampler" && playbackStartedAtRef.current != null) {
      updatePlaybackPosition(
        playbackStartPositionRef.current
        + Math.max(0, performance.now() - playbackStartedAtRef.current),
      );
    }
    if (source === "sampler" && wasPlaying) cancelScheduledPlayback();
    audio?.pause();
    standardizedPlaybackSourceRef.current = null;
    playbackStartedAtRef.current = null;
    setIsPlaying(false);
  }, [cancelPlaybackFrame, playbackTimeline.originUs, updatePlaybackPosition]);

  const resetPlaybackAt = useCallback((positionMs: number) => {
    const wasPlaying = standardizedPlaybackActiveRef.current;
    const source = standardizedPlaybackSourceRef.current;
    standardizedPlaybackActiveRef.current = false;
    playbackSessionRef.current += 1;
    cancelPlaybackFrame();
    if (source === "sampler" && wasPlaying) cancelScheduledPlayback();
    standardizedAudioRef.current?.pause();
    standardizedPlaybackSourceRef.current = null;
    playbackStartedAtRef.current = null;
    setIsPlaying(false);
    stopOriginalPlayback();
    updatePlaybackPosition(positionMs);
  }, [cancelPlaybackFrame, stopOriginalPlayback, updatePlaybackPosition]);

  useEffect(() => () => {
    playbackSessionRef.current += 1;
    originalPlaybackSessionRef.current += 1;
    cancelScheduledPlayback();
    cancelPlaybackFrame();
    cancelOriginalPlaybackFrame();
    originalAudioRef.current?.pause();
    standardizedAudioRef.current?.pause();
  }, [cancelOriginalPlaybackFrame, cancelPlaybackFrame]);

  useEffect(() => {
    if (active) return;
    setOpenMenu(null);
    seekingRef.current = false;
    pausePlayback();
    pauseOriginalPlayback();
  }, [active, pauseOriginalPlayback, pausePlayback]);

  useEffect(() => {
    if (previousScoreRef.current === score) return;
    previousScoreRef.current = score;
    resetPlaybackAt(0);
  }, [resetPlaybackAt, score]);
  useEffect(() => {
    if (previousPlaybackRangeKeyRef.current == null) {
      previousPlaybackRangeKeyRef.current = playbackRangeKey;
      return;
    }
    if (previousPlaybackRangeKeyRef.current === playbackRangeKey) return;
    previousPlaybackRangeKeyRef.current = playbackRangeKey;
    resetPlaybackAt(0);
  }, [playbackRangeKey, resetPlaybackAt]);
  useEffect(() => {
    if (selectionPlaybackPositionMs == null) return;
    if (skipInitialSelectionPositionRef.current) {
      skipInitialSelectionPositionRef.current = false;
      return;
    }
    resetPlaybackAt(selectionPlaybackPositionMs);
  }, [resetPlaybackAt, selectionPlaybackPositionMs]);

  const startPlaybackAt = useCallback(async (
    requestedPositionMs: number,
    stopScore = true,
    renderedAudioOverride?: boolean,
  ) => {
    const useRenderedAudio = renderedAudioOverride ?? useRenderedStandardizedAudio;
    const audio = standardizedAudioRef.current;
    if (playbackTimeline.durationMs <= 0) return;
    if (useRenderedAudio && (!audio || !renderedStandardizedPlaybackAvailable)) return;
    if (!useRenderedAudio && !samplerStandardizedPlaybackAvailable) return;
    setPlaybackMode("standardized");
    if (stopScore && scorePlaybackActive) onToggleScorePlayback();
    stopOriginalPlayback();
    const startPositionMs = requestedPositionMs >= playbackTimeline.durationMs - 1
      ? 0
      : Math.max(0, Math.min(playbackTimeline.durationMs, requestedPositionMs));
    playbackSessionRef.current += 1;
    const session = playbackSessionRef.current;
    standardizedPlaybackActiveRef.current = true;
    standardizedPlaybackSourceRef.current = useRenderedAudio ? "rendered" : "sampler";
    setIsPlaying(true);
    cancelPlaybackFrame();
    playbackLastUiUpdateRef.current = 0;
    updatePlaybackPosition(startPositionMs);

    if (!useRenderedAudio) {
      playbackStartedAtRef.current = null;
      playbackStartPositionRef.current = startPositionMs;
      const remainingDurationMs = await playPerformanceNotes(standardizedNotes, {
        startOffsetMs: startPositionMs,
      });
      if (playbackSessionRef.current !== session) return;
      if (remainingDurationMs <= 0) {
        standardizedPlaybackActiveRef.current = false;
        standardizedPlaybackSourceRef.current = null;
        setIsPlaying(false);
        return;
      }

      playbackStartedAtRef.current = performance.now() + PERFORMANCE_PLAYBACK_START_DELAY_MS;
      const advanceSampler = (now: number) => {
        if (playbackSessionRef.current !== session || playbackStartedAtRef.current == null) return;
        const nextPosition = playbackStartPositionRef.current
          + Math.max(0, now - playbackStartedAtRef.current);
        playbackPositionRef.current = Math.min(playbackTimeline.durationMs, nextPosition);
        if (
          now - playbackLastUiUpdateRef.current >= PLAYBACK_UI_INTERVAL_MS
          || nextPosition >= playbackTimeline.durationMs
        ) {
          playbackLastUiUpdateRef.current = now;
          setPlaybackPositionMs(playbackPositionRef.current);
        }
        if (nextPosition >= playbackTimeline.durationMs) {
          standardizedPlaybackActiveRef.current = false;
          standardizedPlaybackSourceRef.current = null;
          playbackFrameRef.current = null;
          playbackStartedAtRef.current = null;
          setIsPlaying(false);
          return;
        }
        playbackFrameRef.current = requestAnimationFrame(advanceSampler);
      };
      playbackFrameRef.current = requestAnimationFrame(advanceSampler);
      return;
    }

    playbackStartedAtRef.current = null;
    try {
      if (!audio) return;
      if (audio.readyState < HTMLMediaElement.HAVE_METADATA) {
        await waitForAudioMetadata(audio);
      }
      if (playbackSessionRef.current !== session) return;
      const startSeconds = (playbackTimeline.originUs + startPositionMs * 1000) / 1_000_000;
      const endSeconds = standardizedPlaybackEndUs / 1_000_000;
      audio.currentTime = Math.max(0, Math.min(endSeconds, startSeconds));
      await audio.play();
      if (playbackSessionRef.current !== session) return;
      setIsPlaying(true);
      const advance = (now: number) => {
        if (playbackSessionRef.current !== session || audio.paused) {
          playbackFrameRef.current = null;
          return;
        }
        const nextPosition = Math.max(
          0,
          (audio.currentTime * 1_000_000 - playbackTimeline.originUs) / 1000,
        );
        if (audio.currentTime >= endSeconds) {
          audio.pause();
          updatePlaybackPosition(playbackTimeline.durationMs);
          standardizedPlaybackActiveRef.current = false;
          standardizedPlaybackSourceRef.current = null;
          playbackFrameRef.current = null;
          setIsPlaying(false);
          return;
        }
        if (now - playbackLastUiUpdateRef.current >= PLAYBACK_UI_INTERVAL_MS) {
          playbackLastUiUpdateRef.current = now;
          updatePlaybackPosition(nextPosition);
        }
        playbackFrameRef.current = requestAnimationFrame(advance);
      };
      playbackFrameRef.current = requestAnimationFrame(advance);
    } catch (error) {
      if (playbackSessionRef.current === session) {
        standardizedPlaybackActiveRef.current = false;
        standardizedPlaybackSourceRef.current = null;
        setIsPlaying(false);
        console.error("Failed to play rendered standardized performance", error);
      }
    }
  }, [
    cancelPlaybackFrame,
    onToggleScorePlayback,
    playbackTimeline.durationMs,
    playbackTimeline.originUs,
    renderedStandardizedPlaybackAvailable,
    samplerStandardizedPlaybackAvailable,
    scorePlaybackActive,
    standardizedNotes,
    standardizedPlaybackEndUs,
    stopOriginalPlayback,
    updatePlaybackPosition,
    useRenderedStandardizedAudio,
  ]);

  const startOriginalPlaybackAt = useCallback(async (requestedPositionMs: number, stopScore = true) => {
    const audio = originalAudioRef.current;
    if (!audio || !originalPlaybackWindow) return;
    setPlaybackMode("original");
    if (stopScore && scorePlaybackActive) onToggleScorePlayback();
    pausePlayback();
    originalPlaybackSessionRef.current += 1;
    const session = originalPlaybackSessionRef.current;
    originalPlaybackActiveRef.current = true;
    setIsOriginalPlaying(true);
    cancelOriginalPlaybackFrame();
    const startPositionMs = requestedPositionMs >= playbackTimeline.durationMs - 1
      ? 0
      : Math.max(0, Math.min(playbackTimeline.durationMs, requestedPositionMs));
    updatePlaybackPosition(startPositionMs);
    playbackLastUiUpdateRef.current = 0;
    try {
      if (audio.readyState < HTMLMediaElement.HAVE_METADATA) {
        await waitForAudioMetadata(audio);
      }
      if (originalPlaybackSessionRef.current !== session) return;
      const requestedSeconds = (playbackTimeline.originUs + startPositionMs * 1000) / 1_000_000;
      audio.currentTime = Math.max(
        originalPlaybackWindow.startSeconds,
        Math.min(originalPlaybackWindow.endSeconds, requestedSeconds),
      );
      const playPromise = audio.play();
      await playPromise;
      if (originalPlaybackSessionRef.current !== session) return;
      setIsOriginalPlaying(true);
      const advanceOriginal = (now: number) => {
        if (originalPlaybackSessionRef.current !== session || audio.paused) {
          originalPlaybackFrameRef.current = null;
          return;
        }
        if (seekingRef.current) {
          originalPlaybackFrameRef.current = requestAnimationFrame(advanceOriginal);
          return;
        }
        if (audio.currentTime >= originalPlaybackWindow.endSeconds) {
          stopOriginalPlayback();
          updatePlaybackPosition(playbackTimeline.durationMs);
          return;
        }
        if (now - playbackLastUiUpdateRef.current >= PLAYBACK_UI_INTERVAL_MS) {
          playbackLastUiUpdateRef.current = now;
          updatePlaybackPosition(
            Math.max(0, (audio.currentTime * 1_000_000 - playbackTimeline.originUs) / 1000),
          );
        }
        originalPlaybackFrameRef.current = requestAnimationFrame(advanceOriginal);
      };
      originalPlaybackFrameRef.current = requestAnimationFrame(advanceOriginal);
    } catch (error) {
      if (originalPlaybackSessionRef.current !== session) return;
      originalPlaybackActiveRef.current = false;
      setIsOriginalPlaying(false);
      console.error("Failed to play original reference audio", error);
    }
  }, [cancelOriginalPlaybackFrame, onToggleScorePlayback, originalPlaybackWindow, pausePlayback, playbackTimeline.durationMs, playbackTimeline.originUs, scorePlaybackActive, stopOriginalPlayback, updatePlaybackPosition]);

  const selectedModeIsPlaying = playbackMode === "score"
    ? scorePlaybackActive
    : playbackMode === "original" ? isOriginalPlaying : isPlaying;
  const selectedPlaybackAvailable = playbackMode === "score"
    ? Boolean(score)
    : playbackMode === "original" ? Boolean(originalPlaybackWindow) : standardizedPlaybackAvailable;

  const currentScoreTick = useCallback(() => {
    if (playbackMode === "score") return scoreTickAtPosition(scorePlaybackPositionMs);
    const audio = playbackMode === "original" && isOriginalPlaying
      ? originalAudioRef.current
      : playbackMode === "standardized"
        && isPlaying
        && standardizedPlaybackSourceRef.current === "rendered"
        ? standardizedAudioRef.current
        : null;
    const positionMs = audio
      ? Math.max(0, (audio.currentTime * 1_000_000 - playbackTimeline.originUs) / 1000)
      : playbackPositionRef.current;
    return performanceTickAtPosition(positionMs);
  }, [
    originalPlaybackWindow,
    isOriginalPlaying,
    isPlaying,
    performanceTickAtPosition,
    playbackMode,
    playbackTimeline.originUs,
    scorePlaybackPositionMs,
    scoreTickAtPosition,
  ]);

  const selectPlaybackMode = useCallback((nextMode: PlaybackMode) => {
    if (nextMode === playbackMode) return;
    const wasPlaying = playbackMode === "score"
      ? scorePlaybackActive
      : playbackMode === "original"
        ? originalPlaybackActiveRef.current
        : standardizedPlaybackActiveRef.current;

    if (playbackMode === "score") onToggleScorePlayback();
    if (playbackMode === "standardized") pausePlayback();
    if (playbackMode === "original") pauseOriginalPlayback();
    const scoreTick = currentScoreTick();

    const performancePosition = scoreTick == null
      ? playbackPositionRef.current
      : performancePositionAtTick(scoreTick);
    const scorePosition = scoreTick == null
      ? scorePlaybackPositionMs
      : scorePositionAtTick(scoreTick);
    setPlaybackMode(nextMode);

    if (nextMode === "score") {
      if (wasPlaying) onStartScorePlaybackAt(scorePosition);
      else onSeekScorePlayback(scorePosition);
      return;
    }

    updatePlaybackPosition(performancePosition);
    if (!wasPlaying) return;
    if (nextMode === "standardized") void startPlaybackAt(performancePosition, false);
    else void startOriginalPlaybackAt(performancePosition, false);
  }, [
    currentScoreTick,
    isOriginalPlaying,
    isPlaying,
    onSeekScorePlayback,
    onStartScorePlaybackAt,
    onToggleScorePlayback,
    pausePlayback,
    performancePositionAtTick,
    playbackMode,
    scorePlaybackActive,
    scorePlaybackPositionMs,
    scorePositionAtTick,
    startOriginalPlaybackAt,
    startPlaybackAt,
    pauseOriginalPlayback,
    updatePlaybackPosition,
  ]);

  const toggleSelectedPlayback = useCallback(() => {
    if (playbackMode === "score") {
      if (scorePlaybackActive) onToggleScorePlayback();
      else onStartScorePlaybackAt(scorePlaybackPositionMs);
      return;
    }
    if (playbackMode === "original") {
      if (originalPlaybackActiveRef.current) pauseOriginalPlayback();
      else void startOriginalPlaybackAt(playbackPositionRef.current);
      return;
    }
    if (standardizedPlaybackActiveRef.current) pausePlayback();
    else void startPlaybackAt(playbackPositionRef.current);
  }, [
    isOriginalPlaying,
    isPlaying,
    onStartScorePlaybackAt,
    onToggleScorePlayback,
    pausePlayback,
    playbackMode,
    scorePlaybackActive,
    scorePlaybackPositionMs,
    startOriginalPlaybackAt,
    startPlaybackAt,
    pauseOriginalPlayback,
  ]);

  const toggleRenderedStandardizedAudio = useCallback(() => {
    const nextUseRenderedAudio = !useRenderedStandardizedAudio;
    const resumePlayback = playbackMode === "standardized" && standardizedPlaybackActiveRef.current;
    if (resumePlayback) pausePlayback();
    setUseRenderedStandardizedAudio(nextUseRenderedAudio);
    if (resumePlayback) {
      void startPlaybackAt(playbackPositionRef.current, false, nextUseRenderedAudio);
    }
  }, [
    pausePlayback,
    playbackMode,
    startPlaybackAt,
    useRenderedStandardizedAudio,
  ]);

  const beginProgressSeek = useCallback(() => {
    if (seekingRef.current) return;
    seekingRef.current = true;
    if (playbackMode === "score") onToggleScorePlayback();
    if (playbackMode === "standardized") pausePlayback();
  }, [onToggleScorePlayback, pausePlayback, playbackMode]);

  const commitProgressSeek = useCallback(() => {
    if (!seekingRef.current) return;
    seekingRef.current = false;
    if (playbackMode === "score") {
      onStartScorePlaybackAt(scoreSeekPositionRef.current);
    } else if (playbackMode === "standardized") {
      void startPlaybackAt(playbackPositionRef.current);
    } else {
      void startOriginalPlaybackAt(playbackPositionRef.current);
    }
  }, [onStartScorePlaybackAt, playbackMode, startOriginalPlaybackAt, startPlaybackAt]);

  const updateTransportPosition = useCallback((positionMs: number) => {
    if (playbackMode === "score") {
      scoreSeekPositionRef.current = positionMs;
      onSeekScorePlayback(positionMs);
    } else {
      updatePlaybackPosition(positionMs);
      if (playbackMode === "original" && originalPlaybackActiveRef.current && originalAudioRef.current && originalPlaybackWindow) {
        const requestedSeconds = (playbackTimeline.originUs + positionMs * 1000) / 1_000_000;
        originalAudioRef.current.currentTime = Math.max(
          originalPlaybackWindow.startSeconds,
          Math.min(originalPlaybackWindow.endSeconds, requestedSeconds),
        );
      }
    }
  }, [
    onSeekScorePlayback,
    originalPlaybackWindow,
    playbackMode,
    playbackTimeline.originUs,
    updatePlaybackPosition,
  ]);

  const seekTransportAtPointer = useCallback((element: HTMLInputElement, clientX: number, clientY: number) => {
    if (transportDurationMs <= 0) return;
    const appShell = element.closest<HTMLElement>(".app-shell");
    let localX: number;
    let width: number;

    if (appShell?.dataset.layoutMode === "rotated-long-edge") {
      const transform = window.getComputedStyle(appShell).transform;
      if (transform && transform !== "none") {
        const appPoint = new DOMPoint(clientX, clientY).matrixTransform(new DOMMatrixReadOnly(transform).inverse());
        localX = appPoint.x - layoutOffsetWithinAncestor(element, appShell).x;
        width = element.offsetWidth;
      } else {
        const bounds = element.getBoundingClientRect();
        localX = clientX - bounds.left;
        width = bounds.width;
      }
    } else {
      const bounds = element.getBoundingClientRect();
      localX = clientX - bounds.left;
      width = bounds.width;
    }

    const ratio = Math.max(0, Math.min(1, localX / Math.max(1, width)));
    updateTransportPosition(ratio * transportDurationMs);
  }, [transportDurationMs, updateTransportPosition]);

  const handleProgressPointerDown = useCallback((event: React.PointerEvent<HTMLInputElement>) => {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    beginProgressSeek();
    seekTransportAtPointer(event.currentTarget, event.clientX, event.clientY);
  }, [beginProgressSeek, seekTransportAtPointer]);

  const handleProgressPointerMove = useCallback((event: React.PointerEvent<HTMLInputElement>) => {
    if (!seekingRef.current) return;
    seekTransportAtPointer(event.currentTarget, event.clientX, event.clientY);
  }, [seekTransportAtPointer]);

  const handleProgressPointerEnd = useCallback((event: React.PointerEvent<HTMLInputElement>) => {
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    commitProgressSeek();
  }, [commitProgressSeek]);

  useEffect(() => {
    const tick = referenceRestoreTickRef.current;
    if (tick == null || playbackTimeline.durationMs <= 0) return;
    updatePlaybackPosition(performancePositionAtTick(tick));
    referenceRestoreTickRef.current = null;
  }, [performancePositionAtTick, playbackTimeline.durationMs, selectedReference, updatePlaybackPosition]);

  const showOverlay = Boolean(score && capabilities && Object.values(capabilities).some(Boolean));
  const performanceOverlay = useMemo<PerformanceScoreOverlayConfig | null>(() => score && capabilities && showOverlay ? {
    capabilities,
    dynamicsScaleMode,
    tempo: referenceTempo,
    sections: displaySections,
    visualization: detailedVisualization,
  } : null, [
    detailedVisualization,
    dynamicsScaleMode,
    displaySections,
    capabilities,
    referenceTempo,
    score,
    showOverlay,
  ]);

  const topbarControls = (
    <div className="performance-topbar-controls" ref={toolbarRef}>
      <PerformanceMenu
        ariaLabel="专业演绎"
        value={selectedReferenceId ?? ""}
        options={referenceOptions}
        open={openMenu === "reference"}
        disabled={catalogLoadState === "loading" || referenceEntries.length === 0}
        onToggle={() => setOpenMenu((current) => current === "reference" ? null : "reference")}
        onSelect={(value) => {
          if (playbackMode === "score") onToggleScorePlayback();
          if (playbackMode === "standardized") pausePlayback();
          if (playbackMode === "original") pauseOriginalPlayback();
          referenceRestoreTickRef.current = currentScoreTick();
          setSelectedReferenceId(value);
          setOpenMenu(null);
        }}
      />
    </div>
  );

  return (
    <>
      {topbarTarget ? createPortal(topbarControls, topbarTarget) : null}

      <section
        className="performance-workspace"
        aria-label="演绎模式"
        data-score-id={scoreIdentity?.scoreId ?? ""}
        data-source-hash={scoreIdentity?.sourceHash ?? ""}
        data-reference-count={referenceEntries.length}
        data-reference-load-state={interpretationLoadState}
        data-reference-error={referenceError ?? ""}
        data-reference-alignment-status={selectedReference?.generation.status ?? ""}
        data-standardized-audio-source={useRenderedStandardizedAudio ? "rendered" : "sampler"}
      >
        <div className="performance-score">
          <ScoreViewer
            score={displayScore}
            scoreZoom={scoreZoom}
            active={active}
            initialScrollProgress={initialSessionState?.scoreScrollProgress}
            showScrollProgress={false}
            onScoreZoomLimitChange={onScoreZoomLimitChange}
            allowBoxSelect={allowBoxSelect}
            activeGroups={scorePlaybackActive ? scorePlaybackGroups : playbackActiveGroups}
            followActive={scorePlaybackActive || isPlaying || isOriginalPlaying}
            showActiveCursor
            performanceOverlay={performanceOverlay}
            selectedIds={selectedIds}
            loopGroupIds={EMPTY_GROUP_IDS}
            pressedNotes={EMPTY_PRESSED_NOTES}
            onScrollProgressChange={handleScoreScrollProgressChange}
            onGroupSelect={onGroupSelect}
            onBoxSelect={onBoxSelect}
            onExpandSelectionToBothHands={onExpandSelectionToBothHands}
            onShrinkSelectionToHand={onShrinkSelectionToHand}
            onResizeSelectionBoundary={onResizeSelectionBoundary}
            onClearSelection={onClearSelection}
            onDismissSelection={onDismissSelection}
          />
        </div>

        {selectedReference?.audio.url ? (
          <audio
            ref={originalAudioRef}
            src={selectedReference.audio.url}
            data-playback-source="original"
            preload="metadata"
            hidden
            onTimeUpdate={(event) => {
              if (!originalPlaybackWindow || !originalPlaybackActiveRef.current || seekingRef.current) return;
              const audio = event.currentTarget;
              if (audio.currentTime >= originalPlaybackWindow.endSeconds) {
                audio.pause();
                setIsOriginalPlaying(false);
                updatePlaybackPosition(playbackTimeline.durationMs);
                return;
              }
              updatePlaybackPosition(
                Math.max(0, (audio.currentTime * 1_000_000 - playbackTimeline.originUs) / 1000),
              );
            }}
            onPause={(event) => {
              if (seekingRef.current || !event.currentTarget.paused || !originalPlaybackActiveRef.current) return;
              originalPlaybackActiveRef.current = false;
              cancelOriginalPlaybackFrame();
              setIsOriginalPlaying(false);
            }}
            onPlay={() => {
              if (originalPlaybackActiveRef.current) setIsOriginalPlaying(true);
            }}
            onEnded={(event) => {
              if (seekingRef.current || !event.currentTarget.ended || !originalPlaybackActiveRef.current) return;
              originalPlaybackActiveRef.current = false;
              originalPlaybackSessionRef.current += 1;
              cancelOriginalPlaybackFrame();
              setIsOriginalPlaying(false);
              if (originalPlaybackWindow) updatePlaybackPosition(playbackTimeline.durationMs);
            }}
          />
        ) : null}

        {selectedReference?.renderedAudio?.url ? (
          <audio
            ref={standardizedAudioRef}
            src={selectedReference.renderedAudio.url}
            data-playback-source="standardized"
            preload="metadata"
            hidden
            onTimeUpdate={(event) => {
              if (
                !standardizedPlaybackActiveRef.current
                || standardizedPlaybackSourceRef.current !== "rendered"
              ) return;
              const audio = event.currentTarget;
              const endSeconds = standardizedPlaybackEndUs / 1_000_000;
              if (audio.currentTime >= endSeconds) {
                audio.pause();
                updatePlaybackPosition(playbackTimeline.durationMs);
                return;
              }
              updatePlaybackPosition(
                Math.max(0, (audio.currentTime * 1_000_000 - playbackTimeline.originUs) / 1000),
              );
            }}
            onPause={() => {
              if (standardizedPlaybackSourceRef.current !== "rendered") return;
              cancelPlaybackFrame();
              standardizedPlaybackActiveRef.current = false;
              standardizedPlaybackSourceRef.current = null;
              setIsPlaying(false);
            }}
            onPlay={() => {
              if (standardizedPlaybackSourceRef.current !== "rendered") return;
              standardizedPlaybackActiveRef.current = true;
              setIsPlaying(true);
            }}
            onEnded={() => {
              if (standardizedPlaybackSourceRef.current !== "rendered") return;
              playbackSessionRef.current += 1;
              cancelPlaybackFrame();
              standardizedPlaybackActiveRef.current = false;
              standardizedPlaybackSourceRef.current = null;
              setIsPlaying(false);
              updatePlaybackPosition(playbackTimeline.durationMs);
            }}
          />
        ) : null}

        <footer className="performance-playback-dock" aria-label="演绎播放控制">
          <div className="performance-playback-actions">
            <ControlHint
              title="播放来源"
              description={(
                <span className="control-hint-list">
                  <span className="control-hint-list-row"><strong>机械原谱</strong>：按乐谱和固定速度播放。</span>
                  <span className="control-hint-list-row"><strong>标准化演绎</strong>：以原谱音高与结构为基准，先重现所选演奏者的整体速度与时间布局；通过质量门槛的音符时值、力度、踏板与装饰音也会被保留。随后用统一钢琴音色播放，尽量减少录音设备、空间和原始音色的影响，便于直接比较演绎差异。</span>
                  <span className="control-hint-list-row"><strong>原始录音</strong>：播放演奏者的真实录音。</span>
                </span>
              )}
              status={`当前：${transportLabel}`}
              statusTone="active"
              placement="top"
              dismissOnActivate
            >
              <div className="performance-playback-source-switch" role="group" aria-label="播放模式">
                <button
                  type="button"
                  className={`performance-playback-mode-button ${playbackMode === "score" ? "active" : ""}`.trim()}
                  onClick={() => selectPlaybackMode("score")}
                  disabled={!score}
                  aria-label="选择机械原谱"
                  aria-pressed={playbackMode === "score"}
                >
                  机械原谱
                </button>
                <button
                  type="button"
                  className={`performance-playback-mode-button ${playbackMode === "standardized" ? "active" : ""}`.trim()}
                  onClick={() => selectPlaybackMode("standardized")}
                  disabled={!standardizedPlaybackAvailable}
                  aria-label="选择标准化演绎"
                  aria-pressed={playbackMode === "standardized"}
                >
                  标准化演绎
                </button>
                <button
                  type="button"
                  className={`performance-playback-mode-button ${playbackMode === "original" ? "active" : ""}`.trim()}
                  onClick={() => selectPlaybackMode("original")}
                  disabled={!originalPlaybackWindow}
                  aria-label="选择原始录音"
                  aria-pressed={playbackMode === "original"}
                >
                  原始录音
                </button>
              </div>
            </ControlHint>
            <PracticeControls
              className="performance-practice-controls"
              ariaLabel="演绎播放"
              isPlaying={selectedModeIsPlaying}
              followLeft={false}
              followRight={false}
              showHands={false}
              showStepControls={false}
              playDisabled={!selectedPlaybackAvailable || transportDurationMs <= 0}
              playAriaLabel={`${selectedModeIsPlaying ? "暂停" : "播放"}${transportLabel}`}
              playTitle={`${selectedModeIsPlaying ? "暂停" : "播放"}${transportLabel}`}
              onTogglePlay={toggleSelectedPlayback}
            />
            <div className="performance-playback-secondary">
              {playbackMode === "standardized" ? (
                <ControlHint
                  title="预渲染音频"
                  description={selectedReference
                    ? "使用预先生成的音频，获得更流畅、稳定的音色。关闭后，同一份标准化演绎将改用内置钢琴实时播放。"
                    : "当前演绎没有可用的预渲染音频。"}
                  status={selectedReference ? useRenderedStandardizedAudio ? "开启" : "关闭" : "不可用"}
                  statusTone={selectedReference && useRenderedStandardizedAudio ? "active" : selectedReference ? "neutral" : "muted"}
                  placement="top"
                >
                  <button
                    type="button"
                    className={`performance-playback-option-toggle performance-rendered-audio-toggle ${useRenderedStandardizedAudio ? "active" : ""}`.trim()}
                    onClick={toggleRenderedStandardizedAudio}
                    disabled={!selectedReference}
                    aria-label="Pre-rendered audio"
                    aria-pressed={useRenderedStandardizedAudio}
                  >
                    <AudioWaveform size={20} strokeWidth={2.25} aria-hidden="true" />
                  </button>
                </ControlHint>
              ) : null}
              <ControlHint
                title="力度缩放"
                description={capabilities?.dynamics
                  ? "使用段落内缩放，更清楚地观察细微力度变化。切换为全曲缩放后，可直接比较整首曲目的力度。"
                  : "当前演绎没有可用的力度数据。"}
                status={capabilities?.dynamics ? dynamicsScaleMode === "local" ? "段落" : "全曲" : "不可用"}
                statusTone={capabilities?.dynamics && dynamicsScaleMode === "local" ? "active" : capabilities?.dynamics ? "neutral" : "muted"}
                placement="top-end"
              >
                <button
                  type="button"
                  className={`performance-playback-option-toggle performance-dynamics-scale-toggle ${dynamicsScaleMode === "local" ? "active" : ""}`.trim()}
                  onClick={() => setDynamicsScaleMode((current) => current === "local" ? "global" : "local")}
                  disabled={!capabilities?.dynamics}
                  aria-label="Local dynamics scale"
                  aria-pressed={dynamicsScaleMode === "local"}
                >
                  <Focus size={20} strokeWidth={2.25} aria-hidden="true" />
                </button>
              </ControlHint>
              {performanceSummary ? (
                <output
                  className="performance-playback-context interpretation"
                  aria-label="参考演奏摘要"
                  title={performanceSummary.title}
                >
                  <span className="performance-summary-label">
                    <b>{performanceSummary.label}</b>
                  </span>
                  <span className="performance-summary-detail">{performanceSummary.detail}</span>
                </output>
              ) : null}
            </div>
          </div>

          <div className="playback-progress-row performance-playback-progress">
            <time className="playback-progress-time" aria-label={`当前时间 ${formatPlaybackTime(transportPositionMs)}`}>
              {formatPlaybackTime(transportPositionMs)}
            </time>
            <div className="score-scroll-progress">
              <span className="score-scroll-progress-track" aria-hidden="true">
                <span className="score-scroll-progress-fill" style={{ width: `${playbackProgress * 100}%` }} />
                <span className="score-scroll-progress-thumb" style={{ left: `${playbackProgress * 100}%` }} />
              </span>
              <input
                type="range"
                className="performance-playback-range"
                min={0}
                max={Math.max(1, transportDurationMs)}
                step={10}
                value={Math.min(transportPositionMs, Math.max(1, transportDurationMs))}
                disabled={transportDurationMs <= 0}
                aria-label={`${transportLabel}播放进度`}
                aria-valuetext={`${formatPlaybackTime(transportPositionMs)} / ${formatPlaybackTime(transportDurationMs)}`}
                title={`${formatPlaybackTime(transportPositionMs)} / ${formatPlaybackTime(transportDurationMs)}`}
                onChange={(event) => updateTransportPosition(Number(event.target.value))}
                onPointerDown={handleProgressPointerDown}
                onPointerMove={handleProgressPointerMove}
                onPointerUp={handleProgressPointerEnd}
                onPointerCancel={handleProgressPointerEnd}
                onKeyDown={(event) => {
                  if (["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"].includes(event.key)) {
                    beginProgressSeek();
                  }
                }}
                onKeyUp={commitProgressSeek}
              />
            </div>
            <time className="playback-progress-time" aria-label={`总时长 ${formatPlaybackTime(transportDurationMs)}`}>
              {formatPlaybackTime(transportDurationMs)}
            </time>
          </div>
        </footer>
      </section>
    </>
  );
}
