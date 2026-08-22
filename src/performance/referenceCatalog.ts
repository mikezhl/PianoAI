import { resolveAppAssetUrl } from "../lib/appUrl";
import type {
  RenderedPerformanceAudio,
  RenderedPerformanceAudioEvidence,
  RenderedPerformanceCatalog,
  ReferenceInterpretation,
  ReferenceInterpretationCatalog,
  ReferenceInterpretationCatalogEntry,
  ScoreInterpretation,
  ScoreIdentity,
} from "./types";

const REFERENCE_CATALOG_URL = resolveAppAssetUrl("/data/performances/catalog.json");
const RENDERED_PERFORMANCE_CATALOG_URL = resolveAppAssetUrl("/data/performances/rendered-catalog.json");
const REMOTE_REFERENCE_AUDIO_BASE_URL = typeof __REFERENCE_AUDIO_BASE_URL__ === "string"
  ? __REFERENCE_AUDIO_BASE_URL__
  : "";

export function referenceInterpretationUrl(interpretationId: string): string {
  return resolveAppAssetUrl(`/data/performances/interpretations/${encodeURIComponent(interpretationId)}.json`);
}

export function referenceAudioUrl(
  audio: ReferenceInterpretationCatalogEntry["audio"],
  remoteBaseUrl = REMOTE_REFERENCE_AUDIO_BASE_URL,
): string {
  if (!remoteBaseUrl) {
    return resolveAppAssetUrl(`/__reference_audio__/${encodeURIComponent(audio.fileName)}`);
  }
  const encodedObjectKey = audio.objectKey.split("/").map(encodeURIComponent).join("/");
  return `${remoteBaseUrl.replace(/\/+$/, "")}/${encodedObjectKey}`;
}

export function renderedPerformanceAudioUrl(
  audio: RenderedPerformanceAudioEvidence,
  remoteBaseUrl = REMOTE_REFERENCE_AUDIO_BASE_URL,
): string {
  if (!remoteBaseUrl) {
    return resolveAppAssetUrl(`/__rendered_performance__/${encodeURIComponent(audio.fileName)}`);
  }
  const encodedObjectKey = audio.objectKey.split("/").map(encodeURIComponent).join("/");
  return `${remoteBaseUrl.replace(/\/+$/, "")}/${encodedObjectKey}`;
}

export type ResolvedReferenceCatalogEntry = ReferenceInterpretationCatalogEntry & {
  renderedAudio?: RenderedPerformanceAudio;
};

export async function loadReferenceCatalogEntries(
  score: ScoreIdentity,
  signal?: AbortSignal,
): Promise<ResolvedReferenceCatalogEntry[]> {
  const [referenceResponse, renderedResponse] = await Promise.all([
    fetch(REFERENCE_CATALOG_URL, { signal }),
    fetch(RENDERED_PERFORMANCE_CATALOG_URL, { signal }),
  ]);
  if (!referenceResponse.ok) {
    throw new Error(`参考演绎目录加载失败（${referenceResponse.status}）`);
  }
  if (!renderedResponse.ok) {
    throw new Error(`标准化演绎音频目录加载失败（${renderedResponse.status}）`);
  }
  const catalog = await referenceResponse.json() as ReferenceInterpretationCatalog;
  const renderedCatalog = await renderedResponse.json() as RenderedPerformanceCatalog;
  if (catalog.schemaVersion !== "2.1.0" || !Array.isArray(catalog.references)) {
    throw new Error("参考演绎目录格式不受支持");
  }
  if (renderedCatalog.schemaVersion !== "1.0.0" || !Array.isArray(renderedCatalog.renders)) {
    throw new Error("标准化演绎音频目录格式不受支持");
  }
  const renderedByInterpretation = new Map(renderedCatalog.renders.map((render) => [
    render.interpretationId,
    {
      ...render.audio,
      url: renderedPerformanceAudioUrl(render.audio),
    },
  ]));
  return catalog.references
    .filter((reference) =>
      reference.score.scoreId === score.scoreId
      && reference.score.sourceHash === score.sourceHash,
    )
    .map((reference) => ({
      ...reference,
      renderedAudio: renderedByInterpretation.get(reference.interpretationId),
    }));
}

export async function loadReferenceInterpretation(
  reference: ResolvedReferenceCatalogEntry,
  signal?: AbortSignal,
): Promise<ReferenceInterpretation> {
  const interpretationUrl = referenceInterpretationUrl(reference.interpretationId);
  const response = await fetch(interpretationUrl, { signal });
  if (!response.ok) {
    throw new Error(`参考演绎详情加载失败（${response.status}）`);
  }
  const detail = await response.json() as ScoreInterpretation;
  if (
    detail.schemaVersion !== "2.1.0"
    || detail.interpretationId !== reference.interpretationId
    || detail.score.scoreId !== reference.score.scoreId
    || detail.score.sourceHash !== reference.score.sourceHash
  ) {
    throw new Error("参考演绎详情身份不匹配");
  }
  return {
    ...reference,
    ...detail,
    audio: {
      ...reference.audio,
      url: referenceAudioUrl(reference.audio),
    },
  };
}
