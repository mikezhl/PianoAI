from __future__ import annotations

import argparse
import json
import math
import subprocess
import wave
from collections import defaultdict
from pathlib import Path

import numpy as np


SAMPLE_RATE = 44_100
ROOT_MIDIS = np.array([
    21, 24, 27, 30, 33, 36, 39, 42, 45, 48,
    51, 54, 57, 60, 63, 66, 69, 72, 75, 78,
    81, 84, 87, 90, 93, 96, 99, 102, 105, 108,
])
HARMONIC_ROOT_MIDIS = ROOT_MIDIS[ROOT_MIDIS <= 87]
VELOCITY_LAYERS = list(range(1, 17))
VELOCITY_STEPS = 32
TAIL_SECONDS = 1.5


def midi_name(midi: int) -> str:
    names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
    return f"{names[midi % 12]}{midi // 12 - 1}"


def nearest_root(midi: int, roots: np.ndarray) -> int:
    return int(roots[np.argmin(np.abs(roots - midi))])


def layer_mix_for_velocity(velocity: float) -> list[tuple[int, float]]:
    bounded = max(0.01, min(1.0, velocity))
    response_step = math.floor(bounded * (VELOCITY_STEPS - 1) + 0.5)
    position = response_step * (len(VELOCITY_LAYERS) - 1) / (VELOCITY_STEPS - 1)
    lower_index = math.floor(position)
    upper_index = math.ceil(position)
    upper_mix = position - lower_index
    velocity_gain = 0.72 + bounded * 0.28
    if lower_index == upper_index:
        return [(VELOCITY_LAYERS[lower_index], velocity_gain)]
    return [
        (VELOCITY_LAYERS[lower_index], velocity_gain * math.sqrt(1 - upper_mix)),
        (VELOCITY_LAYERS[upper_index], velocity_gain * math.sqrt(upper_mix)),
    ]


def decode_sample(file_path: Path) -> np.ndarray:
    result = subprocess.run(
        [
            "ffmpeg", "-v", "error", "-i", str(file_path),
            "-f", "f32le", "-acodec", "pcm_f32le",
            "-ac", "2", "-ar", str(SAMPLE_RATE), "pipe:1",
        ],
        check=True,
        capture_output=True,
    )
    return np.frombuffer(result.stdout, dtype="<f4").reshape(-1, 2).copy()


def resample_for_pitch(sample: np.ndarray, semitones: int, max_frames: int) -> np.ndarray:
    rate = 2 ** (semitones / 12)
    available_frames = min(max_frames, int(sample.shape[0] / rate))
    if available_frames <= 1:
        return np.zeros((0, 2), dtype=np.float32)
    positions = np.arange(available_frames, dtype=np.float64) * rate
    indexes = positions.astype(np.int64)
    fractions = (positions - indexes).astype(np.float32)[:, None]
    next_indexes = np.minimum(indexes + 1, sample.shape[0] - 1)
    return (
        sample[indexes] * (1 - fractions)
        + sample[next_indexes] * fractions
    ).astype(np.float32)


def add_sample(
    output: np.memmap,
    sample: np.ndarray,
    start_frame: int,
    gain: float,
    note_frames: int | None = None,
    release_seconds: float = 0,
) -> None:
    if start_frame >= output.shape[0] or sample.size == 0:
        return
    rendered = sample
    if note_frames is not None:
        release_frames = round(release_seconds * SAMPLE_RATE)
        total_frames = min(rendered.shape[0], note_frames + release_frames)
        rendered = rendered[:total_frames].copy()
        actual_release_frames = min(release_frames, total_frames)
        if actual_release_frames > 1:
            release_start = min(note_frames, total_frames - actual_release_frames)
            curve = np.linspace(1, 0, actual_release_frames, dtype=np.float32) ** 1.8
            rendered[release_start:release_start + actual_release_frames] *= curve[:, None]
            if release_start + actual_release_frames < total_frames:
                rendered[release_start + actual_release_frames:] = 0
    end_frame = min(output.shape[0], start_frame + rendered.shape[0])
    if end_frame > start_frame:
        output[start_frame:end_frame] += rendered[:end_frame - start_frame] * gain


def render(
    events: dict,
    sample_root: Path,
    velocity8_root: Path,
    work_path: Path,
) -> tuple[np.memmap, int]:
    notes = events["notes"]
    pedals = events["pedals"]
    content_end_us = max(
        [events["timelineEndUs"]]
        + [note.get("acousticOffsetUs", note["offsetUs"]) for note in notes]
        + [point["timeUs"] for point in pedals],
    )
    frames = round((content_end_us / 1_000_000 + TAIL_SECONDS) * SAMPLE_RATE)
    output = np.memmap(work_path, dtype="float32", mode="w+", shape=(frames, 2))
    output[:] = 0

    note_events: dict[Path, list[dict]] = defaultdict(list)
    release_events: dict[Path, list[dict]] = defaultdict(list)
    harmonic_events: dict[Path, list[dict]] = defaultdict(list)
    pedal_events: dict[Path, list[dict]] = defaultdict(list)

    for note in notes:
        root = nearest_root(note["pitch"], ROOT_MIDIS)
        start_frame = round(note["onsetUs"] / 1_000_000 * SAMPLE_RATE)
        acoustic_offset_us = note.get("acousticOffsetUs", note["offsetUs"])
        key_offset_us = note.get("keyOffsetUs", note["offsetUs"])
        note_frames = max(1, round((acoustic_offset_us - note["onsetUs"]) / 1_000_000 * SAMPLE_RATE))
        for layer, layer_gain in layer_mix_for_velocity(note["velocity"]):
            if layer == 8:
                source_path = velocity8_root / f"{midi_name(root).replace('#', 's')}v8.mp3"
            else:
                source_path = (
                    sample_root / f"piano-mp3-velocity{layer}" / "audio"
                    / f"{midi_name(root)}v{layer}.mp3"
                )
            note_events[source_path].append({
                "startFrame": start_frame,
                "noteFrames": note_frames,
                "semitones": note["pitch"] - root,
                "gain": 10 ** (-5.5 / 20) * layer_gain,
            })

        release_path = sample_root / "piano-mp3-release" / "audio" / f"rel{note['pitch'] - 20}.mp3"
        release_events[release_path].append({
            "startFrame": round(key_offset_us / 1_000_000 * SAMPLE_RATE),
            "gain": 10 ** (-18 / 20) * max(0.25, note["velocity"] * 0.7),
        })

        if note["pitch"] <= 87:
            harmonic_root = nearest_root(note["pitch"], HARMONIC_ROOT_MIDIS)
            harmonic_path = (
                sample_root / "piano-mp3-harmonics" / "audio"
                / f"harmS{midi_name(harmonic_root)}.mp3"
            )
            harmonic_events[harmonic_path].append({
                "startFrame": round(key_offset_us / 1_000_000 * SAMPLE_RATE),
                "semitones": note["pitch"] - harmonic_root,
                "gain": 10 ** (-16 / 20) * max(0.15, note["velocity"] * 0.4),
            })

    down_index = 0
    up_index = 0
    for point in pedals:
        if point["value"] >= 0.5:
            down_index = down_index % 2 + 1
            file_name = f"pedalD{down_index}.mp3"
            gain = 10 ** (-34 / 20) * 0.1
        else:
            up_index = up_index % 2 + 1
            file_name = f"pedalU{up_index}.mp3"
            gain = 10 ** (-34 / 20) * 0.07
        pedal_path = sample_root / "piano-mp3-pedals" / "audio" / file_name
        pedal_events[pedal_path].append({
            "startFrame": round(point["timeUs"] / 1_000_000 * SAMPLE_RATE),
            "gain": gain,
        })

    total_sources = len(note_events) + len(release_events) + len(harmonic_events) + len(pedal_events)
    source_number = 0
    for source_path, uses in note_events.items():
        source_number += 1
        if source_number == 1 or source_number % 25 == 0 or source_number == total_sources:
            print(f"[performance-render] source {source_number}/{total_sources}: {source_path.name}", flush=True)
        source = decode_sample(source_path)
        for use in uses:
            pitched = resample_for_pitch(
                source,
                use["semitones"],
                use["noteFrames"] + round(0.75 * SAMPLE_RATE),
            )
            add_sample(
                output,
                pitched,
                use["startFrame"],
                use["gain"],
                use["noteFrames"],
                0.75,
            )
    for grouped_events, pitched in ((release_events, False), (harmonic_events, True), (pedal_events, False)):
        for source_path, uses in grouped_events.items():
            source_number += 1
            if source_number % 25 == 0 or source_number == total_sources:
                print(f"[performance-render] source {source_number}/{total_sources}: {source_path.name}", flush=True)
            source = decode_sample(source_path)
            for use in uses:
                rendered = resample_for_pitch(source, use["semitones"], round(1.2 * SAMPLE_RATE)) \
                    if pitched else source
                add_sample(output, rendered, use["startFrame"], use["gain"])

    active_frames = min(frames, round(45 * SAMPLE_RATE))
    rms = float(np.sqrt(np.mean(np.square(output[:active_frames]), dtype=np.float64)))
    gain = 0.115 / max(rms, 1e-6)
    peak = 0.0
    chunk_frames = SAMPLE_RATE * 10
    for start in range(0, frames, chunk_frames):
        peak = max(peak, float(np.max(np.abs(output[start:start + chunk_frames]))))
    if peak * gain > 0.95:
        gain *= 0.95 / (peak * gain)
    for start in range(0, frames, chunk_frames):
        chunk = output[start:start + chunk_frames]
        chunk[:] = np.tanh(chunk * gain * 1.08)
    output.flush()
    return output, content_end_us


def write_wav(file_path: Path, audio: np.memmap) -> None:
    with wave.open(str(file_path), "wb") as wav:
        wav.setnchannels(2)
        wav.setsampwidth(2)
        wav.setframerate(SAMPLE_RATE)
        chunk_frames = SAMPLE_RATE * 10
        for start in range(0, audio.shape[0], chunk_frames):
            pcm = (np.clip(audio[start:start + chunk_frames], -1, 1) * 32767).astype("<i2")
            wav.writeframes(pcm.tobytes())


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--events", required=True)
    parser.add_argument("--sample-root", required=True)
    parser.add_argument("--velocity8-root", required=True)
    parser.add_argument("--wav-output", required=True)
    parser.add_argument("--work-file", required=True)
    args = parser.parse_args()

    events = json.loads(Path(args.events).read_text(encoding="utf-8"))
    output, content_end_us = render(
        events,
        Path(args.sample_root),
        Path(args.velocity8_root),
        Path(args.work_file),
    )
    write_wav(Path(args.wav_output), output)
    print(json.dumps({
        "sampleRate": SAMPLE_RATE,
        "channels": 2,
        "contentEndUs": content_end_us,
        "durationUs": round(output.shape[0] / SAMPLE_RATE * 1_000_000),
    }), flush=True)


if __name__ == "__main__":
    main()
