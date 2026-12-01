/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* The METAL engine, run in node with no browser: node tests/metal.test.js (PIN=1 prints the golden cases) */
'use strict';
const assert = require('node:assert');
const vm = require('node:vm');
const { craftLib, makeCraftEngine } = require('../kit/lib.js');
const { metalTables, makeMetalCore, metalShow, metalShown } = require('../voices/metal/engine.js');
const RATE = 24000000 / 544, FRAMES = 256;

const results = [];
function test(name, body) {
  const began = Date.now();
  try { body(); results.push({ name, ok: true }); console.log('ok   ' + name + ' (' + (Date.now() - began) + ' ms)'); }
  catch (error) { results.push({ name, ok: false }); console.log('FAIL ' + name + '\n' + (error && error.stack || error)); }
}
const placeOfHz = (hz) => Math.round(1000 * Math.log(hz / 30) / Math.log(800 / 30));
const ringValue = (seconds) => Math.round(127 * Math.log(seconds / 0.05) / Math.log(400));
const dustValue = (rate) => Math.round(127 * Math.log(rate / 0.5) / Math.log(4000));
function make(set, lib) { const core = makeMetalCore(lib || craftLib()); core.set(set || {}); return core; }
function render(core, frames) {      /* `frames` samples in calls of 256 */
  const out = new Int32Array(frames);
  for (let at = 0; at < frames; at += FRAMES) out.set(core.block(Math.min(FRAMES, frames - at)), at);
  return out;
}
function rms(samples) { let sum = 0; for (const v of samples) sum += v * v; return Math.sqrt(sum / samples.length); }
function fnv(samples) {      /* FNV-1a over the four bytes of each sample */
  let hash = 0x811c9dc5;
  for (const sample of samples) for (let shift = 0; shift < 32; shift += 8) hash = Math.imul(hash ^ ((sample >> shift) & 255), 0x01000193) >>> 0;
  return hash;
}
function fft(re, im) {      /* in place, radix 2 */
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = -2 * Math.PI / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(angle * k), wi = Math.sin(angle * k), u = i + k, v = i + k + len / 2, xr = re[v] * wr - im[v] * wi, xi = re[v] * wi + im[v] * wr;
      re[v] = re[u] - xr; im[v] = im[u] - xi; re[u] += xr; im[u] += xi;
    }
  }
}
const BINS = 131072, BIN_HZ = RATE / BINS;
function spectrum(samples) {      /* the amplitude of each bin from a Hann window */
  const re = new Float64Array(BINS), im = new Float64Array(BINS), out = new Float64Array(BINS / 2);
  for (let i = 0; i < BINS; i++) re[i] = samples[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / BINS));
  fft(re, im);
  for (let i = 0; i < BINS / 2; i++) out[i] = Math.hypot(re[i], im[i]);
  return out;
}
function peakNear(spec, hz) {      /* the frequency of the highest bin within 3 % (at least 6 bins) of hz, from a parabola through the log of three bins */
  const span = Math.max(6, Math.round(0.03 * hz / BIN_HZ)), centre = Math.round(hz / BIN_HZ);
  let best = centre - span;
  for (let i = centre - span; i <= centre + span; i++) if (spec[i] > spec[best]) best = i;
  const a = Math.log(spec[best - 1]), b = Math.log(spec[best]), c = Math.log(spec[best + 1]);
  return (best + 0.5 * (a - c) / (a - 2 * b + c)) * BIN_HZ;
}
const SHAPES = { STRING: { value: 0, table: [1, 2, 3, 4, 5, 6, 7, 8] }, BAR: { value: 64, table: [1, 2.76, 5.40, 8.93, 13.34, 18.64, 24.81, 31.87] }, BELL: { value: 127, table: [1, 2.0, 2.4, 3.0, 4.5, 5.33, 6.67, 8.0] } };

test('1. bounded and finite at every corner of the five knobs', () => {
  for (let corner = 0; corner < 32; corner++) {
    const core = make({ freq: corner & 1 ? 1000 : 0, shape: corner & 2 ? 127 : 0, ring: corner & 4 ? 127 : 0, dust: corner & 8 ? 127 : 0, hit: corner & 16 ? 127 : 0 });
    const out = render(core, 8 * FRAMES);
    for (const v of out) assert.ok(Number.isInteger(v) && v >= -32767 && v <= 32767, 'corner ' + corner + ' gave ' + v);
    const view = core.view();
    for (let k = 0; k < 8; k++) assert.ok(Number.isFinite(view.ratios[k]) && view.levels[k] >= 0 && view.levels[k] <= 1);
  }
});

test('2. one hard grain: the eight modes are at FREQ times the multiples within 0.5 %', () => {
  let worst = 0;
  for (const name in SHAPES) for (const hz of [30, 110, 800]) {
    const core = make({ freq: placeOfHz(hz), shape: SHAPES[name].value, ring: 127, hit: 127, dust: 0 });
    core.test.dust(false); core.test.grain();
    const spec = spectrum(render(core, BINS)), real = metalShow.freq(placeOfHz(hz));
    let heard = 0;
    SHAPES[name].table.forEach((multiple, k) => {
      if (real * multiple > 18000) return;
      heard++;
      const found = peakNear(spec, real * multiple);
      worst = Math.max(worst, Math.abs(found / (real * multiple) - 1));
      assert.ok(Math.abs(found / (real * multiple) - 1) < 0.005, name + ' ' + hz + ' Hz mode ' + (k + 1) + ': ' + found.toFixed(2) + ' Hz for ' + (real * multiple).toFixed(2));
    });
    assert.strictEqual(core.view().ratios.length, 8);
    assert.ok(heard >= 5);
  }
  console.log('     the worst mode is ' + (worst * 100).toFixed(3) + ' % off');
});

test('3. RING: the lowest mode falls 60 dB in the shown time within 20 %', () => {
  for (const seconds of [0.05, 2, 20]) for (const place of [0, 1000]) {
    const value = ringValue(seconds), shown = metalShow.ring(value), core = make({ freq: place, ring: value, hit: 127, dust: 0 });
    core.test.dust(false); core.test.grain();
    const t1 = 0.1 * shown, t2 = 0.5 * shown;
    render(core, Math.round(t1 * RATE)); const a1 = core.test.amps()[0];
    render(core, Math.round((t2 - t1) * RATE)); const a2 = core.test.amps()[0];
    const per60 = 60 / (20 * Math.log10(a1 / a2) / (t2 - t1));      /* the time for 60 dB at the measured slope */
    console.log('     ' + shown.toFixed(2) + ' s at ' + place + ': measured ' + per60.toFixed(3) + ' s');
    assert.ok(Math.abs(per60 / shown - 1) < 0.2, seconds + ' s at ' + place + ': measured ' + per60.toFixed(3) + ' s for ' + shown.toFixed(3));
  }
});

test('4. DUST: the count of grains in 4 s is the shown rate, and the loudness holds from 5 to 2000 a second', () => {
  for (const rate of [20, 200, 2000]) {
    const value = dustValue(rate), shown = metalShow.dust(value), core = make({ dust: value });
    render(core, Math.round(4 * RATE));
    const hits = core.view().hits;
    assert.ok(Math.abs(hits / (4 * shown) - 1) < 0.2, shown.toFixed(1) + ' a second: ' + hits + ' grains in 4 s');
  }
  const loud = (value) => rms(render(make({ dust: value }), Math.round(8 * RATE)).subarray(Math.round(2 * RATE)));
  const slow = loud(dustValue(5)), fast = loud(127), dB = 20 * Math.log10(fast / slow);
  console.log('     rms at 5 a second ' + slow.toFixed(0) + ', at 2000: ' + fast.toFixed(0) + ' (' + dB.toFixed(1) + ' dB)');
  assert.ok(Math.abs(dB) < 12);
});

test('5. HIT 0 % puts at least 20 dB less into mode 8 against mode 1 than HIT 100 %', () => {
  const ratio = (hit) => {
    const core = make({ ring: 127, hit, dust: 0 });
    core.test.dust(false); core.test.grain(); render(core, Math.round(0.1 * RATE));
    const a = core.test.amps();
    assert.ok(a[0] > 0 && a[7] > 0);
    return 20 * Math.log10(a[7] / a[0]);
  };
  const soft = ratio(0), hard = ratio(127);
  console.log('     mode 8 against mode 1: soft ' + soft.toFixed(1) + ' dB, hard ' + hard.toFixed(1) + ' dB');
  assert.ok(hard - soft >= 20);
});

/* the pinned cases: PIN=1 node tests/metal.test.js prints them */
const PINS = [
  { name: 'the start', set: metalShow.start, peak: 15311, hash: 2855394864, samples: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], later: [-1302, -1317, -1334, -1355, -1380, -1408, -1440, -1476, -1516, -1557, -1600, -1644, -1689, -1733, -1776, -1818, -1855, -1893, -1930, -1965, -1997, -2029, -2059, -2087, -2115, -2141, -2167, -2193, -2217, -2242, -2267, -2292, -2313, -2339, -2364, -2388, -2411, -2434, -2454, -2472, -2487, -2500, -2511, -2520, -2528, -2534, -2541, -2548, -2553, -2561, -2573, -2587, -2604, -2623, -2645, -2670, -2698, -2726, -2758, -2791, -2826, -2862, -2898, -2937] },
  { name: 'a low string, hit soft', set: { freq: 0, shape: 0, ring: 40, dust: 100, hit: 20 }, peak: 24616, hash: 564681632, samples: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -1, -1, -1, -1], later: [-13226, -13215, -13203, -13192, -13179, -13168, -13155, -13143, -13097, -13084, -13072, -13059, -13046, -13033, -13020, -13007, -12802, -12788, -12775, -12760, -12746, -12733, -12719, -12704, -12660, -12646, -12631, -12616, -12602, -12587, -12572, -12557, -12353, -12337, -12322, -12306, -12290, -12274, -12257, -12241, -12199, -12183, -12166, -12150, -12132, -12115, -12098, -12080, -11878, -11861, -11842, -11824, -11805, -11787, -11769, -11749, -11709, -11690, -11671, -11652, -11631, -11612, -11592, -11572] },
  { name: 'a high bell, all at the top', set: { freq: 1000, shape: 127, ring: 127, dust: 127, hit: 127 }, peak: 21801, hash: 1547435273, samples: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -438, -696, -699, -510], later: [-4203, -4434, -2832, -491, 1465, 2555, 3039, 3249, 3151, 2376, 668, -1573, -3210, -3239, -1362, 1650, 4035, 4512, 2813, -275, -3100, -4451, -4267, -3247, -2255, -1670, -1189, -295, 1047, 2100, 1885, -109, -3245, -5955, -6974, -5949, -3576, -1314, -510, -1357, -2776, -3337, -2230, 355, 3165, 5148, 5992, 6059, 5895, 5723, 5264, 4075, 2083, -98, -1387, -1163, 230, 1568, 1579, -182, -2902, -5001, -5330, -3662] }
];
test('6. the same knobs give the same samples (pinned: the first 64, 64 later, and a hash of 2 s)', () => {
  for (const one of PINS) {
    const out = render(make(one.set), Math.round(2 * RATE)), peak = Math.max(...Array.from(out, Math.abs));
    if (process.env.PIN) { console.log(JSON.stringify({ name: one.name, peak, hash: fnv(out), samples: Array.from(out.slice(0, 64)), later: Array.from(out.slice(20000, 20064)) })); continue; }
    assert.ok(peak > 100, one.name + ' is not silent');
    assert.deepStrictEqual(Array.from(out.slice(0, 64)), one.samples, one.name + ': first 64');
    assert.deepStrictEqual(Array.from(out.slice(20000, 20064)), one.later, one.name + ': 64 after 0.45 s');
    assert.strictEqual(fnv(out), one.hash, one.name + ': hash of 2 s');
    assert.deepStrictEqual(Array.from(render(make(one.set), 64)), one.samples, one.name + ': a second run');
  }
});

test('7. no product leaves an int32 (checked lib.mul), and the four texts run alone in a vm', () => {
  const state = { largest: 0, at: '' };
  const checked = (a, b) => {
    assert.ok(Number.isInteger(a) && Number.isInteger(b) && Math.abs(a) <= 2147483648 && Math.abs(b) <= 2147483648, 'an operand is not an int32: ' + a + ' * ' + b);
    const p = a * b;
    assert.ok(p >= -2147483648 && p <= 2147483647, 'a product leaves an int32: ' + a + ' * ' + b);
    if (Math.abs(p) > state.largest) { state.largest = Math.abs(p); state.at = a + ' * ' + b; }
    return p;
  };
  const settings = [];
  for (let corner = 0; corner < 32; corner++) settings.push({ freq: corner & 1 ? 1000 : 0, shape: corner & 2 ? 127 : 0, ring: corner & 4 ? 127 : 0, dust: corner & 8 ? 127 : 0, hit: corner & 16 ? 127 : 0 });
  let seed = 99;
  for (let i = 0; i < 20; i++) { const s = {}; for (const name of ['freq', 'shape', 'ring', 'dust', 'hit']) { seed = craftLib().random(seed); s[name] = (seed >>> 20) % (name === 'freq' ? 1001 : 128); } settings.push(s); }
  for (const s of settings) {
    const lib = craftLib(); lib.mul = checked;
    const checkedCore = make(s, lib), plainCore = make(s);
    assert.deepStrictEqual(Array.from(render(checkedCore, 6 * FRAMES)), Array.from(render(plainCore, 6 * FRAMES)));
    const grain = make(s, Object.assign(craftLib(), { mul: checked })); grain.test.grain(); render(grain, 2 * FRAMES);
  }
  console.log('     largest product: ' + state.largest + ' (' + state.at + '): ' + (state.largest / 2147483648 * 100).toFixed(1) + ' % of 2^31');
  assert.ok(state.largest > 1e8, 'the check saw large products');
  const alone = vm.runInNewContext([craftLib, makeCraftEngine, metalTables, makeMetalCore].map(String).join('\n') + '\n({ craftLib, makeCraftEngine, metalTables, makeMetalCore })', {});
  const lib = alone.craftLib(), core = alone.makeMetalCore(lib), start = metalShow.start;
  core.set(start);
  assert.deepStrictEqual(Array.from(render(core, 20 * FRAMES)), Array.from(render(make(start), 20 * FRAMES)));
  const engine = alone.makeCraftEngine(alone.makeMetalCore(alone.craftLib()), 44100);
  assert.strictEqual(typeof engine.process, 'function');
});

test('8. whole numbers for the firmware: 128-entry tables by knob value, what a knob shows (ms, tenths of a hit a second, percent), levels in 1/255', () => {
  const T = metalTables();
  for (const name of ['ringMs', 'ringScale', 'dustStep', 'dustScale', 'hitAlpha', 'hitAhead']) {
    assert.ok(T[name] instanceof Int32Array && T[name].length === 128, name);
  }
  assert.deepStrictEqual([0, 64, 127].map((v) => metalShown(0, v)), [0, 50, 100]);
  assert.deepStrictEqual([0, 127].map((v) => metalShown(1, v)), [50, 20000]);
  assert.deepStrictEqual([0, 127].map((v) => metalShown(2, v)), [5, 20000]);
  assert.deepStrictEqual([0, 127, 200].map((v) => metalShown(3, v)), [0, 100, 100]);
  for (let v = 0; v < 128; v++) {
    assert.ok(Math.abs(metalShown(1, v) / (1000 * metalShow.ring(v)) - 1) < 0.01, 'RING ' + v);
    assert.ok(Math.abs(metalShown(2, v) / (10 * metalShow.dust(v)) - 1) < 0.01, 'DUST ' + v);
  }
  const core = make({ ring: 127, hit: 127, dust: 0 });
  core.test.dust(false); core.test.grain(); render(core, 4 * FRAMES);
  const levels = core.view().levels;
  assert.ok(levels[0] > 0.5, 'the hit mode is loud: ' + levels[0]);
  for (const level of levels) assert.strictEqual(level, Math.fround(Math.round(level * 255) / 255), 'a level is a whole number of 1/255');
});

const failed = results.filter((r) => !r.ok).length;
console.log(results.length - failed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
