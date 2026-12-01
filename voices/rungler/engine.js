/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* ==== The RUNGLER engine: two oscillators, A and B, and a shift register of 8 bits that they drive and that drives them. ====
 * Each rising edge of B's square clocks the register: it shifts, and its new first bit is A's square at that moment, or (by LOOP) its own last bit put back.
 * The last three bits are the rung, 0 .. 7. The rung bends both oscillators: A up and B down, from their own notes, by RUNG.
 * It is written to be ported to C, so it is whole numbers: `| 0`, `>>> 0`, typed arrays, and every product goes through lib.mul (a test swaps in a checked one).
 * The two functions use nothing from the page but `lib` (craftLib() of kit/lib.js) and each other: the audio thread gets their text. */

function runglerTables() {
  return {
    start: 0xB2,          /* the register at rest, 10110010: its rotations give rungs of every size, so LOOP 100 % is a pattern of 8 steps and not a still note */
    seed: 20251130,       /* the chance's start: the same knobs give the same samples */
    bendQ8: 9216,         /* 3 octaves in 1/256 semitone: what a full rung bends at RUNG 127 */
    loopTop: 65536,       /* LOOP 127 in 1/65536: the chance is certain */
    /* B's phase step (2^32 a cycle) for each RATE 0 .. 127: round(0.2 Hz * 10000^(RATE / 127) * 2^32 / (24000000 / 544)), written as numbers so that the C has no float */
    rateStep: [
      19471, 20935, 22510, 24203, 26023, 27981, 30085, 32348,
      34781, 37397, 40210, 43235, 46487, 49983, 53743, 57785,
      62132, 66805, 71830, 77233, 83042, 89288, 96004, 103225,
      110990, 119338, 128314, 137966, 148343, 159501, 171498, 184398,
      198268, 213181, 229215, 246456, 264994, 284926, 306357, 329400,
      354177, 380817, 409461, 440259, 473374, 508980, 547263, 588427,
      632686, 680275, 731443, 786460, 845615, 909220, 977608, 1051141,
      1130205, 1215215, 1306620, 1404899, 1510572, 1624192, 1746359, 1877714,
      2018950, 2170809, 2334090, 2509653, 2698422, 2901388, 3119622, 3354270,
      3606567, 3877842, 4169521, 4483139, 4820347, 5182918, 5572761, 5991927,
      6442621, 6927214, 7448257, 8008492, 8610866, 9258548, 9954947, 10703726,
      11508827, 12374485, 13305254, 14306034, 15382089, 16539081, 17783099, 19120687,
      20558885, 22105260, 23767948, 25555698, 27477917, 29544720, 31766981, 34156393,
      36725530, 39487908, 42458064, 45651626, 49085398, 52777447, 56747201, 61015547,
      65604944, 70539542, 75845304, 81550149, 87684095, 94279416, 101370817, 108995611,
      117193918, 126008876, 135486867, 145677763, 156635186, 168416791, 181084572, 194705184
    ],
    /* 2^(n / 12) in 1/65536 for n 0 .. 11, and 2^(n / 3072) in 1/65536 for n 0 .. 255 (3072 is an octave in 1/256 semitone): a bend of x in 1/256 semitone
     * is coarse[x >> 8 mod 12] * fine[x & 255] / 65536, times 2 for each octave in x >> 8 / 12. */
    coarse: [65536, 69433, 73562, 77936, 82570, 87480, 92682, 98193, 104032, 110218, 116772, 123715],
    fine: [
      65536, 65551, 65566, 65580, 65595, 65610, 65625, 65640, 65654, 65669, 65684, 65699, 65714, 65729, 65743, 65758,
      65773, 65788, 65803, 65818, 65832, 65847, 65862, 65877, 65892, 65907, 65922, 65936, 65951, 65966, 65981, 65996,
      66011, 66026, 66041, 66056, 66071, 66085, 66100, 66115, 66130, 66145, 66160, 66175, 66190, 66205, 66220, 66235,
      66250, 66265, 66280, 66294, 66309, 66324, 66339, 66354, 66369, 66384, 66399, 66414, 66429, 66444, 66459, 66474,
      66489, 66504, 66519, 66534, 66549, 66564, 66579, 66594, 66609, 66624, 66639, 66654, 66670, 66685, 66700, 66715,
      66730, 66745, 66760, 66775, 66790, 66805, 66820, 66835, 66850, 66865, 66880, 66896, 66911, 66926, 66941, 66956,
      66971, 66986, 67001, 67016, 67032, 67047, 67062, 67077, 67092, 67107, 67122, 67137, 67153, 67168, 67183, 67198,
      67213, 67228, 67244, 67259, 67274, 67289, 67304, 67320, 67335, 67350, 67365, 67380, 67395, 67411, 67426, 67441,
      67456, 67472, 67487, 67502, 67517, 67532, 67548, 67563, 67578, 67593, 67609, 67624, 67639, 67655, 67670, 67685,
      67700, 67716, 67731, 67746, 67761, 67777, 67792, 67807, 67823, 67838, 67853, 67869, 67884, 67899, 67915, 67930,
      67945, 67961, 67976, 67991, 68007, 68022, 68037, 68053, 68068, 68083, 68099, 68114, 68129, 68145, 68160, 68176,
      68191, 68206, 68222, 68237, 68252, 68268, 68283, 68299, 68314, 68330, 68345, 68360, 68376, 68391, 68407, 68422,
      68438, 68453, 68468, 68484, 68499, 68515, 68530, 68546, 68561, 68577, 68592, 68608, 68623, 68639, 68654, 68670,
      68685, 68701, 68716, 68732, 68747, 68763, 68778, 68794, 68809, 68825, 68840, 68856, 68871, 68887, 68902, 68918,
      68933, 68949, 68965, 68980, 68996, 69011, 69027, 69042, 69058, 69074, 69089, 69105, 69120, 69136, 69152, 69167,
      69183, 69198, 69214, 69230, 69245, 69261, 69276, 69292, 69308, 69323, 69339, 69355, 69370, 69386, 69402, 69417
    ]
  };
}

function makeRunglerCore(lib) {
  var T = runglerTables(), RATE = lib.RATE, FRAMES = lib.FRAMES, mul = lib.mul, random = lib.random, STEPS = 8, HISTORY = 32;
  var want = { freq: 396, rate: 37, rung: 42, loop: 89, tone: 51 };
  var stepsA = new Int32Array(STEPS), stepsATo = new Int32Array(STEPS), changeA = new Int32Array(STEPS);      /* the phase step of A and of B for each rung; they glide over a call */
  var stepsB = new Int32Array(STEPS), stepsBTo = new Int32Array(STEPS), changeB = new Int32Array(STEPS);
  var history = new Uint8Array(HISTORY), written = 0, bits = 0, chance = 0, phaseA = 0, phaseB = 0, fresh = true;
  var loop = 0, loopTo = 0, loopChange = 0, tone = 0, toneTo = 0, toneChange = 0, wave = new Int32Array(FRAMES);

  function knob(v, top) { return v < 0 ? 0 : v > top ? top : Math.round(v); }
  function glide(now, to, frames) { return ((to - now) / frames) | 0; }
  /* base * 2^(x / 3072) / 2^lower, for a bend x in 0 .. 9216 (1/256 semitone). Once a call, so its products may pass 2^31: they stay under 2^53 here (int64_t in C) */
  function bend(base, x, lower) {
    var semitones = x >> 8, octave = (semitones / 12) | 0, ratio = Math.floor(T.coarse[semitones % 12] * T.fine[x & 255] / 65536);      /* 1/65536, under 2^17 */
    return Math.floor(base * ratio * (1 << octave) / (1 << (16 + lower)));      /* base < 2^30, ratio < 2^17, 2^octave <= 8 */
  }
  function rest() {      /* the register and the chance at their start, both phases at 0; the next call takes its values at once */
    bits = T.start; chance = T.seed; phaseA = 0; phaseB = 0; fresh = true; written = 0;
    for (var i = 0; i < HISTORY; i++) history[i] = bits & 7;
  }
  function set(values) { for (var name in values) if (name in want) want[name] = values[name]; }

  function block(frames) {
    var out = frames <= FRAMES ? wave : new Int32Array(frames), place = knob(want.freq, 1000), rung = knob(want.rung, 127);
    var full = (mul(rung, T.bendQ8) / 127) | 0, baseB = T.rateStep[knob(want.rate, 127)], baseA = lib.step(lib.pitch(place));
    var n, i, r, squareA, squareB, previous, triangle, level, step, mix, moved, stepA, stepB, loopNow, toneNow;
    /* the targets of this call: A's and B's step for each rung (A up, B down by r / 7 of a full rung), the chance of LOOP and TONE's blend in 1/16384 */
    for (i = 0; i < STEPS; i++) {
      moved = (mul(full, i) / 7) | 0;      /* full <= 9216 and i <= 7 */
      stepsATo[i] = bend(baseA, moved, 0);
      stepsBTo[i] = bend(baseB, T.bendQ8 - moved, 3);      /* 2^-(moved / 3072) as 2^((9216 - moved) / 3072) / 2^3 */
    }
    loopTo = (mul(knob(want.loop, 127), T.loopTop) / 127) | 0;      /* 127 * 2^16 < 2^24 */
    toneTo = (mul(knob(want.tone, 127), 16384) / 127) | 0;
    if (fresh) { for (i = 0; i < STEPS; i++) { stepsA[i] = stepsATo[i]; stepsB[i] = stepsBTo[i]; } loop = loopTo; tone = toneTo; fresh = false; }
    for (i = 0; i < STEPS; i++) { changeA[i] = glide(stepsA[i], stepsATo[i], frames); changeB[i] = glide(stepsB[i], stepsBTo[i], frames); }
    loopChange = glide(loop, loopTo, frames); toneChange = glide(tone, toneTo, frames);
    for (n = 0; n < frames; n++) {
      r = bits & 7;      /* only the steps of this rung are needed: the start plus n + 1 changes, and |change| * frames <= |target - start| */
      stepA = stepsA[r] + mul(changeA[r], n + 1); stepB = stepsB[r] + mul(changeB[r], n + 1);
      loopNow = loop + mul(loopChange, n + 1); toneNow = tone + mul(toneChange, n + 1);
      phaseA = (phaseA + stepA) >>> 0;
      previous = phaseB;
      phaseB = (phaseB + stepB) >>> 0;
      if ((previous >>> 31) === 0 && (phaseB >>> 31) === 1) {      /* B's square rises: clock the register */
        chance = random(chance);
        level = (chance >>> 16) < loopNow ? bits & 1 : phaseA >>> 31;      /* its own last bit back, or A's state */
        bits = (bits >> 1) | (level << 7);
        history[written++ & (HISTORY - 1)] = bits & 7;
      }
      squareA = phaseA >>> 31 ? 32767 : -32767; squareB = phaseB >>> 31 ? 32767 : -32767;
      step = phaseA >>> 16;      /* A's triangle: up for the first half cycle, down for the second, -32767 .. 32767 */
      triangle = ((step < 32768 ? step : 65535 - step) << 1) - 32767;
      mix = squareA === squareB ? -32767 : 32767;      /* the exclusive-or of the two squares */
      out[n] = triangle + (mul(mix - triangle, toneNow) >> 14);      /* |mix - triangle| < 2^16 and tone <= 2^14: under 2^30 */
    }
    for (i = 0; i < STEPS; i++) { stepsA[i] = stepsATo[i]; stepsB[i] = stepsBTo[i]; }      /* the glide's rounding does not stay: each call ends on its targets */
    loop = loopTo; tone = toneTo;
    return frames <= FRAMES ? out.subarray(0, frames) : out;
  }
  function hz() { return lib.hz(knob(want.freq, 1000)); }
  function view() {      /* for the picture: the register, the rung, the last 32 rungs (oldest first) and the two phases */
    var shown = { bits: new Uint8Array(8), rung: bits & 7, steps: new Uint8Array(HISTORY), a: phaseA / 4294967296, b: phaseB / 4294967296 }, i;
    for (i = 0; i < 8; i++) shown.bits[i] = (bits >> (7 - i)) & 1;      /* the first bit on the left */
    for (i = 0; i < HISTORY; i++) shown.steps[i] = history[(written + i) & (HISTORY - 1)];
    return shown;
  }
  rest();
  return { rate: RATE, frames: FRAMES, set: set, rest: rest, block: block, hz: hz, view: view };
}

/* what each knob is and what it shows: the real value, never its place. For the page and the tests only (the audio thread does not need them) */
function runglerShow() { /* the functions are on the function itself, below */ }
runglerShow.freq = function (place) { return 30 * Math.pow(800 / 30, Math.max(0, Math.min(1000, place)) / 1000); };      /* hertz: FREQ's place 0 .. 1000, geometric, 30 Hz .. 800 Hz */
runglerShow.rate = function (value) { return 0.2 * Math.pow(10000, Math.max(0, Math.min(127, value)) / 127); };      /* hertz: 0.2 Hz .. 2000 Hz */
runglerShow.rung = function (value) { return Math.max(0, Math.min(127, value)) * 36 / 127; };      /* semitones a full rung bends: 0 is OFF .. 36 */
runglerShow.loop = function (value) { return Math.max(0, Math.min(127, value)) * 100 / 127; };      /* percent */
runglerShow.tone = function (value) { return Math.max(0, Math.min(127, value)) * 100 / 127; };      /* percent: 0 A's triangle, 100 the exclusive-or of the squares */
runglerShow.start = { freq: 396, rate: 37, rung: 42, loop: 89, tone: 51, volume: 90 };      /* 110 Hz, B at 2.9 Hz, an octave, LOOP 70 %, TONE 40 % */

if (typeof module !== 'undefined') module.exports = { runglerTables, makeRunglerCore, runglerShow };
