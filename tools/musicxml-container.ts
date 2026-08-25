import { JSDOM } from "jsdom";

export interface MusicXmlArchiveEntry {
  path: string;
  isDirectory: boolean;
}

export function musicXmlContainerRootPath(containerXml: string): string | null {
  if (!containerXml.trim()) return null;
  try {
    const document = new JSDOM(containerXml, { contentType: "application/xml" }).window.document;
    const rootFile = Array.from(document.getElementsByTagNameNS("*", "rootfile"))
      .find((element) => element.hasAttribute("full-path"));
    return rootFile?.getAttribute("full-path")?.trim() || null;
  } catch {
    return null;
  }
}

export function fallbackMusicXmlRootPath(entries: MusicXmlArchiveEntry[]): string | null {
  const candidates = entries.filter((entry) => {
    const normalized = entry.path.replaceAll("\\", "/").toLowerCase();
    return !entry.isDirectory
      && (normalized.endsWith(".musicxml") || normalized.endsWith(".xml"))
      && normalized !== "meta-inf/container.xml";
  });
  if (candidates.length > 1) {
    throw new Error("MXL contains multiple score candidates; the root score is ambiguous");
  }
  return candidates[0]?.path ?? null;
}
