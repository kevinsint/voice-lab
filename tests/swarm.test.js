/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* The swarm core on the lib, run in node with no browser: node tests/swarm.test.js */
'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'voices', 'swarm', 'engine.js'), 'utf8');
const { craftLib, makeCraftEngine } = require('../kit/lib.js');
const { swarmTables, makeSwarmCore, swarmShow } = require('../voices/swarm/engine.js');
const FRAMES = 256;      /* the firmware's call: DRONE_BLOCK_FRAMES */
const RATE = 24000000 / 544;
const CALLS_A_SECOND = RATE / FRAMES;

/* ---- tools ---- */
const results = [];
function test(name, body) {
  const began = Date.now();
  try { body(); results.push({ name, ok: true, ms: Date.now() - began }); console.log('ok   ' + name + ' (' + (Date.now() - began) + ' ms)'); }
  catch (error) { results.push({ name, ok: false }); console.log('FAIL ' + name + '\n' + (error && error.stack || error)); }
}
function valueOfCents(cents) { return cents < 1 ? 0 : Math.round(1 + 126 * Math.log(cents) / Math.log(1200)); }      /* SPREAD's and PULL's value that is nearest to a number of cents */
function placeOfHz(hz) { return Math.round(1000 * Math.log(hz / 30) / Math.log(800 / 30)); }
const LOW = placeOfHz(110), HIGH = placeOfHz(440), TOP = 1000;      /* the two FREQs of the lock tests, and the top of the range */
function render(core, set, calls) {      /* a core from rest with these values, run for `calls` calls of 256 frames: the samples */
  const out = new Int32Array(calls * FRAMES);
  core.set(set);
  for (let n = 0; n < calls; n++) out.set(core.block(FRAMES), n * FRAMES);
  return out;
}
function orders(set, seconds) {      /* R at the end of each call of a new core, over `seconds` */
  const core = makeSwarmCore(craftLib()), list = [];
  core.set(set);
  for (let n = 0, calls = Math.round(seconds * CALLS_A_SECOND); n < calls; n++) { core.block(FRAMES); list.push(core.view().order); }
  return list;
}
function window(list, from, to) {      /* the mean, the lowest and the highest of the part of a per-call list between two times in seconds */
  const part = list.slice(Math.round(from * CALLS_A_SECOND), Math.round(to * CALLS_A_SECOND));
  return { mean: part.reduce((a, b) => a + b, 0) / part.length, low: Math.min(...part), high: Math.max(...part), swing: Math.max(...part) - Math.min(...part) };
}
function frequencies(core, seconds) {      /* each bee's frequency in hertz, from its phase one frame after the other: the total of the steps (uint32), so that no turn is lost */
  const before = Uint32Array.from(core.phases), total = new Float64Array(8), frames = Math.round(seconds * RATE);
  for (let n = 0; n < frames; n++) {
    core.block(1);
    for (let b = 0; b < 8; b++) { total[b] += (core.phases[b] - before[b]) >>> 0; before[b] = core.phases[b]; }
  }
  return Array.from(total, (t) => t / frames * RATE / 4294967296);
}
function fnv(samples) {      /* FNV-1a over the four bytes of each sample */
  let hash = 0x811c9dc5;
  for (const sample of samples) for (let shift = 0; shift < 32; shift += 8) { hash = Math.imul(hash ^ ((sample >> shift) & 255), 0x01000193) >>> 0; }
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
const BINS = 16384, BIN_HZ = RATE / BINS;
function spectrum(samples) {      /* the amplitude of each bin, from a Hann window of 16384 samples */
  const re = new Float64Array(BINS), im = new Float64Array(BINS), out = new Float64Array(BINS / 2);
  let sum = 0;
  for (let i = 0; i < BINS; i++) { const h = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / BINS); re[i] = samples[i] * h; sum += h; }
  fft(re, im);
  for (let i = 0; i < BINS / 2; i++) out[i] = 2 * Math.hypot(re[i], im[i]) / sum;
  return out;
}
function lockedSpectrum(place, buzz) {      /* one locked swarm: SPREAD OFF and PULL at its top, so that the bees come to one phase; its bins, its frequency in hertz, the peak of the wave */
  const core = makeSwarmCore(craftLib()), x = new Float64Array(BINS);
  core.set({ freq: place, spread: 0, pull: 127, twist: 0, buzz });
  for (let n = 0; n < 400; n++) core.block(FRAMES);
  const f0 = frequencies(core, 0.25)[0];
  for (let n = 0; n < 64; n++) core.block(FRAMES);
  let at = 0;
  while (at < BINS) { const part = core.block(FRAMES); for (let i = 0; i < FRAMES && at < BINS; i++) x[at++] = part[i]; }
  return { bins: spectrum(x), f0, order: core.view().order, peak: Math.max(...x.map(Math.abs)) };
}
function level(bins, f0, harmonic, fundamental) {      /* a harmonic's level against the fundamental's, dB: the highest bin within 3 of where it is */
  const centre = Math.round(harmonic * f0 / BIN_HZ);
  let top = 0;
  for (let k = centre - 3; k <= centre + 3; k++) top = Math.max(top, bins[k]);
  return 20 * Math.log10(top / fundamental);
}
function fundamentalOf(bins, f0) {      /* the fundamental's amplitude: the highest bin within 3 of FREQ */
  const centre = Math.round(f0 / BIN_HZ);
  return Math.max(...Array.from(bins.slice(centre - 3, centre + 4)));
}

/* ---- the knobs and their texts ---- */
test('the knobs show real values, and the start values are in range', () => {
  assert.strictEqual(swarmShow.freq(0), 30); assert.ok(Math.abs(swarmShow.freq(1000) - 800) < 1e-9);
  assert.ok(Math.abs(swarmShow.freq(placeOfHz(92.5)) - 92.5) < 0.1, 'FREQ is Bow Craft\'s: 30 Hz to 800 Hz, 1000 places, geometric');
  assert.strictEqual(swarmShow.spread(0), 0); assert.strictEqual(swarmShow.pull(0), 0);
  assert.ok(Math.abs(swarmShow.spread(1) - 1) < 1e-9 && Math.abs(swarmShow.spread(127) - 1200) < 1e-6 && swarmShow.pull(127) === swarmShow.spread(127), 'SPREAD and PULL are on one scale: 1 to 1200 cents');
  for (let v = 2; v <= 127; v++) assert.ok(swarmShow.spread(v) > swarmShow.spread(v - 1), 'the cents rise at each step');
  assert.strictEqual(swarmShow.twist(0), 0); assert.strictEqual(swarmShow.twist(127), 90);
  assert.strictEqual(swarmShow.buzz(0), 0); assert.strictEqual(swarmShow.buzz(127), 100);
  const start = swarmShow.start;
  assert.deepStrictEqual(Object.keys(start), ['freq', 'spread', 'pull', 'twist', 'buzz', 'volume']);
  assert.ok(start.freq >= 0 && start.freq <= 1000 && [start.spread, start.pull, start.twist, start.buzz, start.volume].every((v) => v >= 0 && v <= 127));
  assert.ok(swarmShow.pull(start.pull) < swarmShow.spread(start.spread) && swarmShow.pull(start.pull) > 0.8 * swarmShow.spread(start.spread), 'PULL starts a little under SPREAD, near the border');
  const T = swarmTables(), offsets = Array.from(T.offset);
  assert.strictEqual(offsets.reduce((a, b) => a + b, 0), 0, 'the mean of the eight places is 0');
  assert.ok(offsets[0] === -16384 && offsets[7] === 16384 && offsets.every((v, i) => i === 0 || v > offsets[i - 1]), 'the two outer bees are at -1 and 1');
  const gaps = offsets.slice(1).map((v, i) => v - offsets[i]);
  assert.ok(Math.max(...gaps) / Math.min(...gaps) > 1.3 && new Set(gaps).size === gaps.length, 'the places are not evenly spaced: no two gaps are the same');
});

/* ---- the text of the three functions is all the audio thread gets ---- */
test('craftLib, makeCraftEngine, swarmTables and makeSwarmCore run alone, from their text', () => {
  const text = [craftLib, makeCraftEngine, swarmTables, makeSwarmCore].map(String).join('\n'), loaded = vm.runInNewContext(text + '\n({ craftLib, makeCraftEngine, makeSwarmCore })', {});
  const alone = (rate) => loaded.makeCraftEngine(loaded.makeSwarmCore(loaded.craftLib()), rate);
  for (const rate of [44100, 48000]) {
    const a = alone(rate), b = makeCraftEngine(makeSwarmCore(craftLib()), rate), one = new Float32Array(rate), two = new Float32Array(rate);
    a.message({ set: { freq: 500, spread: 70, pull: 60, twist: 10, buzz: 60, volume: 100 } }); b.message({ set: { freq: 500, spread: 70, pull: 60, twist: 10, buzz: 60, volume: 100 } });
    a.message({ play: true }); b.message({ play: true });
    a.process(one); b.process(two);
    assert.ok(one.some((v) => v !== 0), 'it makes sound at ' + rate);
    assert.deepStrictEqual(Array.from(one), Array.from(two), 'the same samples from the text and from the file, at ' + rate);
  }
});

/* ---- 1. bounded and finite, at every corner of the knobs ---- */
test('1. bounded and finite at every corner of the five knobs, over the FREQ range', () => {
  let peak = 0;
  for (const freq of [0, TOP]) for (const spread of [0, 1, 127]) for (const pull of [0, 1, 127]) for (const twist of [0, 127]) for (const buzz of [0, 127]) {
    const core = makeSwarmCore(craftLib()), out = render(core, { freq, spread, pull, twist, buzz }, 172);
    for (const sample of out) { assert.ok(Number.isInteger(sample) && sample >= -32767 && sample <= 32767, 'a whole sample inside a full sample: ' + sample); peak = Math.max(peak, Math.abs(sample)); }
    const hive = core.view();
    assert.ok(Number.isFinite(hive.order) && hive.order >= 0 && hive.order <= 1 && hive.phases.every((p) => p >= 0 && p < 1));
  }
  assert.ok(peak > 30000, 'a swarm with all its bees together reaches nearly a full sample: ' + peak);
  /* a value outside its range is held to it, and the engine does not leave the range with a knob that is not a whole number */
  const wild = makeSwarmCore(craftLib()); wild.set({ freq: -50, spread: 500, pull: -3, twist: 999, buzz: 63.5 });
  for (const sample of wild.block(FRAMES)) assert.ok(Math.abs(sample) <= 32767);
});

/* ---- 7. not silent ---- */
test('7. SPREAD OFF and PULL OFF is not silent, for BUZZ 0, 64 and 127', () => {
  const rms = [];
  for (const buzz of [0, 64, 127]) {
    const out = render(makeSwarmCore(craftLib()), { freq: LOW, spread: 0, pull: 0, twist: 0, buzz }, 172);
    rms.push(Math.sqrt(out.reduce((s, v) => s + v * v, 0) / out.length));
  }
  console.log('     rms of 1 s at BUZZ 0, 64, 127:', rms.map(Math.round).join(', '));
  rms.forEach((r) => assert.ok(r > 2500, 'the wave is heard: ' + r));
  const first = render(makeSwarmCore(craftLib()), { freq: LOW, spread: 0, pull: 0, buzz: 0 }, 2), again = render(makeSwarmCore(craftLib()), { freq: LOW, spread: 0, pull: 0, buzz: 0 }, 2);
  assert.deepStrictEqual(Array.from(first), Array.from(again), 'the bees start at the same phases each time');
  const core = makeSwarmCore(craftLib()), r0 = core.view().order;
  assert.ok(r0 > 0.3 && r0 < 0.45, 'the start phases are uneven, R = ' + r0);
});

/* ---- 2. PULL OFF: each bee keeps its own frequency ---- */
test('2. with PULL OFF each bee keeps its own frequency: FREQ times (1 + place * u)', () => {
  const T = swarmTables();
  for (const freq of [0, LOW, HIGH, TOP]) for (const spread of [0, 1, 30, 64, 100, 127]) {
    const core = makeSwarmCore(craftLib()); core.set({ freq, spread, pull: 0, twist: 60, buzz: 40 });
    core.block(FRAMES);      /* one call to settle: the values are taken at once at the start, so it is only for the picture of the steps */
    const f0 = core.hz(), measured = frequencies(core, 0.5), u = spread ? Math.pow(2, swarmShow.spread(spread) / 1200) - 1 : 0;
    measured.forEach((hz, bee) => {
      const expected = f0 * (1 + T.offset[bee] / 16384 * u);
      assert.ok(Math.abs(hz - expected) <= 0.001 * Math.max(expected, 0.01 * f0), 'bee ' + bee + ' at spread ' + spread + ', FREQ ' + freq + ': ' + hz + ' against ' + expected);
      if (u >= 0.005) { /* and the distance between the bees, which a loose 0.1 % of the pitch would hide */
        const mean = measured.reduce((a, b) => a + b, 0) / 8;
        assert.ok(Math.abs(hz - mean - f0 * T.offset[bee] / 16384 * u) <= 0.01 * f0 * u, 'the place of bee ' + bee);
      }
    });
  }
});

/* ---- 3. the lock ---- */
test('3. a swarm locks when PULL is two times SPREAD, and flies apart when PULL is OFF', () => {
  const rows = [];
  for (const freq of [LOW, HIGH]) for (const cents of [5, 50, 500]) {
    const spread = valueOfCents(cents), pull = valueOfCents(2 * cents);
    assert.ok(swarmShow.pull(pull) >= 1.9 * swarmShow.spread(spread), 'PULL is two times SPREAD');
    const together = window(orders({ freq, spread, pull, twist: 0, buzz: 30 }, 2.5), 2, 2.5), apart = window(orders({ freq, spread, pull: 0, twist: 0, buzz: 30 }, 2.5), 2, 2.5);
    rows.push('FREQ ' + Math.round(swarmShow.freq(freq)) + ' Hz, +-' + cents + ' cents: R ' + together.mean.toFixed(3) + ' locked, ' + apart.mean.toFixed(3) + ' with PULL OFF');
    assert.ok(together.mean > 0.95, 'locked: ' + rows[rows.length - 1]);
    assert.ok(apart.mean < 0.6, 'apart: ' + rows[rows.length - 1]);
  }
  console.log('     ' + rows.join('\n     '));
});

/* ---- 4. the border is alive ---- */
test('4. at the border, with PULL near SPREAD, the order moves: neither still nor locked', () => {
  const rows = [];
  for (const [freq, cents] of [[LOW, 50], [LOW, 500], [HIGH, 5], [HIGH, 50], [HIGH, 500]]) {
    const spread = valueOfCents(cents), list = orders({ freq, spread, pull: spread, twist: 0, buzz: 30 }, 4), now = window(list, 2, 4);
    rows.push('FREQ ' + Math.round(swarmShow.freq(freq)) + ' Hz, +-' + cents + ' cents: R ' + now.mean.toFixed(2) + ' between ' + now.low.toFixed(2) + ' and ' + now.high.toFixed(2));
    assert.ok(now.swing > 0.5, 'the order swings by more than 0.5 over 2 s: ' + rows[rows.length - 1]);      /* the lowest swing measured is 0.61 */
    assert.ok(now.mean < 0.9 && now.mean > 0.3, 'and it is not locked and not apart: ' + rows[rows.length - 1]);
  }
  console.log('     ' + rows.join('\n     '));
});

/* ---- 5. TWIST ---- */
test('5. a locked swarm plays FREQ at TWIST 0, then lower and lower as TWIST rises, and at 90 degrees it does not lock', () => {
  const cents = 50, spread = valueOfCents(cents), pull = valueOfCents(3 * cents), cents_of_pitch = [];
  let lastLocked = -1;
  for (let twist = 0; twist <= 127; twist += 8) {
    const core = makeSwarmCore(craftLib()); core.set({ freq: LOW, spread, pull, twist, buzz: 0 });
    for (let n = 0; n < Math.round(2.5 * CALLS_A_SECOND); n++) core.block(FRAMES);
    const order = core.view().order, hz = frequencies(core, 1), mean = hz.reduce((a, b) => a + b, 0) / 8, apartHz = Math.max(...hz) - Math.min(...hz), f0 = core.hz();
    const lock = apartHz < 0.01 && order > 0.9;
    if (twist === 0) assert.ok(lock && Math.abs(mean / f0 - 1) < 0.005, 'TWIST 0: a locked swarm plays FREQ within 0.5 %: ' + mean + ' against ' + f0);
    if (lock) {
      cents_of_pitch.push(1200 * Math.log2(mean / f0));
      if (cents_of_pitch.length > 1) assert.ok(cents_of_pitch[cents_of_pitch.length - 1] < cents_of_pitch[cents_of_pitch.length - 2], 'the locked pitch moves down at each step of TWIST: ' + cents_of_pitch.join(', '));
      lastLocked = twist;
    }
  }
  console.log('     locked pitch against FREQ, cents, TWIST 0, 8, 16 ...:', cents_of_pitch.map((c) => c.toFixed(1)).join(', '));
  assert.ok(lastLocked >= 56 && cents_of_pitch.length >= 8, 'it locks up to a TWIST of at least 56 (40 degrees): ' + lastLocked);
  assert.ok(cents_of_pitch[cents_of_pitch.length - 1] < -100, 'and the pitch has bent down by more than 100 cents there');
  for (const freq of [LOW, HIGH]) for (const cents of [5, 50, 500]) {
    const list = orders({ freq, spread: valueOfCents(cents), pull: valueOfCents(2 * cents), twist: 127, buzz: 30 }, 4), now = window(list, 2, 4);
    assert.ok(now.mean < 0.5, 'at 90 degrees R stays low: ' + now.mean + ' (FREQ ' + freq + ', ' + cents + ' cents)');
  }
});

/* ---- 6. the waves ---- */
test('6. BUZZ 0 locked is the firmware\'s sine, BUZZ 127 has the saw\'s harmonics, and its alias lines are low at the top FREQ', () => {
  /* the firmware's sine is two parabolas: its third harmonic is 3 %, the odd ones above fall fast, the even ones are not there (0.001 %). Pinned from the first run, with a margin */
  for (const place of [LOW, TOP]) {
    const { bins, f0, order, peak } = lockedSpectrum(place, 0), fundamental = fundamentalOf(bins, f0);
    assert.ok(order > 0.9999, 'the swarm is one wave: ' + order);
    assert.ok(fundamental > 32300 && fundamental < 34300 && peak >= 32700, 'the fundamental is the sine\'s: ' + fundamental + ', peak ' + peak);
    const h = (n) => level(bins, f0, n, fundamental);
    assert.ok(Math.abs(h(3) + 29.1) < 0.7 && Math.abs(h(5) + 43) < 1.5 && Math.abs(h(7) + 51) < 2, 'the odd harmonics of the parabola sine: ' + [3, 5, 7].map(h).join(', '));
    assert.ok(h(2) < -100 && h(4) < -100 && h(6) < -100, 'and no even ones: ' + [2, 4, 6].map(h).join(', '));
  }
  for (const place of [LOW, TOP]) {
    const { bins, f0, order } = lockedSpectrum(place, 127), fundamental = fundamentalOf(bins, f0);
    assert.ok(order > 0.9999);
    for (let n = 2; n <= 8; n++) {
      const against = 20 * Math.log10(1 / n), got = level(bins, f0, n, fundamental);
      assert.ok(Math.abs(got - against) < 1.5, 'harmonic ' + n + ' of the saw is 1 / ' + n + ': ' + got + ' against ' + against + ' dB (FREQ ' + Math.round(f0) + ' Hz)');
    }
  }
  /* the alias lines: every bin that is not within 6 bins of a harmonic, against the fundamental, at the top FREQ (800 Hz): the saw's edge is band-limited by drone_edge, not perfectly */
  for (const [buzz, limit] of [[127, -35], [64, -42], [0, -48]]) {
    const { bins, f0 } = lockedSpectrum(TOP, buzz), fundamental = fundamentalOf(bins, f0), harmonics = [];
    for (let n = 1; n * f0 < 22000; n++) harmonics.push(n * f0 / BIN_HZ);
    let worst = -999;
    for (let k = 8; k < bins.length - 8; k++) if (!harmonics.some((p) => Math.abs(p - k) < 6)) worst = Math.max(worst, 20 * Math.log10(bins[k] / fundamental));
    console.log('     alias lines at 800 Hz, BUZZ ' + buzz + ': ' + worst.toFixed(1) + ' dB');
    assert.ok(worst < limit, 'alias lines under ' + limit + ' dB at BUZZ ' + buzz + ': ' + worst);
  }
});

/* ---- 8. the golden cases ---- */
const GOLDEN = [
  { name: 'start values', set: { freq: swarmShow.start.freq, spread: swarmShow.start.spread, pull: swarmShow.start.pull, twist: swarmShow.start.twist, buzz: swarmShow.start.buzz },
    peak: 22019, hash: 0x11e8601a,
    samples: [8733, 8838, 8941, 9041, 9139, 9235, 9327, 9418, 9507, 9592, 9677, 9758, 9837, 9913, 9987, 10059, 10129, 10196, 10261, 10323, 10383, 10441, 10496, 10549, 10600, 10648, 10693, 10737, 10778, 10816, 10853, 10887, 10919, 10947, 10974, 10999, 11021, 11040, 11058, 11073, 11086, 11096, 11103, 11109, 11112, 11113, 11111, 11107, 11101, 11092, 11081, 11068, 11052, 11034, 11013, 10990, 10965, 10937, 10907, 10874, 10839, 10802, 10763, 10721] },
  { name: 'a saw, twisted, pulled hard', set: { freq: HIGH, spread: 100, pull: 110, twist: 40, buzz: 127 }, peak: 27562, hash: 0x07cfb863,
    samples: [2398, 3035, 3672, 4309, 4946, 5583, 6220, 6856, 7493, 8129, 8766, 9402, 10038, 10675, 11311, 11947, 12583, 12946, 7914, 6298, 6934, 7569, 8204, 8840, 8779, 3335, 2551, 3185, 3818, 4452, 5085, 5718, 6350, 6982, 6156, 722, 684, 1314, 1944, 2573, 3201, 3073, -2392, -3110, -2483, -1858, -1232, -607, 19, 466, -4345, -6299, -5674, -5050, -4431, -8145, -11374, -10753, -10132, -11538, -16722, -16470, -15855, -15240] },
  { name: 'a cloud, half way to the saw, at the top FREQ', set: { freq: TOP, spread: 127, pull: 0, twist: 0, buzz: 64 }, peak: 20335, hash: 0x880f7bb0,
    samples: [6473, 6688, 6956, 7280, 7658, 7820, 5295, 5068, 5709, 6321, 5666, 3444, 3923, 4528, 5153, 5731, 6203, 6569, 6751, 4193, 2606, -435, -1124, -954, -688, -325, 96, 527, 968, 1420, -228, -1710, -1710, -3972, -3385, -2297, -1221, -207, 738, 1615, 2423, 3163, 3834, 4436, 4359, 1749, 1806, 2249, 1153, -1204, -918, -512, -64, 414, 923, 1463, 2033, 2635, 3266, 3928, 4534, 2520, 86, -1284] }
];
test('8. the same knobs give the same samples (the golden cases of the C port)', () => {
  for (const one of GOLDEN) {
    const out = render(makeSwarmCore(craftLib()), one.set, 345), peak = Math.max(...out.map(Math.abs));
    if (process.env.PIN) { console.log(JSON.stringify({ name: one.name, peak, hash: fnv(out), samples: Array.from(out.slice(0, 64)) })); continue; }      /* PIN=1 node tests/engine.test.js prints the cases to pin */
    assert.ok(peak > 8000, one.name + ' is not silent: ' + peak);
    assert.deepStrictEqual(Array.from(out.slice(0, 64)), one.samples, one.name + ': the first 64 samples');
    assert.strictEqual(peak, one.peak, one.name + ': the peak of 2 s');
    assert.strictEqual(fnv(out), one.hash, one.name + ': the hash of 2 s (' + fnv(out).toString(16) + ')');
  }
});

/* ---- 9. a knob moved in the middle of a sound ---- */
test('9. a knob step in the middle of a sound makes no jump larger than the wave\'s own largest step', () => {
  const base = { freq: LOW, spread: 64, pull: 62, twist: 0, buzz: 32 };
  const biggest = (out, from, to) => { let top = 0; for (let n = from + 1; n < to; n++) top = Math.max(top, Math.abs(out[n] - out[n - 1])); return top; };
  const SECOND = 172 * FRAMES, rows = [];
  for (const [knob, to] of [['freq', TOP], ['freq', 0], ['spread', 127], ['spread', 0], ['pull', 127], ['pull', 0], ['twist', 127], ['buzz', 127], ['buzz', 0]]) {
    /* 3 s of the old sound, then the step, then 4 s. The wave's own largest step is the one of a swarm with all its bees together (the most that eight waves can add up to) at the old FREQ and BUZZ and at the new: a sum of waves that are
       out of step has smaller steps, and a click is a step of the size of the wave itself. The step's is the largest of the 1 s after it */
    const ownLargest = (set) => { const together = makeSwarmCore(craftLib()), wave = render(together, { freq: set.freq, spread: 0, pull: 127, twist: 0, buzz: set.buzz }, 172 * 2); return biggest(wave.subarray(172 * FRAMES), 0, 172 * FRAMES); };
    const core = makeSwarmCore(craftLib()), out = new Int32Array(7 * SECOND);
    core.set(base);
    for (let n = 0; n < 7 * 172; n++) { if (n === 3 * 172) core.set({ [knob]: to }); out.set(core.block(FRAMES), n * FRAMES); }
    const allowed = Math.max(ownLargest(base), ownLargest(Object.assign({}, base, { [knob]: to }))), jump = biggest(out, 3 * SECOND, 4 * SECOND);
    /* and the bound above is too wide to see a click of BUZZ (the saw's own edge is as big as one): the sound the step leaves against the same sound with no step must begin at 0 (the knob glides over the call) */
    const control = makeSwarmCore(craftLib()), same = render(control, base, 7 * 172);
    let start = 0;
    for (let n = 3 * SECOND; n < 3 * SECOND + 4; n++) start = Math.max(start, Math.abs(out[n] - same[n]));
    rows.push(knob + ' ' + base[knob] + ' to ' + to + ': ' + jump + ' of ' + allowed + ', ' + start + ' off the sound with no step in the first 4 samples');
    assert.ok(jump <= allowed && start <= 100, 'no click when ' + rows[rows.length - 1]);
  }
  console.log('     the largest step after a knob step, of the largest step of the sound:\n     ' + rows.join('\n     '));
});

/* ---- 10. no product leaves an int32 ---- */
test('10. no product leaves an int32: every corner and some random settings, with a checked multiply', () => {
  const checkedState = { largest: 0, at: '' };
  const checkedLib = () => {      /* a lib whose multiply throws when an operand or a product leaves an int32; a core reads `lib.mul` when it is made */
    const lib = craftLib();
    lib.mul = (a, b) => {
      if (!(Number.isInteger(a) && Number.isInteger(b) && a >= -2147483648 && a <= 2147483647 && b >= -2147483648 && b <= 2147483647)) throw new Error('an operand is not an int32: ' + a + ' * ' + b);
      const p = a * b;
      if (p < -2147483648 || p > 2147483647) throw new Error('a product leaves an int32: ' + a + ' * ' + b);
      if (Math.abs(p) > checkedState.largest) { checkedState.largest = Math.abs(p); checkedState.at = a + ' * ' + b; }
      return p;
    };
    return lib;
  };
  assert.ok(!/function mul\(/.test(SOURCE), 'the voice has no multiply helper of its own: it takes `lib.mul`');
  const settings = [];
  for (const freq of [0, 1, 500, TOP]) for (const spread of [0, 1, 64, 126, 127]) for (const pull of [0, 1, 64, 127]) for (const twist of [0, 63, 127]) for (const buzz of [0, 127]) settings.push({ freq, spread, pull, twist, buzz });
  let seed = 7;
  const random = (top) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed % (top + 1); };
  for (let n = 0; n < 40; n++) settings.push({ freq: random(1000), spread: random(127), pull: random(127), twist: random(127), buzz: random(127) });
  settings.forEach((set, n) => {
    const core = makeSwarmCore(checkedLib()), reference = makeSwarmCore(craftLib()), calls = 12;
    const got = render(core, set, calls), want = render(reference, set, calls);
    assert.deepStrictEqual(Array.from(got), Array.from(want), 'the checked build gives the same samples');
    /* the extremes of a step: a knob moved from one end to the other in the middle of a sound */
    core.set({ freq: TOP - set.freq, spread: 127 - set.spread, pull: 127 - set.pull, twist: 127 - set.twist, buzz: 127 - set.buzz });
    for (let call = 0; call < 3; call++) core.block(FRAMES);
  });
  /* the 32 bit division of the saw's edge, and the one-frame calls */
  const one = makeSwarmCore(checkedLib()); one.set({ freq: TOP, spread: 127, pull: 127, twist: 90, buzz: 127 });
  for (let n = 0; n < 4000; n++) one.block(1);
  console.log('     largest product: ' + checkedState.largest + ' (' + checkedState.at + '), 2^31 is 2147483648: ' + (checkedState.largest / 2147483648 * 100).toFixed(1) + ' % of it');
  assert.ok(checkedState.largest > 1e8, 'the check saw large products');
  /* the phase step of the top FREQ is inside the 2^27 that the helpers need, and the whole range of the pitch map is inside the firmware's */
  const lib = craftLib();
  assert.ok(lib.pitch(1000) < 127 * 256 && lib.pitch(0) > 0);
  const top = makeSwarmCore(craftLib()); top.set({ freq: TOP }); top.block(1);
  assert.ok(Math.abs(top.hz() - 800) < 0.5);
});

/* ---- the picture's numbers, the engine around the core ---- */
test('the hive: phases against a reference at FREQ, and R, from the bees as they are', () => {
  const core = makeSwarmCore(craftLib()); core.set({ freq: LOW, spread: 64, pull: 0 });
  for (let n = 0; n < 50; n++) core.block(FRAMES);
  const hive = core.view(); let x = 0, y = 0;
  assert.strictEqual(hive.phases.length, 8);
  hive.phases.forEach((p) => { x += Math.cos(2 * Math.PI * p); y += Math.sin(2 * Math.PI * p); });
  assert.ok(Math.abs(Math.hypot(x, y) / 8 - hive.order) < 0.02, 'R is the length of the mean of e^(i theta), to the parabola sine\'s own error: ' + hive.order);
  /* with SPREAD OFF and PULL OFF the bees keep their start places against the reference: all of them at FREQ */
  const still = makeSwarmCore(craftLib()); still.set({ freq: HIGH, spread: 0, pull: 0 });
  const first = still.view().phases; for (let n = 0; n < 200; n++) still.block(FRAMES);
  Array.from(still.view().phases).forEach((p, bee) => assert.ok(Math.abs(((p - first[bee]) + 1.5) % 1 - 0.5) < 1e-3, 'bee ' + bee + ' stays where it is against the reference'));
  /* with the swarm locked the reference runs with the bees, so a locked hive is a still picture */
  const locked = makeSwarmCore(craftLib()); locked.set({ freq: LOW, spread: valueOfCents(20), pull: valueOfCents(60) });
  for (let n = 0; n < 500; n++) locked.block(FRAMES);
  assert.ok(locked.view().order > 0.95);
});

test('the engine: Play and Stop fade, VOLUME, the same sound at two rates, a second Play starts as the first', () => {
  const run = (rate, seconds, volume) => {
    const engine = makeCraftEngine(makeSwarmCore(craftLib()), rate), out = new Float32Array(Math.round(seconds * rate));
    engine.message({ set: { freq: LOW, spread: 64, pull: 62, twist: 0, buzz: 32, volume } }); engine.message({ play: true });
    for (let at = 0; at < out.length; at += 128) engine.process(out.subarray(at, at + 128));
    return { engine, out };
  };
  const quiet = new Float32Array(4410), idle = makeCraftEngine(makeSwarmCore(craftLib()), 44100);
  idle.process(quiet); assert.ok(quiet.every((v) => v === 0) && !idle.active(), 'stopped: silence');
  const a = run(44100, 1, 127), peak = (list) => Math.max(...list.map(Math.abs));
  assert.ok(Math.abs(a.out[0]) < 0.01 && peak(a.out.subarray(0, 4410)) < peak(a.out.subarray(30000)) * 0.5, 'it fades in over 0.3 s');
  assert.ok(peak(a.out) <= 1 && peak(a.out) > 0.1, 'inside a full sample, and loud at VOLUME 127: ' + peak(a.out));
  const half = run(44100, 1, 64); assert.ok(peak(half.out.subarray(20000)) < 0.6 * peak(a.out.subarray(20000)), 'VOLUME 64 is quieter');
  /* off and fading out */
  a.engine.message({ play: false }); assert.ok(a.engine.active(), 'still fading');
  const tail = new Float32Array(44100); a.engine.process(tail);
  assert.ok(!a.engine.active() && tail[44099] === 0 && peak(tail.subarray(0, 100)) > 0, 'Stop fades out over 0.3 s, then the swarm is not run');
  /* the picture */
  const shown = run(44100, 1, 90).engine.picture();
  assert.ok(shown && shown.length > 100 && shown.some((v) => v < 0) && shown.some((v) => v > 0), 'the wave, a few periods');
  assert.ok(makeCraftEngine(makeSwarmCore(craftLib()), 44100).picture() === null, 'null before there is anything to show');
  const hive = run(44100, 1, 90).engine.view();
  assert.ok(hive.phases instanceof Float32Array && hive.phases.length === 8 && hive.order >= 0 && hive.order <= 1);
  /* the same pitch at the browser's own rate: count the rising zero crossings of a locked sine */
  const crossings = (rate) => {
    const engine = makeCraftEngine(makeSwarmCore(craftLib()), rate), out = new Float32Array(rate * 2);
    engine.message({ set: { freq: LOW, spread: 0, pull: 127, twist: 0, buzz: 0, volume: 127 } }); engine.message({ play: true });
    for (let at = 0; at < out.length; at += 128) engine.process(out.subarray(at, at + 128));
    let count = 0;
    for (let n = rate + 1; n < out.length; n++) if (out[n - 1] < 0 && out[n] >= 0) count++;
    return count;
  };
  assert.ok(Math.abs(crossings(48000) - 110.128) <= 1.5 && Math.abs(crossings(44100) - 110.128) <= 1.5, 'FREQ is 110 Hz at 44 100 and at 48 000 samples a second');
  /* the second Play is the first: the same samples after VOLUME has settled */
  const second = makeCraftEngine(makeSwarmCore(craftLib()), 44100), one = new Float32Array(8820), two = new Float32Array(8820);
  second.message({ set: { freq: LOW, spread: 64, pull: 62, buzz: 32, volume: 90 } });
  second.process(new Float32Array(44100)); second.message({ play: true }); second.process(one); second.message({ play: false }); second.process(new Float32Array(44100)); second.message({ play: true }); second.process(two);
  assert.deepStrictEqual(Array.from(two), Array.from(one), 'a second Play starts from the same phases and the same fade');
});

test('the core takes its values at the first call and glides to a change over a call', () => {
  const core = makeSwarmCore(craftLib()); core.set({ freq: LOW, spread: 0, pull: 0, buzz: 0 });
  const first = core.block(FRAMES);
  assert.ok(Math.abs(first[0] - first[1]) < 2000, 'no ramp up from nothing at Play');
  const f = frequencies(core, 0.05)[0];
  core.set({ freq: HIGH }); const stepped = []; for (let n = 0; n < 3; n++) { core.block(FRAMES); stepped.push(core.phases[0]); }
  const again = frequencies(core, 0.05)[0];
  assert.ok(again > 3.5 * f && again < 4.5 * f, 'FREQ 110 Hz to 440 Hz: ' + f + ' to ' + again);
});

const failed = results.filter((r) => !r.ok);
console.log(failed.length ? '\nswarm.test.js: ' + failed.length + ' failed of ' + results.length : '\nswarm.test.js: all passed (' + results.length + ' tests, ' + results.reduce((a, r) => a + r.ms, 0) + ' ms)');
process.exit(failed.length ? 1 : 0);
