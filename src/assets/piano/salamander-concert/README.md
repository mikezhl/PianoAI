# Salamander Concert Piano

PianoAI uses all 16 recorded velocity layers from Alexander Holm's Salamander
Grand Piano V3 (Yamaha C5), plus the matching hammer-release, string-harmonic,
and pedal-action samples. Each velocity layer uses all 30 recorded roots. The
player exposes 32 velocity response steps by equal-power blending adjacent
recorded layers; these are 32 response steps backed by 16 recordings, not 32
separate recorded layers.

The original samples are licensed under CC BY 3.0:
https://creativecommons.org/licenses/by/3.0/

Source:
https://archive.org/details/SalamanderGrandPianoV3

The npm packaging metadata is MIT-licensed by Jan Forst:
https://github.com/darosh/samples-piano-mp3

Sample audio is installed from the pinned `@audio-samples/piano-mp3-*` packages
and emitted by Vite at build time. Binary sample files are not duplicated in Git.
