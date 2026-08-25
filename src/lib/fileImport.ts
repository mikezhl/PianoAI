const MAX_TEXT_SCORE_BYTES = 12 * 1024 * 1024;
const MAX_MXL_BYTES = 20 * 1024 * 1024;
const MAX_MXL_ENTRY_COUNT = 256;
const MAX_CONTAINER_BYTES = 128 * 1024;
const UNSUPPORTED_JUMP_ATTRIBUTES = ["dacapo", "dalsegno", "tocoda", "fine", "segno", "coda"];

interface ZipTextEntry {
  async: (type: "text") => Promise<string>;
  _data?: {
    uncompressedSize?: number;
  };
}

interface ScoreFileSource {
  name: string;
  size: number;
  text: () => Promise<string>;
  arrayBuffer: () => Promise<ArrayBuffer>;
}

function isMxlFileName(fileName: string): boolean {
  return fileName.toLowerCase().endsWith(".mxl");
}

function assertWithinBytes(size: number, maxBytes: number, message: string): void {
  if (size > maxBytes) {
    throw new Error(message);
  }
}

function textByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

async function readZipText(entry: ZipTextEntry, maxBytes: number, message: string): Promise<string> {
  const uncompressedSize = entry._data?.uncompressedSize;
  if (typeof uncompressedSize === "number" && Number.isFinite(uncompressedSize)) {
    assertWithinBytes(uncompressedSize, maxBytes, message);
  }

  const text = await entry.async("text");
  assertWithinBytes(textByteLength(text), maxBytes, message);
  return text;
}

function findRootFilePath(containerXml: string): string | null {
  const doc = new DOMParser().parseFromString(containerXml, "application/xml");
  const rootfile = Array.from(doc.getElementsByTagNameNS("*", "rootfile")).find((element) =>
    element.hasAttribute("full-path"),
  );
  return rootfile?.getAttribute("full-path") ?? null;
}

function directChildren(parent: Element, localName: string): Element[] {
  return Array.from(parent.children).filter((child) => child.localName === localName);
}

function assertSupportedPracticeImport(xml: string): void {
  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (document.getElementsByTagNameNS("*", "parsererror").length > 0) {
    throw new Error("MusicXML 文件格式无效，请检查文件是否完整。");
  }

  const root = document.documentElement;
  if (root.localName !== "score-partwise") {
    throw new Error("当前仅支持 score-partwise 格式的单一钢琴声部谱面。");
  }

  const parts = directChildren(root, "part");
  if (parts.length !== 1) {
    throw new Error(`当前仅支持单一钢琴声部，此文件包含 ${parts.length} 个声部。`);
  }

  if (document.getElementsByTagNameNS("*", "ending").length > 0) {
    throw new Error("当前不支持一房子、二房子等 ending 反复结构，请先在制谱软件中展开谱面。");
  }
  if (document.getElementsByTagNameNS("*", "measure-repeat").length > 0) {
    throw new Error("当前不支持小节重复记号，请先在制谱软件中展开谱面。");
  }
  if (
    document.getElementsByTagNameNS("*", "segno").length > 0
    || document.getElementsByTagNameNS("*", "coda").length > 0
    || Array.from(document.getElementsByTagNameNS("*", "sound")).some((sound) =>
      UNSUPPORTED_JUMP_ATTRIBUTES.some((attribute) => sound.hasAttribute(attribute)))
  ) {
    throw new Error("当前不支持 D.C.、D.S.、Segno 或 Coda 跳转，请先在制谱软件中展开谱面。");
  }

  let openForwardRepeat: number | null = null;
  const measures = directChildren(parts[0], "measure");
  for (let measureIndex = 0; measureIndex < measures.length; measureIndex += 1) {
    const repeats = Array.from(measures[measureIndex].getElementsByTagNameNS("*", "repeat"));
    const forwardRepeats = repeats.filter((repeat) => repeat.getAttribute("direction") === "forward");
    const backwardRepeats = repeats.filter((repeat) => repeat.getAttribute("direction") === "backward");
    if (forwardRepeats.length > 1 || backwardRepeats.length > 1) {
      throw new Error("当前仅支持每个位置一个简单反复记号。");
    }
    if (forwardRepeats.length > 0 && backwardRepeats.length > 0) {
      throw new Error("当前不支持在同一小节同时结束并开始新的反复，请先展开谱面。");
    }
    if (forwardRepeats.length > 0) {
      if (openForwardRepeat != null) {
        throw new Error("当前不支持嵌套反复，请先在制谱软件中展开谱面。");
      }
      openForwardRepeat = measureIndex;
    }
    if (backwardRepeats.length > 0) {
      const repeat = backwardRepeats[0];
      const times = repeat.getAttribute("times");
      if ((times && times !== "2") || repeat.hasAttribute("after-jump")) {
        throw new Error("当前仅支持默认演奏两遍的简单反复，请先展开其他反复次数。");
      }
      openForwardRepeat = null;
    }
  }
  if (openForwardRepeat != null) {
    throw new Error("谱面中的反复起点没有对应的反复终点。");
  }
}

async function readScoreXmlFromSource(source: ScoreFileSource): Promise<string> {
  if (!isMxlFileName(source.name)) {
    assertWithinBytes(source.size, MAX_TEXT_SCORE_BYTES, "谱面文件超过 12MB");
    return source.text();
  }

  assertWithinBytes(source.size, MAX_MXL_BYTES, "MXL 文件超过 20MB");

  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(await source.arrayBuffer());
  const paths = Object.keys(zip.files);
  if (paths.length > MAX_MXL_ENTRY_COUNT) {
    throw new Error("MXL 文件内容过多");
  }

  const container = zip.file("META-INF/container.xml");
  let scorePath: string | null = null;

  if (container) {
    scorePath = findRootFilePath(await readZipText(container, MAX_CONTAINER_BYTES, "MXL 容器描述过大"));
  }

  if (!scorePath) {
    const scoreCandidates = paths.filter((path) => {
      const lower = path.toLowerCase();
      return !zip.files[path].dir
        && (lower.endsWith(".musicxml") || lower.endsWith(".xml"))
        && lower !== "meta-inf/container.xml";
    });
    if (scoreCandidates.length > 1) {
      throw new Error("MXL 文件包含多个候选谱面，无法确定主谱。");
    }
    scorePath = scoreCandidates[0] ?? null;
  }

  if (!scorePath) {
    throw new Error("MXL 文件中没有找到 MusicXML 谱面");
  }

  const scoreFile = zip.file(scorePath);
  if (!scoreFile) {
    throw new Error("MXL 文件中的谱面路径无效");
  }

  return readZipText(scoreFile, MAX_TEXT_SCORE_BYTES, "MXL 解压后的谱面超过 12MB");
}

export async function readScoreXmlFromFile(file: File): Promise<string> {
  const xml = await readScoreXmlFromSource(file);
  assertSupportedPracticeImport(xml);
  return xml;
}

export async function readScoreXmlFromUrl(url: string, fileName: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("预设谱加载失败");
  }

  const bytes = await response.arrayBuffer();
  return readScoreXmlFromSource({
    name: fileName,
    size: bytes.byteLength,
    text: () => Promise.resolve(new TextDecoder().decode(bytes)),
    arrayBuffer: () => Promise.resolve(bytes.slice(0)),
  });
}
