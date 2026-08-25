import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import {
  buildPerformanceScoreOnsets,
  MIDI_ALIGNMENT_ALGORITHM_VERSION,
} from "../../src/performance/alignment";
import {
  interpolatePerformanceTime,
  interpolateScoreTickAtPerformanceTime,
} from "../../src/performance/interpretation";
import { buildInterpretationPlaybackNotes } from "../../src/performance/interpretationPlayback";
import type {
  RenderedPerformanceCatalog,
  ReferenceInterpretationCatalog,
  ScoreInterpretation,
} from "../../src/performance/types";
import { scoreNoteRefId, scorePositionToTimelineTick } from "../../src/lib/scoreIdentity";
import {
  assertAutomatedPerformanceValidationConsistency,
  deriveAutomatedPerformanceValidation,
  type ScoreInformedEvaluationReport,
} from "./automated-performance-validation";
import { loadCanonicalScore } from "./canonical-score";
import { canonicalTextSha256 } from "./content-hash";
import { assertUniqueScorePerformers } from "./reference-catalog-policy";
import {
  evaluationPath,
  interpretationPath,
  performanceCatalogPath,
  renderedPerformanceCatalogPath,
  renderedPerformanceAudioDirectory,
  renderEngineRegistryPath,
  schemaDirectory,
  scoreCatalogPath,
  scorePath,
} from "../project-paths";

const analysisManifest = JSON.parse(readFileSync(scoreCatalogPath, "utf8")) as {
  items: Array<{ scoreId: string; sourceHash: string }>;
};
const catalog = JSON.parse(
  readFileSync(performanceCatalogPath, "utf8"),
) as ReferenceInterpretationCatalog;
const renderedCatalog = JSON.parse(
  readFileSync(renderedPerformanceCatalogPath, "utf8"),
) as RenderedPerformanceCatalog;
const renderEngineRegistry = JSON.parse(readFileSync(renderEngineRegistryPath, "utf8")) as {
  schemaVersion: string;
  engines: Array<{
    engineId: string;
    rendererVersion: string;
    sampleManifestSha256: string;
    source: { name: string; version: string; license: string };
  }>;
};
const interpretationSchema = JSON.parse(
  readFileSync(`${schemaDirectory}/score-interpretation.schema.json`, "utf8"),
);
const catalogSchema = JSON.parse(
  readFileSync(`${schemaDirectory}/reference-interpretation-catalog.schema.json`, "utf8"),
);
const renderedCatalogSchema = JSON.parse(
  readFileSync(`${schemaDirectory}/rendered-performance-catalog.schema.json`, "utf8"),
);
const ajv = new Ajv2020({ allErrors: true, strict: false });
const validateInterpretation = ajv.compile(interpretationSchema);
const validateCatalog = ajv.compile(catalogSchema);
const validateRenderedCatalog = ajv.compile(renderedCatalogSchema);

if (!validateCatalog(catalog)) {
  throw new Error(`performance catalog schema mismatch: ${JSON.stringify(validateCatalog.errors)}`);
}
if (!validateRenderedCatalog(renderedCatalog)) {
  throw new Error(
    `rendered performance catalog schema mismatch: ${JSON.stringify(validateRenderedCatalog.errors)}`,
  );
}
assertUniqueScorePerformers(catalog.references);

const scores = new Map(analysisManifest.items.map((item) => [item.scoreId, item]));
const interpretationIds = new Set<string>();
const standardizedPlaybackEndByInterpretation = new Map<string, number>();
for (const reference of catalog.references) {
  if (interpretationIds.has(reference.interpretationId)) {
    throw new Error(`duplicate reference ${reference.interpretationId}`);
  }
  interpretationIds.add(reference.interpretationId);
  const expectedObjectKey = `reference-audio/${reference.audio.sha256.toLowerCase()}`
    + path.extname(reference.audio.fileName).toLowerCase();
  if (reference.audio.objectKey !== expectedObjectKey) {
    throw new Error(`reference audio object key mismatch ${reference.interpretationId}`);
  }
  const scoreManifestItem = scores.get(reference.score.scoreId);
  if (scoreManifestItem?.sourceHash !== reference.score.sourceHash) {
    throw new Error(`reference score identity mismatch ${reference.interpretationId}`);
  }

  const detailPath = interpretationPath(reference.interpretationId);
  if (!existsSync(detailPath)) {
    throw new Error(`reference detail missing: ${reference.interpretationId}`);
  }
  const detail = JSON.parse(readFileSync(detailPath, "utf8")) as ScoreInterpretation;
  if (!validateInterpretation(detail)) {
    throw new Error(
      `reference detail schema mismatch ${reference.interpretationId}: ${JSON.stringify(validateInterpretation.errors)}`,
    );
  }
  if (
    detail.interpretationId !== reference.interpretationId
    || detail.score.scoreId !== reference.score.scoreId
    || detail.score.sourceHash !== reference.score.sourceHash
  ) {
    throw new Error(`reference detail identity mismatch ${reference.interpretationId}`);
  }

  const score = await loadCanonicalScore(scorePath(scoreManifestItem.scoreId));
  const fullRange = {
    start: { measureIndex: 0, offsetQuarter: { numerator: 0, denominator: 1 } },
    end: { measureIndex: score.measureDurations.length, offsetQuarter: { numerator: 0, denominator: 1 } },
  };
  const performanceScoreNotes = buildPerformanceScoreOnsets(score, fullRange, ["left", "right"])
    .flatMap((onset) => onset.notes);
  const canonicalRefs = new Set(performanceScoreNotes.map((note) => scoreNoteRefId(note.scoreRef)));
  const gestureRefs = new Set(performanceScoreNotes
    .filter((note) => note.ornament || note.graceNotes?.length)
    .map((note) => scoreNoteRefId(note.scoreRef)));

  let previousTick = Number.NEGATIVE_INFINITY;
  let previousTimeUs = Number.NEGATIVE_INFINITY;
  for (const anchor of detail.timeMap) {
    const tick = scorePositionToTimelineTick(score, anchor.scorePosition);
    if (tick <= previousTick || anchor.timeUs <= previousTimeUs) {
      throw new Error(`reference time map is not monotonic ${reference.interpretationId}`);
    }
    previousTick = tick;
    previousTimeUs = anchor.timeUs;
  }
  if (detail.timeMap.at(-1)!.timeUs > reference.audio.durationUs) {
    throw new Error(`reference time map exceeds audio duration ${reference.interpretationId}`);
  }
  for (const anchor of detail.timeMap) {
    const tick = scorePositionToTimelineTick(score, anchor.scorePosition);
    const inverseTick = interpolateScoreTickAtPerformanceTime(score, detail.timeMap, anchor.timeUs);
    const forwardTime = interpolatePerformanceTime(score, detail.timeMap, tick)?.timeUs;
    if (inverseTick == null || Math.abs(inverseTick - tick) > 0.001 || forwardTime !== anchor.timeUs) {
      throw new Error(`reference time map roundtrip mismatch ${reference.interpretationId}`);
    }
  }

  const expressionRefs = new Set<string>();
  for (const expression of detail.noteExpressions) {
    const refId = scoreNoteRefId(expression.scoreNoteRef);
    if (!canonicalRefs.has(refId) || expressionRefs.has(refId)) {
      throw new Error(`invalid score note expression ${reference.interpretationId}:${refId}`);
    }
    expressionRefs.add(refId);
    if (
      expression.kind === "performed"
      && (expression.onsetUs == null || expression.releaseUs == null || expression.releaseUs <= expression.onsetUs)
    ) {
      throw new Error(`invalid performed note timing ${reference.interpretationId}:${refId}`);
    }
    if (expression.kind === "ornament") {
      if (!gestureRefs.has(refId)) throw new Error(`unnotated ornament realization ${reference.interpretationId}:${refId}`);
      for (const realization of expression.realizations ?? []) {
        if (realization.releaseUs <= realization.onsetUs) {
          throw new Error(`invalid ornament timing ${reference.interpretationId}:${refId}`);
        }
      }
    }
  }

  let previousPedalTimeUs = Number.NEGATIVE_INFINITY;
  for (const point of detail.pedals.sustain) {
    if (point.timeUs <= previousPedalTimeUs || point.timeUs > reference.audio.durationUs) {
      throw new Error(`invalid sustain pedal timeline ${reference.interpretationId}`);
    }
    previousPedalTimeUs = point.timeUs;
  }

  const performedCount = detail.noteExpressions.filter((expression) => expression.kind === "performed").length;
  const ornamentCount = detail.noteExpressions.filter((expression) => expression.kind === "ornament").length;
  const coverage = detail.generation.coverage;
  if (
    coverage.scoreNotes !== canonicalRefs.size
    || coverage.matchedNotes !== performedCount
    || coverage.ornamentGestures !== ornamentCount
    || coverage.uncertainNotes !== canonicalRefs.size - performedCount - ornamentCount
    || Math.abs(coverage.scoreCoverage - (performedCount + ornamentCount) / canonicalRefs.size) > 1e-12
  ) {
    throw new Error(`reference coverage is stale ${reference.interpretationId}`);
  }
  if (!detail.generation.algorithmVersion.startsWith(MIDI_ALIGNMENT_ALGORITHM_VERSION)) {
    throw new Error(`reference alignment algorithm is stale ${reference.interpretationId}`);
  }
  if (detail.generation.dimensions.ornament != null && ornamentCount !== gestureRefs.size) {
    throw new Error(`reference ornament coverage incomplete ${reference.interpretationId}`);
  }

  if (detail.generation.evaluationId !== reference.interpretationId) {
    throw new Error(`reference evaluation identity mismatch ${reference.interpretationId}`);
  }
  const reportPath = evaluationPath(detail.generation.evaluationId);
  if (!existsSync(reportPath) || canonicalTextSha256(reportPath) !== detail.generation.evaluationSha256) {
    throw new Error(`reference evaluation hash mismatch ${reference.interpretationId}`);
  }
  const report = JSON.parse(readFileSync(reportPath, "utf8")) as ScoreInformedEvaluationReport;
  if (report.scoreId !== reference.score.scoreId || report.audioSha256 !== reference.audio.sha256) {
    throw new Error(`reference automatic evaluation identity mismatch ${reference.interpretationId}`);
  }
  const automaticValidation = deriveAutomatedPerformanceValidation({
    evaluation: report,
    coverage,
    noteExpressions: detail.noteExpressions,
    pedals: detail.pedals,
    notatedGestureCount: gestureRefs.size,
  });
  assertAutomatedPerformanceValidationConsistency(
    automaticValidation,
    detail.generation,
    reference.interpretationId,
  );

  const playbackNotes = buildInterpretationPlaybackNotes(score, fullRange, detail);
  if (
    playbackNotes.length === 0
    || playbackNotes.some((note) =>
      note.keyOffsetUs == null
      || note.keyOffsetUs <= note.onsetUs
      || note.keyOffsetUs > note.offsetUs)
  ) {
    throw new Error(`reference standardized playback is invalid ${reference.interpretationId}`);
  }
  const gestureGroupIds = new Set(score.noteGroups
    .filter((group) => group.notes.some((note) => note.ornament || note.graceNotes?.length))
    .map((group) => group.id));
  const playbackGroups = new Map<string, typeof playbackNotes>();
  for (const note of playbackNotes) {
    const key = `${note.scoreGroupId}:${note.scoreTick}`;
    const group = playbackGroups.get(key) ?? [];
    group.push(note);
    playbackGroups.set(key, group);
  }
  for (const group of playbackGroups.values()) {
    if (gestureGroupIds.has(group[0].scoreGroupId)) continue;
    if (Math.max(...group.map((note) => note.onsetUs)) !== Math.min(...group.map((note) => note.onsetUs))) {
      throw new Error(`non-uniform score-group onset leaked into playback ${reference.interpretationId}`);
    }
  }
  const onsetByTick = new Map<number, number>();
  for (const note of playbackNotes) {
    if (gestureGroupIds.has(note.scoreGroupId)) continue;
    onsetByTick.set(note.scoreTick, Math.min(onsetByTick.get(note.scoreTick) ?? note.onsetUs, note.onsetUs));
  }
  const orderedTicks = [...onsetByTick].sort((left, right) => left[0] - right[0]);
  const orderViolation = orderedTicks.find((entry, index) =>
    index > 0 && entry[1] < orderedTicks[index - 1][1]);
  if (orderViolation) {
    const index = orderedTicks.indexOf(orderViolation);
    const previous = orderedTicks[index - 1];
    throw new Error(
      `standardized playback score order is not monotonic ${reference.interpretationId}: `
      + `${previous[0]}@${previous[1]} -> ${orderViolation[0]}@${orderViolation[1]}`,
    );
  }
  if (Math.max(...playbackNotes.map((note) => note.offsetUs)) > reference.audio.durationUs) {
    throw new Error(`standardized playback exceeds audio duration ${reference.interpretationId}`);
  }
  standardizedPlaybackEndByInterpretation.set(
    reference.interpretationId,
    Math.max(...playbackNotes.map((note) => note.offsetUs)),
  );
}

const renderedInterpretationIds = new Set<string>();
const renderedAudioHashes = new Set<string>();
if (renderEngineRegistry.schemaVersion !== "1.0.0" || !Array.isArray(renderEngineRegistry.engines)) {
  throw new Error("render engine registry version is not supported");
}
const renderEngines = new Map<string, (typeof renderEngineRegistry.engines)[number]>();
for (const engine of renderEngineRegistry.engines) {
  if (
    renderEngines.has(engine.engineId)
    || !/^[a-z0-9][a-z0-9._-]*$/.test(engine.engineId)
    || !engine.rendererVersion
    || !/^sha256:[0-9A-F]{64}$/.test(engine.sampleManifestSha256)
    || !engine.source.name
    || !engine.source.version
    || !engine.source.license
  ) {
    throw new Error(`invalid or duplicate render engine identity ${engine.engineId}`);
  }
  renderEngines.set(engine.engineId, engine);
}
for (const render of renderedCatalog.renders) {
  if (renderedInterpretationIds.has(render.interpretationId)) {
    throw new Error(`duplicate rendered performance ${render.interpretationId}`);
  }
  renderedInterpretationIds.add(render.interpretationId);
  if (!interpretationIds.has(render.interpretationId)) {
    throw new Error(`rendered performance references unknown interpretation ${render.interpretationId}`);
  }
  const detailPath = interpretationPath(render.interpretationId);
  if (canonicalTextSha256(detailPath) !== render.interpretationSha256) {
    throw new Error(`rendered performance interpretation hash mismatch ${render.interpretationId}`);
  }
  if (!/^sha256:[0-9A-F]{64}$/.test(render.losslessAudioSha256)) {
    throw new Error(`invalid lossless render hash ${render.interpretationId}`);
  }
  const engine = renderEngines.get(render.engineId);
  if (
    engine?.rendererVersion !== render.rendererVersion
    || engine.sampleManifestSha256 !== render.sampleManifestSha256
    || JSON.stringify(engine.source) !== JSON.stringify(render.source)
  ) {
    throw new Error(`rendered performance engine identity mismatch ${render.interpretationId}`);
  }
  const extension = path.extname(render.audio.fileName).toLowerCase();
  const expectedObjectKey = `rendered-performance/${render.audio.sha256.toLowerCase()}${extension}`;
  if (render.audio.objectKey !== expectedObjectKey) {
    throw new Error(`rendered performance object key mismatch ${render.interpretationId}`);
  }
  const expectedFormat = new Map([
    [".m4a", "audio/mp4"],
    [".mp3", "audio/mpeg"],
    [".wav", "audio/wav"],
    [".flac", "audio/flac"],
    [".ogg", "audio/ogg"],
  ]).get(extension);
  if (render.audio.format !== expectedFormat) {
    throw new Error(`rendered performance format mismatch ${render.interpretationId}`);
  }
  if (renderedAudioHashes.has(render.audio.sha256)) {
    throw new Error(`duplicate rendered performance audio hash ${render.interpretationId}`);
  }
  renderedAudioHashes.add(render.audio.sha256);
  const localAudioPath = path.join(renderedPerformanceAudioDirectory, render.audio.fileName);
  if (
    existsSync(localAudioPath)
    && createHash("sha256").update(readFileSync(localAudioPath)).digest("hex").toUpperCase()
      !== render.audio.sha256
  ) {
    throw new Error(`local rendered performance audio hash mismatch ${render.interpretationId}`);
  }
  const playbackEndUs = standardizedPlaybackEndByInterpretation.get(render.interpretationId);
  if (playbackEndUs == null || playbackEndUs > render.audio.durationUs) {
    throw new Error(`rendered performance audio is shorter than its timeline ${render.interpretationId}`);
  }
}
const missingRenderedInterpretations = [...interpretationIds]
  .filter((interpretationId) => !renderedInterpretationIds.has(interpretationId));
if (missingRenderedInterpretations.length > 0) {
  throw new Error(
    `missing rendered performances: ${missingRenderedInterpretations.join(", ")}`,
  );
}

console.log(
  `Performance reference validation passed: ${catalog.references.length} reference(s), `
  + `${renderedCatalog.renders.length} rendered performance(s)`,
);
