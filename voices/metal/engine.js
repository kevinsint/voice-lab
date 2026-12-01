/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* ==== The METAL engine: a piece of metal as eight modes (eight resonators, each with one ringing frequency), hit by dust (small random grains). ====
 * Whole numbers, ported line by line to C (the FM-1's app/metal.h gives these samples bit for bit): `| 0` for an int32, typed arrays, every product of a frame loop through lib.mul
 * (a test swaps in a checked one), no 64-bit multiply in a frame. Once a call a product may pass 2^31 if it stays under 2^53 (exact in a double; int64_t in C): it is written as a
 * plain `*` with Math.floor for a shift, never through lib.mul. No float math makes a sample: what was once a call in floats is now in the tables of metalTables.
 * metalTables and makeMetalCore use nothing but each other and `lib`: the audio thread gets their text.
 * THE MODE. A two-state rotation (the "magic circle"): x = a * (x - e * y), then y = y + e * x, with a = 1 - g. e = 2 sin(pi f / rate) is exact for the tune: the mode rings at f whatever e is,
 * and it is stable up to 18 kHz (e < 1.92), where a two-pole with 2 cos would have no room at 30 Hz (cos = 0.99999). The pair has |pole|^2 = a exactly, so g = 1 - r^2 sets the ring time (r = the gain of a frame).
 * e and g are 22 bit fractions (e < 2^23, g < 2^23); the state is held under 2^28. A product x * c goes in three parts, `qm`: x in 14 bit halves, c in 11 bit halves (the low*low part is under 8 and is dropped).
 * A mode's frequency is FREQ's phase step (lib.step, the firmware's drone_step_q8) times its multiple (1/65536); e comes from a table of 2 sin over a quarter cycle, 65 entries with a straight
 * line between (the firmware's parabola sine is up to 27 % off near 0: far too coarse for a tune), and g from RING's time: 13.8 / (time * rate) * sqrt(multiple), then 1 - exp(-u) as u - u^2 / 2.
 * COST OF A MODE A FRAME: 6 products for the two rotations, 3 more for the decay once in 2^s frames (s = 0..4, so that a long ring still has a decay that is not rounded to nothing), 2 adds, 1 clamp: 6 to 9 products, 12 to 18 shifts.
 * Eight modes: 48 to 72 products, and the exciter and the soft bound add 6 (8 on a frame with a grain).
 * THE EXCITER: a grain is a positive impulse (random strength), through two one-pole low-passes (HIT: 0 % = 4 ms each, so a rounded bump that only moves the low modes; 100 % = no low-pass, a click that moves all of them), then added to y of each mode.
 * THE LOUDNESS: a grain is scaled by 1 / sqrt(rate * max(ring, 0.25 s)), so that the power stays the same from 0.5 to 2000 hits a second (power = rate * the energy of one hit), and a soft bound guards. */

function metalTables() {
  return {
    /* the multiples of the lowest mode in 1/65536 (the first is 1): a string (1, 2, .. 8), a free bar (1, 2.76, 5.40, 8.93, 13.34, 18.64, 24.81, 31.87), a bell (1, 2.0, 2.4, 3.0, 4.5, 5.33, 6.67, 8.0) */
    string: Int32Array.of(65536, 131072, 196608, 262144, 327680, 393216, 458752, 524288),
    bar: Int32Array.of(65536, 180879, 353894, 585236, 874250, 1221591, 1625948, 2088632),
    bell: Int32Array.of(65536, 131072, 157286, 196608, 294912, 349307, 437125, 524288),
    /* by RING's value 0 .. 127: the time to -60 dB in ms, 50 * 400^(v / 127); 65536 / sqrt(max(time, 0.25 s)) for the grain */
    ringMs: Int32Array.of(50, 52, 55, 58, 60, 63, 66, 70, 73, 76, 80, 84, 88, 92, 97, 101, 106, 112, 117, 123, 128, 135, 141, 148, 155, 163, 170, 179, 187, 196, 206, 216, 226, 237, 249, 261, 273, 286, 300, 315, 330, 346, 363, 380, 399, 418, 438, 459, 481, 505, 529, 554, 581, 609, 639, 670, 702, 736, 771, 809, 848, 889, 932, 977, 1024, 1073, 1125, 1180, 1237, 1296, 1359, 1425, 1493, 1565, 1641, 1720, 1803, 1891, 1982, 2078, 2178, 2283, 2394, 2509, 2630, 2757, 2891, 3030, 3177, 3330, 3491, 3660, 3836, 4022, 4216, 4420, 4633, 4857, 5092, 5338, 5595, 5866, 6149, 6446, 6758, 7084, 7426, 7785, 8161, 8555, 8969, 9402, 9856, 10332, 10831, 11354, 11903, 12478, 13081, 13713, 14375, 15069, 15797, 16561, 17361, 18199, 19078, 20000),
    ringScale: Int32Array.of(131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 131072, 128280, 125429, 122545, 119652, 116768, 114084, 111415, 108774, 106313, 103751, 101366, 99025, 96733, 94495, 92222, 90106, 88049, 85979, 83979, 81984, 80065, 78219, 76391, 74637, 72863, 71168, 69507, 67885, 66303, 64763, 63267, 61788, 60331, 58924, 57568, 56217, 54900, 53635, 52387, 51159, 49971, 48807, 47658, 46551, 45463, 44407, 43374, 42356, 41374, 40411, 39469, 38544, 37649, 36768, 35914, 35076, 34256, 33461, 32678, 31918, 31172, 30447, 29737, 29043, 28366, 27706, 27059, 26429, 25813, 25210, 24623, 24049, 23488, 22941, 22406, 21883, 21373, 20875, 20389, 19913, 19449, 18996, 18553, 18120, 17698, 17285, 16883, 16489, 16104, 15729, 15362, 15004, 14654),
    /* by DUST's value: the chance of a grain each frame in 1/2^32, (0.5 * 4000^(v / 127) a second) / rate; 65536 / sqrt(that rate) for the grain */
    dustStep: Int32Array.of(48676, 51961, 55468, 59211, 63207, 67473, 72027, 76888, 82077, 87616, 93529, 99841, 106579, 113771, 121449, 129646, 138395, 147735, 157705, 168348, 179710, 191838, 204784, 218604, 233358, 249106, 265918, 283864, 303021, 323471, 345301, 368604, 393480, 420035, 448382, 478642, 510945, 545427, 582236, 621530, 663475, 708251, 756049, 807073, 861540, 919683, 981749, 1048005, 1118732, 1194232, 1274827, 1360862, 1452703, 1550742, 1655397, 1767115, 1886372, 2013678, 2149576, 2294645, 2449504, 2614814, 2791281, 2979656, 3180745, 3395405, 3624551, 3869162, 4130281, 4409022, 4706574, 5024208, 5363278, 5725230, 6111610, 6524065, 6964356, 7434361, 7936085, 8471670, 9043399, 9653713, 10305215, 11000685, 11743090, 12535599, 13381591, 14284677, 15248710, 16277803, 17376346, 18549027, 19800849, 21137153, 22563640, 24086397, 25711921, 27447147, 29299478, 31276818, 33387602, 35640838, 38046139, 40613766, 43354676, 46280561, 49403907, 52738039, 56297181, 60096520, 64152266, 68481723, 73103363, 78036905, 83303397, 88925310, 94926631, 101332964, 108171642, 115471843, 123264715, 131583506, 140463708, 149943211, 160062459, 170864626, 182395802, 194705184),
    dustScale: Int32Array.of(92682, 89704, 86822, 84033, 81334, 78721, 76192, 73744, 71375, 69082, 66862, 64714, 62635, 60623, 58675, 56790, 54966, 53200, 51491, 49837, 48236, 46686, 45186, 43734, 42329, 40970, 39653, 38379, 37146, 35953, 34798, 33680, 32598, 31551, 30537, 29556, 28607, 27688, 26798, 25937, 25104, 24297, 23517, 22761, 22030, 21322, 20637, 19974, 19333, 18712, 18110, 17529, 16965, 16420, 15893, 15382, 14888, 14410, 13947, 13499, 13065, 12645, 12239, 11846, 11465, 11097, 10741, 10395, 10062, 9738, 9425, 9123, 8830, 8546, 8271, 8006, 7748, 7499, 7259, 7025, 6800, 6581, 6370, 6165, 5967, 5775, 5590, 5410, 5236, 5068, 4905, 4748, 4595, 4448, 4305, 4166, 4033, 3903, 3778, 3656, 3539, 3425, 3315, 3209, 3106, 3006, 2909, 2816, 2725, 2638, 2553, 2471, 2392, 2315, 2240, 2168, 2099, 2031, 1966, 1903, 1842, 1783, 1725, 1670, 1616, 1564, 1514, 1465),
    /* by HIT's value, from the time of each low-pass, excite = 0.004 s * (1 - v / 127)^2: its alpha in 1/32768, 1 - exp(-1 / (excite * rate)) (32768: none), and 2 pi excite * rate in 1/256 (the make-up of the low mode) */
    hitAlpha: Int32Array.of(185, 188, 191, 194, 197, 201, 204, 207, 211, 214, 218, 222, 226, 230, 234, 238, 242, 247, 251, 256, 261, 265, 271, 276, 281, 287, 292, 298, 304, 310, 317, 323, 330, 337, 344, 352, 360, 368, 376, 384, 393, 402, 412, 422, 432, 442, 453, 465, 476, 489, 501, 514, 528, 542, 557, 573, 589, 606, 623, 641, 660, 680, 701, 723, 746, 770, 795, 821, 849, 878, 909, 941, 975, 1011, 1049, 1089, 1131, 1176, 1224, 1274, 1328, 1385, 1446, 1511, 1580, 1655, 1734, 1819, 1911, 2010, 2116, 2231, 2356, 2491, 2638, 2798, 2973, 3164, 3374, 3606, 3861, 4144, 4458, 4808, 5199, 5639, 6134, 6693, 7329, 8054, 8884, 9838, 10939, 12212, 13688, 15398, 17372, 19630, 22166, 24911, 27694, 30181, 31921, 32660, 32767, 32768, 32768, 32768),
    hitAhead: Int32Array.of(283852, 279400, 274982, 270600, 266253, 261942, 257665, 253424, 249218, 245047, 240911, 236810, 232745, 228715, 224720, 220760, 216836, 212946, 209092, 205273, 201489, 197741, 194028, 190349, 186706, 183099, 179526, 175989, 172487, 169020, 165588, 162191, 158830, 155504, 152213, 148957, 145736, 142551, 139401, 136286, 133206, 130161, 127152, 124178, 121239, 118335, 115466, 112633, 109835, 107072, 104344, 101651, 98994, 96371, 93784, 91233, 88716, 86234, 83788, 81377, 79001, 76661, 74355, 72085, 69850, 67650, 65485, 63356, 61262, 59203, 57179, 55190, 53237, 51318, 49435, 47587, 45775, 43997, 42255, 40548, 38876, 37239, 35638, 34071, 32540, 31044, 29584, 28158, 26768, 25413, 24093, 22808, 21559, 20344, 19165, 18021, 16913, 15839, 14801, 13798, 12830, 11897, 10999, 10137, 9310, 8518, 7761, 7040, 6353, 5702, 5086, 4505, 3960, 3449, 2974, 2534, 2129, 1760, 1426, 1126, 862, 634, 440, 282, 158, 70, 18, 0),
    /* 2 sin(pi i / 128) in 1/2^22, i = 0 .. 64: e for a phase step of i * 2^25 (a quarter cycle of sine over half the steps) */
    sine: Int32Array.of(0, 205867, 411609, 617104, 822227, 1026855, 1230864, 1434132, 1636536, 1837954, 2038265, 2237349, 2435084, 2631353, 2826037, 3019018, 3210181, 3399411, 3586592, 3771613, 3954362, 4134730, 4312606, 4487885, 4660461, 4830229, 4997088, 5160937, 5321677, 5479211, 5633445, 5784285, 5931642, 6075425, 6215549, 6351928, 6484482, 6613129, 6737793, 6858399, 6974873, 7087145, 7195149, 7298819, 7398092, 7492909, 7583212, 7668947, 7750063, 7826511, 7898244, 7965220, 8027397, 8084740, 8137212, 8184783, 8227423, 8265108, 8297814, 8325522, 8348215, 8365879, 8378504, 8386082, 8388608)
  };
}

function makeMetalCore(lib) {
  var T = metalTables(), mul = lib.mul, FRAMES = lib.FRAMES, MODES = 8, SEED = 7;
  var TOP_STEP = 1752346657, RING_FALL = 336243927, DECAY_ROOM = 32212254;      /* the step of 18 kHz; 13.8155 / rate in 1/2^30 times 1000 (per ms); 0.03 in 1/2^30 */
  var STATE_MAX = 268435455, GRAIN_MAX = 33554432, SOFT = 65536;
  var x = new Int32Array(MODES), y = new Int32Array(MODES), turn = new Int32Array(MODES), turnTo = new Int32Array(MODES), turnChange = new Int32Array(MODES);
  var decay = new Int32Array(MODES), decayMask = new Int32Array(MODES), multiples = new Int32Array(MODES), wave = new Int32Array(FRAMES);
  var want = { freq: 396, shape: 64, ring: 87, dust: 32, hit: 64 }, seed = SEED, hits = 0, fresh = true, count = MODES, pending = false, dustOn = true, low1 = 0, low2 = 0;

  function qm(v, hi, lo) { return (mul(v >> 14, hi) << 3) + (mul(v >> 14, lo) >> 8) + (mul(v & 16383, hi) >> 11); }      /* v * c / 2^22 for c = hi * 2^11 + lo: |v| < 2^28, hi < 2^12, lo < 2^11: each product is under 2^26 */
  function lowpass(v, alpha) { return (mul(v >> 14, alpha) >> 1) + (mul(v & 16383, alpha) >> 15); }      /* v * alpha / 2^15 for an alpha of 0 .. 2^15 and |v| < 2^28: each product under 2^29 */
  function soft(v) {      /* a bound at 32767: v at 2^16 is the top; the curve is v - v|v| / 2^17, with a slope of 1 at 0 and 0 at the top */
    var t = v > SOFT ? SOFT : v < -SOFT ? -SOFT : v, out = t - (mul(t >> 1, (t < 0 ? -t : t) >> 1) >> 15);
    return out > 32767 ? 32767 : out < -32767 ? -32767 : out;
  }
  function knob(v) { return v < 0 ? 0 : v > 127 ? 127 : Math.round(v); }
  function set(values) { for (var name in values) if (name in want) want[name] = values[name]; }
  function root(n) {      /* the whole square root of 0 <= n < 2^30, bit by bit */
    var r = 0, bit = 1 << 28;
    while (bit > n) bit >>= 2;
    while (bit) { if (n >= r + bit) { n -= r + bit; r = (r >> 1) + bit; } else r >>= 1; bit >>= 2; }
    return r;
  }
  function mix() {      /* the multiples of the shape now: STRING at 0, BAR at 64, BELL at 127, a straight line between (truncated, as C's division) */
    var v = knob(want.shape), from = v <= 64 ? T.string : T.bar, to = v <= 64 ? T.bar : T.bell, k;
    for (k = 0; k < MODES; k++) multiples[k] = from[k] + (v <= 64 ? ((to[k] - from[k]) * v / 64) | 0 : ((to[k] - from[k]) * (v - 64) / 63) | 0);
  }
  function turnOf(step) {      /* e = 2 sin(pi step / 2^32) in 1/2^22, for a step under 2^31: the sine table with a straight line between */
    var at = step >>> 25, part = step & 33554431;
    return T.sine[at] + Math.floor((T.sine[at + 1] - T.sine[at]) * part / 33554432);
  }
  function rest() {
    x.fill(0); y.fill(0); turn.fill(0); low1 = low2 = 0; seed = SEED; hits = 0; fresh = true; pending = false;
  }

  function block(frames) {
    var out = frames <= FRAMES ? wave : new Int32Array(frames), ring = knob(want.ring), dust = knob(want.dust), hit = knob(want.hit), step = lib.step(lib.pitch(want.freq));
    var alpha = T.hitAlpha[hit], fall = Math.floor(RING_FALL / T.ringMs[ring]), grainAmp, threshold, n, k, e, g, u, shift, acc, amp, strength, exc, xi, yi, hi, lo, modeStep, ahead, makeUp;
    mix(); count = 0;
    /* once a call: each mode's e from its step, g from its ring time, and how often the decay is applied */
    for (k = 0; k < MODES; k++) {
      modeStep = Math.floor(step * multiples[k] / 65536);
      if (modeStep > TOP_STEP) break;      /* a mode above 18 kHz is silent: they rise with k, so the rest are too */
      count++;
      turnTo[k] = turnOf(modeStep);
      u = Math.floor(fall * root(multiples[k] * 256) / 4096);      /* the ring rule: a mode rings 1 / sqrt(its multiple) of the lowest mode's time; root(m * 256) is sqrt(m) in 1/4096 */
      g = u - Math.floor(u * u / 2147483648);      /* 1 - exp(-u) in 1/2^30: u is at most 0.036, so the u^3 / 6 left out is under 0.03 % */
      for (shift = 0; shift < 4 && g * (2 << shift) <= DECAY_ROOM; shift++);
      decay[k] = Math.min(8388607, Math.floor((g * (1 << shift) + 128) / 256)); decayMask[k] = (1 << shift) - 1;
    }
    if (fresh) { for (k = 0; k < count; k++) turn[k] = turnTo[k]; fresh = false; }
    for (k = 0; k < MODES; k++) { if (k >= count) { x[k] = y[k] = 0; } turnChange[k] = k < count ? ((turnTo[k] - turn[k]) / frames) | 0 : 0; }
    /* the grain: 1 / sqrt(rate * ring), the ring from 0.25 s up; times the make-up of the low-pass at the lowest mode, 1 + (2 pi excite f)^2 (the bump is soft, so the low mode gets less of it).
     * Each part is held where a larger one could not change the grain (it is under GRAIN_MAX anyway), so that the products stay under 2^53 for any step */
    ahead = Math.min(2097152, Math.floor(T.hitAhead[hit] * step / 16777216));      /* 2 pi excite f in 1/65536 */
    makeUp = Math.min(33554432, 65536 + Math.floor(ahead * ahead / 65536));
    grainAmp = Math.min(GRAIN_MAX - 1, Math.floor(Math.floor(T.dustScale[dust] * T.ringScale[ring] / 128) * makeUp / 65536));
    threshold = dustOn ? T.dustStep[dust] : 0;
    for (n = 0; n < frames; n++) {
      amp = 0; seed = lib.random(seed);
      if (seed < threshold || pending) {
        if (pending) strength = 16384; else { seed = lib.random(seed); strength = 2048 + ((seed >>> 18) - (seed >>> 21)); }      /* 1/8 .. 1 in 1/16384 */
        amp = mul(grainAmp >> 9, strength) >> 5; hits++; pending = false;      /* (grainAmp >> 9) < 2^16 and strength <= 2^14 */
      }
      low1 += lowpass(amp - low1, alpha); low2 += lowpass(low1 - low2, alpha); exc = low2;
      acc = 0;
      for (k = 0; k < count; k++) {
        e = turn[k] += turnChange[k]; hi = e >> 11; lo = e & 2047;
        xi = x[k] - qm(y[k], hi, lo);
        if ((n & decayMask[k]) === 0) { g = decay[k]; xi -= qm(xi, g >> 11, g & 2047); }
        yi = y[k] + qm(xi, hi, lo) + exc;
        x[k] = xi > STATE_MAX ? STATE_MAX : xi < -STATE_MAX ? -STATE_MAX : xi; y[k] = yi > STATE_MAX ? STATE_MAX : yi < -STATE_MAX ? -STATE_MAX : yi;
        acc += xi >> 4;      /* eight of under 2^24 */
      }
      out[n] = soft(acc >> 6);
    }
    for (k = 0; k < count; k++) turn[k] = turnTo[k];
    return frames <= FRAMES ? out.subarray(0, frames) : out;
  }
  function amps() {      /* page and tests only: each mode's size now, sqrt(x^2 + y^2 - e x y) (that is what the rotation keeps), in the units of the state */
    var list = new Float64Array(MODES), k, e;
    for (k = 0; k < count; k++) { e = turn[k] / 4194304; list[k] = Math.sqrt(Math.max(0, x[k] * x[k] + y[k] * y[k] - e * x[k] * y[k])); }
    return list;
  }
  function level(k) {      /* a mode's level 0 .. 255 for a picture, in whole numbers as the firmware: 255 at a size of 2^24, 0 at 60 dB below, 255 / 60 dB a step of 1 */
    var x8 = x[k] >> 8, y8 = y[k] >> 8, size2 = x8 * x8 + y8 * y8 - Math.floor(Math.floor(x8 * y8 / 2048) * turn[k] / 2048), top = 0, place, part;      /* the size squared in 1/2^16 of the state's: under 2^42 */
    if (k >= count || size2 <= 0) return 0;
    while (Math.pow(2, top + 1) <= size2) top++;
    part = top >= 8 ? Math.floor(size2 / Math.pow(2, top - 8)) - 256 : size2 * Math.pow(2, 8 - top) - 256;      /* the next 8 bits: log2(1 + f) as f, at most 0.09 off */
    place = (top - 32) * 256 + part;      /* log2(size2 / 2^32) in 1/256; 2^32 is 0 dB */
    place = 255 + ((place * 3275) >> 16);      /* 255 / 60 dB over 20 log10(2) / 2 dB a unit of log2: 12.79 a unit, 3275 / 65536 a 1/256 */
    return place < 0 ? 0 : place > 255 ? 255 : place;
  }
  function view() {
    var ratios = new Float32Array(MODES), levels = new Float32Array(MODES), k;
    mix();
    for (k = 0; k < MODES; k++) { ratios[k] = multiples[k] / 65536; levels[k] = level(k) / 255; }
    return { ratios: ratios, levels: levels, hits: hits };
  }
  function hz() { return lib.hz(want.freq); }
  rest();
  return { rate: lib.RATE, frames: FRAMES, set: set, rest: rest, block: block, hz: hz, view: view, test: { grain: function () { pending = true; }, dust: function (on) { dustOn = on; }, amps: amps } };
}

/* what a knob's value shows, in whole numbers as the firmware's metal_shown: 0 SHAPE in percent from the string (0) to the bell (100), the bar at 50; 1 RING in ms to -60 dB;
 * 2 DUST in hits in 1/10 a second (the rate the grains really have: the chance a frame times 10 * 750000 / 17 frames a second); 3 HIT in percent, 0 soft .. 100 hard */
function metalShown(which, value) {
  var T = metalTables(), v = value < 0 ? 0 : value > 127 ? 127 : Math.round(value);
  if (which === 1) return T.ringMs[v];
  if (which === 2) return Math.floor((T.dustStep[v] * 7500000 + 17 * 2147483648) / (17 * 4294967296));
  return Math.floor((v * 100 + 63) / 127);
}
/* what each knob is and what it shows: the real value, never its place. For the page and the tests only (the audio thread does not need them) */
function metalShow() { /* the functions are on the function itself, below */ }
metalShow.freq = function (place) { return 30 * Math.pow(800 / 30, Math.max(0, Math.min(1000, place)) / 1000); };      /* hertz: FREQ's place 0 .. 1000, geometric, 30 Hz .. 800 Hz, as lib.hz */
metalShow.shape = function (value) { return metalShown(0, value); };      /* percent from the string (0) to the bell (100); the bar is at 50 (64) */
metalShow.ring = function (value) { return metalShown(1, value) / 1000; };      /* seconds, to -60 dB: 0.05 s .. 20 s */
metalShow.dust = function (value) { return metalShown(2, value) / 10; };      /* grains a second: 0.5 .. 2000 */
metalShow.hit = function (value) { return metalShown(3, value); };      /* percent: 0 soft .. 100 hard */
metalShow.start = { freq: 396, shape: 64, ring: 87, dust: 32, hit: 64, volume: 90 };      /* a bar at 110 Hz, ringing 3 s, under about 4 hits a second */

if (typeof module !== 'undefined') module.exports = { metalTables, makeMetalCore, metalShow, metalShown };
