import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { projectRoot } from "../project-paths";

const OFFLINE_SAMPLE_PACKAGES = [
  "piano-mp3-harmonics",
  "piano-mp3-pedals",
  "piano-mp3-release",
  ...Array.from({ length: 16 }, (_, index) => `piano-mp3-velocity${index + 1}`)
    .filter((packageName) => packageName !== "piano-mp3-velocity8"),
].map((packageName) => `@audio-samples/${packageName}`);

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(filePath);
    return /\.[cm]?[jt]sx?$/.test(entry.name) ? [filePath] : [];
  });
}

describe("offline render boundary", () => {
  it("keeps Concert samples out of production dependencies", () => {
    const packageJson = JSON.parse(readFileSync(path.join(projectRoot, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    for (const packageName of OFFLINE_SAMPLE_PACKAGES) {
      expect(packageJson.dependencies?.[packageName]).toBeUndefined();
      expect(packageJson.devDependencies?.[packageName]).toBe("1.0.5");
    }
    expect(packageJson.dependencies?.["@audio-samples/piano-mp3-velocity8"]).toBeUndefined();
    expect(packageJson.devDependencies?.["@audio-samples/piano-mp3-velocity8"]).toBeUndefined();
  });

  it("keeps audio-sample package imports out of the browser build graph", () => {
    const browserSources = [
      ...sourceFiles(path.join(projectRoot, "src")),
      path.join(projectRoot, "vite.config.ts"),
    ];
    const imports = browserSources.flatMap((filePath) => {
      const source = readFileSync(filePath, "utf8");
      return source.includes("@audio-samples/")
        ? [path.relative(projectRoot, filePath)]
        : [];
    });
    expect(imports).toEqual([]);
  });
});
