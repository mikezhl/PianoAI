import { readFileSync, readdirSync } from "node:fs";
import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import { readScoreXmlFromFile, readScoreXmlFromUrl } from "./fileImport";

const SCORE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <work><work-title>Import Fixture</work-title></work>
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
      </attributes>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>
    </measure>
  </part>
</score-partwise>`;

const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="score.musicxml" media-type="application/vnd.recordare.musicxml+xml"/>
  </rootfiles>
</container>`;

const CANONICAL_SCORE_FILE_NAMES = readdirSync("data/scores")
  .filter((fileName) => fileName.endsWith(".mxl"))
  .sort();

async function buildMxlBytes(): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file("META-INF/container.xml", CONTAINER_XML);
  zip.file("score.musicxml", SCORE_XML);
  return zip.generateAsync({ type: "arraybuffer" });
}

describe("score file import", () => {
  it.each(CANONICAL_SCORE_FILE_NAMES)(
    "accepts canonical library score %s through the browser import contract",
    async (fileName) => {
      const bytes = readFileSync(`data/scores/${fileName}`);
      const arrayBuffer = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
      await expect(readScoreXmlFromFile(new File([arrayBuffer], fileName))).resolves.toContain(
        "score-partwise",
      );
    },
    10_000,
  );

  it("extracts MusicXML from an MXL file", async () => {
    const file = new File([await buildMxlBytes()], "fixture.mxl");

    const xml = await readScoreXmlFromFile(file);

    expect(xml).toContain("<work-title>Import Fixture</work-title>");
  });

  it("extracts MusicXML from a library MXL URL", async () => {
    const bytes = await buildMxlBytes();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(bytes.slice(0), { status: 200 })),
    );

    try {
      const xml = await readScoreXmlFromUrl("/musicxml/fixture.mxl", "fixture.mxl");

      expect(fetch).toHaveBeenCalledWith("/musicxml/fixture.mxl");
      expect(xml).toContain("<work-title>Import Fixture</work-title>");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rejects an MXL without a container when multiple score files are present", async () => {
    const zip = new JSZip();
    zip.file("first.musicxml", SCORE_XML);
    zip.file("second.xml", SCORE_XML.replace("Import Fixture", "Other Fixture"));
    const file = new File([await zip.generateAsync({ type: "arraybuffer" })], "ambiguous.mxl");

    await expect(readScoreXmlFromFile(file)).rejects.toThrow("MXL 文件包含多个候选谱面");
  });

  it("accepts one containerless MusicXML score entry", async () => {
    const zip = new JSZip();
    zip.file("score.musicxml", SCORE_XML);
    const file = new File([await zip.generateAsync({ type: "arraybuffer" })], "fallback.mxl");

    await expect(readScoreXmlFromFile(file)).resolves.toContain("<work-title>Import Fixture</work-title>");
  });

  it("rejects scores with multiple parts", async () => {
    const secondPart = `
      <score-part id="P2"><part-name>Piano II</part-name></score-part>
    `;
    const xml = SCORE_XML
      .replace("</part-list>", `${secondPart}</part-list>`)
      .replace("</score-partwise>", '<part id="P2"><measure number="1"/></part></score-partwise>');

    await expect(readScoreXmlFromFile(new File([xml], "duet.musicxml")))
      .rejects.toThrow("当前仅支持单一钢琴声部");
  });

  it("rejects score-timewise documents", async () => {
    const xml = '<?xml version="1.0"?><score-timewise version="4.0"><measure number="1"/></score-timewise>';

    await expect(readScoreXmlFromFile(new File([xml], "timewise.musicxml")))
      .rejects.toThrow("score-partwise");
  });

  it("rejects endings and navigation jumps", async () => {
    const endingXml = SCORE_XML.replace(
      "</measure>",
      '<barline><ending number="1" type="start"/></barline></measure>',
    );
    const jumpXml = SCORE_XML.replace(
      "</measure>",
      '<direction><sound dalsegno="segno"/></direction></measure>',
    );

    await expect(readScoreXmlFromFile(new File([endingXml], "ending.musicxml")))
      .rejects.toThrow("ending 反复结构");
    await expect(readScoreXmlFromFile(new File([jumpXml], "jump.musicxml")))
      .rejects.toThrow("D.C.、D.S.、Segno 或 Coda");
  });

  it("accepts one simple two-pass repeat and rejects unsupported repeat counts", async () => {
    const simpleRepeat = SCORE_XML.replace(
      "<measure number=\"1\">",
      '<measure number="1"><barline location="left"><repeat direction="forward"/></barline>',
    ).replace(
      "</part>",
      `<measure number="2">
        <note><pitch><step>D</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>
        <barline location="right"><repeat direction="backward"/></barline>
      </measure></part>`,
    );
    const repeatedThreeTimes = simpleRepeat.replace(
      'repeat direction="backward"',
      'repeat direction="backward" times="3"',
    );

    await expect(readScoreXmlFromFile(new File([simpleRepeat], "repeat.musicxml")))
      .resolves.toContain('repeat direction="backward"');
    await expect(readScoreXmlFromFile(new File([repeatedThreeTimes], "repeat-three.musicxml")))
      .rejects.toThrow("默认演奏两遍");
  });
});
