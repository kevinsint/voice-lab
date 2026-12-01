/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* ==== The SWARM engine: eight oscillators, the bees, that pull on each other (Kuramoto's mean field, with Sakaguchi's lag). ====
 * It is written to be ported line by line to C (FM-1/app/drone.h), so it is whole numbers: `| 0` for an int32, `>>> 0` for a uint32 phase, typed arrays, and no
 * product that leaves an int32 (the bound of each is in a comment, and every product goes through `mul`, which the test replaces by a checked one). The two functions use
 * nothing from the page and nothing but each other and the lib (kit/lib.js): the audio thread gets their text (swarmTables and makeSwarmCore), and the tests run them in node. view() gives the picture's numbers.
 * The sine is the firmware's (drone_lfo_wave, two parabolas), the band-limited saw is drone_oscillator's (a ramp and drone_edge), the pitch goes through drone_step_q8. */

function swarmTables() {
  return {
    /* the eight bees' own places in the spread, -1 .. 1 in 1/16384: not evenly spaced, so the beats do not repeat soon; the two outer ones are the ends and the sum is 0 */
    offset: Int16Array.of(-16384, -11633, -6226, -2294, 1475, 6881, 11797, 16384),
    /* the bees' start phases, 2^32 a cycle (0, 0.044, 0.124, 0.191, 0.278, 0.329, 0.533, 0.716 of a turn): the same at each Play, uneven, and their order R is 0.36, so that a sound with no spread and no pull is a wave and not silence */
    start: Uint32Array.of(0, 188978561, 532575945, 820338754, 1194000908, 1413044240, 2289217569, 3075196584),
    /* SPREAD and PULL, 1 .. 127: c = 1 cent * 1200 ^ ((value - 1) / 126), 1 .. 1200 cents. u = 2^(c / 1200) - 1 (0.00058 .. 1) is the bee's distance from FREQ as a part of FREQ (the outer bees are at FREQ * (1 +- u)), kept
     * as a 15 bit number and the shift that puts the point back: u = uMant / 2^uShift, with uMant 16384 .. 32767 */
    uMant: Uint16Array.of(
      0, 19387, 20510, 21698, 22954, 24283, 25689, 27177, 28751, 30415, 32177, 17020, 18006, 19049, 20152, 21319,
      22554, 23861, 25243, 26705, 28252, 29889, 31621, 16726, 17696, 18721, 19806, 20954, 22168, 23453, 24813, 26251,
      27773, 29384, 31088, 16445, 17399, 18409, 19477, 20607, 21803, 23068, 24407, 25824, 27324, 28911, 30591, 32368,
      17125, 18120, 19174, 20289, 21470, 22719, 24042, 25442, 26924, 28493, 30154, 31912, 16887, 17873, 18917, 20022,
      21193, 22432, 23746, 25136, 26610, 28170, 29824, 31576, 16716, 17700, 18743, 19848, 21020, 22262, 23579, 24976,
      26457, 28029, 29697, 31466, 16672, 17669, 18727, 19852, 21046, 22314, 23663, 25096, 26620, 28241, 29966, 31802,
      16878, 17919, 19028, 20211, 21472, 22817, 24254, 25787, 27427, 29179, 31055, 16531, 17607, 18760, 19997, 21326,
      22754, 24290, 25945, 27728, 29652, 31731, 16990, 18208, 19528, 20963, 22523, 24223, 26078, 28107, 30329, 16384),
    uShift: Uint8Array.of(
      0, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 24, 24, 24, 24, 24, 24, 24, 24, 24, 24, 24, 24, 23, 23, 23, 23, 23,
      23, 23, 23, 23, 23, 23, 23, 22, 22, 22, 22, 22, 22, 22, 22, 22, 22, 22, 22, 22, 21, 21, 21, 21, 21, 21, 21, 21,
      21, 21, 21, 21, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 19, 19, 19, 19, 19, 19, 19, 19, 19, 19, 19, 19,
      18, 18, 18, 18, 18, 18, 18, 18, 18, 18, 18, 18, 17, 17, 17, 17, 17, 17, 17, 17, 17, 17, 17, 16, 16, 16, 16, 16,
      16, 16, 16, 16, 16, 16, 15, 15, 15, 15, 15, 15, 15, 15, 15, 14),
    /* PULL's constant: the coupling K is pullK / 16384 times the distance of the outer bees at PULL's cents (in 1/16384). Measured: see the tests */
    pullK: 21299,
    /* TWIST, 0 .. 127: the lag 0 .. 90 degrees, its cosine and sine in 1/16384 */
    twistCos: Uint16Array.of(
      16384, 16383, 16379, 16373, 16364, 16353, 16339, 16323, 16304, 16283, 16259, 16233, 16204, 16173, 16139, 16103,
      16064, 16023, 15980, 15934, 15885, 15834, 15781, 15726, 15667, 15607, 15544, 15479, 15411, 15341, 15269, 15194,
      15117, 15038, 14957, 14873, 14787, 14698, 14607, 14515, 14419, 14322, 14223, 14121, 14017, 13911, 13803, 13693,
      13580, 13466, 13350, 13231, 13111, 12988, 12863, 12737, 12609, 12478, 12346, 12212, 12076, 11938, 11798, 11657,
      11513, 11368, 11222, 11073, 10923, 10771, 10617, 10462, 10306, 10147, 9987, 9826, 9663, 9499, 9333, 9166, 8997,
      8827, 8655, 8483, 8309, 8133, 7957, 7779, 7600, 7420, 7239, 7057, 6873, 6689, 6503, 6317, 6129, 5941, 5752,
      5561, 5370, 5178, 4986, 4792, 4598, 4403, 4208, 4012, 3815, 3618, 3420, 3221, 3022, 2823, 2623, 2423, 2222,
      2021, 1820, 1619, 1417, 1215, 1013, 810, 608, 405, 203, 0),
    twistSin: Uint16Array.of(
      0, 203, 405, 608, 810, 1013, 1215, 1417, 1619, 1820, 2021, 2222, 2423, 2623, 2823, 3022, 3221, 3420, 3618,
      3815, 4012, 4208, 4403, 4598, 4792, 4986, 5178, 5370, 5561, 5752, 5941, 6129, 6317, 6503, 6689, 6873, 7057,
      7239, 7420, 7600, 7779, 7957, 8133, 8309, 8483, 8655, 8827, 8997, 9166, 9333, 9499, 9663, 9826, 9987, 10147,
      10306, 10462, 10617, 10771, 10923, 11073, 11222, 11368, 11513, 11657, 11798, 11938, 12076, 12212, 12346, 12478,
      12609, 12737, 12863, 12988, 13111, 13231, 13350, 13466, 13580, 13693, 13803, 13911, 14017, 14121, 14223, 14322,
      14419, 14515, 14607, 14698, 14787, 14873, 14957, 15038, 15117, 15194, 15269, 15341, 15411, 15479, 15544, 15607,
      15667, 15726, 15781, 15834, 15885, 15934, 15980, 16023, 16064, 16103, 16139, 16173, 16204, 16233, 16259, 16283,
      16304, 16323, 16339, 16353, 16364, 16373, 16379, 16383, 16384)
  };
}

function makeSwarmCore(lib) {
  var T = swarmTables(), FRAMES = lib.FRAMES, BEES = 8;
  var STEP_MIN = 1 << 15, STEP_MAX = 1 << 30;      /* a bee's step each frame is held inside +-2^30 (it never gets near). It can be below 0: the pull can push a bee back, and at 1200 cents the low bee is at 0 Hz. drone_edge divides by step >> 15 and needs a step of 2^15 or more, so the saw's edge is made at the step's size, and at 2^15 for a bee that nearly stands still */
  var phase = new Uint32Array(BEES), cosines = new Int32Array(BEES), sines = new Int32Array(BEES), own = new Int32Array(BEES), ownTo = new Int32Array(BEES), ownChange = new Int32Array(BEES);
  var ref = 0, base = 0, baseTo = 0, baseChange = 0;      /* the reference phase, which runs at FREQ, and the step it runs at */
  var coupling = 0, couplingTo = 0, couplingChange = 0, lagCos = 0, lagCosTo = 0, lagCosChange = 0, lagSin = 0, lagSinTo = 0, lagSinChange = 0, buzz = 0, buzzTo = 0, buzzChange = 0;
  var sumX = 0, sumY = 0, fresh = true, want = { freq: 396, spread: 0, pull: 0, twist: 0, buzz: 0 }, wave = new Int32Array(FRAMES);

  var mul = lib.mul, sine = lib.sine;      /* every product of the frame loop goes through `mul`; a test swaps a checked one into `lib` before it makes a core */
  function limited(value, top) { return value > top ? top : value < -top ? -top : value; }      /* drone_limited */
  function edge(since, step) {      /* drone_edge: what to add to the saw near its fall, to make it smooth (PolyBLEP); `since` is the phase gone since the fall */
    var gap;
    if (since < step) {
      gap = 32768 - ((since / (step >>> 15)) | 0);      /* since < step, so the quotient is under 2^16 */
      return gap > 0 ? mul(gap, gap) >> 15 : 0;      /* gap <= 32768: under 2^30 */
    }
    if (((0 - since) >>> 0) <= step) {
      gap = 32768 - ((((0 - since) >>> 0) / (step >>> 15)) | 0);
      return gap > 0 ? -(mul(gap, gap) >> 15) : 0;
    }
    return 0;
  }
  /* x * q / 16384 for a x of 0 .. 2^27 and a q of -2^15 .. 2^15 (drone_times_q14 with the high part of x in 12 bits: both products stay under 2^30) */
  function by(x, q) { return (mul(x >> 12, q) >> 2) + (mul(x & 4095, q) >> 14); }
  function distance(step, v) {      /* the outer bee's distance from FREQ at SPREAD's or PULL's value, in phase step units: step * u. step < 2^27: the products are under 2^30 */
    var m = T.uMant[v], e = T.uShift[v];
    return (mul(step >> 12, m) >> (e - 12)) + (mul(step & 4095, m) >> e);
  }
  function knob(v, top) { return v < 0 ? 0 : v > top ? top : Math.round(v); }
  function glide(now, to, frames) { return ((to - now) / frames) | 0; }

  function rest() {      /* the bees at their start phases, the reference at 0; the next call takes its values at once */
    var i;
    ref = 0; sumX = sumY = 0;
    for (i = 0; i < BEES; i++) {
      phase[i] = T.start[i]; sines[i] = sine(phase[i]); cosines[i] = sine((phase[i] + 0x40000000) >>> 0);
      sumX += cosines[i]; sumY += sines[i];
    }
    fresh = true;
  }
  function set(values) { for (var name in values) if (name in want) want[name] = values[name]; }

  function block(frames) {
    var out = frames <= FRAMES ? wave : new Int32Array(frames), S = lib.step(lib.pitch(want.freq)), spread = knob(want.spread, 127), pull = knob(want.pull, 127), twist = knob(want.twist, 127);
    var n, i, mx, my, rx, ry, term, step, acc, saw, sin, b, lead = spread ? distance(S, spread) : 0;
    /* the targets of this call: each bee's own step (FREQ plus its place times the spread), the coupling, the lag and BUZZ (in 1/16384). They glide over the call, a step each frame */
    baseTo = S;
    for (i = 0; i < BEES; i++) ownTo[i] = S + by(lead, T.offset[i]);      /* lead < 2^27 */
    couplingTo = pull ? by(distance(S, pull), T.pullK) : 0;      /* the distance < 2^27 and PULL_K < 2^15: K stays under 2^27 */
    lagCosTo = T.twistCos[twist]; lagSinTo = T.twistSin[twist];
    buzzTo = (mul(knob(want.buzz, 127), 16384) + 63) / 127 | 0;      /* 127 * 16384 < 2^21 */
    if (fresh) { base = baseTo; coupling = couplingTo; lagCos = lagCosTo; lagSin = lagSinTo; buzz = buzzTo; for (i = 0; i < BEES; i++) own[i] = ownTo[i]; fresh = false; }
    baseChange = glide(base, baseTo, frames); couplingChange = glide(coupling, couplingTo, frames); lagCosChange = glide(lagCos, lagCosTo, frames); lagSinChange = glide(lagSin, lagSinTo, frames); buzzChange = glide(buzz, buzzTo, frames);
    for (i = 0; i < BEES; i++) ownChange[i] = glide(own[i], ownTo[i], frames);
    for (n = 0; n < frames; n++) {
      base += baseChange; coupling += couplingChange; lagCos += lagCosChange; lagSin += lagSinChange; buzz += buzzChange;
      /* the mean field of the frame before, as a mean (the sums are under 2^18), turned by the lag: each product is under 2^29 and the two together under 2^30 */
      mx = sumX >> 3; my = sumY >> 3;
      rx = (mul(mx, lagCos) + mul(my, lagSin)) >> 14; ry = (mul(my, lagCos) - mul(mx, lagSin)) >> 14;
      sumX = sumY = 0; acc = 0;
      ref = (ref + base) >>> 0;
      for (i = 0; i < BEES; i++) {
        own[i] += ownChange[i];
        /* sin(psi - theta - lag) of the mean field, 1/16384: each product is under 2^30 and is shifted before the two are taken apart */
        term = (mul(ry, cosines[i]) >> 16) - (mul(rx, sines[i]) >> 16);
        step = own[i] + by(coupling, term);      /* |term| <= 2^15 */
        step = step < -STEP_MAX ? -STEP_MAX : step > STEP_MAX ? STEP_MAX : step;
        phase[i] = (phase[i] + step) >>> 0;      /* a step below 0 wraps, as the C uint32 does */
        sin = sine(phase[i]); sines[i] = sin; cosines[i] = sine((phase[i] + 0x40000000) >>> 0);
        sumX += cosines[i]; sumY += sin;
        b = buzz;
        if (b > 0) {      /* the band-limited saw, drone_oscillator's: it falls at the half cycle */
          saw = ((phase[i] | 0) >> 16) + edge((phase[i] - 0x80000000) >>> 0, step < -STEP_MIN ? -step : step < STEP_MIN ? STEP_MIN : step);
          sin += mul(saw - sin, b) >> 14;      /* |saw - sin| < 2^17 and b <= 2^14: under 2^31 */
        }
        acc += sin;      /* eight waves of 2^15 at most */
      }
      out[n] = limited(acc >> 3, 32767);
    }
    return frames <= FRAMES ? out.subarray(0, frames) : out;
  }
  function order() { return Math.min(1, Math.sqrt(sumX * sumX + sumY * sumY) / (BEES * 32767)); }      /* page and tests only: R of the last frame, 0 .. 1 */
  function hive() {      /* for the picture: each bee's phase against the reference, 0 .. 1 of a turn, and R */
    var phases = new Float32Array(BEES), i;
    for (i = 0; i < BEES; i++) phases[i] = ((phase[i] - ref) >>> 0) / 4294967296;
    return { phases: phases, order: order() };
  }
  function hz() { return 440 * Math.pow(2, (lib.pitch(want.freq) / 256 - 69) / 12); }
  rest();
  return { bees: BEES, set: set, block: block, rest: rest, hz: hz, view: hive, phases: phase, steps: own };
}

/* what each knob is and what it shows: the real value, never its place. For the page and the tests only (the audio thread does not need them) */
function swarmShow() { /* the functions are on the function itself, below */ }
swarmShow.freq = function (place) { return 30 * Math.pow(800 / 30, Math.max(0, Math.min(1000, place)) / 1000); };      /* hertz: FREQ's place 0 .. 1000, geometric, 30 Hz .. 800 Hz, as Bow Craft's */
swarmShow.cents = function (value) { return value < 1 ? 0 : Math.pow(1200, (Math.min(127, value) - 1) / 126); };      /* SPREAD's and PULL's value: 0 is OFF, then 1 cent .. 1200 cents */
swarmShow.spread = swarmShow.cents;
swarmShow.pull = swarmShow.cents;
swarmShow.twist = function (value) { return Math.max(0, Math.min(127, value)) * 90 / 127; };      /* degrees */
swarmShow.buzz = function (value) { return Math.max(0, Math.min(127, value)) * 100 / 127; };      /* percent: 0 the sine, 100 the saw */
swarmShow.start = { freq: 396, spread: 64, pull: 62, twist: 0, buzz: 32, volume: 90 };      /* FREQ 110 Hz, SPREAD about 35 cents, PULL a little under it */

if (typeof module !== 'undefined') module.exports = { swarmTables, makeSwarmCore, swarmShow };
