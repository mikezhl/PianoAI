import { describe, expect, it, vi } from "vitest";
import {
  concertVelocityLayerMix,
  loadConcertPiano,
  loadLegacyPiano,
} from "./pianoEngine";

interface SamplerOptions {
  urls: Record<string, string>;
  onload: () => void;
  release?: number;
}

interface FakeSource {
  fadeOut: number;
  stop: ReturnType<typeof vi.fn>;
}

function fakeTone() {
  const samplers: FakeSampler[] = [];
  const gains: FakeGain[] = [];

  class FakeNode {
    readonly connect = vi.fn(() => this);
    readonly dispose = vi.fn();
  }

  class FakeSampler extends FakeNode {
    readonly volume = { value: 0 };
    readonly triggerAttack = vi.fn();
    readonly triggerRelease = vi.fn();
    readonly triggerAttackRelease = vi.fn();
    readonly releaseAll = vi.fn();
    readonly _activeSources = new Map<number, FakeSource[]>();

    constructor(readonly options: SamplerOptions) {
      super();
      samplers.push(this);
      queueMicrotask(options.onload);
    }
  }

  class FakeGain extends FakeNode {
    readonly gain: {
      value: number;
      setValueAtTime: ReturnType<typeof vi.fn>;
      cancelScheduledValues: ReturnType<typeof vi.fn>;
    };

    constructor(value: number) {
      super();
      this.gain = {
        value,
        setValueAtTime: vi.fn(),
        cancelScheduledValues: vi.fn(),
      };
      gains.push(this);
    }
  }

  class FakeReverb extends FakeNode {
    readonly ready = Promise.resolve();
  }

  const Tone = {
    Sampler: FakeSampler,
    Gain: FakeGain,
    Reverb: FakeReverb,
    Limiter: class extends FakeNode {
      toDestination() {
        return this;
      }
    },
    Compressor: FakeNode,
    EQ3: FakeNode,
    Filter: FakeNode,
    Frequency: (note: string) => ({
      toMidi: () => note === "C8" ? 108 : 60,
    }),
    Time: (value: string | number) => ({
      toSeconds: () => typeof value === "number" ? value : 0.5,
    }),
    now: () => 10,
  };

  return {
    Tone: Tone as unknown as Parameters<typeof loadConcertPiano>[0],
    samplers,
    gains,
  };
}

function samplerByFile(
  samplers: ReturnType<typeof fakeTone>["samplers"],
  fileName: string,
) {
  const sampler = samplers.find((candidate) =>
    Object.values(candidate.options.urls).includes(fileName));
  expect(sampler).toBeDefined();
  return sampler!;
}

describe("concert piano engine", () => {
  it("provides 32 distinct response steps backed by adjacent recorded layers", () => {
    const signatures = Array.from({ length: 32 }, (_, step) =>
      concertVelocityLayerMix(step / 31)
        .map(({ layerIndex, gain }) => `${layerIndex}:${gain.toFixed(6)}`)
        .join(","));

    expect(new Set(signatures).size).toBe(32);
    expect(concertVelocityLayerMix(0)).toEqual([
      { layerIndex: 0, gain: expect.closeTo(0.7228) },
    ]);
    expect(concertVelocityLayerMix(1)).toEqual([
      { layerIndex: 15, gain: 1 },
    ]);
  });

  it("loads all 16 recorded velocity layers and all 30 sample roots", async () => {
    const { Tone, samplers } = fakeTone();
    const piano = await loadConcertPiano(Tone);

    expect(samplers).toHaveLength(19);
    const soft = samplerByFile(samplers, "A4v1.mp3");
    const mediumLower = samplerByFile(samplers, "A4v8.mp3");
    const mediumUpper = samplerByFile(samplers, "A4v9.mp3");
    const loud = samplerByFile(samplers, "A4v16.mp3");

    expect(soft.options.release).toBe(0.75);
    expect(mediumLower.options.release).toBe(0.75);
    expect(mediumUpper.options.release).toBe(0.75);
    expect(loud.options.release).toBe(0.75);
    expect(Object.keys(soft.options.urls)).toHaveLength(30);
    expect(Object.keys(loud.options.urls)).toHaveLength(30);

    piano.triggerAttack("A4", 2, 0.01);
    piano.triggerAttack("A4", 3, 0.5);
    piano.triggerAttack("A4", 4, 1);

    expect(soft.triggerAttack).toHaveBeenCalledWith("A4", 2, expect.closeTo(0.7228));
    expect(mediumLower.triggerAttack).toHaveBeenCalledWith("A4", 3, expect.closeTo(0.437));
    expect(mediumUpper.triggerAttack).toHaveBeenCalledWith("A4", 3, expect.closeTo(0.741));
    expect(loud.triggerAttack).toHaveBeenCalledWith("A4", 4, 1);
  });

  it("adds hammer release and string harmonics when a key is released", async () => {
    const { Tone, samplers } = fakeTone();
    const piano = await loadConcertPiano(Tone);
    const release = samplerByFile(samplers, "rel40.mp3");
    const harmonics = samplerByFile(samplers, "harmSC4.mp3");

    expect(release.options.release).toBe(0.25);
    expect(harmonics.options.release).toBe(1.2);

    piano.triggerAttack("C4", 1, 0.8);
    piano.triggerRelease("C4", 2);

    expect(release.triggerAttackRelease).toHaveBeenCalledWith(
      "C4",
      0.35,
      2,
      expect.closeTo(0.56),
    );
    expect(harmonics.triggerAttackRelease).toHaveBeenCalledWith(
      "C4",
      1.2,
      2,
      expect.closeTo(0.32),
    );
  });

  it("raises the hall send under sustain and alternates pedal-action samples", async () => {
    const { Tone, samplers, gains } = fakeTone();
    const piano = await loadConcertPiano(Tone);
    const hallSend = gains.find((candidate) => candidate.gain.value === 0);
    const pedals = samplerByFile(samplers, "pedalD1.mp3");

    piano.setHallEnabled?.(true, 4);
    piano.setPedal?.(1, 5);
    piano.setPedal?.(0, 6);

    expect(hallSend?.gain.setValueAtTime).toHaveBeenNthCalledWith(1, 0.1, 4);
    expect(hallSend?.gain.setValueAtTime).toHaveBeenNthCalledWith(2, 0.14, 5);
    expect(hallSend?.gain.setValueAtTime).toHaveBeenNthCalledWith(3, 0.1, 6);
    expect(pedals.volume.value).toBe(-34);
    expect(pedals.triggerAttackRelease).toHaveBeenNthCalledWith(1, "C4", 0.45, 5, 0.1);
    expect(pedals.triggerAttackRelease).toHaveBeenNthCalledWith(2, "F4", 0.45, 6, 0.07);
  });

  it("keeps the hall muted across pedal changes when reverb is disabled", async () => {
    const { Tone, gains } = fakeTone();
    const piano = await loadConcertPiano(Tone);
    const hallSend = gains.find((candidate) => candidate.gain.value === 0);

    piano.setPedal?.(1, 5, false);
    piano.setHallEnabled?.(true, 6);

    expect(hallSend?.gain.value).toBe(0);
    expect(hallSend?.gain.setValueAtTime).toHaveBeenNthCalledWith(1, 0, 5);
    expect(hallSend?.gain.setValueAtTime).toHaveBeenNthCalledWith(2, 0.14, 6);
  });

  it("stops scheduled and sounding sources without a release tail", async () => {
    const { Tone, samplers } = fakeTone();
    const piano = await loadConcertPiano(Tone);
    const source = { fadeOut: 0.75, stop: vi.fn() };
    const layer = samplerByFile(samplers, "A4v9.mp3");
    layer._activeSources.set(69, [source]);

    piano.stopImmediately?.();

    expect(source.fadeOut).toBe(0);
    expect(source.stop).toHaveBeenCalledWith(10);
    expect(layer._activeSources.get(69)).toEqual([]);
  });
});

describe("legacy piano engine", () => {
  it("stops scheduled and sounding sources without the long legacy release", async () => {
    const { Tone, samplers } = fakeTone();
    const piano = await loadLegacyPiano(Tone);
    const source = { fadeOut: 1.4, stop: vi.fn() };
    const sampler = samplerByFile(samplers, "A4v8.mp3");
    sampler._activeSources.set(69, [source]);

    piano.stopImmediately?.();

    expect(source.fadeOut).toBe(0);
    expect(source.stop).toHaveBeenCalledWith(10);
    expect(sampler._activeSources.get(69)).toEqual([]);
  });
});
