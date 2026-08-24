import type { AppMode } from "../analysis/types";
import ControlHint from "./ControlHint";

interface ModeSwitchProps {
  mode: AppMode;
  onChange: (mode: AppMode) => void;
}

export default function ModeSwitch({ mode, onChange }: ModeSwitchProps) {
  const currentMode = mode === "practice" ? "练习" : mode === "analysis" ? "分析" : "演绎";

  return (
    <ControlHint
      title="应用模式"
      description={(
        <span className="control-hint-list">
          <span className="control-hint-list-row"><strong>练习</strong>：跟随谱面练琴并使用 MIDI 输入。</span>
          <span className="control-hint-list-row"><strong>分析</strong>：查看曲式、主题与和声。</span>
          <span className="control-hint-list-row"><strong>演绎</strong>：对比专业演奏与不同播放来源。</span>
        </span>
      )}
      status={`当前：${currentMode}`}
      statusTone="active"
      placement="bottom-start"
      dismissOnActivate
    >
      <div className="mode-switch" role="group" aria-label="应用模式">
        <button
          type="button"
          className={mode === "practice" ? "active" : ""}
          onClick={() => onChange("practice")}
          aria-pressed={mode === "practice"}
        >
          <span>练习</span>
        </button>
        <button
          type="button"
          className={mode === "analysis" ? "active" : ""}
          onClick={() => onChange("analysis")}
          aria-pressed={mode === "analysis"}
        >
          <span>分析</span>
        </button>
        <button
          type="button"
          className={mode === "performance" ? "active" : ""}
          onClick={() => onChange("performance")}
          aria-pressed={mode === "performance"}
        >
          <span>演绎</span>
        </button>
      </div>
    </ControlHint>
  );
}
