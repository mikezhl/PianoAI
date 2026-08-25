import { readFileSync } from "node:fs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { parseMusicXml } from "./musicXml";
import { buildScorePlaybackSteps, getSelectedIds, selectGroup } from "./practice";
import { buildUnfoldedScore } from "./scoreUnfold";

async function loadScore(fileName: string) {
  const archive = await JSZip.loadAsync(readFileSync(`data/scores/${fileName}`));
  const container = await archive.file("META-INF/container.xml")!.async("text");
  const document = new DOMParser().parseFromString(container, "application/xml");
  const scorePath = document.getElementsByTagNameNS("*", "rootfile")[0]?.getAttribute("full-path");
  if (!scorePath) throw new Error(`Missing score path for ${fileName}`);
  const xml = await archive.file(scorePath)!.async("text");
  return parseMusicXml(xml, fileName);
}

describe("unfolded score display", () => {
  it("returns the canonical score when playback order is already linear", async () => {
    const score = await loadScore("chopin-nocturne-op9-no2.mxl");
    expect(buildUnfoldedScore(score)).toBe(score);
  });

  it("expands written repeats into unique display measures and groups", async () => {
    const score = await loadScore("chopin-waltz-a-minor.mxl");
    const unfolded = buildUnfoldedScore(score);

    expect(score.measureStarts).toHaveLength(57);
    expect(unfolded.measureStarts).toHaveLength(81);
    expect(unfolded.totalTicks).toBe(score.timelineTotalTicks);
    expect(unfolded.xml).not.toContain("<repeat");
    expect(unfolded.xml.match(/第 [12] 遍/g)).toHaveLength(4);
    expect(new Set(unfolded.noteGroups.map((group) => group.id)).size).toBe(
      unfolded.noteGroups.length,
    );
    expect(buildScorePlaybackSteps(unfolded).every((step, index, steps) =>
      index === 0 || step.timelineTick >= steps[index - 1].timelineTick)).toBe(true);

    const repeatedGroups = unfolded.noteGroups.filter((group) =>
      group.notes[0]?.scoreRef.measureIndex === 17
      && group.hand === "right"
      && group.startTick === 0);
    expect(repeatedGroups.map((group) => group.notes[0].scoreRef.playbackOccurrence)).toEqual([0, 1]);
    expect(repeatedGroups[0].absoluteTick).not.toBe(repeatedGroups[1].absoluteTick);
    expect(repeatedGroups[0].id).not.toBe(repeatedGroups[1].id);

    const selection = selectGroup(
      unfolded,
      { range: null, loopIndex: 0 },
      repeatedGroups[1].id,
      false,
    );
    expect(getSelectedIds(unfolded, selection)).toEqual([repeatedGroups[1].id]);
  });

  it("restores inherited attributes when a repeated pass jumps backward", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <score-partwise version="4.0">
        <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
        <part id="P1">
          <measure number="1">
            <attributes>
              <divisions>1</divisions>
              <key><fifths>0</fifths></key>
              <time><beats>4</beats><beat-type>4</beat-type></time>
              <staves>2</staves>
              <clef number="1"><sign>G</sign><line>2</line></clef>
              <clef number="2"><sign>F</sign><line>4</line></clef>
            </attributes>
            <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><staff>1</staff></note>
          </measure>
          <measure number="2">
            <barline location="left"><repeat direction="forward"/></barline>
            <note><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><staff>1</staff></note>
          </measure>
          <measure number="3">
            <attributes><key><fifths>1</fifths></key></attributes>
            <note><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><staff>1</staff></note>
            <barline location="right"><repeat direction="backward"/></barline>
          </measure>
        </part>
      </score-partwise>`;
    const score = parseMusicXml(xml, "attributes.musicxml");
    const unfolded = buildUnfoldedScore(score);
    const document = new DOMParser().parseFromString(unfolded.xml, "application/xml");
    const measures = Array.from(document.getElementsByTagNameNS("*", "part")[0].children)
      .filter((child) => child.localName === "measure");
    const secondPassStartAttributes = Array.from(measures[3].children)
      .find((child) => child.localName === "attributes");

    expect(measures).toHaveLength(5);
    expect(secondPassStartAttributes?.getElementsByTagNameNS("*", "fifths")[0]?.textContent)
      .toBe("0");
    expect(secondPassStartAttributes?.getElementsByTagNameNS("*", "beats")[0]?.textContent)
      .toBe("4");
    expect(secondPassStartAttributes?.getElementsByTagNameNS("*", "clef")).toHaveLength(2);
  });

  it("rejects sustains that cross a repeat boundary", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <score-partwise version="4.0">
        <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
        <part id="P1">
          <measure number="1">
            <attributes><divisions>1</divisions></attributes>
            <note>
              <pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>
              <tie type="start"/><voice>1</voice><staff>1</staff>
            </note>
          </measure>
          <measure number="2">
            <barline location="left"><repeat direction="forward"/></barline>
            <note>
              <pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>
              <tie type="stop"/><voice>1</voice><staff>1</staff>
            </note>
          </measure>
          <measure number="3">
            <note><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><staff>1</staff></note>
            <barline location="right"><repeat direction="backward"/></barline>
          </measure>
        </part>
      </score-partwise>`;
    const score = parseMusicXml(xml, "tie-boundary.musicxml");

    expect(() => buildUnfoldedScore(score)).toThrow("跨越反复边界的延音线");
  });
});
