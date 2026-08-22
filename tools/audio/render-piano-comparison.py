from __future__ import annotations

import argparse
import json
import math
import subprocess
import wave
from dataclasses import dataclass
from pathlib import Path

import numpy as np


SAMPLE_RATE = 44_100
LEGACY_ROOT_MIDIS = np.array([
    21, 24, 27, 30, 33, 36, 39, 42, 45, 48,
    51, 54, 57, 60, 63, 66, 69, 72, 75, 78,
    81, 84, 87, 90, 93, 96, 99, 102, 105, 108,
])
CONCERT_ROOT_MIDIS = LEGACY_ROOT_MIDIS
HARMONIC_ROOT_MIDIS = LEGACY_ROOT_MIDIS[LEGACY_ROOT_MIDIS <= 87]
CONCERT_LAYERS = list(range(1, 17))
CONCERT_VELOCITY_STEPS = 32


@dataclass(frozen=True)
class RenderProfile:
    name: str
    concert_samples: bool
    hall_mix: bool


PROFILES = [
    RenderProfile("01-legacy-single-layer-dry", False, False),
    RenderProfile("02-legacy-single-layer-hall", False, True),
    RenderProfile("03-concert-16-layer-32-step-dry", True, False),
    RenderProfile("04-concert-16-layer-32-step-hall", True, True),
]


def midi_name(midi: int, sharp_token: str = "#") -> str:
    names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
    name = names[midi % 12].replace("#", sharp_token)
    return f"{name}{midi // 12 - 1}"


def decode_mp3(file_path: Path) -> np.ndarray:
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


def nearest_root(midi: int, roots: np.ndarray) -> int:
    return int(roots[np.argmin(np.abs(roots - midi))])


def layer_mix_for_velocity(velocity: float) -> list[tuple[int, float]]:
    bounded_velocity = max(0.01, min(1.0, velocity))
    response_step = math.floor(bounded_velocity * (CONCERT_VELOCITY_STEPS - 1) + 0.5)
    recorded_position = (
        response_step * (len(CONCERT_LAYERS) - 1) / (CONCERT_VELOCITY_STEPS - 1)
    )
    lower_index = math.floor(recorded_position)
    upper_index = math.ceil(recorded_position)
    upper_mix = recorded_position - lower_index
    velocity_gain = 0.72 + bounded_velocity * 0.28
    if lower_index == upper_index:
        return [(CONCERT_LAYERS[lower_index], velocity_gain)]
    return [
        (CONCERT_LAYERS[lower_index], velocity_gain * math.sqrt(1 - upper_mix)),
        (CONCERT_LAYERS[upper_index], velocity_gain * math.sqrt(upper_mix)),
    ]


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
    output: np.ndarray,
    sample: np.ndarray,
    start_frame: int,
    gain: float,
    release_seconds: float = 0,
    note_frames: int | None = None,
) -> None:
    if start_frame >= output.shape[0] or sample.size == 0:
        return
    rendered = sample
    if note_frames is not None:
        total_frames = min(rendered.shape[0], note_frames + round(release_seconds * SAMPLE_RATE))
        rendered = rendered[:total_frames].copy()
        release_frames = min(total_frames, round(release_seconds * SAMPLE_RATE))
        if release_frames > 1:
            release_curve = np.linspace(1, 0, release_frames, dtype=np.float32) ** 1.8
            release_start = min(note_frames, total_frames - release_frames)
            rendered[release_start:release_start + release_frames] *= release_curve[:, None]
            if release_start + release_frames < total_frames:
                rendered[release_start + release_frames:] = 0
    end_frame = min(output.shape[0], start_frame + rendered.shape[0])
    if end_frame > start_frame:
        output[start_frame:end_frame] += rendered[:end_frame - start_frame] * gain


def hall_impulse(seconds: float = 2.8, predelay_seconds: float = 0.024) -> np.ndarray:
    rng = np.random.default_rng(23)
    frames = round(seconds * SAMPLE_RATE)
    predelay = round(predelay_seconds * SAMPLE_RATE)
    time = np.arange(frames, dtype=np.float32) / SAMPLE_RATE
    decay = np.exp(-6.8 * time / seconds).astype(np.float32)
    noise = rng.normal(0, 1, (frames, 2)).astype(np.float32)
    noise[:, 1] = noise[:, 1] * 0.86 + np.roll(noise[:, 0], 31) * 0.14
    smooth_kernel = np.array([0.08, 0.14, 0.22, 0.24, 0.18, 0.1, 0.04], dtype=np.float32)
    for channel in range(2):
        noise[:, channel] = np.convolve(noise[:, channel], smooth_kernel, mode="same")
    impulse = noise * decay[:, None]
    impulse[:predelay] = 0
    for delay_seconds, gain in ((0.041, 0.55), (0.067, 0.38), (0.103, 0.26), (0.151, 0.18)):
        index = round(delay_seconds * SAMPLE_RATE)
        impulse[index, 0] += gain
        impulse[min(frames - 1, index + 19), 1] += gain * 0.92
    peak = np.max(np.abs(impulse))
    return impulse / max(peak, 1e-6)


def fft_convolve(signal: np.ndarray, impulse: np.ndarray, output_frames: int) -> np.ndarray:
    convolution_frames = signal.shape[0] + impulse.shape[0] - 1
    fft_frames = 1 << (convolution_frames - 1).bit_length()
    output = np.zeros((output_frames, 2), dtype=np.float32)
    for channel in range(2):
        spectrum = np.fft.rfft(signal[:, channel], fft_frames)
        response = np.fft.rfft(impulse[:, channel], fft_frames)
        output[:, channel] = np.fft.irfft(spectrum * response, fft_frames)[:output_frames]
    return output


def pedal_envelope(pedals: list[dict], origin_us: int, frames: int) -> np.ndarray:
    envelope = np.full(frames, 0.1, dtype=np.float32)
    current_value = 0.0
    for point in pedals:
        if point["timeUs"] <= origin_us:
            current_value = point["value"]
        else:
            break
    envelope[:] = 0.14 if current_value >= 0.5 else 0.1
    for point in pedals:
        frame = round((point["timeUs"] - origin_us) / 1_000_000 * SAMPLE_RATE)
        if 0 <= frame < frames:
            envelope[frame:] = 0.14 if point["value"] >= 0.5 else 0.1
    smoothing_frames = round(0.05 * SAMPLE_RATE)
    kernel = np.ones(smoothing_frames, dtype=np.float32) / smoothing_frames
    return np.convolve(envelope, kernel, mode="same")


def write_wav(file_path: Path, audio: np.ndarray) -> None:
    pcm = (np.clip(audio, -1, 1) * 32767).astype("<i2")
    with wave.open(str(file_path), "wb") as wav:
        wav.setnchannels(2)
        wav.setsampwidth(2)
        wav.setframerate(SAMPLE_RATE)
        wav.writeframes(pcm.tobytes())


def encode_mp3(wav_path: Path, mp3_path: Path) -> None:
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error", "-i", str(wav_path),
            "-codec:a", "libmp3lame", "-b:a", "192k", str(mp3_path),
        ],
        check=True,
    )


def render_profile(
    profile: RenderProfile,
    notes: list[dict],
    pedals: list[dict],
    duration_seconds: float,
    project_root: Path,
    sample_cache: dict[Path, np.ndarray],
) -> np.ndarray:
    origin_us = min(note["onsetUs"] for note in notes)
    tail_seconds = 4 if profile.hall_mix else 1.5
    frames = round((duration_seconds + tail_seconds) * SAMPLE_RATE)
    dry = np.zeros((frames, 2), dtype=np.float32)
    wet_source = np.zeros_like(dry)

    def sample(path: Path) -> np.ndarray:
        if path not in sample_cache:
            sample_cache[path] = decode_mp3(path)
        return sample_cache[path]

    for note in notes:
        onset_seconds = (note["onsetUs"] - origin_us) / 1_000_000
        if onset_seconds >= duration_seconds:
            continue
        offset_seconds = min(
            duration_seconds,
            max(onset_seconds + 0.04, (note["offsetUs"] - origin_us) / 1_000_000),
        )
        start_frame = round(onset_seconds * SAMPLE_RATE)
        note_frames = round((offset_seconds - onset_seconds) * SAMPLE_RATE)
        root = nearest_root(
            note["pitch"],
            CONCERT_ROOT_MIDIS if profile.concert_samples else LEGACY_ROOT_MIDIS,
        )
        if profile.concert_samples:
            source_layers = [
                (
                    project_root / "node_modules" / "@audio-samples"
                    / f"piano-mp3-velocity{layer}" / "audio"
                    / f"{midi_name(root)}v{layer}.mp3",
                    10 ** (-5.5 / 20) * layer_gain,
                )
                for layer, layer_gain in layer_mix_for_velocity(note["velocity"])
            ]
            release_seconds = 0.75
        else:
            source_layers = [(
                (
                    project_root / "src" / "assets" / "piano" / "salamander-v8"
                    / f"{midi_name(root, 's')}v8.mp3"
                ),
                10 ** (-8 / 20) * max(0.05, min(1, note["velocity"])),
            )]
            release_seconds = 1.4
        for source_path, source_gain in source_layers:
            source = sample(source_path)
            pitched = resample_for_pitch(
                source,
                note["pitch"] - root,
                note_frames + round(release_seconds * SAMPLE_RATE),
            )
            add_sample(dry, pitched, start_frame, source_gain, release_seconds, note_frames)
            add_sample(wet_source, pitched, start_frame, source_gain, release_seconds, note_frames)

        if profile.concert_samples:
            release_path = (
                project_root / "node_modules" / "@audio-samples"
                / "piano-mp3-release" / "audio"
                / f"rel{note['pitch'] - 20}.mp3"
            )
            release_audio = sample(release_path)
            release_frame = round(offset_seconds * SAMPLE_RATE)
            release_gain = 10 ** (-18 / 20) * max(0.25, note["velocity"] * 0.7)
            add_sample(dry, release_audio, release_frame, release_gain)
            add_sample(wet_source, release_audio, release_frame, release_gain)

            if note["pitch"] <= 87:
                harmonic_root = nearest_root(note["pitch"], HARMONIC_ROOT_MIDIS)
                if harmonic_root <= 87:
                    harmonic_path = (
                        project_root / "node_modules" / "@audio-samples"
                        / "piano-mp3-harmonics" / "audio"
                        / f"harmS{midi_name(harmonic_root)}.mp3"
                    )
                    harmonic_audio = resample_for_pitch(
                        sample(harmonic_path),
                        note["pitch"] - harmonic_root,
                        round(1.2 * SAMPLE_RATE),
                    )
                    harmonic_gain = 10 ** (-16 / 20) * max(0.15, note["velocity"] * 0.4)
                    add_sample(wet_source, harmonic_audio, release_frame, harmonic_gain)

    if profile.concert_samples:
        down_index = 0
        up_index = 0
        for point in pedals:
            event_seconds = (point["timeUs"] - origin_us) / 1_000_000
            if not 0 <= event_seconds < duration_seconds:
                continue
            is_down = point["value"] >= 0.5
            if is_down:
                down_index = down_index % 2 + 1
                file_name = f"pedalD{down_index}.mp3"
                gain = 10 ** (-34 / 20) * 0.1
            else:
                up_index = up_index % 2 + 1
                file_name = f"pedalU{up_index}.mp3"
                gain = 10 ** (-34 / 20) * 0.07
            pedal_path = (
                project_root / "node_modules" / "@audio-samples"
                / "piano-mp3-pedals" / "audio" / file_name
            )
            event_frame = round(event_seconds * SAMPLE_RATE)
            add_sample(dry, sample(pedal_path), event_frame, gain)
            add_sample(wet_source, sample(pedal_path), event_frame, gain)

    if not profile.hall_mix:
        return dry

    wet_source *= pedal_envelope(pedals, origin_us, frames)[:, None]
    wet = fft_convolve(wet_source, hall_impulse(), frames)
    wet_peak = np.max(np.abs(wet))
    if wet_peak > 0:
        wet *= 0.16 / wet_peak
    return dry * 0.9 + wet


def normalize_for_comparison(audio: np.ndarray) -> np.ndarray:
    active = audio[: min(audio.shape[0], round(45 * SAMPLE_RATE))]
    rms = float(np.sqrt(np.mean(np.square(active), dtype=np.float64)))
    gain = 0.115 / max(rms, 1e-6)
    peak = float(np.max(np.abs(audio))) * gain
    if peak > 0.95:
        gain *= 0.95 / peak
    return np.tanh(audio * gain * 1.08).astype(np.float32)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--events", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()

    project_root = Path.cwd()
    events_path = Path(args.events)
    output_directory = Path(args.output)
    output_directory.mkdir(parents=True, exist_ok=True)
    payload = json.loads(events_path.read_text(encoding="utf-8"))
    notes = payload["notes"]
    pedals = payload["pedals"]
    duration_seconds = float(payload["durationSeconds"])
    sample_cache: dict[Path, np.ndarray] = {}
    outputs: list[dict] = []

    for profile in PROFILES:
        print(f"[audio-compare] rendering {profile.name}", flush=True)
        rendered = normalize_for_comparison(render_profile(
            profile,
            notes,
            pedals,
            duration_seconds,
            project_root,
            sample_cache,
        ))
        wav_path = output_directory / f"{profile.name}.wav"
        mp3_path = output_directory / f"{profile.name}.mp3"
        write_wav(wav_path, rendered)
        encode_mp3(wav_path, mp3_path)
        wav_path.unlink()
        outputs.append({
            "file": mp3_path.name,
            "concertSamples": profile.concert_samples,
            "hallMix": profile.hall_mix,
            "durationSeconds": round(rendered.shape[0] / SAMPLE_RATE, 3),
        })

    manifest = {
        "schemaVersion": "1.0.0",
        "scoreId": payload["scoreId"],
        "interpretationId": payload["interpretationId"],
        "excerptSeconds": duration_seconds,
        "sampleRate": SAMPLE_RATE,
        "outputs": outputs,
        "notes": (
            "All files use the same standardized performance events. "
            "Legacy uses the original v8 sample layer. Concert uses all 16 recorded "
            "velocity layers with 32 response steps, plus release, harmonic, and "
            "pedal-action samples."
        ),
    }
    (output_directory / "comparison-manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
