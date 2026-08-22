import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { JSDOM } from "jsdom";
import { parseMusicXml } from "../../src/lib/musicXml";
import { tickBoundsToScoreRange } from "../../src/lib/scoreIdentity";
import { buildInterpretationPlaybackNotes } from "../../src/performance/interpretationPlayback";
import type { ScoreInterpretation } from "../../src/performance/types";
import {
  cacheDirectory,
  interpretationPath,
  projectRoot,
  scorePath,
} from "../project-paths";

const DEFAULT_SCORE_ID = "chopin-ballade-op23-no1";
const DEFAULT_INTERPRETATION_ID =
  "chopin-ballade-op23-no1-krystian-zimerman-youtube-mxx-wcjv5u8";
const DEFAULT_DURATION_SECONDS = 45;

function argument(name: string, fallback: string): string {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] ?? fallback : fallback;
}

async function scoreXml(filePath: string): Promise<string> {
  const zip = await JSZip.loadAsync(readFileSync(filePath));
  const container = zip.file("META-INF/container.xml");
  const containerXml = container ? await container.async("text") : "";
  const rootPath = /<rootfile\b[^>]*\bfull-path=["']([^"']+)["']/i.exec(containerXml)?.[1]
    ?? Object.keys(zip.files).find((entryPath) =>
      !zip.files[entryPath].dir
      && entryPath.toLowerCase().endsWith(".xml")
      && entryPath.toLowerCase() !== "meta-inf/container.xml");
  const entry = rootPath ? zip.file(rootPath) : null;
  if (!entry) throw new Error(`MXL score entry not found: ${filePath}`);
  return entry.async("text");
}

const scoreId = argument("--score", DEFAULT_SCORE_ID);
const interpretationId = argument("--interpretation", DEFAULT_INTERPRETATION_ID);
const durationSeconds = Number(argument("--duration", String(DEFAULT_DURATION_SECONDS)));
if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 180) {
  throw new Error("--duration must be between 0 and 180 seconds");
}

const dom = new JSDOM("");
globalThis.DOMParser = dom.window.DOMParser;

const xml = await scoreXml(scorePath(scoreId));
const score = parseMusicXml(xml, `${scoreId}.mxl`);
const interpretation = JSON.parse(
  readFileSync(interpretationPath(interpretationId), "utf8"),
) as ScoreInterpretation;
if (interpretation.score.scoreId !== scoreId) {
  throw new Error(`Interpretation ${interpretationId} does not belong to ${scoreId}`);
}

const range = tickBoundsToScoreRange(score, 0, score.totalTicks);
const notes = buildInterpretationPlaybackNotes(score, range, interpretation);
const outputDirectory = path.join(cacheDirectory, "audio-comparisons", interpretationId);
const eventPath = path.join(outputDirectory, "standardized-events.json");
mkdirSync(outputDirectory, { recursive: true });
writeFileSync(eventPath, `${JSON.stringify({
  schemaVersion: "1.0.0",
  scoreId,
  interpretationId,
  durationSeconds,
  notes,
  pedals: interpretation.pedals.sustain,
}, null, 2)}\n`);

const pythonResult = spawnSync(
  "python3",
  [
    path.join(projectRoot, "tools", "audio", "render-piano-comparison.py"),
    "--events",
    eventPath,
    "--output",
    outputDirectory,
  ],
  {
    cwd: projectRoot,
    encoding: "utf8",
    stdio: "inherit",
  },
);
if (pythonResult.error) throw pythonResult.error;
if (pythonResult.status !== 0) {
  throw new Error(`Piano comparison renderer failed with exit code ${pythonResult.status ?? "unknown"}`);
}

console.log(`Piano comparison files: ${outputDirectory}`);
