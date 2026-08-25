# Performance Data Contract

## Record flow

```text
source link or authorized local audio
  -> source plan
  -> reference audio + normalized catalog record
  -> disposable mono WAV and model transcription cache
  -> full-score synchronization
  -> offline evaluation
  -> browser-facing interpretation
  -> offline rendered standardized performance
  -> comparative reports
  -> optional content-addressed R2 object
```

## Layer ownership

| Layer | Location | Authority | Git |
| --- | --- | --- | --- |
| Source plan | `tools/performance/config/reference-sources.json` | Repeatable acquisition intent | Yes |
| Source audio | `assets/reference-audio/` | Original local recording bytes | No |
| Reference catalog | `data/performances/catalog.json` | Source, performer, score, audio, and object identity | Yes |
| Model/alignment cache | `.cache/performance-tests/` | Rebuildable intermediate evidence | No |
| Evaluation | `data/performances/evaluations/` | Offline alignment metrics and limitations | Yes, build-only |
| Interpretation | `data/performances/interpretations/` | Browser-facing aligned expression data | Yes, runtime |
| Rendered catalog | `data/performances/rendered-catalog.json` | Interpretation, render engine, sample manifest, and delivery-audio identity | Yes, runtime |
| Rendered audio | `assets/rendered-performance/` | Streamable standardized-performance bytes | No |
| Comparison reports | `.cache/reports/performance/` | Derived cross-reference summaries | No |

Canonical score bytes own pitch, order, notation, and structural coordinates. Transcription owns acoustic candidates, not score truth. Never silently promote weak model output into an automatically validated dimension, and never add user practice assessment, personal audio, or MIDI performance fields to the reference interpretation schema.

The performance UI may render a display-only unfolded score. Every duplicated display note retains its canonical `ScoreNoteRef` and `playbackOccurrence`; tempo, note expression, pedal, selection, and cursor geometry use unfolded timeline ticks. The unfolded display is not a new score revision and is never stored in performance records.

## Identity chain

- `scoreId + sourceHash` identifies the exact canonical notation source.
- `interpretationId` identifies one performer and recording source.
- The published reference catalog contains at most one `interpretationId` for each `scoreId + performerId`. A different recording must replace the prior catalog entry explicitly; it never inherits the prior recording's audio, evaluation, interpretation, or rendered-audio identity.
- `audio.sha256` identifies the original local audio bytes.
- `audio.objectKey` is content-addressed from the lowercase audio SHA-256 plus extension.
- `generation.evaluationId` equals `interpretationId`.
- `generation.evaluationSha256` hashes canonical LF text so Windows and POSIX checkouts agree.
- `interpretationSha256` binds a rendered performance to the canonical LF interpretation text.
- `engineId + rendererVersion + sampleManifestSha256` identifies the offline renderer and exact sample inventory.
- `losslessAudioSha256` identifies the pre-encoding WAV bytes independently from delivery encoding.
- Rendered `audio.objectKey` is content-addressed under `rendered-performance/` from the final delivery-audio SHA-256.

## Model boundary

FFmpeg produces mono 22,050 Hz cache audio. Piano Transcription Inference proposes note onsets, releases, velocity, pedal, and ornament candidates. Synctoolbox aligns score features to the full recording. Score-informed matching reconciles candidates with canonical score notes. Automatic validation publishes only dimensions that meet policy gates.

The default transcription device is `auto`: use CUDA when `torch.cuda.is_available()` is true, otherwise CPU. `npm run performance:doctor` must verify FFmpeg, FFprobe, yt-dlp, Synctoolbox, PyTorch, checkpoint integrity, model loading, selected device, and GPU identity when present.

## Cache invalidation

Discard cached transcription and alignment when any of these change:

- audio bytes, trimming, channel mix, or sample-rate normalization;
- canonical score bytes or `sourceHash`;
- transcription package, PyTorch runtime, checkpoint, or thresholds;
- synchronization algorithm, feature rate, or score-event export;
- matching algorithm or automatic validation policy.

Regenerate the evaluation before the interpretation so its canonical content hash is current.
