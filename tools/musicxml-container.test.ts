import { describe, expect, it } from "vitest";
import {
  fallbackMusicXmlRootPath,
  musicXmlContainerRootPath,
} from "./musicxml-container";

describe("MusicXML container resolution", () => {
  it("parses a namespaced rootfile and decodes its path", () => {
    expect(musicXmlContainerRootPath(`
      <container xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile media-type="application/vnd.recordare.musicxml+xml" full-path="scores/A&amp;B.musicxml" />
        </rootfiles>
      </container>
    `)).toBe("scores/A&B.musicxml");
  });

  it("returns null for a malformed container", () => {
    expect(musicXmlContainerRootPath("<container><rootfile")).toBeNull();
  });

  it("accepts one MusicXML fallback and rejects ambiguous archives", () => {
    expect(fallbackMusicXmlRootPath([
      { path: "META-INF/container.xml", isDirectory: false },
      { path: "score.musicxml", isDirectory: false },
    ])).toBe("score.musicxml");
    expect(() => fallbackMusicXmlRootPath([
      { path: "first.musicxml", isDirectory: false },
      { path: "second.xml", isDirectory: false },
    ])).toThrow("multiple score candidates");
  });
});
