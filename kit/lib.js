/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* ==== The Voice Lab's shared engine library: what every voice's core uses, and the wrapper that makes a core a playable engine. ====
 * A plain script. craftLib and makeCraftEngine use nothing from the page and nothing but their arguments: the audio thread gets their text, and the tests run them in node.
 * A voice's core is `makeXCore(lib)`: { set(values), rest(), block(n) -> Int32Array of n <= 256 frames of +-32767, hz(), view() -> a plain object of numbers and typed arrays }.
 * It reads `lib.mul` when it is made, so a test can swap in a checked multiply before it makes a core. */

function craftLib() {
  var RATE = 24000000 / 544, FRAMES = 256;
  /* drone_step_q8's table: the phase step of F3 .. F4 for each semitone, 174.614 Hz * 2^(n / 12) * 2^32 * 544 / 24000000 */
  var stepF3 = Uint32Array.of(16999137, 18009958, 19080886, 20215494, 21417570, 22691125, 24040410, 25469927, 26984448, 28589026, 30289018, 32090097, 33998274);
  /* FREQ's place 0 .. 1000 is geometric in Hz, so linear in pitch: 30 Hz is pitch 22.5 and 800 Hz is pitch 79.4, in 1/256 semitone: round((69 + 12 log2(Hz / 440)) * 256) */
  var PITCH_LOW = 5762, PITCH_HIGH = 20314;
  var lib = {
    RATE: RATE,
    FRAMES: FRAMES,
    /* the one int32 multiply helper: every product of a frame loop goes through it, and a test swaps in one that throws when a product leaves an int32 */
    mul: function (a, b) { return a * b; },
    pitch: function (place) { return PITCH_LOW + Math.round((PITCH_HIGH - PITCH_LOW) * Math.max(0, Math.min(1000, place)) / 1000); },
    step: function (pitchQ8) {      /* drone_step_q8: the phase step (2^32 a cycle) for a pitch in 1/256 semitone (it stops at pitch 0 and 127) */
      var pitch = pitchQ8 < 0 ? 0 : pitchQ8 > 127 * 256 ? 127 * 256 : pitchQ8, fromF = (pitch >> 8) + 7, octave = Math.floor(fromF / 12), at = fromF % 12;
      /* (high - low) >> 8 is under 2^17 and times 255 under 2^25; the step is under 2^32 and uint32 in C */
      var step = stepF3[at] + (((stepF3[at + 1] - stepF3[at]) >>> 8) * (pitch & 255));
      return octave < 5 ? step >>> (5 - octave) : (step * Math.pow(2, octave - 5)) >>> 0;
    },
    stepHz: function (hertz) { return Math.round(hertz * 4294967296 / RATE) >>> 0; },      /* floats: once a call, never in a frame loop */
    sine: function (phase) {      /* drone_lfo_wave, DRONE_LFO_SINE: two parabolas, close to a sine, -32767 .. 32767; phase is a uint32 */
      var ramp = (phase | 0) >> 16, size = ramp < 0 ? -ramp : ramp, value = lib.mul(ramp, 32768 - size) >> 13;      /* |ramp| <= 32768 and 32768 - size <= 32768: under 2^28 */
      return value > 32767 ? 32767 : value < -32767 ? -32767 : value;
    },
    hz: function (place) { return 30 * Math.pow(800 / 30, Math.max(0, Math.min(1000, place)) / 1000); },      /* hertz of a FREQ place: geometric, 30 Hz .. 800 Hz */
    random: function (seed) { return (Math.imul(seed, 1664525) + 1013904223) >>> 0; }      /* the firmware's noise: it wraps in a uint32 by design, so it is not a `mul` */
  };
  return lib;
}

function makeCraftEngine(core, rate) {
  var CORE_RATE = 24000000 / 544, N = 256, ONE_TO_ONE = rate === 44100, ratio = ONE_TO_ONE ? 1 : CORE_RATE / rate;
  var FADE = 0.3, fadeStep = 1 / (FADE * rate), smooth = 1 - Math.exp(-1 / (0.01 * rate));
  var buf = new Float32Array(N), at = N, before = 0, after = 0, place = 0;      /* the core's block as it is read; the two samples between which the output reads */
  var playing = false, fade = 0, volume = 90 / 127, volumeTo = volume;
  var RING = 16384, ring = new Float32Array(RING), filled = 0;      /* the last samples of the core, for the picture */

  function pull() {      /* the core's next sample, -1 .. 1 */
    if (at === N) {
      var raw = core.block(N), i;
      for (i = 0; i < N; i++) buf[i] = raw[i] / 32768;
      at = 0;
    }
    var value = buf[at++];
    ring[filled++ & (RING - 1)] = value;
    return value;
  }
  function set(values) {
    var core_values = {}, name;
    for (name in values) { if (name === 'volume') volumeTo = Math.max(0, Math.min(127, values.volume)) / 127; else core_values[name] = values[name]; }
    core.set(core_values);
  }
  function play() {      /* from the core's rest */
    if (playing) return;
    playing = true; core.rest(); at = N; before = after = place = 0; filled = 0;
  }
  function stop() { playing = false; }
  function process(out) {
    for (var n = 0; n < out.length; n++) {
      var value, shown;
      volume += (volumeTo - volume) * smooth;      /* always, so that a VOLUME set while stopped is there at the next Play */
      if (!playing && fade <= 0) { out[n] = 0; continue; }      /* stopped and faded out: the core is not run */
      fade = playing ? Math.min(1, fade + fadeStep) : Math.max(0, fade - fadeStep);
      if (ONE_TO_ONE) value = pull();
      else {
        place += ratio;
        while (place >= 1) { before = after; after = pull(); place -= 1; }
        value = before + (after - before) * place;
      }
      shown = value * fade * volume;
      out[n] = shown > 1 ? 1 : shown < -1 ? -1 : shown;
    }
  }
  /* the picture: the last wave, about 4 periods of it, from a rising zero crossing so that it stands still. With no pitch (hz 0) the last 20 ms as they are. null while there is too little to show */
  function picture() {
    var hertz = core.hz(), length, count, tail, from, i, wave;
    if (hertz > 0) {
      length = CORE_RATE / hertz; count = Math.min(RING / 2, Math.round(4 * length)); tail = Math.min(RING, count + Math.ceil(2 * length) + 2);
    } else { count = Math.round(0.02 * CORE_RATE); tail = count; }
    if (filled < tail) return null;
    wave = new Float32Array(tail);
    for (i = 0; i < tail; i++) wave[i] = ring[(filled - tail + i) & (RING - 1)];
    from = tail - count;
    if (hertz > 0) for (i = 1; i + count <= tail; i++) if (wave[i - 1] < 0 && wave[i] >= 0) { from = i; break; }
    return wave.slice(from, from + count);
  }
  function message(m) {
    if (m.set) set(m.set);
    if (m.play !== undefined) { if (m.play) play(); else stop(); }
  }
  return { core: core, set: set, play: play, stop: stop, process: process, picture: picture, view: function () { return core.view(); }, message: message, active: function () { return playing || fade > 0; } };
}

if (typeof module !== 'undefined') module.exports = { craftLib, makeCraftEngine };
