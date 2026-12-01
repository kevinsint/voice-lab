/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* ==== The FORMULA engine: one formula of a counter makes all the sound (the practice known as "bytebeat"). ====
 * A counter t steps up at the CLOCK's rate (a phase accumulator at the firmware's rate); the low 8 bits of the formula of t, A and B are the sample, and it holds between two steps.
 * No oscillator, no filter. It is written to be ported line by line to C: `| 0`, `>>> 0`, `Math.imul`, typed arrays.
 * All the formula math is uint32 and wraps, as C's uint32_t does. This voice is the one place where a product that leaves an int32 is wanted: the wrap is the sound,
 * so the "no product leaves an int32" rule of the other voices does not apply here (only the output stage keeps its bounds). No division or modulo by a value that can be 0.
 * The two functions use nothing but each other and `lib` (the audio thread gets their text). */

function formulaTables() {
  return {
    /* CLOCK, 0 .. 127: geometric, 500 Hz .. 32000 Hz, as the phase step of the counter (2^32 a step of t each frame): round(500 * 64^(i / 127) * 2^32 / rate), in whole numbers so C has the same */
    step: Uint32Array.of(
    48676296, 50296691, 51971027, 53701101, 55488768, 57335945, 59244612, 61216818,
    63254677, 65360374, 67536169, 69784394, 72107460, 74507860, 76988167, 79551041,
    82199231, 84935578, 87763015, 90684576, 93703393, 96822703, 100045854, 103376300,
    106817614, 110373487, 114047732, 117844289, 121767231, 125820765, 130009237, 134337141,
    138809116, 143429961, 148204629, 153138242, 158236092, 163503644, 168946550, 174570645,
    180381962, 186386733, 192591398, 199002611, 205627248, 212472415, 219545451, 226853943,
    234405729, 242208908, 250271849, 258603198, 267211891, 276107161, 285298547, 294795907,
    304609426, 314749630, 325227393, 336053952, 347240919, 358800291, 370744465, 383086251,
    395838886, 409016045, 422631861, 436700937, 451238361, 466259725, 481781138, 497819245,
    514391249, 531514922, 549208627, 567491343, 586382675, 605902884, 626072905, 646914371,
    668449632, 690701784, 713694693, 737453017, 762002237, 787368681, 813579554, 840662965,
    868647961, 897564556, 927443761, 958317620, 990219246, 1023182851, 1057243788, 1092438587,
    1128804992, 1166382005, 1205209927, 1245330400, 1286786451, 1329622541, 1373884610, 1419620127,
    1466878144, 1515709342, 1566166091, 1618302505, 1672174498, 1727839847, 1785358251, 1844791397,
    1906203024, 1969658995, 2035227365, 2102978452, 2172984920, 2245321846, 2320066811, 2397299976,
    2477104171, 2559564984, 2644770851, 2732813153, 2823786313, 2917787897, 3014918717, 3115282945
    ),
    /* LOOP's 16 zones: 256 steps .. 2^22 steps in powers of two, then 0 = ENDLESS */
    loop: Uint32Array.of(256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144, 524288, 1048576, 2097152, 4194304, 0),
    /* the 16 formulas as text, from the plain to the wild; core.at() is the same, in the same order */
    text: [
      't*(A+1)', 't*(A+1)^t>>(B+1)', 't*(1+(t>>A&B))', 't*(t>>A|t>>B)',
      '(t*5&t>>A)|(t*3&t>>B)', '(t&t>>A)*(B+1)', 't*(3+(t>>A&3))^t>>B', 't*(t>>A&t>>B&15)',
      't*(t>>A)&t*(t>>B)', '(t*(t>>A)|t>>B)^t>>7', '(t*t>>A)&(t>>B|t)', '(t*t>>A)^t*(B+1)',
      '(t*(t>>A)^t*(t>>B))+t', '(t*t*t>>A)^t>>B', '(t^t>>(A+1))*(t>>B|1)', 't*(t^t>>(A+1))>>B'
    ],
    DC_SHIFT: 10,      /* the DC blocker's pole: the mean follows at 1 / 2^10 of the gap each frame (about 7 Hz) */
    SCALE: 180         /* (value - 128) * 180: +-23040, about 0.7 of a full sample */
  };
}

function makeFormulaCore(lib) {
  var T = formulaTables(), RATE = lib.RATE, FRAMES = lib.FRAMES, RING = 4096;
  var want = { clock: 85, formula: 28, a: 44, b: 68, loop: 124 };      /* the start: see formulaShow.start */
  var out = new Int32Array(FRAMES), ring = new Uint8Array(RING), pushed = 0;      /* ring: the formula's value at each step of t */
  var acc = 0, t = 0, step = 0, stepTo = 0, fresh = true, dcq = 0, clockStep = -1;      /* acc: the phase accumulator (uint32, 2^32 a step of t); dcq: the DC blocker's mean in 1/2^DC_SHIFT; clockStep: the step given by set({ clockStep }), -1 when the CLOCK knob rules */

  function knob(value, zones) { var v = value < 0 ? 0 : value > 127 ? 127 : value | 0; return (v * zones) >> 7; }      /* the zone of a knob, 0 .. zones - 1 */
  function at(index, t, a, b) {      /* the formula's 8 bit value at t, with A and B in 0 .. 15 */
    var v;
    switch (index) {
      case 0: v = Math.imul(t, a + 1); break;
      case 1: v = Math.imul(t, a + 1) ^ (t >>> (b + 1)); break;
      case 2: v = Math.imul(t, 1 + ((t >>> a) & b)); break;
      case 3: v = Math.imul(t, (t >>> a) | (t >>> b)); break;
      case 4: v = (Math.imul(t, 5) & (t >>> a)) | (Math.imul(t, 3) & (t >>> b)); break;
      case 5: v = Math.imul(t & (t >>> a), b + 1); break;
      case 6: v = Math.imul(t, 3 + ((t >>> a) & 3)) ^ (t >>> b); break;
      case 7: v = Math.imul(t, (t >>> a) & (t >>> b) & 15); break;
      case 8: v = Math.imul(t, t >>> a) & Math.imul(t, t >>> b); break;
      case 9: v = (Math.imul(t, t >>> a) | (t >>> b)) ^ (t >>> 7); break;
      case 10: v = (Math.imul(t, t) >>> a) & ((t >>> b) | t); break;
      case 11: v = (Math.imul(t, t) >>> a) ^ Math.imul(t, b + 1); break;
      case 12: v = (Math.imul(t, t >>> a) ^ Math.imul(t, t >>> b)) + t; break;
      case 13: v = (Math.imul(Math.imul(t, t), t) >>> a) ^ (t >>> b); break;
      case 14: v = Math.imul(t ^ (t >>> (a + 1)), (t >>> b) | 1); break;
      default: v = Math.imul(t, t ^ (t >>> (a + 1))) >>> b; break;
    }
    return v & 255;
  }
  function rest() { acc = 0; t = 0; dcq = 0; fresh = true; pushed = 0; ring.fill(0); }
  function set(values) {      /* clockStep (a uint32, the firmware's: the step comes from FREQ) replaces the CLOCK knob until clock is set again */
    for (var name in values) {
      if (name === 'clockStep') clockStep = values.clockStep >>> 0;
      else if (name in want) { want[name] = values[name]; if (name === 'clock') clockStep = -1; }
    }
  }

  function block(frames) {
    var n, index = knob(want.formula, 16), a = knob(want.a, 16), b = knob(want.b, 16), count = T.loop[knob(want.loop, 16)];
    var clock = want.clock < 0 ? 0 : want.clock > 127 ? 127 : want.clock | 0, down, quot, rem, err = 0, sum, x, v, mean;
    stepTo = clockStep >= 0 ? clockStep : T.step[clock];      /* a step is under 2^32: at most one step of t a frame, so the accumulator wraps once at most */
    if (fresh) { step = stepTo; fresh = false; }
    /* CLOCK glides over the call in whole numbers: the gap is shared in 'frames' parts, quot each and the rest (under 'frames') one by one, so the last frame is at stepTo exactly */
    down = stepTo < step;
    quot = ((down ? step - stepTo : stepTo - step) / frames) >>> 0;
    rem = (down ? step - stepTo : stepTo - step) - quot * frames;
    if (count !== 0 && t >= count) t = 0;      /* LOOP made shorter than t */
    for (n = 0; n < frames; n++) {
      step += down ? -quot : quot;
      err += rem;
      if (err >= frames) { err -= frames; step += down ? -1 : 1; }
      sum = acc + step;
      acc = sum >>> 0;
      if (sum > 4294967295) {      /* the accumulator wrapped: t takes one step */
        t = (t + 1) >>> 0;
        if (count !== 0 && t >= count) t = 0;
        ring[pushed & (RING - 1)] = at(index, t, a, b);
        pushed++;
      }
      v = at(index, t, a, b);      /* the sample holds between steps; a new FORMULA, A or B is heard at once */
      x = (v - 128) * T.SCALE;      /* |x| <= 23040 */
      mean = dcq >> T.DC_SHIFT;
      dcq += x - mean;      /* |dcq| < 2^25 */
      x -= mean;
      out[n] = x > 32767 ? 32767 : x < -32767 ? -32767 : x;
    }
    return frames < FRAMES ? out.subarray(0, frames) : out;
  }
  function view() {      /* for the picture: the last 4096 values of the formula, oldest first, ending at the newest */
    var values = new Uint8Array(RING), i;
    for (i = 0; i < RING; i++) values[i] = ring[(pushed + i) & (RING - 1)];
    return { t: t, value: at(knob(want.formula, 16), t, knob(want.a, 16), knob(want.b, 16)), values: values, loop: T.loop[knob(want.loop, 16)] };
  }
  function hz() { return 0; }      /* no one note */
  rest();
  return { rate: RATE, frames: FRAMES, set: set, rest: rest, block: block, hz: hz, view: view, at: at };
}

/* what each knob is and what it shows: the real value, never its place. For the page and the tests only (the audio thread does not need them) */
function formulaShow() { /* the functions are on the function itself, below */ }
formulaShow.zone = function (value, zones) { var v = value < 0 ? 0 : value > 127 ? 127 : Math.floor(value); return (v * zones) >> 7; };
formulaShow.clock = function (value) { return 500 * Math.pow(64, Math.max(0, Math.min(127, Math.floor(value))) / 127); };      /* hertz: 500 .. 32000, geometric */
formulaShow.formula = function (value) { return formulaTables().text[formulaShow.zone(value, 16)]; };      /* the formula's own text, A and B as letters */
formulaShow.a = function (value) { return formulaShow.zone(value, 16); };
formulaShow.b = formulaShow.a;
formulaShow.steps = function (value) { return formulaTables().loop[formulaShow.zone(value, 16)]; };      /* the count of steps, 0 = endless */
formulaShow.loop = function (value, clockValue) {      /* the count of steps, and seconds at the CLOCK when under 100 s; clockValue is the CLOCK knob now (the start when it is not given) */
  var steps = formulaShow.steps(value), seconds;
  if (steps === 0) return 'ENDLESS';
  seconds = steps / formulaShow.clock(clockValue === undefined ? formulaShow.start.clock : clockValue);
  return steps + ' steps' + (seconds < 100 ? ', ' + (seconds < 10 ? seconds.toFixed(2) : seconds.toFixed(1)) + ' s' : '');
};
formulaShow.start = { clock: 85, formula: 28, a: 44, b: 68, loop: 124, volume: 90 };      /* 8100 Hz, t*(t>>A|t>>B) with A 5 and B 8, ENDLESS */

if (typeof module !== 'undefined') module.exports = { formulaTables, makeFormulaCore, formulaShow };
