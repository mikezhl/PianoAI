import { resolveAppAssetUrl } from "./appUrl";
import { midiToName } from "./piano";
import {
  CONCERT_SAMPLE_ROOTS,
  CONCERT_VELOCITY_LAYERS,
  CONCERT_VELOCITY_STEPS,
  SALAMANDER_SAMPLE_ROOTS,
} from "./pianoSampleManifest";

export type PianoProfile = "legacy" | "concert";

export interface PianoInstrument {
  triggerAttack: (notes: string | string[], time?: string | number, velocity?: number) => void;
  triggerRelease: (notes: string | string[], time?: string | number) => void;
  triggerAttackRelease: (
    notes: string | string[],
    duration: string | number,
    time?: string | number,
    velocity?: number,
  ) => void;
  setPedal?: (value: number, time?: number, audible?: boolean) => void;
  setHallEnabled?: (enabled: boolean, time?: number) => void;
  stopImmediately?: () => void;
  releaseAll?: () => void;
  dispose?: () => void;
}

type ToneModule = typeof import("tone");
type ToneSampler = InstanceType<ToneModule["Sampler"]>;
type ToneNode = {
  dispose: () => unknown;
};

const HALL_SEND_LEVEL = 0.1;
const PEDAL_HALL_SEND_LEVEL = 0.14;
const harmonicRoots = SALAMANDER_SAMPLE_ROOTS.filter((note) => {
  const octave = Number(note.at(-1));
  return octave < 6 || note === "C6" || note === "D#6";
});

const legacyUrls = Object.fromEntries(
  SALAMANDER_SAMPLE_ROOTS.map((note) => [note, `${note.replace("#", "s")}v8.mp3`]),
);

function concertFileName(note: string, suffix: string): string {
  return `${note.replace("#", "s")}${suffix}.mp3`;
}

function samplerUrls(suffix: string): Record<string, string> {
  return Object.fromEntries(CONCERT_SAMPLE_ROOTS.map((note) => [
    note,
    concertFileName(note, suffix),
  ]));
}

function harmonicUrls(): Record<string, string> {
  return Object.fromEntries(
    harmonicRoots.map((note) => [note, concertFileName(`harmS${note}`, "")]),
  );
}

function releaseUrls(): Record<string, string> {
  return Object.fromEntries(
    Array.from({ length: 88 }, (_, index) => {
      const midi = index + 21;
      return [midiToName(midi), `rel${index + 1}.mp3`];
    }),
  );
}

function loadedSampler(
  Tone: ToneModule,
  options: ConstructorParameters<ToneModule["Sampler"]>[0],
): Promise<ToneSampler> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const sampler = new Tone.Sampler({
      ...options,
      onload: () => {
        settled = true;
        resolve(sampler);
      },
      onerror: (error: unknown) => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      },
    });
  });
}

interface ImmediateStopSource {
  fadeOut: number;
  stop: (time?: number) => unknown;
}

function stopSamplerImmediately(sampler: ToneSampler, time: number): void {
  const activeSources = (sampler as unknown as {
    _activeSources?: Map<number, ImmediateStopSource[]>;
  })._activeSources;
  if (!activeSources) {
    sampler.releaseAll(time);
    return;
  }
  activeSources.forEach((sources) => {
    while (sources.length > 0) {
      const source = sources.shift()!;
      source.fadeOut = 0;
      source.stop(time);
    }
  });
}

interface VelocityLayerMix {
  layerIndex: number;
  gain: number;
}

export function concertVelocityLayerMix(velocity: number): VelocityLayerMix[] {
  const boundedVelocity = Math.max(0.01, Math.min(1, velocity));
  const responseStep = Math.round(boundedVelocity * (CONCERT_VELOCITY_STEPS - 1));
  const recordedPosition = responseStep
    * (CONCERT_VELOCITY_LAYERS.length - 1)
    / (CONCERT_VELOCITY_STEPS - 1);
  const lowerIndex = Math.floor(recordedPosition);
  const upperIndex = Math.ceil(recordedPosition);
  const upperMix = recordedPosition - lowerIndex;
  const velocityGain = 0.72 + boundedVelocity * 0.28;

  if (lowerIndex === upperIndex) {
    return [{ layerIndex: lowerIndex, gain: velocityGain }];
  }
  return [
    { layerIndex: lowerIndex, gain: velocityGain * Math.sqrt(1 - upperMix) },
    { layerIndex: upperIndex, gain: velocityGain * Math.sqrt(upperMix) },
  ];
}

export async function loadLegacyPiano(Tone: ToneModule): Promise<PianoInstrument> {
  const limiter = new Tone.Limiter(-1).toDestination();
  const sampler = await loadedSampler(Tone, {
    urls: legacyUrls,
    baseUrl: resolveAppAssetUrl("/audio/piano/salamander-v8/"),
    release: 1.4,
  });
  sampler.volume.value = -8;
  sampler.connect(limiter);
  return {
    triggerAttack: (...args) => sampler.triggerAttack(...args),
    triggerRelease: (...args) => sampler.triggerRelease(...args),
    triggerAttackRelease: (...args) => sampler.triggerAttackRelease(...args),
    stopImmediately: () => stopSamplerImmediately(sampler, Tone.now()),
    releaseAll: () => sampler.releaseAll(),
    dispose: () => {
      sampler.dispose();
      limiter.dispose();
    },
  };
}

export async function loadConcertPiano(Tone: ToneModule): Promise<PianoInstrument> {
  const limiter = new Tone.Limiter(-1).toDestination();
  const compressor = new Tone.Compressor({
    threshold: -18,
    ratio: 2,
    attack: 0.015,
    release: 0.28,
    knee: 8,
  }).connect(limiter);
  const eq = new Tone.EQ3({
    low: -1.2,
    mid: -0.4,
    high: -1.6,
    lowFrequency: 180,
    highFrequency: 5_400,
  }).connect(compressor);
  const dryGain = new Tone.Gain(0.9).connect(eq);
  const hallFilter = new Tone.Filter({
    frequency: 6_800,
    type: "lowpass",
    rolloff: -12,
  }).connect(compressor);
  const hall = new Tone.Reverb({
    decay: 2.8,
    preDelay: 0.024,
    wet: 1,
  }).connect(hallFilter);
  const hallSend = new Tone.Gain(0).connect(hall);
  const baseUrl = resolveAppAssetUrl("/audio/piano/salamander-concert/");

  const layerPromises = CONCERT_VELOCITY_LAYERS.map(async (layer) => {
    const sampler = await loadedSampler(Tone, {
      urls: samplerUrls(`v${layer}`),
      baseUrl,
      attack: 0,
      release: 0.75,
      curve: "exponential",
    });
    sampler.volume.value = -5.5;
    sampler.connect(dryGain);
    sampler.connect(hallSend);
    return sampler;
  });
  const releasePromise = loadedSampler(Tone, {
    urls: releaseUrls(),
    baseUrl,
    attack: 0,
    release: 0.25,
  });
  const harmonicsPromise = loadedSampler(Tone, {
    urls: harmonicUrls(),
    baseUrl,
    attack: 0,
    release: 1.2,
  });
  const pedalPromise = loadedSampler(Tone, {
    urls: {
      C4: "pedalD1.mp3",
      D4: "pedalD2.mp3",
      E4: "pedalU1.mp3",
      F4: "pedalU2.mp3",
    },
    baseUrl,
    attack: 0,
    release: 0.2,
  });

  const [layers, releaseSampler, harmonics, pedalSampler] = await Promise.all([
    Promise.all(layerPromises),
    releasePromise,
    harmonicsPromise,
    pedalPromise,
    hall.ready,
  ]).then(([loadedLayers, loadedRelease, loadedHarmonics, loadedPedal]) => [
    loadedLayers,
    loadedRelease,
    loadedHarmonics,
    loadedPedal,
  ] as const);

  releaseSampler.volume.value = -18;
  releaseSampler.connect(dryGain);
  releaseSampler.connect(hallSend);
  harmonics.volume.value = -16;
  harmonics.connect(hallSend);
  pedalSampler.volume.value = -34;
  pedalSampler.connect(dryGain);
  pedalSampler.connect(hallSend);

  const heldVelocities = new Map<string, number>();
  let pedalDown = false;
  let hallEnabled = false;
  let pedalSoundIndex = 0;
  const nodes: ToneNode[] = [
    ...layers,
    releaseSampler,
    harmonics,
    pedalSampler,
    hallSend,
    hall,
    hallFilter,
    dryGain,
    eq,
    compressor,
    limiter,
  ];

  const notesArray = (notes: string | string[]) => Array.isArray(notes) ? notes : [notes];

  const instrument: PianoInstrument = {
    triggerAttack(notes, time, velocity = 0.8) {
      const boundedVelocity = Math.max(0.01, Math.min(1, velocity));
      const layerMix = concertVelocityLayerMix(boundedVelocity);
      for (const note of notesArray(notes)) {
        heldVelocities.set(note, boundedVelocity);
        for (const { layerIndex, gain } of layerMix) {
          layers[layerIndex].triggerAttack(note, time, gain);
        }
      }
    },
    triggerRelease(notes, time) {
      for (const note of notesArray(notes)) {
        const velocity = heldVelocities.get(note) ?? 0.6;
        heldVelocities.delete(note);
        for (const sampler of layers) sampler.triggerRelease(note, time);
        releaseSampler.triggerAttackRelease(note, 0.35, time, Math.max(0.25, velocity * 0.7));
        const midi = Tone.Frequency(note).toMidi();
        if (midi <= 87) {
          harmonics.triggerAttackRelease(note, 1.2, time, Math.max(0.15, velocity * 0.4));
        }
      }
    },
    triggerAttackRelease(notes, duration, time, velocity) {
      instrument.triggerAttack(notes, time, velocity);
      const releaseTime = Tone.Time(time ?? Tone.now()).toSeconds() + Tone.Time(duration).toSeconds();
      instrument.triggerRelease(notes, releaseTime);
    },
    setPedal(value, time = Tone.now(), audible = true) {
      const nextDown = value >= 0.5;
      const nextHallLevel = hallEnabled
        ? (nextDown ? PEDAL_HALL_SEND_LEVEL : HALL_SEND_LEVEL)
        : 0;
      hallSend.gain.setValueAtTime(nextHallLevel, time);
      if (nextDown === pedalDown) return;
      pedalDown = nextDown;
      if (!audible) return;
      const note = nextDown
        ? (pedalSoundIndex % 2 === 0 ? "C4" : "D4")
        : (pedalSoundIndex % 2 === 0 ? "E4" : "F4");
      pedalSoundIndex += 1;
      pedalSampler.triggerAttackRelease(note, 0.45, time, nextDown ? 0.1 : 0.07);
    },
    setHallEnabled(enabled, time = Tone.now()) {
      hallEnabled = enabled;
      hallSend.gain.setValueAtTime(
        enabled ? (pedalDown ? PEDAL_HALL_SEND_LEVEL : HALL_SEND_LEVEL) : 0,
        time,
      );
    },
    stopImmediately() {
      heldVelocities.clear();
      const stopTime = Tone.now();
      layers.forEach((sampler) => stopSamplerImmediately(sampler, stopTime));
      stopSamplerImmediately(releaseSampler, stopTime);
      stopSamplerImmediately(harmonics, stopTime);
      stopSamplerImmediately(pedalSampler, stopTime);
      pedalDown = false;
      hallSend.gain.cancelScheduledValues(stopTime);
      hallSend.gain.setValueAtTime(hallEnabled ? HALL_SEND_LEVEL : 0, stopTime);
    },
    releaseAll() {
      heldVelocities.clear();
      layers.forEach((sampler) => sampler.releaseAll());
      releaseSampler.releaseAll();
      harmonics.releaseAll();
      pedalSampler.releaseAll();
      pedalDown = false;
      const resetTime = Tone.now();
      hallSend.gain.cancelScheduledValues(resetTime);
      hallSend.gain.setValueAtTime(hallEnabled ? HALL_SEND_LEVEL : 0, resetTime);
    },
    dispose() {
      nodes.forEach((node) => node.dispose());
    },
  };

  return instrument;
}

export async function loadPianoInstrument(profile: PianoProfile): Promise<PianoInstrument> {
  const Tone = await import("tone");
  await Tone.start();
  return profile === "concert" ? loadConcertPiano(Tone) : loadLegacyPiano(Tone);
}
