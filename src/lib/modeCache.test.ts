import { describe, expect, it } from "vitest";
import { touchCachedWorkspace } from "./modeCache";

describe("mode workspace cache", () => {
  it("keeps the two most recently used workspaces", () => {
    expect(touchCachedWorkspace(["practice"], "analysis")).toEqual(["practice", "analysis"]);
    expect(touchCachedWorkspace(["practice", "analysis"], "performance"))
      .toEqual(["analysis", "performance"]);
    expect(touchCachedWorkspace(["analysis", "performance"], "analysis"))
      .toEqual(["performance", "analysis"]);
  });
});
