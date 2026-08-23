import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { tickBoundsToScoreRange } from "../../src/lib/scoreIdentity";
import { buildInterpretationPlaybackNotes } from "../../src/performance/interpretationPlayback";
import type {
  ReferenceInterpretationCatalog,
  RenderedPerformanceCatalog,
  RenderedPerformanceCatalogEntry,
  ScoreInterpretation,
} from "../../src/performance/types";
import {
  cacheDirectory,
  interpretationPath,
  performanceCatalogPath,
  projectRoot,
  renderEngineRegistryPath,
  renderedPerformanceAudioDirectory,
  renderedPerformanceCatalogPath,
  scorePath,
} from "../project-paths";
import { loadCanonicalScore } from "./canonical-score";
import { canonicalTextSha256 } from "./content-hash";
import { findPythonCommand } from "./python-launcher";
import { acousticNoteOffsetUs } from "./sustain-timing";

const ENGINE_ID = "pianoai-salamander-16-layer-offline";
const RENDERER_VERSION = "1.2.0";
const SOURCE_NAME =
  "Salamander Grand Piano V3 by Alexander Holm (@audio-samples MP3)";
const SOURCE_VERSION = "1.0.5";
const SOURCE_LICENSE = "CC BY 3.0";
const PACKAGE_LICENSE = "MIT";
const AUDIO_SAMPLE_PACKAGES = [
  "piano-mp3-harmonics",
  "piano-mp3-pedals",
  "piano-mp3-release",
  ...Array.from(
    { length: 16 },
    (_, index) => `piano-mp3-velocity${index + 1}`,
  ).filter((packageName) => packageName !== "piano-mp3-velocity8"),
];

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function sha256(filePath: string): string {
  return createHash("sha256")
    .update(readFileSync(filePath))
    .digest("hex")
    .toUpperCase();
}

function writeJson(filePath: string, value: unknown): void {
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function run(command: string, args: string[], label: string): void {
  console.log(`[performance-render] ${label}`);
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    stdio: "inherit",
    shell: false,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${label} failed with exit code ${result.status ?? "unknown"}`,
    );
  }
}

function buildSampleManifest(sampleRoot: string, bundledVelocity8Root: string) {
  const packages = AUDIO_SAMPLE_PACKAGES.map((packageName) => {
    const packageDirectory = path.join(sampleRoot, packageName);
    const packageJsonPath = path.join(packageDirectory, "package.json");
    const licensePath = path.join(packageDirectory, "LICENSE");
    if (!existsSync(packageJsonPath) || !existsSync(licensePath)) {
      throw new Error(
        `Missing offline render source ${packageName}. Run npm ci or pass --sample-root.`,
      );
    }
    const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8")) as {
      name?: string;
      version?: string;
      license?: string;
    };
    if (
      packageJson.version !== SOURCE_VERSION ||
      packageJson.license !== PACKAGE_LICENSE
    ) {
      throw new Error(`Unsupported sample package identity: ${packageName}`);
    }
    const audioDirectory = path.join(packageDirectory, "audio");
    const files = readdirSync(audioDirectory, { withFileTypes: true })
      .filter(
        (entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".mp3"),
      )
      .map((entry) => ({
        path: `${packageName}/audio/${entry.name}`,
        sha256: sha256(path.join(audioDirectory, entry.name)),
      }))
      .sort((left, right) => left.path.localeCompare(right.path));
    if (files.length === 0)
      throw new Error(`Sample package is empty: ${packageName}`);
    return {
      name: packageJson.name,
      version: packageJson.version,
      license: packageJson.license,
      licenseSha256: sha256(licensePath),
      files,
    };
  });
  const bundledVelocity8Files = readdirSync(bundledVelocity8Root, {
    withFileTypes: true,
  })
    .filter(
      (entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".mp3"),
    )
    .map((entry) => ({
      path: `src/assets/piano/salamander-v8/${entry.name}`,
      sha256: sha256(path.join(bundledVelocity8Root, entry.name)),
    }))
    .sort((left, right) => left.path.localeCompare(right.path));
  if (bundledVelocity8Files.length === 0) {
    throw new Error("Bundled velocity-8 render source is empty");
  }
  packages.push({
    name: "@audio-samples/piano-mp3-velocity8",
    version: SOURCE_VERSION,
    license: PACKAGE_LICENSE,
    licenseSha256: canonicalTextSha256(
      path.join(bundledVelocity8Root, "LICENSE"),
    ).slice("sha256:".length),
    files: bundledVelocity8Files,
  });
  packages.sort((left, right) =>
    String(left.name).localeCompare(String(right.name)),
  );
  return {
    schemaVersion: "1.0.0",
    engineId: ENGINE_ID,
    source: {
      name: SOURCE_NAME,
      version: SOURCE_VERSION,
      license: SOURCE_LICENSE,
    },
    packages,
  };
}

function probeAudio(filePath: string): {
  durationUs: number;
  sampleRate: number;
  channels: number;
} {
  const result = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "a:0",
      "-show_entries",
      "format=duration:stream=sample_rate,channels",
      "-of",
      "json",
      filePath,
    ],
    { cwd: projectRoot, encoding: "utf8", shell: false },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`ffprobe failed for ${filePath}`);
  const probe = JSON.parse(result.stdout) as {
    format?: { duration?: string };
    streams?: Array<{ sample_rate?: string; channels?: number }>;
  };
  const durationSeconds = Number(probe.format?.duration);
  const sampleRate = Number(probe.streams?.[0]?.sample_rate);
  const channels = Number(probe.streams?.[0]?.channels);
  if (
    !Number.isFinite(durationSeconds) ||
    !Number.isInteger(sampleRate) ||
    !Number.isInteger(channels)
  ) {
    throw new Error(`ffprobe returned incomplete audio facts for ${filePath}`);
  }
  return {
    durationUs: Math.round(durationSeconds * 1_000_000),
    sampleRate,
    channels,
  };
}

async function renderInterpretation(interpretationId: string): Promise<void> {
  const referenceCatalog = JSON.parse(
    readFileSync(performanceCatalogPath, "utf8"),
  ) as ReferenceInterpretationCatalog;
  const reference = referenceCatalog.references.find(
    (item) => item.interpretationId === interpretationId,
  );
  if (!reference)
    throw new Error(`Unknown reference interpretation: ${interpretationId}`);

  const interpretationFilePath = interpretationPath(interpretationId);
  const interpretation = JSON.parse(
    readFileSync(interpretationFilePath, "utf8"),
  ) as ScoreInterpretation;
  if (
    interpretation.interpretationId !== interpretationId ||
    interpretation.score.scoreId !== reference.score.scoreId ||
    interpretation.score.sourceHash !== reference.score.sourceHash
  ) {
    throw new Error(`Interpretation identity mismatch: ${interpretationId}`);
  }

  const score = await loadCanonicalScore(scorePath(reference.score.scoreId));
  const fullRange = tickBoundsToScoreRange(score, 0, score.totalTicks);
  const notes = buildInterpretationPlaybackNotes(
    score,
    fullRange,
    interpretation,
  );
  if (notes.length === 0)
    throw new Error(
      `Interpretation has no standardized playback notes: ${interpretationId}`,
    );
  const timelineEndUs = Math.max(
    ...notes.map((note) => note.offsetUs),
    interpretation.timeMap.at(-1)?.timeUs ?? 0,
    interpretation.pedals.sustain.at(-1)?.timeUs ?? 0,
  );
  const useValidatedSustain =
    interpretation.generation.status === "automatically-validated" &&
    interpretation.generation.dimensions.pedal != null;
  const renderedNotes = notes.map((note) => {
    const keyOffsetUs = note.keyOffsetUs ?? note.offsetUs;
    return {
      ...note,
      keyOffsetUs,
      acousticOffsetUs: Math.max(
        note.offsetUs,
        useValidatedSustain
          ? acousticNoteOffsetUs(
              keyOffsetUs,
              interpretation.pedals.sustain,
              timelineEndUs,
            )
          : keyOffsetUs,
      ),
    };
  });

  const sampleRoot = path.resolve(
    argument("--sample-root") ??
      path.join(projectRoot, "node_modules", "@audio-samples"),
  );
  const bundledVelocity8Root = path.join(
    projectRoot,
    "src",
    "assets",
    "piano",
    "salamander-v8",
  );
  const renderCacheDirectory = path.join(
    cacheDirectory,
    "performance-renders",
    interpretationId,
  );
  mkdirSync(renderCacheDirectory, { recursive: true });
  mkdirSync(renderedPerformanceAudioDirectory, { recursive: true });

  const eventPath = path.join(renderCacheDirectory, "standardized-events.json");
  const sampleManifestPath = path.join(
    renderCacheDirectory,
    "sample-manifest.json",
  );
  const wavPath = path.join(renderCacheDirectory, `${interpretationId}.wav`);
  const workPath = path.join(renderCacheDirectory, `${interpretationId}.f32`);
  const finalAudioPath = path.join(
    renderedPerformanceAudioDirectory,
    `${interpretationId}.m4a`,
  );
  writeJson(eventPath, {
    schemaVersion: "1.0.0",
    scoreId: reference.score.scoreId,
    interpretationId,
    timelineOriginUs: 0,
    timelineEndUs,
    notes: renderedNotes,
    pedals: interpretation.pedals.sustain,
  });
  writeJson(
    sampleManifestPath,
    buildSampleManifest(sampleRoot, bundledVelocity8Root),
  );
  const sampleManifestSha256 = canonicalTextSha256(sampleManifestPath);
  const engineRegistry = JSON.parse(
    readFileSync(renderEngineRegistryPath, "utf8"),
  ) as {
    schemaVersion: string;
    engines: Array<{
      engineId: string;
      rendererVersion: string;
      sampleManifestSha256: string;
      source: { name: string; version: string; license: string };
    }>;
  };
  const registeredEngine = engineRegistry.engines.find(
    (engine) => engine.engineId === ENGINE_ID,
  );
  if (
    engineRegistry.schemaVersion !== "1.0.0" ||
    registeredEngine?.rendererVersion !== RENDERER_VERSION ||
    registeredEngine.sampleManifestSha256 !== sampleManifestSha256 ||
    JSON.stringify(registeredEngine.source) !==
      JSON.stringify({
        name: SOURCE_NAME,
        version: SOURCE_VERSION,
        license: SOURCE_LICENSE,
      })
  ) {
    throw new Error(
      `Offline render source does not match the registered engine identity: ${ENGINE_ID} ` +
        `(sample manifest ${sampleManifestSha256})`,
    );
  }

  const python = findPythonCommand(["numpy"]);
  run(
    python.command,
    [
      ...python.argsPrefix,
      path.join(
        projectRoot,
        "tools",
        "performance",
        "render-standardized-performance.py",
      ),
      "--events",
      eventPath,
      "--sample-root",
      sampleRoot,
      "--velocity8-root",
      bundledVelocity8Root,
      "--wav-output",
      wavPath,
      "--work-file",
      workPath,
    ],
    "render lossless intermediate",
  );
  const losslessAudioSha256 = `sha256:${sha256(wavPath)}`;
  run(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      "-fflags",
      "+bitexact",
      "-i",
      wavPath,
      "-map_metadata",
      "-1",
      "-flags:a",
      "+bitexact",
      "-codec:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      finalAudioPath,
    ],
    "encode M4A/AAC delivery audio",
  );

  const audioFacts = probeAudio(finalAudioPath);
  const audioSha256 = sha256(finalAudioPath);
  const record: RenderedPerformanceCatalogEntry = {
    interpretationId,
    engineId: ENGINE_ID,
    rendererVersion: RENDERER_VERSION,
    interpretationSha256: canonicalTextSha256(interpretationFilePath),
    sampleManifestSha256,
    losslessAudioSha256,
    source: {
      name: SOURCE_NAME,
      version: SOURCE_VERSION,
      license: SOURCE_LICENSE,
    },
    audio: {
      fileName: path.basename(finalAudioPath),
      objectKey: `rendered-performance/${audioSha256.toLowerCase()}.m4a`,
      sha256: audioSha256,
      durationUs: audioFacts.durationUs,
      format: "audio/mp4",
      sampleRate: audioFacts.sampleRate,
      channels: audioFacts.channels,
      storage: "cloudflare-r2",
    },
  };

  const renderedCatalog = JSON.parse(
    readFileSync(renderedPerformanceCatalogPath, "utf8"),
  ) as RenderedPerformanceCatalog;
  const renders = renderedCatalog.renders.filter(
    (item) => item.interpretationId !== interpretationId,
  );
  renders.push(record);
  renders.sort((left, right) =>
    left.interpretationId.localeCompare(right.interpretationId),
  );
  writeJson(renderedPerformanceCatalogPath, {
    schemaVersion: "1.0.0",
    renders,
  });

  if (existsSync(workPath)) unlinkSync(workPath);
  if (!process.argv.includes("--keep-wav") && existsSync(wavPath))
    unlinkSync(wavPath);
  console.log(`[performance-render] audio: ${finalAudioPath}`);
  console.log(`[performance-render] object key: ${record.audio.objectKey}`);
}

const requestedInterpretationId =
  argument("--reference") ?? argument("--interpretation");
const renderAll = process.argv.includes("--all");
if (Boolean(requestedInterpretationId) === renderAll) {
  throw new Error(
    "Usage: npm run performance:render -- --reference <interpretation-id> | --all",
  );
}
const interpretationIds = renderAll
  ? (
      JSON.parse(
        readFileSync(performanceCatalogPath, "utf8"),
      ) as ReferenceInterpretationCatalog
    ).references.map((reference) => reference.interpretationId)
  : [requestedInterpretationId!];
for (const interpretationId of interpretationIds) {
  await renderInterpretation(interpretationId);
}
