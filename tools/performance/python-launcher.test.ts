import { describe, expect, it } from "vitest";
import { pythonCommandCandidates } from "./python-launcher";

describe("pythonCommandCandidates", () => {
  it("honors PYTHON before platform defaults", () => {
    expect(pythonCommandCandidates("linux", { PYTHON: "/opt/python" }, "/project")[0]).toEqual({
      command: "/opt/python",
      argsPrefix: [],
    });
  });

  it("supports the Windows py launcher and venv layout", () => {
    expect(pythonCommandCandidates("win32", {}, "C:\\project")).toContainEqual({
      command: "py",
      argsPrefix: ["-3"],
    });
    expect(pythonCommandCandidates("win32", {}, "C:\\project")[0].command)
      .toContain("performance-renderer");
  });
});
