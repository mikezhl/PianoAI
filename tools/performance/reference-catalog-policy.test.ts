import { describe, expect, it } from "vitest";
import {
  assertUniqueScorePerformers,
  mergeSinglePerformerReferences,
  type ReferenceIdentity,
} from "./reference-catalog-policy";

function reference(
  interpretationId: string,
  scoreId = "score",
  performerId = "performer",
): ReferenceIdentity {
  return { interpretationId, score: { scoreId }, performerId };
}

describe("reference catalog performer policy", () => {
  it("allows updating the same interpretation identity", () => {
    const updated = { ...reference("recording"), marker: "updated" };
    expect(mergeSinglePerformerReferences(
      [{ ...reference("recording"), marker: "old" }],
      [updated],
      false,
    )).toEqual([updated]);
  });

  it("requires explicit replacement for another recording by the same performer", () => {
    expect(() => mergeSinglePerformerReferences(
      [reference("old-recording")],
      [reference("new-recording")],
      false,
    )).toThrow("pass --replace");
  });

  it("replaces the prior recording when explicitly requested", () => {
    const other = reference("other", "other-score", "other-performer");
    const replacement = reference("new-recording");
    expect(mergeSinglePerformerReferences(
      [reference("old-recording"), other],
      [replacement],
      true,
    )).toEqual([other, replacement]);
  });

  it("rejects duplicate performers in a published catalog", () => {
    expect(() => assertUniqueScorePerformers([
      reference("first"),
      reference("second"),
    ])).toThrow("contains multiple recordings");
  });
});
