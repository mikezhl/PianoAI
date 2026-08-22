import { describe, expect, it } from "vitest";
import { acousticNoteOffsetUs } from "./sustain-timing";

describe("acousticNoteOffsetUs", () => {
  const sustain = [
    { timeUs: 100, value: 1 },
    { timeUs: 300, value: 0 },
    { timeUs: 400, value: 1 },
  ];

  it("keeps the physical key offset when sustain is up", () => {
    expect(acousticNoteOffsetUs(50, sustain, 500)).toBe(50);
    expect(acousticNoteOffsetUs(300, sustain, 500)).toBe(300);
  });

  it("extends resonance to the next pedal release", () => {
    expect(acousticNoteOffsetUs(200, sustain, 500)).toBe(300);
  });

  it("extends through the timeline when the pedal remains down", () => {
    expect(acousticNoteOffsetUs(450, sustain, 500)).toBe(500);
  });
});
