---
name: piano-score-analysis
description: Analyze, revise, and validate PianoAI built-in MusicXML or MXL scores into score-analysis Schema 2.1.0, including independent form segmentation, motif/theme families, texture-aware left-hand analysis, evidence, cross-validation, and manifest integration. Use when Codex needs to add a new PianoAI library analysis, improve an existing analysis JSON, regenerate chord occurrences, author polyphonic left-hand texture families, review analysis quality, or verify complete library coverage.
---

# Piano Score Analysis

Produce static, reviewable analysis for PianoAI. Treat the exact source score as the fact authority, deterministic scripts as evidence tools, and musical interpretation as a separate judgment layer. Generate results offline; never add runtime model analysis.

When starting from an external or replacement source, use `$piano-score-ingestion` first to establish canonical MXL bytes, `scoreId`, provenance, and source hash. This skill begins only after that identity is stable.

## Required order

1. Identify one exact library source file and choose a stable lowercase score ID.
2. Generate or refresh facts:

```powershell
npm run analysis:inspect -- "data/scores/<score-id>.mxl" `
  --output ".cache/analysis-facts/<score-id>.facts.json"
```

3. Read `references/analysis-guide.md` and the generated facts. Confirm source hash, internal measures, complete-measure count, pickup/tail durations, display-number map, key/meter/tempo changes, ranges, and exact repeated sequences. Facts are disposable working data under `.cache`; do not commit them.
4. Do not infer major mode from a key signature whose MusicXML `<mode>` is absent. Establish mode from work identity, tonic/cadence evidence, and score spelling; store material ambiguity and evidence in the analysis JSON's `crossValidation` and relevant explanation fields.
   Use `pickupMeasureIndex: null` when the opening measure is complete.
5. Inspect the score around every proposed section boundary and repeated sequence. Exact-repeat output is evidence, not a form label.
6. Research suitable independent sources when available. Prefer scholarly, institutional, edition, or detailed pedagogical sources. Store adopted sources and material conflicts in `sources` and `crossValidation` instead of creating a separate report.
7. Read `references/left-hand-analysis-conventions.md`. Decide whether the lower-staff material forms defensible metrical chord groups or a polyphonic texture before generating any families. Store the decision in `leftHandAnalysisMode`; never select a mode from the title.
8. Read `references/schema-guide.md`. Start from `assets/analysis-template.json` and replace every placeholder. In `chord-groups` mode configure `leftHandChordGrouping`; in `polyphonic-texture` mode keep grouping `null` and author reviewed texture families.
9. Write an independent analysis for the piece. Do not copy section counts, form labels, motif names, chord grouping, or prose from another score.
10. For `chord-groups`, generate duration-aware left-hand occurrences:

```powershell
npm run analysis:chords -- data/analyses/<score-id>.json
```

11. Inspect the resulting left-hand analysis. For `chord-groups`, confirm that every occurrence is one defensible accompaniment group rather than an arbitrary time slice. For `polyphonic-texture`, confirm that each family represents a bass framework, sustained interval, voice-leading chain, or closing gesture with explicit score evidence; do not repeat one held state once per beat.
12. Validate the file:

```powershell
python tools/score-analysis/validate_analysis.py `
  data/analyses/<score-id>.json `
  --schema schemas/score-analysis.schema.json `
  --source "data/scores/<score-id>.mxl"

npm run analysis:chords -- --check data/analyses/<score-id>.json
```

13. Add the `data/catalog.json` entry only after single-file validation passes.
14. Run the shared completion workflow in [Development, Builds, and Runtime Data](../../../docs/development-build-and-data.md). The default completion build is `build:local`; use the online `build` only for an explicitly requested online artifact.
15. In the development app, verify desktop and `390x844`: structure, motif, left-hand family selection, occurrence navigation, range playback, vertical cursor, long-score rendering, detail expansion, and horizontal overflow.

## Completion gate

Complete one score only when:

- source hash and identity match;
- Schema and semantic validation have zero errors;
- every range, ID, source, motif link, and manifest entry resolves;
- sections cover a defensible ordered structure without copied labels;
- motif occurrences distinguish exact reuse from variation;
- `leftHandAnalysisMode` records the reviewed texture decision instead of relying on an implicit guess;
- chord families were regenerated after final grouping decisions, or polyphonic texture families were independently audited;
- material limitations and cross-validation outcomes are represented in the analysis JSON;
- desktop/mobile navigation, chord clicking, playback, and cursor behavior work on the real score.

Complete the library only when `npm run analysis:validate` passes with `--require-complete` through the package script.

## Contract boundary

Keep static `ScoreAnalysis` independent from reference-performance and future user-assessment data. Before changing score-note identity, alignment, or assessment contracts, read [Performance and Assessment Boundaries](references/performance-and-assessment-boundaries.md). Never persist parser-temporary `n-*` note IDs as cross-version identities.
