import { readFileSync } from "node:fs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import type {
  ReferenceInterpretation,
  ReferenceInterpretationCatalog,
  ScoreInterpretation,
} from "./types";
import { buildTempoProfile } from "./interpretation";
import { buildReferencePerformanceVisualization } from "./referenceVisualization";
import { parseMusicXml } from "../lib/musicXml";
import { buildUnfoldedScore } from "../lib/scoreUnfold";

const interpretationId = "chopin-waltz-a-minor-claudio-arrau-youtube-n-vozrgjuvc";

async function loadFixture() {
  const archive = await JSZip.loadAsync(readFileSync("data/scores/chopin-waltz-a-minor.mxl"));
  const container = await archive.file("META-INF/container.xml")!.async("text");
  const containerDocument = new DOMParser().parseFromString(container, "application/xml");
  const scorePath = containerDocument.getElementsByTagNameNS("*", "rootfile")[0]
    ?.getAttribute("full-path");
  if (!scorePath) throw new Error("Missing score path");
  const score = parseMusicXml(await archive.file(scorePath)!.async("text"), "waltz.mxl");
  const catalog = JSON.parse(
    readFileSync("data/performances/catalog.json", "utf8"),
  ) as ReferenceInterpretationCatalog;
  const catalogEntry = catalog.references.find((entry) =>
    entry.interpretationId === interpretationId);
  if (!catalogEntry) throw new Error("Missing reference fixture");
  const detail = JSON.parse(readFileSync(
    `data/performances/interpretations/${interpretationId}.json`,
    "utf8",
  )) as ScoreInterpretation;
  const reference: ReferenceInterpretation = {
    ...catalogEntry,
    ...detail,
    audio: { ...catalogEntry.audio, url: "" },
  };
  return { score, reference };
}

describe("unfolded performance visualization", () => {
  it("keeps repeat occurrences distinct and all timelines monotonic", async () => {
    const { score, reference } = await loadFixture();
    const displayScore = buildUnfoldedScore(score);
    const visualization = buildReferencePerformanceVisualization(
      score,
      reference,
      displayScore,
    );
    const tempo = buildTempoProfile(score, reference.timeMap, null);

    expect(visualization.pedal.every((sample, index, samples) =>
      index === 0 || sample.tick >= samples[index - 1].tick)).toBe(true);
    expect(tempo.every((sample, index, samples) =>
      index === 0
      || (sample.timelineTick ?? 0) >= (samples[index - 1].timelineTick ?? 0))).toBe(true);

    const repeatedDisplayGroups = displayScore.noteGroups.filter((group) =>
      group.notes.some((note) => (
        note.scoreRef.measureIndex === 19
        && note.scoreRef.writtenPitch === "E3"
        && note.scoreRef.voice === "5"
        && note.scoreRef.staff === 2
        && note.scoreRef.offsetQuarter.numerator === 2
        && note.scoreRef.offsetQuarter.denominator === 1
      )));
    const visualizations = repeatedDisplayGroups.flatMap((group) => {
      const sample = visualization.groups.find((candidate) => candidate.groupId === group.id);
      return sample ? [{ occurrence: group.notes[0].scoreRef.playbackOccurrence, sample }] : [];
    });
    expect(visualizations.map((item) => item.occurrence)).toEqual([0, 1]);
    expect(visualizations[0].sample.groupId).not.toBe(visualizations[1].sample.groupId);
    expect(Math.abs(
      (visualizations[0].sample.intensity ?? 0)
      - (visualizations[1].sample.intensity ?? 0),
    )).toBeGreaterThan(0.1);
  });
});
