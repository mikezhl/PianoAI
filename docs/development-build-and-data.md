# Development, Builds, and Runtime Data

This document is the source of truth for PianoAI development commands, build modes, and runtime data sources. Other project documents should link here instead of restating these details.

## Terminology

`local` has two distinct meanings in this repository:

- `npm run dev` starts a local development server. It serves live repository data and prefers local reference-audio files, but it may fall back to remote audio.
- `npm run build:local` creates an offline build. It requires every cataloged reference-audio file locally and copies those files into `dist/`.

Neither command uploads data. An online build is also not a deployment.

## Command Matrix

| Command | Purpose | Repository data | Reference audio | Output and validation |
| --- | --- | --- | --- | --- |
| `npm run dev` | Interactive frontend and data development | Serves current files from `data/` and reloads when they change | Uses `assets/reference-audio/` when a named file exists; otherwise redirects to `VITE_REFERENCE_AUDIO_BASE_URL`, or to `https://assets.piano.2226.love/` when the variable is unset | Does not build `dist/`, run the completion gate, or verify the SHA-256 of a local audio file |
| `npm run check` | Required validation gate | Validates scores, analyses, catalogs, evaluations, interpretations, the generated agent guide, tests, and TypeScript | Does not require local audio files, transcription models, or R2 access | Does not create an application bundle |
| `npm run build:local` | Offline or local-delivery bundle | Snapshots the tracked runtime data into `dist/` | Requires every cataloged file in `assets/reference-audio/`, verifies its SHA-256, and copies it to `dist/__reference_audio__/` | Runs build-time data validation and type checking, but not the test suite |
| `npm run build` | Online-delivery bundle | Snapshots the same tracked runtime data into `dist/` | Does not read or copy local audio; generated URLs use each catalog entry's content-addressed `objectKey` under `VITE_REFERENCE_AUDIO_BASE_URL` | Requires an HTTPS `VITE_REFERENCE_AUDIO_BASE_URL`; does not upload or verify remote objects |
| `npm run preview` | Inspect the existing `dist/` bundle | Uses the snapshot already present in `dist/` | Uses the audio mode selected by the command that produced `dist/` | Does not rebuild or change the bundle |

`npm run build:local` and `npm run build` repeat build-time validation intentionally so either build fails safely when run on its own. They do not replace `npm run check`, because neither build runs the automated test suite.

## Runtime Data Ownership

| Data | Development | Local build | Online build |
| --- | --- | --- | --- |
| `data/catalog.json` | Served from the working tree | Copied into `dist/` | Copied into `dist/` |
| `data/scores/*.mxl` | Served from the working tree | Copied into `dist/` | Copied into `dist/` |
| `data/analyses/*.json` | Served from the working tree | Copied into `dist/` | Copied into `dist/` |
| `data/performances/catalog.json` | Served from the working tree | Copied into `dist/` | Copied into `dist/` |
| `data/performances/interpretations/*.json` | Served from the working tree | Copied into `dist/` | Copied into `dist/` |
| `data/performances/evaluations/*.json` | Used by validation only | Not emitted as a browser asset | Not emitted as a browser asset |
| `assets/reference-audio/*` | Preferred when present | Required, hash-checked, and copied | Not read |
| R2 reference audio | Development fallback | Not used | Browser audio source |
| `.cache/` and `.local/` | Offline tooling only | Not emitted | Not emitted |

Catalogs, score analyses, and interpretations always come from the tracked `data/` tree. Only the source of the original reference-audio bytes changes between development, local builds, and online builds.

## Completion Workflows

For score, analysis, performance-data, or shared frontend changes:

```powershell
npm run check
npm run build:local
```

Use `npm run dev` for the required interactive desktop and mobile verification. A successful development session is not a substitute for the two completion commands.

For an online artifact, first complete the normal gate, then build with an explicit audio base URL:

```powershell
$env:VITE_REFERENCE_AUDIO_BASE_URL = 'https://assets.example.com/'
npm run build
npm run preview
```

The online build assumes that every catalog `objectKey` is already available under that base URL. Follow the dry-run and synchronization procedure in [`tools/performance/README.md`](../tools/performance/README.md#本地与在线音频). Running the real sync, changing R2 or CORS configuration, publishing, and deployment remain separate actions that require explicit authorization.

## Documentation Ownership

- `README.md` describes the product and provides entry points.
- `AGENTS.md` defines project-wide invariants and authorization boundaries.
- This document owns development commands, build modes, completion gates, and runtime data sources.
- Each `SKILL.md` owns one executable domain workflow.
- Skill `references/` files own data contracts, schema guidance, and conditional domain detail.
- `tools/performance/README.md` owns performance-tool setup, operator commands, and troubleshooting.
