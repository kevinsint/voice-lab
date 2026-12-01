/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* ==== The THROAT engine: a glottal pulse (or a breath) sent into a tube of 22 sections, with a tongue and lips. ====
 * The tube is the textbook Kelly-Lochbaum line: two waves in each section, one sample to cross it, and at each junction the reflection k = (A1 - A2) / (A1 + A2) from the two areas.
 * It is written to be ported line by line to C (FM-1/app/drone.h), so it is whole numbers: `| 0` for an int32, `>>> 0` for a uint32 phase, typed arrays, and no product that leaves
 * an int32 (the bound of each is in a comment, and every product goes through `mul`, which the test replaces by a checked one). The shape (areas, reflections, the pulse's times)
 * is made once a call in floats, as swarm-craft's per call setup is, and glides over the call: the frame loop has no division and no float. The two functions use nothing
 * from the page and nothing but each other and the lib (kit/lib.js): the audio thread gets their text (throatTables and makeThroatCore), and the tests run them in node. view() gives the picture's numbers.
 * The sine is the firmware's (drone_lfo_wave, two parabolas), the noise is the firmware's (seed * 1664525 + 1013904223), the pitch goes through drone_step_q8. */

function throatTables() {
  return {
    /* the tube: one sample to cross a section is c / rate = 350 / 44117.6 = 7.9 mm, so 22 sections are 17.5 cm and the first resonance of a straight tube is rate / (4 * 22) = 501 Hz */
    sections: 22,
    /* the reflection at the voice box (+0.75) and at the lips (-0.85), in 1/16384; what leaves the lips is the wave that arrives times (1 - 0.85) = 0.15 */
    reflGlottis: 12288, reflLips: -13926, leaveLips: 2458,
    /* the loss of each section: a wave loses 1 / 2^9 of itself each time it crosses one, so the round trip keeps 0.915 (no multiply) */
    lossShift: 9,
    /* the source's level: the rms of what goes into the tube, in the tube's own unit. Its largest peak (a pressed voice at a high note) stays under 2^14 and the tube's waves under 2^15 */
    sourceRms: 1000,
    /* the output's gain, in 1/256, and the shift of the slow DC blocker (a pole at 6.8 Hz) */
    outGain: 5250, dcShift: 10,
    /* the pitch wander: +-0.5 % of FREQ (in 1/2^20: 5243), a new target every 32 calls (0.19 s), reached by a straight line over those 32 calls; the seed is the firmware's noise seed at Play */
    wanderTop: 5243, wanderCalls: 32, wanderSeed: 12345
  };
}

function makeThroatCore(lib) {
  var T = throatTables(), FRAMES = lib.FRAMES, N = T.sections, KS = N - 1;
  /* the values that glide over a call (an int32 each) and, after them, one reflection for each junction */
  var BASE = 0, RISE_END = 1, OPEN_END = 2, RISE_RATE = 3, FALL_RATE = 4, AMP_RISE = 5, AMP_FALL = 6, NOISE_OPEN = 7, NOISE_CLOSED = 8, REFL = 9, COUNT = REFL + KS;
  var RISING = 0, FALLING = 1, CLOSED = 2;
  var par = new Int32Array(COUNT), parTo = new Int32Array(COUNT), parChange = new Int32Array(COUNT);
  var waveR = new Int32Array(N), waveL = new Int32Array(N), nextR = new Int32Array(N), nextL = new Int32Array(N);      /* the wave that goes to the lips and the one that goes to the voice box, at the end of each section the wave goes to */
  var diameters = new Float32Array(N), forced = null, tongueAt = 0.5;
  var phase = 0, mode = RISING, sub = 0, seed = 1, dc = 0, wander = 0, wanderTo = 0, wanderChange = 0, wanderSeed = T.wanderSeed, wanderCall = 0, fresh = true;
  var want = { freq: 396, tongue: 64, mouth: 64, lips: 64, breath: 40 }, wave = new Int32Array(FRAMES);

  var mul = lib.mul, sine = lib.sine;      /* every product of the frame loop goes through `mul`; a test swaps a checked one into `lib` before it makes a core */
  function limited(value, top) { return value > top ? top : value < -top ? -top : value; }      /* drone_limited */
  /* x * q / 16384 for a x of 0 .. 2^27 and a q of -2^15 .. 2^15 (drone_times_q14 with the high part of x in 12 bits: both products stay under 2^30) */
  function by(x, q) { return (mul(x >> 12, q) >> 2) + (mul(x & 4095, q) >> 14); }
  function knob(v, top) { return v < 0 ? 0 : v > top ? top : Math.round(v); }
  function glide(now, to, frames) { return ((to - now) / frames) | 0; }
  var lcg = lib.random;
  function smooth(x) { return x * x * (3 - 2 * x); }
  function bump(x, centre, width) { var u = (x - centre) / width; return Math.exp(-u * u); }

  /* the tube's diameters, 0 .. 1 of the widest, from the voice box (0) to the lips (N - 1): a rest shape, the tongue's hump, the tongue root and the mouth, then the lips */
  function shapeOf(tongue, mouth, lips) {
    var out = new Float32Array(N), t = tongue / 127, m = mouth / 127, l = lips / 127, i, x, d, g, root, wide, lipsOpen = 0.25 + 0.75 * l;
    tongueAt = 0.3 + 0.45 * t;
    for (i = 0; i < N; i++) {
      x = i / (N - 1);
      d = x < 0.1 ? 0.4 : x < 0.3 ? 0.4 + 0.4 * smooth((x - 0.1) / 0.2) : 0.8;      /* narrower above the voice box, then the throat, then the mouth */
      g = bump(x, tongueAt, 0.12);
      d += g * (Math.min(d, 0.2 + 0.8 * m) - d);      /* the hump: the gap under it is as wide as MOUTH says */
      root = m * (1 - t) * bump(x, 0.27, 0.09);      /* a low tongue at the back fills the throat */
      d *= 1 - 0.6 * root;
      wide = m * smooth(Math.max(0, Math.min(1, (x - 0.45) / 0.25)));      /* and a low tongue opens the mouth */
      d += (1 - d) * 0.8 * wide;
      if (i >= N - 3) d = Math.min(d, lipsOpen);
      out[i] = d;
    }
    return out;
  }

  /* what a call sets out to reach: the step, the pulse (its times, rates and sizes), the noise and the reflections */
  function targets() {
    var S = lib.step(lib.pitch(want.freq)), b = knob(want.breath, 127) / 127, d = forced || shapeOf(knob(want.tongue, 127), knob(want.mouth, 127), knob(want.lips, 127)), i, a, c;
    var open = 0.35 + 0.45 * b, fall = open * (0.15 + 0.25 * b), rise = open - fall;      /* the open part of the cycle, its sharp end, its rise */
    var voice = Math.min(1, (127 - knob(want.breath, 127)) / 63), air = T.sourceRms * (0.03 + 0.77 * b * b * b) * Math.sqrt(3);      /* the pulse is full to the middle of BREATH and gone at its top; the noise's peak */
    var norm = T.sourceRms / ((Math.PI / 2) * Math.sqrt(0.5 * (1 / rise + 1 / fall))) * voice;      /* the rms of the pulse's change is the same at each BREATH */
    parTo[BASE] = S;
    parTo[RISE_END] = Math.round(rise * 2147483648); parTo[OPEN_END] = Math.round(open * 2147483648);      /* in the top 31 bits of the phase */
    parTo[RISE_RATE] = Math.round(S / (2 * rise)); parTo[FALL_RATE] = Math.round(S / (4 * fall));      /* the sub phase of the half sine of the rise and of the quarter sine of the fall */
    parTo[AMP_RISE] = Math.round(norm * (Math.PI / 2) / rise); parTo[AMP_FALL] = Math.round(norm * (Math.PI / 2) / fall);
    parTo[NOISE_OPEN] = Math.round(air); parTo[NOISE_CLOSED] = Math.round(air * (1 - 0.7 * voice));      /* louder in the open part, while there is a pulse */
    for (i = 0; i < KS; i++) {
      a = Math.max(d[i], 0.08); a *= a; c = Math.max(d[i + 1], 0.08); c *= c;
      parTo[REFL + i] = Math.round(16384 * (a - c) / (a + c));
    }
    for (i = 0; i < N; i++) diameters[i] = d[i];
  }
  function setDiameters(list) { forced = list ? Float32Array.from(list) : null; }      /* a hook for the tests: the diameters, N of them, in place of the knobs */
  function rest() {
    waveR.fill(0); waveL.fill(0); phase = 0; mode = RISING; sub = 0; seed = 1; dc = 0; wander = 0; wanderTo = 0; wanderSeed = T.wanderSeed; wanderCall = 0; fresh = true;
  }
  function set(values) { for (var name in values) if (name in want) want[name] = values[name]; }

  function block(frames) {
    var out = frames <= FRAMES ? wave : new Int32Array(frames), n, i, j, step, previous, half, pulse, noise, level, w, d, sample, x, x2, x3, rights, lefts, swap;
    targets();
    if (fresh) { for (j = 0; j < COUNT; j++) par[j] = parTo[j]; fresh = false; }
    for (j = 0; j < COUNT; j++) parChange[j] = glide(par[j], parTo[j], frames);
    if (wanderCall === 0) { wanderSeed = lcg(wanderSeed); wanderTo = ((wanderSeed >>> 16) % (2 * T.wanderTop + 1)) - T.wanderTop; }
    wanderChange = ((wanderTo - wander) / ((T.wanderCalls - wanderCall) * frames)) | 0;      /* a straight line to the target over the calls that are left before the next one */
    wanderCall = (wanderCall + 1) % T.wanderCalls;
    for (n = 0; n < frames; n++) {
      for (j = 0; j < COUNT; j++) par[j] += parChange[j];
      wander += wanderChange;
      step = par[BASE] + by(par[BASE], wander >> 6);      /* the step is under 2^27 (800 Hz is 7.8e7): the helper's bound */
      previous = phase; phase = (phase + step) >>> 0;
      if (phase < previous) { mode = RISING; sub = 0; }
      half = phase >>> 1;
      if (mode === RISING && half >= par[RISE_END]) { mode = FALLING; sub = 0; }
      if (mode === FALLING && half >= par[OPEN_END]) mode = CLOSED;
      if (mode === RISING) { sub += par[RISE_RATE]; if (sub > 0x7fffffff) sub = 0x7fffffff; pulse = mul(sine(sub), par[AMP_RISE]) >> 15; }      /* 2^15 times an amplitude under 2^15 */
      else if (mode === FALLING) { sub += par[FALL_RATE]; if (sub > 0x3fffffff) sub = 0x3fffffff; pulse = -(mul(sine(sub), par[AMP_FALL]) >> 15); }
      else pulse = 0;
      seed = lcg(seed); noise = (seed >>> 16) - 32768;
      level = mode === CLOSED ? par[NOISE_CLOSED] : par[NOISE_OPEN];
      /* the voice box: the wave that comes back, reflected, and what the source adds (the pulse's change and the breath) */
      nextR[0] = (mul(waveL[0], T.reflGlottis) >> 14) + pulse + (mul(noise, level) >> 15);
      for (i = 0; i < KS; i++) {
        d = waveR[i] - waveL[i + 1]; d = d > 65536 ? 65536 : d < -65536 ? -65536 : d;      /* a guard: the product of a reflection (under 2^14) and d stays under 2^30 */
        w = mul(par[REFL + i], d) >> 14;
        nextR[i + 1] = waveR[i] + w; nextL[i] = waveL[i + 1] + w;
      }
      nextL[KS] = mul(waveR[KS], T.reflLips) >> 14;
      sample = mul(mul(waveR[KS], T.leaveLips) >> 14, T.outGain) >> 7;      /* what leaves the lips: the wave that arrives, 0.15 of it, and the gain; the first product is under 2^29 and the second under 2^31 (the checked multiply of test 8 holds it) */
      for (i = 0; i < N; i++) { nextR[i] -= nextR[i] >> T.lossShift; nextL[i] -= nextL[i] >> T.lossShift; }
      swap = waveR; waveR = nextR; nextR = swap; swap = waveL; waveL = nextL; nextL = swap;
      dc += sample - (dc >> T.dcShift); x = limited(sample - (dc >> T.dcShift), 32768);      /* the DC blocker keeps the mean 2^10 times larger, so that its shift has no dead band */
      x2 = mul(x, x) >> 15; x3 = mul(x2, x) >> 15;      /* the soft bound, 1.5 x - x^3 / 2 on -1 .. 1: it reaches 1 at 1, and everything under it is bent a little */
      out[n] = limited(x + (x >> 1) - (x3 >> 1), 32767);
    }
    return frames <= FRAMES ? out.subarray(0, frames) : out;
  }
  function shape() { return { diameters: Float32Array.from(diameters), tongue: tongueAt }; }
  function hz() { return 440 * Math.pow(2, (lib.pitch(want.freq) / 256 - 69) / 12); }
  rest(); targets();
  return { sections: N, set: set, block: block, rest: rest, hz: hz, view: shape, setDiameters: setDiameters };
}

/* what each knob is and what it shows: the real value, never its place. For the page and the tests only (the audio thread does not need them) */
function throatShow() { /* the functions are on the function itself, below */ }
throatShow.freq = function (place) { return 30 * Math.pow(800 / 30, Math.max(0, Math.min(1000, place)) / 1000); };      /* hertz: FREQ's place 0 .. 1000, geometric, 30 Hz .. 800 Hz, as swarm-craft's */
throatShow.percent = function (value) { return Math.max(0, Math.min(127, value)) * 100 / 127; };
throatShow.tongue = throatShow.percent;      /* percent: 0 far back in the throat, 100 at the front, behind the teeth */
throatShow.mouth = throatShow.percent;      /* percent: 0 the tongue high, a narrow gap, 100 the tongue low, wide open */
throatShow.lips = throatShow.percent;      /* percent: 0 almost closed and round, 100 wide */
throatShow.breath = throatShow.percent;      /* percent: 0 pressed and bright, 100 a whisper */
throatShow.start = { freq: 396, tongue: 8, mouth: 124, lips: 110, breath: 40, volume: 90 };      /* FREQ 110 Hz and an open vowel, near an "ah": the tongue back and low, the lips wide */

if (typeof module !== 'undefined') module.exports = { throatTables, makeThroatCore, throatShow };
