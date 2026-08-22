import { resolveAppAssetUrl } from "./appUrl";

export const AGENT_GUIDE_PATH = "/data/agent-guide.txt";

export function resolveAgentGuideUrl(
  currentLocation: string,
  base = import.meta.env.BASE_URL,
): string {
  return new URL(resolveAppAssetUrl(AGENT_GUIDE_PATH, base), currentLocation).href;
}

export function buildAgentPrompt(guideUrl: string): string {
  return [
    "请先阅读并遵循以下 PianoAI 数据指南：",
    guideUrl,
    "",
    "之后请按需读取指南列出的数据，回答我接下来的音乐问题。默认使用中文；如果 PianoAI 数据不足以支持结论，请直接说明。",
  ].join("\n");
}
