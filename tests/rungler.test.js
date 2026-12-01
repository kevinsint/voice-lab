/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* The RUNGLER engine (voices/rungler/engine.js), run in node with no browser: node tests/rungler.test.js. PIN=1 prints the golden numbers. */
'use strict';
const assert = require('node:assert');
const vm = require('node:vm');
const { craftLib, makeCraftEngine } = require('../kit/lib.js');
const { runglerTables, makeRunglerCore, runglerShow } = require('../voices/rungler/engine.js');
const FRAMES = 256;
const RATE = 24000000 / 544;

const results = [];
function test(name, body) {
  const began = Date.now();
  try { body(); results.push({ name, ok: true, ms: Date.now() - began }); console.log('ok   ' + name + ' (' + (Date.now() - began) + ' ms)'); }
  catch (error) { results.push({ name, ok: false }); console.log('FAIL ' + name + '\n' + (error && error.stack || error)); }
}
const placeOfHz = (hz) => Math.round(1000 * Math.log(hz / 30) / Math.log(800 / 30));
const valueOfRate = (hz) => Math.round(127 * Math.log(hz / 0.2) / Math.log(10000));
const FREQ = placeOfHz(110);
function render(core, set, calls) {
  const out = new Int32Array(calls * FRAMES);
  core.set(set);
  for (let n = 0; n < calls; n++) out.set(core.block(FRAMES), n * FRAMES);
  return out;
}
function fnv(samples) {      /* FNV-1a over the four bytes of each sample */
  let hash = 0x811c9dc5;
  for (const sample of samples) for (let shift = 0; shift < 32; shift += 8) hash = Math.imul(hash ^ ((sample >> shift) & 255), 0x01000193) >>> 0;
  return hash;
}
function rms(samples) { let sum = 0; for (const s of samples) sum += s * s; return Math.sqrt(sum / samples.length) / 32767; }
function clocks(set, count) {      /* frame by frame: the rung after each clock (B's square rising), and the time of each clock in frames */
  const core = makeRunglerCore(craftLib()), rungs = [], times = [];
  core.set(set);
  let before = core.view().b;
  for (let frame = 1; rungs.length < count && frame < 60 * RATE; frame++) {
    core.block(1);
    const view = core.view();
    if (before < 0.5 && view.b >= 0.5) { rungs.push(view.rung); times.push(frame); }
    before = view.b;
  }
  return { rungs, times };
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
const BINS = 16384, BIN_HZ = RATE / BINS;
function spectrum(samples) {      /* the amplitude of each bin, from a Hann window */
  const re = new Float64Array(BINS), im = new Float64Array(BINS), out = new Float64Array(BINS / 2);
  let sum = 0;
  for (let i = 0; i < BINS; i++) { const h = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / BINS); re[i] = samples[i] * h; sum += h; }
  fft(re, im);
  for (let i = 0; i < BINS / 2; i++) out[i] = 2 * Math.hypot(re[i], im[i]) / sum;
  return out;
}
function peak(bins, hertz) {      /* the amplitude of the strongest bin within 3 bins of a frequency */
  const at = Math.round(hertz / BIN_HZ);
  let best = 0;
  for (let i = at - 3; i <= at + 3; i++) best = Math.max(best, bins[i]);
  return best;
}
const CORNERS = [];
for (const freq of [0, 1000]) for (const rate of [0, 127]) for (const rung of [0, 127]) for (const loop of [0, 127]) for (const tone of [0, 127]) CORNERS.push({ freq, rate, rung, loop, tone });

test('1. bounded and finite at every corner of the five knobs', () => {
  for (const set of CORNERS) {
    const core = makeRunglerCore(craftLib());
    core.set(set);
    for (let n = 0; n < 40; n++) {
      const block = core.block(FRAMES);
      assert.strictEqual(block.length, FRAMES);
      for (const s of block) assert.ok(Number.isInteger(s) && s >= -32767 && s <= 32767, JSON.stringify(set) + ': ' + s);
    }
    const view = core.view();
    assert.ok(view.rung >= 0 && view.rung <= 7 && view.a >= 0 && view.a < 1 && view.b >= 0 && view.b < 1);
  }
});

test('2. RUNG OFF: A plays FREQ within 0.5 % and the register is clocked at RATE within 1 %', () => {
  const core = makeRunglerCore(craftLib());
  const wantA = craftLib().hz(FREQ), wantB = 100;
  core.set({ freq: FREQ, rate: valueOfRate(wantB), rung: 0, loop: 64, tone: 0 });
  let beforeA = 0, turnsA = 0, beforeB = 0, crossings = [];
  const seconds = 3, frames = Math.round(seconds * RATE);
  for (let frame = 1; frame <= frames; frame++) {
    core.block(1);
    const view = core.view();
    turnsA += (view.a - beforeA + 1) % 1;
    if (beforeB < 0.5 && view.b >= 0.5) crossings.push(frame);
    beforeA = view.a; beforeB = view.b;
  }
  const hertzA = turnsA / seconds, hertzB = (crossings.length - 1) / ((crossings[crossings.length - 1] - crossings[0]) / RATE);
  assert.ok(Math.abs(hertzA / wantA - 1) < 0.005, 'A ' + hertzA + ' Hz, FREQ ' + wantA);
  assert.ok(Math.abs(hertzB / runglerShow.rate(valueOfRate(wantB)) - 1) < 0.01, 'clock ' + hertzB + ' Hz, RATE ' + runglerShow.rate(valueOfRate(wantB)));
});

test('3. LOOP 100 %: the rungs repeat with a period of 8 clocks, exactly, over 64 clocks. LOOP 0 %: they do not', () => {
  const base = { freq: FREQ, rate: valueOfRate(100), rung: 64, tone: 40 };
  const locked = clocks({ ...base, loop: 127 }, 64).rungs, free = clocks({ ...base, loop: 0 }, 64).rungs;
  assert.strictEqual(locked.length, 64);
  assert.strictEqual(free.length, 64);
  for (let i = 0; i + 8 < 64; i++) assert.strictEqual(locked[i + 8], locked[i], 'clock ' + i);
  assert.ok(new Set(locked).size >= 3, 'the pattern has steps: ' + locked.slice(0, 8));
  let same = 0;
  for (let i = 0; i + 8 < 64; i++) if (free[i + 8] === free[i]) same++;
  assert.ok(same < 56, 'LOOP 0 is not a repeat of 8: ' + same + ' of 56 equal');
});

test('4. RUNG up: A takes more than 4 frequencies, all between its note and 3 octaves above', () => {
  const core = makeRunglerCore(craftLib()), own = craftLib().hz(FREQ);
  core.set({ freq: FREQ, rate: valueOfRate(30), rung: 127, loop: 64, tone: 0 });
  core.block(FRAMES);      /* past the first call */
  const seen = new Set();
  let before = core.view().a, steps = 0;
  for (let n = 0; n < 3 * RATE; n++) {
    core.block(1);
    const a = core.view().a, octaves = Math.log2(((a - before + 1) % 1) * RATE / own);
    assert.ok(octaves > -0.01 && octaves < 3.01, 'A at ' + octaves + ' octaves above its note');
    seen.add(Math.round(octaves * 100)); before = a; steps++;
  }
  assert.ok(seen.size > 4, 'values of A: ' + Array.from(seen).sort((x, y) => x - y));
});

test('5. TONE 0 is a triangle (odd harmonics, 1/h^2); TONE 127 has only two levels', () => {
  const core = makeRunglerCore(craftLib()), own = craftLib().hz(placeOfHz(200)), p = placeOfHz(200);
  const wave = render(core, { freq: p, rate: valueOfRate(7), rung: 0, loop: 64, tone: 0 }, 70);
  const bins = spectrum(wave.subarray(FRAMES), 0), first = peak(bins, own);
  assert.ok(first > 20000, 'level ' + first);
  for (const h of [3, 5, 7]) { const ratio = peak(bins, own * h) / first; assert.ok(Math.abs(ratio * h * h - 1) < 0.12, 'harmonic ' + h + ': ' + ratio); }
  for (const h of [2, 4, 6]) assert.ok(peak(bins, own * h) / first < 0.01, 'even harmonic ' + h);
  const raw = makeRunglerCore(craftLib()), levels = new Set();
  raw.set({ freq: p, rate: valueOfRate(20), rung: 90, loop: 64, tone: 127 });
  for (let n = 0; n < 200; n++) for (const s of raw.block(FRAMES)) levels.add(s);
  assert.strictEqual(levels.size, 2, 'levels: ' + Array.from(levels));
});

const SETTINGS = [
  { freq: FREQ, rate: 37, rung: 42, loop: 89, tone: 51 },      /* the start */
  { freq: 700, rate: 100, rung: 127, loop: 0, tone: 127 },
  { freq: 200, rate: 20, rung: 90, loop: 127, tone: 0 }
];
const PINS = {      /* PIN=1 node tests/rungler.test.js prints them again */
  first: [
    [-32529,  -32291,  -32053,  -31815,  -31577,  -31338,  -31100,  -30862,  -30624,  -30386,  -30147,  -29909,  -29671,  -29432,  -29194,  -28955,  -28717,  -28479,  -28241,  -28003,  -27764,  -27526,  -27288,  -27050,  -26812,  -26574,  -26334,  -26096,  -25858,  -25620,  -25381,  -25143,  -24905,  -24667,  -24429,  -24191,  -23952,  -23714,  -23476,  -23238,  -22998,  -22760,  -22522,  -22284,  -22046,  -21807,  -21569,  -21331,  -21093,  -20855,  -20617,  -20378,  -20140,  -19901,  -19663,  -19424,  -19186,  -18948,  -18710,  -18472,  -18234,  -17995,  -17757,  -17519],
    [-32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  -32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767,  32767],
    [-32507,  -32245,  -31983,  -31721,  -31459,  -31197,  -30935,  -30673,  -30411,  -30149,  -29887,  -29625,  -29363,  -29101,  -28839,  -28577,  -28315,  -28053,  -27791,  -27531,  -27269,  -27007,  -26745,  -26483,  -26221,  -25959,  -25697,  -25435,  -25173,  -24911,  -24649,  -24387,  -24125,  -23863,  -23601,  -23339,  -23077,  -22815,  -22555,  -22293,  -22031,  -21769,  -21507,  -21245,  -20983,  -20721,  -20459,  -20197,  -19935,  -19673,  -19411,  -19149,  -18887,  -18625,  -18363,  -18101,  -17839,  -17577,  -17317,  -17055,  -16793,  -16531,  -16269,  -16007]
  ],
  hash: [213554427,3772707445,1767807884]
};
test('6. the same knobs give the same samples: 64 samples and the hash of 2 s for three settings', () => {
  const found = SETTINGS.map((set) => { const first = Array.from(render(makeRunglerCore(craftLib()), set, 1).subarray(0, 64)), whole = render(makeRunglerCore(craftLib()), set, Math.round(2 * RATE / FRAMES)); return { first, hash: fnv(whole), peak: Math.max(...whole.map(Math.abs)) }; });
  if (process.env.PIN) { console.log('PINS = ' + JSON.stringify({ first: found.map((f) => f.first), hash: found.map((f) => f.hash) })); console.log('peaks ' + found.map((f) => f.peak)); return; }
  found.forEach((f, i) => { assert.deepStrictEqual(f.first, PINS.first[i], 'setting ' + i + ' first samples'); assert.strictEqual(f.hash, PINS.hash[i], 'setting ' + i + ' hash'); assert.ok(f.peak > 5000, 'not silent: ' + f.peak); });
  const again = makeRunglerCore(craftLib()), twice = render(again, SETTINGS[0], 20); again.rest();
  assert.deepStrictEqual(Array.from(render(again, SETTINGS[0], 20)), Array.from(twice), 'rest() brings back the same samples');
});

test('7. no product leaves an int32 (checked lib.mul), and the text of the four functions runs alone in a vm', () => {
  const state = { largest: 0, at: '' };
  const checked = (a, b) => {
    if (!(Number.isInteger(a) && Number.isInteger(b) && a >= -2147483648 && a <= 2147483647 && b >= -2147483648 && b <= 2147483647)) throw new Error('an operand is not an int32: ' + a + ' * ' + b);
    const p = a * b;
    if (p < -2147483648 || p > 2147483647) throw new Error('a product leaves an int32: ' + a + ' * ' + b);
    if (Math.abs(p) > state.largest) { state.largest = Math.abs(p); state.at = a + ' * ' + b; }
    return p;
  };
  const settings = CORNERS.concat(SETTINGS, [{ freq: 500, rate: 60, rung: 13, loop: 100, tone: 77 }]);
  for (const set of settings) {
    const lib = craftLib(), plainLib = craftLib();
    lib.mul = checked;
    const got = render(makeRunglerCore(lib), set, 12), want = render(makeRunglerCore(plainLib), set, 12);
    assert.deepStrictEqual(Array.from(got), Array.from(want), 'the checked build gives the same samples');
  }
  console.log('     largest product: ' + state.largest + ' (' + state.at + '), ' + (state.largest / 2147483648 * 100).toFixed(1) + ' % of 2^31');
  assert.ok(state.largest > 1e8, 'the check saw large products');
  const alone = vm.runInNewContext(String(craftLib) + '\n' + String(makeCraftEngine) + '\n' + String(runglerTables) + '\n' + String(makeRunglerCore) + '\n({ craftLib, makeCraftEngine, makeRunglerCore })', {});
  const set = SETTINGS[0];
  assert.deepStrictEqual(Array.from(render(alone.makeRunglerCore(alone.craftLib()), set, 8)), Array.from(render(makeRunglerCore(craftLib()), set, 8)), 'the text alone gives the same samples');
  const engine = alone.makeCraftEngine(alone.makeRunglerCore(alone.craftLib()), 44100), out = new Float32Array(4410);
  engine.message({ set, play: true }); engine.process(out);
  assert.ok(out.some((s) => s !== 0), 'the engine made of the text plays');
});

test('8. the tables are the formulas, rounded: the step of RATE, 2^(n / 12) and 2^(n / 3072)', () => {
  const T = runglerTables(), lib = craftLib();
  assert.strictEqual(T.rateStep.length, 128); assert.strictEqual(T.coarse.length, 12); assert.strictEqual(T.fine.length, 256);
  for (let v = 0; v < 128; v++) assert.strictEqual(T.rateStep[v], lib.stepHz(runglerShow.rate(v)), 'RATE ' + v);
  for (let n = 0; n < 12; n++) assert.strictEqual(T.coarse[n], Math.round(65536 * Math.pow(2, n / 12)), 'coarse ' + n);
  for (let n = 0; n < 256; n++) assert.strictEqual(T.fine[n], Math.round(65536 * Math.pow(2, n / 3072)), 'fine ' + n);
});

test('measure: rms at the start, rms at the loudest corner, time for 1 s', () => {
  const at = (set) => rms(render(makeRunglerCore(craftLib()), set, Math.round(2 * RATE / FRAMES)));
  const loudest = CORNERS.map((set) => ({ set, level: at(set) })).sort((x, y) => y.level - x.level)[0];
  const began = process.hrtime.bigint();
  render(makeRunglerCore(craftLib()), SETTINGS[0], Math.round(RATE / FRAMES));
  console.log('     rms at the start ' + at(SETTINGS[0]).toFixed(3) + ', loudest corner ' + loudest.level.toFixed(3) + ' ' + JSON.stringify(loudest.set) + ', 1 s in ' + Number(process.hrtime.bigint() - began) / 1e6 + ' ms');
});

const failed = results.filter((r) => !r.ok);
console.log(failed.length ? '\nrungler.test.js: ' + failed.length + ' failed of ' + results.length : '\nrungler.test.js: all passed (' + results.length + ' tests, ' + results.reduce((a, r) => a + r.ms, 0) + ' ms)');
process.exit(failed.length ? 1 : 0);
