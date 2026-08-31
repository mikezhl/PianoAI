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

interface ReferenceCatalogPayload {
  catalog: ReferenceInterpretationCatalog;
  renderedCatalog: RenderedPerformanceCatalog;
}

let catalogPayloadPromise: Promise<ReferenceCatalogPayload> | null = null;
const referenceEntriesCache = new Map<string, Promise<ResolvedReferenceCatalogEntry[]>>();
const interpretationCache = new Map<string, Promise<ReferenceInterpretation>>();
const MAX_CACHED_INTERPRETATIONS = 8;

function scoreCacheKey(score: ScoreIdentity): string {
  return `${score.scoreId}:${score.sourceHash}`;
}

function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  return new Promise<T>((resolve, reject) => {
    const handleAbort = () => reject(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", handleAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", handleAbort));
  });
}

function loadReferenceCatalogPayload(): Promise<ReferenceCatalogPayload> {
  if (catalogPayloadPromise) return catalogPayloadPromise;
  catalogPayloadPromise = Promise.all([
    fetch(REFERENCE_CATALOG_URL),
    fetch(RENDERED_PERFORMANCE_CATALOG_URL),
  ]).then(async ([referenceResponse, renderedResponse]) => {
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
    return { catalog, renderedCatalog };
  }).catch((error) => {
    catalogPayloadPromise = null;
    throw error;
  });
  return catalogPayloadPromise;
}

export function clearReferenceDataCache(): void {
  catalogPayloadPromise = null;
  referenceEntriesCache.clear();
  interpretationCache.clear();
}

function cacheInterpretation(
  interpretationId: string,
  promise: Promise<ReferenceInterpretation>,
): Promise<ReferenceInterpretation> {
  interpretationCache.delete(interpretationId);
  interpretationCache.set(interpretationId, promise);
  while (interpretationCache.size > MAX_CACHED_INTERPRETATIONS) {
    const oldestId = interpretationCache.keys().next().value;
    if (oldestId == null) break;
    interpretationCache.delete(oldestId);
  }
  return promise;
}

export async function loadReferenceCatalogEntries(
  score: ScoreIdentity,
  signal?: AbortSignal,
): Promise<ResolvedReferenceCatalogEntry[]> {
  const key = scoreCacheKey(score);
  let entriesPromise = referenceEntriesCache.get(key);
  if (!entriesPromise) {
    entriesPromise = loadReferenceCatalogPayload().then(({ catalog, renderedCatalog }) => {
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
    }).catch((error) => {
      referenceEntriesCache.delete(key);
      throw error;
    });
    referenceEntriesCache.set(key, entriesPromise);
  }
  return abortable(entriesPromise, signal);
}

export async function loadReferenceInterpretation(
  reference: ResolvedReferenceCatalogEntry,
  signal?: AbortSignal,
): Promise<ReferenceInterpretation> {
  let interpretationPromise = interpretationCache.get(reference.interpretationId);
  if (interpretationPromise) {
    cacheInterpretation(reference.interpretationId, interpretationPromise);
  } else {
    interpretationPromise = fetch(referenceInterpretationUrl(reference.interpretationId))
      .then(async (response) => {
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
      }).catch((error) => {
        if (interpretationCache.get(reference.interpretationId) === interpretationPromise) {
          interpretationCache.delete(reference.interpretationId);
        }
        throw error;
      });
    cacheInterpretation(reference.interpretationId, interpretationPromise);
  }
  return abortable(interpretationPromise, signal);
}
