import { resolveAppAssetUrl } from "./appUrl";

export const AGENT_GUIDE_PATH = "/data/agent-guide.txt";

export interface AgentScoreContext {
  title: string;
  scoreId: string;
}

export interface AgentPerformanceContext {
  scoreId: string;
  performerName: string;
  interpretationId: string;
}

export interface AgentPromptContext {
  score?: AgentScoreContext;
  performance?: AgentPerformanceContext;
}

export function resolveAgentGuideUrl(
  currentLocation: string,
  base = import.meta.env.BASE_URL,
): string {
  return new URL(resolveAppAssetUrl(AGENT_GUIDE_PATH, base), currentLocation).href;
}

export function buildAgentPrompt(
  guideUrl: string,
  context: AgentPromptContext = {},
): string {
  const lines = [
    "请阅读并遵循 PianoAI 数据指南：",
    guideUrl,
  ];
  if (context.score) {
    lines.push(`当前曲目：${context.score.title}（scoreId: ${context.score.scoreId}）`);
  }
  if (context.performance) {
    lines.push(
      `当前钢琴家：${context.performance.performerName}`
      + `（interpretationId: ${context.performance.interpretationId}）`,
    );
  }
  lines.push("请按需读取相关数据，回答我接下来的音乐问题。");
  return lines.join("\n");
}
