import { describe, expect, it } from "vitest";
import {
  AGENT_GUIDE_PATH,
  buildAgentPrompt,
  resolveAgentGuideUrl,
} from "./agentPrompt";

describe("AI agent prompt", () => {
  it("resolves the guide against the current application base", () => {
    expect(resolveAgentGuideUrl("https://example.com/piano-ai/app", "/piano-ai/")).toBe(
      "https://example.com/piano-ai/data/agent-guide.txt",
    );
    expect(AGENT_GUIDE_PATH).toBe("/data/agent-guide.txt");
  });

  it("keeps the bootstrap prompt concise and delegates details to the guide", () => {
    const guideUrl = "https://example.com/data/agent-guide.txt";
    const prompt = buildAgentPrompt(guideUrl);

    expect(prompt.split("\n")).toEqual([
      "请先阅读并遵循以下 PianoAI 数据指南：",
      guideUrl,
      "",
      "之后请按需读取指南列出的数据，回答我接下来的音乐问题。默认使用中文；如果 PianoAI 数据不足以支持结论，请直接说明。",
    ]);
    expect(prompt).not.toContain("每个 URL 只读取一次");
    expect(prompt).not.toContain("不要复述数据结构");
    expect(prompt).not.toContain("不使用外部资料");
    expect(prompt).not.toContain("不获取或分析录音");
    expect(prompt.length).toBeLessThan(180);
  });
});
