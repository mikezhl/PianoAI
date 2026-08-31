import { useEffect, useMemo, useRef, useState } from "react";
import type { AnalysisTab, AnalysisViewItem, ScoreAnalysis } from "../../analysis/types";
import { buildAnalysisItems } from "../../analysis/viewModel";
import { cancelScheduledPlayback, playScoreRange } from "../../lib/audio";
import { analysisPlaybackGroups } from "../../lib/analysis/playback";
import { ticksToMilliseconds } from "../../lib/playbackTiming";
import { scoreRangeToTickBounds } from "../../lib/scoreIdentity";
import type { ScoreData } from "../../types";
import AnalysisChordKeyboard from "./AnalysisChordKeyboard";
import AnalysisDetailPanel from "./AnalysisDetailPanel";
import AnalysisNavigator from "./AnalysisNavigator";
import AnalysisScoreViewer from "./AnalysisScoreViewer";

export type AnalysisLoadState = "idle" | "loading" | "ready" | "missing" | "error";

export interface AnalysisWorkspaceSessionState {
  tab: AnalysisTab;
  selectedId: string | null;
  selectedRangeIndex: number;
  selectedChordStepIndex: number;
  chordKeyboardExpanded: boolean;
  mobileDetailOpen: boolean;
  scrollTop: number;
}

interface AnalysisWorkspaceProps {
  score: ScoreData | null;
  analysis: ScoreAnalysis | null;
  loadState: AnalysisLoadState;
  loadError: string | null;
  scoreZoom: number;
  playbackBpm: number;
  active?: boolean;
  initialSessionState?: AnalysisWorkspaceSessionState;
  onSessionStateChange?: (state: AnalysisWorkspaceSessionState) => void;
}

interface PendingPlayback {
  rangeKey: string;
  itemId: string;
  rangeIndex: number;
}

export default function AnalysisWorkspace({
  score,
  analysis,
  loadState,
  loadError,
  scoreZoom,
  playbackBpm,
  active = true,
  initialSessionState,
  onSessionStateChange,
}: AnalysisWorkspaceProps) {
  const playbackFrameRef = useRef<number | null>(null);
  const playbackSessionRef = useRef(0);
  const [tab, setTab] = useState<AnalysisTab>(initialSessionState?.tab ?? "structure");
  const [selectedId, setSelectedId] = useState<string | null>(
    initialSessionState?.selectedId ?? analysis?.sections[0]?.id ?? null,
  );
  const [selectedRangeIndex, setSelectedRangeIndex] = useState(initialSessionState?.selectedRangeIndex ?? 0);
  const [selectedChordStepIndex, setSelectedChordStepIndex] = useState(
    initialSessionState?.selectedChordStepIndex ?? 0,
  );
  const [chordKeyboardExpanded, setChordKeyboardExpanded] = useState(
    initialSessionState?.chordKeyboardExpanded ?? false,
  );
  const [mobileDetailOpen, setMobileDetailOpen] = useState(initialSessionState?.mobileDetailOpen ?? false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playingItemId, setPlayingItemId] = useState<string | null>(null);
  const [playbackTick, setPlaybackTick] = useState<number | null>(null);
  const [renderReadyKey, setRenderReadyKey] = useState<string | null>(null);
  const [pendingPlayback, setPendingPlayback] = useState<PendingPlayback | null>(null);
  const sessionStateRef = useRef<AnalysisWorkspaceSessionState>({
    tab,
    selectedId,
    selectedRangeIndex,
    selectedChordStepIndex,
    chordKeyboardExpanded,
    mobileDetailOpen,
    scrollTop: initialSessionState?.scrollTop ?? 0,
  });
  const initialSectionId = analysis?.sections[0]?.id ?? null;
  const items = useMemo(() => analysis ? buildAnalysisItems(analysis, tab) : [], [analysis, tab]);
  const selectedItem = useMemo(
    () => items.find((item) => item.id === selectedId) ?? items[0] ?? null,
    [items, selectedId],
  );
  const selectedRange = selectedItem?.ranges[selectedRangeIndex] ?? selectedItem?.ranges[0] ?? null;
  const rangeKey = analysis && selectedItem && selectedRange
    ? `${analysis.score.id}:${tab}:${selectedItem.id}:${selectedRangeIndex}`
    : null;
  const overlayItems = useMemo<AnalysisViewItem[]>(() => {
    if (!analysis) {
      return [];
    }
    if (tab === "structure" || tab === "left-hand") {
      return items;
    }
    return selectedItem ? [selectedItem] : [];
  }, [analysis, items, selectedItem, tab]);

  function stopPlayback() {
    playbackSessionRef.current += 1;
    cancelScheduledPlayback();
    if (playbackFrameRef.current != null) {
      cancelAnimationFrame(playbackFrameRef.current);
      playbackFrameRef.current = null;
    }
    setIsPlaying(false);
    setPlayingItemId(null);
    setPlaybackTick(null);
    setPendingPlayback(null);
  }

  sessionStateRef.current = {
    ...sessionStateRef.current,
    tab,
    selectedId,
    selectedRangeIndex,
    selectedChordStepIndex,
    chordKeyboardExpanded,
    mobileDetailOpen,
  };

  useEffect(() => {
    if (!selectedId && initialSectionId) setSelectedId(initialSectionId);
  }, [initialSectionId, selectedId]);

  useEffect(() => () => stopPlayback(), []);

  useEffect(() => {
    if (!active) stopPlayback();
  }, [active]);

  useEffect(() => {
    onSessionStateChange?.(sessionStateRef.current);
  }, [
    chordKeyboardExpanded,
    mobileDetailOpen,
    onSessionStateChange,
    selectedChordStepIndex,
    selectedId,
    selectedRangeIndex,
    tab,
  ]);

  function handleTabChange(nextTab: AnalysisTab) {
    const nextItems = analysis ? buildAnalysisItems(analysis, nextTab) : [];
    setTab(nextTab);
    setSelectedId(nextItems[0]?.id ?? null);
    setSelectedRangeIndex(0);
    setSelectedChordStepIndex(0);
    setChordKeyboardExpanded(false);
    stopPlayback();
  }

  function handleSelect(id: string, rangeIndex = 0) {
    setSelectedId(id);
    setSelectedRangeIndex(rangeIndex);
    setSelectedChordStepIndex(0);
    stopPlayback();
  }

  function startPlayback(item: AnalysisViewItem, rangeIndex: number) {
    if (!score) {
      return;
    }
    const range = item.ranges[rangeIndex] ?? item.ranges[0];
    if (!range) {
      return;
    }

    const { startTick, endTick } = scoreRangeToTickBounds(score, range);
    const groups = analysisPlaybackGroups(score, startTick, endTick, item.kind);
    if (groups.length === 0) {
      return;
    }

    stopPlayback();
    const session = playbackSessionRef.current + 1;
    playbackSessionRef.current = session;
    const durationTicks = Math.max(1, endTick - startTick);
    const durationMs = ticksToMilliseconds(durationTicks, playbackBpm);
    setIsPlaying(true);
    setPlayingItemId(item.id);
    setPlaybackTick(startTick);

    void playScoreRange(groups, playbackBpm, startTick, endTick).then((started) => {
      if (!started || playbackSessionRef.current !== session) {
        if (playbackSessionRef.current === session) {
          setIsPlaying(false);
          setPlayingItemId(null);
          setPlaybackTick(null);
        }
        return;
      }

      const startedAt = performance.now();
      const advance = (now: number) => {
        if (playbackSessionRef.current !== session) {
          return;
        }
        const progress = Math.min(1, Math.max(0, (now - startedAt) / durationMs));
        setPlaybackTick(startTick + durationTicks * progress);
        if (progress >= 1) {
          playbackFrameRef.current = null;
          setIsPlaying(false);
          setPlayingItemId(null);
          setPlaybackTick(null);
          return;
        }
        playbackFrameRef.current = requestAnimationFrame(advance);
      };
      playbackFrameRef.current = requestAnimationFrame(advance);
    });
  }

  function handleToggleItemPlay(id: string) {
    const item = items.find((candidate) => candidate.id === id);
    if (!item) {
      return;
    }
    const rangeIndex = selectedItem?.id === id ? selectedRangeIndex : 0;
    const targetRange = item.ranges[rangeIndex] ?? item.ranges[0];
    const targetRangeKey = analysis && targetRange
      ? `${analysis.score.id}:${tab}:${item.id}:${rangeIndex}`
      : null;
    if (
      (isPlaying && playingItemId === id)
      || (pendingPlayback?.itemId === id && pendingPlayback.rangeIndex === rangeIndex)
    ) {
      stopPlayback();
      return;
    }

    stopPlayback();
    if (selectedItem?.id !== id || selectedRangeIndex !== rangeIndex) {
      setSelectedChordStepIndex(0);
    }
    setSelectedId(id);
    setSelectedRangeIndex(rangeIndex);
    if (!targetRangeKey) {
      return;
    }
    if (renderReadyKey === targetRangeKey) {
      startPlayback(item, rangeIndex);
    } else {
      setPendingPlayback({ rangeKey: targetRangeKey, itemId: id, rangeIndex });
    }
  }

  useEffect(() => {
    if (!pendingPlayback || pendingPlayback.rangeKey !== renderReadyKey) {
      return;
    }
    const item = items.find((candidate) => candidate.id === pendingPlayback.itemId);
    if (!item || selectedItem?.id !== item.id || selectedRangeIndex !== pendingPlayback.rangeIndex) {
      setPendingPlayback(null);
      return;
    }
    startPlayback(item, pendingPlayback.rangeIndex);
  }, [items, pendingPlayback, renderReadyKey, selectedItem?.id, selectedRangeIndex]);

  const statusMessage = loadState === "loading"
    ? "正在加载分析结果"
    : loadState === "missing" && score
      ? "此曲暂无分析结果"
      : loadState === "error"
        ? loadError ?? "分析结果加载失败"
        : null;
  const chordKeyboardVisible = chordKeyboardExpanded && selectedItem?.kind === "chord";

  return (
    <section
      className={`analysis-workspace ${chordKeyboardVisible ? "chord-keyboard-expanded" : ""}`}
      aria-label="乐谱分析模式"
    >
      <AnalysisNavigator
        analysis={analysis}
        tab={tab}
        items={items}
        selectedId={selectedItem?.id ?? null}
        metadata={analysis?.score ?? null}
        playingItemId={playingItemId}
        onTabChange={handleTabChange}
        onSelect={handleSelect}
        onTogglePlay={handleToggleItemPlay}
      />

      <div className="analysis-score-column">
        {statusMessage ? <div className={`analysis-status-banner ${loadState}`}>{statusMessage}</div> : null}
        <AnalysisScoreViewer
          score={score}
          scoreZoom={scoreZoom}
          active={active}
          initialScrollTop={initialSessionState?.scrollTop}
          overlayItems={overlayItems}
          selectedId={selectedItem?.id ?? null}
          selectedRangeIndex={selectedRangeIndex}
          renderRange={selectedRange}
          rangeKey={rangeKey}
          isPlaying={isPlaying}
          playbackTick={playbackTick}
          bottomOverlayOpen={chordKeyboardVisible}
          onSelect={handleSelect}
          onRenderReady={setRenderReadyKey}
          onScrollTopChange={(scrollTop) => {
            sessionStateRef.current = { ...sessionStateRef.current, scrollTop };
            onSessionStateChange?.(sessionStateRef.current);
          }}
        />
      </div>

      <AnalysisChordKeyboard
        item={selectedItem}
        score={score}
        range={selectedRange}
        stepIndex={selectedChordStepIndex}
        expanded={chordKeyboardExpanded}
        onToggle={() => {
          setChordKeyboardExpanded((current) => {
            if (!current) setMobileDetailOpen(false);
            return !current;
          });
        }}
        onSelectStep={setSelectedChordStepIndex}
      />

      <AnalysisDetailPanel
        analysis={analysis}
        item={selectedItem}
        rangeIndex={selectedRangeIndex}
        metadata={analysis?.score ?? null}
        mobileOpen={mobileDetailOpen}
        onToggleMobile={() => {
          setMobileDetailOpen((current) => {
            if (!current) setChordKeyboardExpanded(false);
            return !current;
          });
        }}
        onSelectRange={(rangeIndex) => {
          setSelectedRangeIndex(rangeIndex);
          setSelectedChordStepIndex(0);
          stopPlayback();
        }}
      />

    </section>
  );
}
