<!-- SPDX-License-Identifier: GPL-3.0-only
     Copyright (C) 2026 Kevin Sint -->
# Voice Lab

One page that hosts the test voices for BOURDON, the firmware of the FM-1. The voices are beta: one can change or go at any time. RUNGLER, METAL and FORMULA have been part of BOURDON since V0.40. The front lists the voices; `#swarm`, `#throat` and so on open one. All of them share one skin, one layout and one page library.

## Folders

- `index.html`: the page, and the list of voices.
- `kit/craft.css`, `kit/craft.js`: the skin, and the page code (the front, the router on `location.hash`, the knobs, Play / Stop / Reset, the pictures, the audio thread).
- `kit/lib.js`: the engine library (`craftLib`, `makeCraftEngine`).
- `voices/<key>/engine.js`: the sound of a voice. `voices/<key>/voice.js`: its page, as one `craft.voice({...})` call.
- `tests/`: one test file for the library and one for each voice.

## Add a voice

1. Write `voices/<key>/engine.js`: `xTables()`, `makeXCore(lib)` and `xShow`.
2. Write `voices/<key>/voice.js`: one `craft.voice({...})` call (name, line, draft, engine functions, start values, knob groups, second picture, texts). Copy `voices/swarm/voice.js`.
3. Add one line for it in the list in `index.html`.
4. Write `tests/<key>.test.js`.

## Run

No build step and no dependency. Serve the folder, so that the engine runs in the browser's audio thread:

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000/`. From a file, the engine runs in the page's own thread.

## Test

```sh
node tests/<voice>.test.js
```

## Licence

GPL-3.0-only. See `LICENSE`.
