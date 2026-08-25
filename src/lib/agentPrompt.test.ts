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
      "请阅读并遵循 PianoAI 数据指南：",
      guideUrl,
      "请按需读取相关数据，回答我接下来的音乐问题。",
    ]);
    expect(prompt).not.toContain("每个 URL 只读取一次");
    expect(prompt).not.toContain("不要复述数据结构");
    expect(prompt).not.toContain("不使用外部资料");
    expect(prompt).not.toContain("不获取或分析录音");
    expect(prompt.length).toBeLessThan(180);
  });

  it("adds the selected library score and performance reference without repeated context", () => {
    const prompt = buildAgentPrompt("https://example.com/data/agent-guide.txt", {
      score: {
        title: "Nocturne Op. 9 No. 2",
        scoreId: "chopin-nocturne-op9-no2",
      },
      performance: {
        scoreId: "chopin-nocturne-op9-no2",
        performerName: "Seong-Jin Cho",
        interpretationId: "chopin-op9-no2-seong-jin-cho",
      },
    });

    expect(prompt.split("\n")).toEqual([
      "请阅读并遵循 PianoAI 数据指南：",
      "https://example.com/data/agent-guide.txt",
      "当前曲目：Nocturne Op. 9 No. 2（scoreId: chopin-nocturne-op9-no2）",
      "当前钢琴家：Seong-Jin Cho（interpretationId: chopin-op9-no2-seong-jin-cho）",
      "请按需读取相关数据，回答我接下来的音乐问题。",
    ]);
    expect(prompt.match(/当前曲目/g)).toHaveLength(1);
    expect(prompt.match(/当前钢琴家/g)).toHaveLength(1);
  });
});
