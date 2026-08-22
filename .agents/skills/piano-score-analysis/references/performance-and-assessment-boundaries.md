# Performance and Assessment Boundaries

## Implemented contracts

Keep the current versioned records independent:

1. `ScoreAnalysis` stores static form, motif, and texture-aware left-hand analysis.
2. The reference catalog stores professional recording identity, provenance, audio facts, and the canonical score identity.
3. Reference evaluations store offline transcription and alignment evidence and limitations.
4. Reference interpretations store browser-facing score time maps, aligned expression data, pedal estimates, validation dimensions, and coverage.

Reference-performance records use `scoreId`, `sourceHash`, and stable score coordinates. Do not place performance timing, velocity, pedal, alignment confidence, or user advice in score-analysis Schema 2.1.0.

## Stable score-note identity

The runtime parser's `n-*` IDs depend on traversal order and are not persistent identifiers. Reference interpretations instead identify a score note with:

- `partId`;
- zero-based `measureIndex`;
- rational quarter-note offset;
- staff and voice;
- written pitch including spelling and octave;
- an ordinal for simultaneous duplicate notes;
- a playback occurrence when repeated notation requires it.

Every alignment also stores `scoreId` and `sourceHash`. A changed source hash invalidates the old alignment until it is explicitly migrated or recomputed.

## Reference-performance evolution

The reference-performance pipeline is implemented and owned by `$piano-reference-performance`. When replacing its transcription, synchronization, matching, or validation baseline:

- preserve raw model candidates so improved alignment can be rerun without losing source evidence;
- preserve transcription confidence separately from score-alignment confidence;
- compare candidate approaches on a representative subset of the current library before changing the production baseline;
- treat professional recordings as examples of expressive choices, not canonical answers.

## User assessment boundary

User-performance assessment is not implemented by the reference-performance contract. Introduce separate versioned records before adding it:

1. `PerformanceTake` for raw user MIDI or audio plus provenance;
2. `ScoreAlignment` for user-event mappings to stable score-note or `ScoreRange` references;
3. `PerformanceAnalysis` for measured tempo, timing, duration, velocity, balance, articulation, and pedal features with confidence;
4. `PracticeAssessment` for evidence-backed issues, priorities, trends, and suggestions.

Prefer MIDI note-on, note-off, velocity, and CC64 when available; use audio as a fallback. Compute measurable evidence before generating explanations. Every suggestion must cite a score location, metric, observed value, comparison basis, confidence, and historical trend when available. Keep likely mistakes, stylistic choices, and uncertain recognition distinct.

