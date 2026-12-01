/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* The throat core on the lib, run in node with no browser: node tests/throat.test.js */
'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'voices', 'throat', 'engine.js'), 'utf8');
const { craftLib, makeCraftEngine } = require('../kit/lib.js');
const { throatTables, makeThroatCore, throatShow } = require('../voices/throat/engine.js');
const FRAMES = 256;      /* the firmware's call: DRONE_BLOCK_FRAMES */
const RATE = 24000000 / 544;
const CALLS_A_SECOND = RATE / FRAMES;
const SECOND = Math.round(CALLS_A_SECOND);      /* 172 calls */

/* ---- tools ---- */
const results = [];
function test(name, body) {
  const began = Date.now();
  try { body(); results.push({ name, ok: true, ms: Date.now() - began }); console.log('ok   ' + name + ' (' + (Date.now() - began) + ' ms)'); }
  catch (error) { results.push({ name, ok: false }); console.log('FAIL ' + name + '\n' + (error && error.stack || error)); }
}
function placeOfHz(hz) { return Math.round(1000 * Math.log(hz / 30) / Math.log(800 / 30)); }
const LOW = placeOfHz(110), TOP = 1000;
function render(core, set, calls) {      /* a core from rest with these values, run for `calls` calls of 256 frames: the samples */
  const out = new Int32Array(calls * FRAMES);
  core.set(set);
  for (let n = 0; n < calls; n++) out.set(core.block(FRAMES), n * FRAMES);
  return out;
}
function fnv(samples) {      /* FNV-1a over the four bytes of each sample */
  let hash = 0x811c9dc5;
  for (const sample of samples) for (let shift = 0; shift < 32; shift += 8) { hash = Math.imul(hash ^ ((sample >> shift) & 255), 0x01000193) >>> 0; }
  return hash;
}
function peakOf(samples) { let top = 0; for (const sample of samples) top = Math.max(top, Math.abs(sample)); return top; }
function rms(samples) { return Math.sqrt(samples.reduce((s, v) => s + v * v, 0) / samples.length); }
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
function spectrum(samples, size) {      /* the mean amplitude of each bin over Hann windows of `size` samples, half a window apart (Welch): { bins, hz: the width of a bin } */
  const bins = new Float64Array(size / 2);
  let count = 0;
  for (let from = 0; from + size <= samples.length; from += size / 2) {
    const re = new Float64Array(size), im = new Float64Array(size);
    for (let i = 0; i < size; i++) re[i] = samples[from + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / size));
    fft(re, im);
    for (let i = 0; i < size / 2; i++) bins[i] += Math.hypot(re[i], im[i]);
    count++;
  }
  return { bins: bins.map((v) => v / count), hz: RATE / size };
}
function resonances(set, diameters) {      /* the tube's own resonances, in hertz, from a whisper (white noise into the tube; the tongue and lips as `set` says, or the diameters of the hook): the peaks of 6 s, found as the highest bin of a window of +-12 bins on a spectrum smoothed over 9 bins */
  const core = makeThroatCore(craftLib());
  if (diameters) core.setDiameters(diameters);
  const { bins, hz } = spectrum(render(core, Object.assign({}, set, { breath: 127 }), 6 * SECOND).subarray(2000), 4096);
  const smooth = bins.map((v, i) => { let sum = 0; for (let j = -4; j <= 4; j++) sum += bins[Math.max(0, Math.min(bins.length - 1, i + j))]; return sum / 9; });
  const found = [];
  for (let k = 13; k < smooth.length - 13 && found.length < 4; k++) {
    if (k * hz < 150) continue;
    let top = true;
    for (let j = -12; j <= 12; j++) if (smooth[k + j] > smooth[k] || (j > 0 && smooth[k + j] === smooth[k])) top = false;
    if (top) { const a = Math.log(smooth[k - 1]), b = Math.log(smooth[k]), c = Math.log(smooth[k + 1]); found.push((k + 0.5 * (a - c) / (a - 2 * b + c)) * hz); }
  }
  return found;
}
function periodOf(samples, expected) {      /* the period in samples, from the highest peak of the autocorrelation within 20 % of the expected one, to a fraction of a sample */
  const at = (lag) => { let sum = 0; for (let n = 0; n + lag < samples.length; n++) sum += samples[n] * samples[n + lag]; return sum / (samples.length - lag); };
  const from = Math.floor(expected * 0.8), to = Math.ceil(expected * 1.2), values = [];
  for (let lag = from - 1; lag <= to + 1; lag++) values.push(at(lag));
  let best = 1;
  for (let i = 1; i < values.length - 1; i++) if (values[i] > values[best]) best = i;
  const a = values[best - 1], b = values[best], c = values[best + 1];
  return from - 1 + best + 0.5 * (a - c) / (a - 2 * b + c);
}
const VOWELS = {
  ee: { freq: 396, tongue: 127, mouth: 0, lips: 127 },      /* the tongue at the front and high, the lips wide */
  ah: { freq: 396, tongue: 0, mouth: 127, lips: 127 },      /* the tongue at the back and low, the lips wide */
  oo: { freq: 396, tongue: 50, mouth: 0, lips: 0 }      /* the tongue at the back and high, the lips nearly closed */
};

/* ---- the knobs and their texts ---- */
test('the knobs show real values, and the start values are in range', () => {
  assert.strictEqual(throatShow.freq(0), 30); assert.ok(Math.abs(throatShow.freq(1000) - 800) < 1e-9);
  assert.ok(Math.abs(throatShow.freq(placeOfHz(92.5)) - 92.5) < 0.1, 'FREQ is swarm-craft\'s: 30 Hz to 800 Hz, 1000 places, geometric');
  for (const name of ['tongue', 'mouth', 'lips', 'breath']) { assert.strictEqual(throatShow[name](0), 0); assert.strictEqual(throatShow[name](127), 100); assert.ok(Math.abs(throatShow[name](64) - 50.4) < 0.1); }
  const start = throatShow.start;
  assert.deepStrictEqual(Object.keys(start), ['freq', 'tongue', 'mouth', 'lips', 'breath', 'volume']);
  assert.ok(start.freq >= 0 && start.freq <= 1000 && [start.tongue, start.mouth, start.lips, start.breath, start.volume].every((v) => v >= 0 && v <= 127));
  assert.ok(Math.abs(throatShow.freq(start.freq) - 110) < 1, 'the start is at about 110 Hz');
});

/* ---- 8 (first part). the text of the three functions is all the audio thread gets ---- */
test('8. craftLib, makeCraftEngine, throatTables and makeThroatCore run alone, from their text', () => {
  const text = [craftLib, makeCraftEngine, throatTables, makeThroatCore].map(String).join('\n'), loaded = vm.runInNewContext(text + '\n({ craftLib, makeCraftEngine, makeThroatCore })', {});
  const alone = (rate) => loaded.makeCraftEngine(loaded.makeThroatCore(loaded.craftLib()), rate);
  const set = { freq: 500, tongue: 90, mouth: 30, lips: 80, breath: 60, volume: 100 };
  for (const rate of [44100, 48000]) {
    const a = alone(rate), b = makeCraftEngine(makeThroatCore(craftLib()), rate), one = new Float32Array(rate), two = new Float32Array(rate);
    a.message({ set }); b.message({ set });
    a.message({ play: true }); b.message({ play: true });
    a.process(one); b.process(two);
    assert.ok(one.some((v) => v !== 0), 'it makes sound at ' + rate);
    assert.deepStrictEqual(Array.from(one), Array.from(two), 'the same samples from the text and from the file, at ' + rate);
    assert.ok(a.picture() && a.picture().length > 50, 'a picture of the wave');
    const shape = a.view();
    assert.ok(shape.diameters.constructor.name === 'Float32Array' && shape.diameters.length === 22 && shape.diameters.every((d) => d > 0 && d <= 1) && shape.tongue >= 0 && shape.tongue <= 1, 'the shape: 22 diameters, 0 .. 1');
  }
});

/* ---- 1. bounded and finite, at every corner of the knobs ---- */
test('1. bounded and finite at every corner of the five knobs, over the FREQ range', () => {
  let peak = 0;
  for (const freq of [0, TOP]) for (const tongue of [0, 127]) for (const mouth of [0, 127]) for (const lips of [0, 127]) for (const breath of [0, 127]) {
    const core = makeThroatCore(craftLib()), out = render(core, { freq, tongue, mouth, lips, breath }, SECOND);
    for (const sample of out) { assert.ok(Number.isInteger(sample) && sample >= -32767 && sample <= 32767, 'a whole sample inside a full sample: ' + sample); peak = Math.max(peak, Math.abs(sample)); }
    const { diameters } = core.view();
    assert.ok(diameters.every((d) => Number.isFinite(d) && d > 0 && d <= 1));
  }
  console.log('     the loudest sample over the 32 corners: ' + peak + ' of 32767');
  assert.ok(peak > 8000 && peak <= 32767, 'loud, and never above a full sample (the loudest corners are held by the soft bound, so that a plain vowel is loud enough): ' + peak);
  /* a value outside its range is held to it, and a knob that is not a whole number is rounded */
  const wild = makeThroatCore(craftLib()); wild.set({ freq: -50, tongue: 500, mouth: -3, lips: 999, breath: 63.5 });
  for (const sample of wild.block(FRAMES)) assert.ok(Math.abs(sample) <= 32767);
});

/* ---- 2. the note ---- */
test('2. BREATH 0: the note is FREQ within 1 %, as a mean over 1 s', () => {
  const rows = [];
  for (const hz of [110, 300]) {
    const place = placeOfHz(hz), core = makeThroatCore(craftLib()), out = render(core, Object.assign({}, throatShow.start, { freq: place, breath: 0 }), SECOND + 20);
    const expected = RATE / core.hz(), got = periodOf(out.subarray(20 * FRAMES), expected);
    rows.push(hz + ' Hz: ' + (RATE / got).toFixed(2) + ' Hz (' + (100 * (expected / got - 1)).toFixed(2) + ' %)');
    assert.ok(Math.abs(got / expected - 1) < 0.01, 'the period is FREQ\'s within 1 %: ' + rows[rows.length - 1]);
  }
  console.log('     ' + rows.join(', '));
});

/* ---- 3. a straight tube ---- */
test('3. a straight tube: the first three resonances are c / 4L times 1, 3, 5 (about 500, 1500, 2500 Hz), within 10 %', () => {
  const found = resonances({ freq: 396 }, new Array(22).fill(0.5)), L = 22 * 350 / RATE;
  console.log('     tube of ' + (L * 100).toFixed(1) + ' cm: ' + found.slice(0, 3).map(Math.round).join(', ') + ' Hz');
  [1, 3, 5].forEach((odd, i) => assert.ok(Math.abs(found[i] / (odd * 350 / (4 * L)) - 1) < 0.1, 'resonance ' + (i + 1) + ': ' + found[i]));
});

/* ---- 4. the corner vowels ---- */
test('4. the corner vowels: F1 and F2 of "ee", "ah" and "oo"', () => {
  const [ee, ah, oo] = ['ee', 'ah', 'oo'].map((name) => resonances(VOWELS[name]));
  const start = resonances(throatShow.start);
  console.log('     ee ' + ee.slice(0, 2).map(Math.round).join(' / ') + ', ah ' + ah.slice(0, 2).map(Math.round).join(' / ') + ', oo ' + oo.slice(0, 2).map(Math.round).join(' / ') + ', start ' + start.slice(0, 2).map(Math.round).join(' / ') + ' Hz');
  assert.ok(ee[0] < 450 && ee[1] > 1800, 'ee: ' + ee);
  assert.ok(ah[0] > 600 && ah[1] > 900 && ah[1] < 1500, 'ah: ' + ah);
  assert.ok(oo[0] < 450 && oo[1] < 1100, 'oo: ' + oo);
  assert.ok(start[0] > 600 && start[1] > 900 && start[1] < 1700, 'the start is a clear open vowel: ' + start);
});

/* ---- 5. voice and whisper ---- */
test('5. BREATH 127 is a whisper: no line at FREQ, the tube\'s resonances; BREATH 0 has the harmonics of FREQ', () => {
  const f0 = 110, place = placeOfHz(f0), SIZE = 8192;
  const lines = (breath) => {      /* the line at FREQ against the bins around it, and the harmonics 1 .. 8 against the bins half way between them */
    const { bins, hz } = spectrum(render(makeThroatCore(craftLib()), Object.assign({}, VOWELS.ah, { freq: place, breath }), 2 * SECOND).subarray(20 * FRAMES), SIZE);
    const near = (f) => Math.max(...Array.from(bins.slice(Math.round(f / hz) - 2, Math.round(f / hz) + 3)));
    const around = Array.from(bins.slice(Math.round(f0 * 1.3 / hz), Math.round(f0 * 1.7 / hz))).sort((a, b) => a - b)[Math.floor(0.5 * (Math.round(f0 * 1.7 / hz) - Math.round(f0 * 1.3 / hz)))];
    let on = 0, between = 0;
    for (let k = 1; k <= 8; k++) { on += near(k * f0); between += near((k + 0.5) * f0); }
    return { line: near(f0) / around, comb: on / between };
  };
  const voice = lines(0), air = lines(127);
  console.log('     line at FREQ against its neighbours: ' + voice.line.toFixed(1) + ' (BREATH 0), ' + air.line.toFixed(2) + ' (BREATH 127); harmonics against the gaps: ' + voice.comb.toFixed(1) + ', ' + air.comb.toFixed(2));
  assert.ok(voice.line > 8 && voice.comb > 4, 'a pressed voice has the line and its harmonics');
  assert.ok(air.line < 2.5 && air.comb < 1.5, 'a whisper has no line and no harmonics');
  /* and the whisper still has the tube: the same resonances at two notes (they are the tube's, not the note's), and the voice is not much louder than the whisper at the same VOLUME */
  const low = resonances(Object.assign({}, VOWELS.ah, { freq: place })), high = resonances(Object.assign({}, VOWELS.ah, { freq: TOP }));
  assert.ok(Math.abs(low[0] / high[0] - 1) < 0.03 && Math.abs(low[1] / high[1] - 1) < 0.03 && low[0] > 600, 'the whisper\'s F1 and F2 do not move with FREQ: ' + low + ' and ' + high);
  const loud = rms(render(makeThroatCore(craftLib()), Object.assign({}, VOWELS.ah, { freq: place, breath: 0 }), SECOND)), whisper = rms(render(makeThroatCore(craftLib()), Object.assign({}, VOWELS.ah, { freq: place, breath: 127 }), SECOND));
  console.log('     rms of 1 s, "ah" at 110 Hz: BREATH 0 ' + Math.round(loud) + ', BREATH 127 ' + Math.round(whisper));
  assert.ok(whisper > 0.2 * loud && whisper < 2 * loud, 'the whisper is a sound of the same size');
});

/* ---- 7. the golden cases ---- */
const GOLDEN = [
  { name: 'start values', set: { freq: throatShow.start.freq, tongue: throatShow.start.tongue, mouth: throatShow.start.mouth, lips: throatShow.start.lips, breath: throatShow.start.breath },
    peak: 10132, hash: 0x22667896,
    samples: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 246, 430, 61, 369, 798, 675, 367, 919, 735, 918, 1162, 1407, 976, 1528, 1588, 1095, 1462, 1399, 1152, 1090, 1212, 1272, 1270, 1576, 1575, 1204, 1326, 1447, 1630, 1015, 1137, 1566, 1257, 1317, 1315, 1560, 1558, 1251, 1557, 1371] },
  { name: 'a pressed "ee" at a high note', set: { freq: 700, tongue: 127, mouth: 0, lips: 127, breath: 0 }, peak: 11437, hash: 0xa5583dcb,
    samples: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 123, 369, 553, 613, 429, 552, 858, 796, 549, 733, 732, 609, 792, 915, 790, 1098, 1219, 1033, 1278, 1461, 1338, 1398, 1396, 1518, 1455, 1638, 1513, 1512, 1510, 1755, 1936, 1627, 1687, 1992, 1684, 1498, 1497, 1618, 1432, 1308, 1183, 1243] },
  { name: 'a whispered "oo"', set: { freq: 300, tongue: 50, mouth: 0, lips: 0, breath: 127 }, peak: 31432, hash: 0xfc12b030,
    samples: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -3374, -1655, 2216, 3744, -6719, -3858, 4241, 988, -8632, 3940, -4648, -5069, 4128, 6189, -13739, 6136, 1552, -8264, -284, 9016, -15679, -155, -1996, -3282, -5169, 10037, -8548, -2110, -9131, 4098, 4399, -266, -12169, 7434, -9776, -2890, 3006, 6049, -7210, 7736, -1916, 4221] }
];
test('7. the same knobs give the same samples (the golden cases of the C port)', () => {
  for (const one of GOLDEN) {
    const out = render(makeThroatCore(craftLib()), one.set, 2 * SECOND + 1), peak = peakOf(out);
    if (process.env.PIN) { console.log(JSON.stringify({ name: one.name, peak, hash: fnv(out), samples: Array.from(out.slice(0, 64)) })); continue; }      /* PIN=1 node tests/engine.test.js prints the cases to pin */
    assert.ok(peak > 1000, one.name + ' is not silent: ' + peak);
    assert.deepStrictEqual(Array.from(out.slice(0, 64)), one.samples, one.name + ': the first 64 samples');
    assert.strictEqual(peak, one.peak, one.name + ': the peak of 2 s');
    assert.strictEqual(fnv(out), one.hash, one.name + ': the hash of 2 s (' + fnv(out).toString(16) + ')');
  }
});

/* ---- 6. a knob moved in the middle of a sound ---- */
test('6. a knob step in the middle of a sound makes no click: the first samples stay near the same sound with no step', () => {
  const base = Object.assign({}, throatShow.start, { freq: LOW, tongue: 60, mouth: 60, lips: 60, breath: 40 });
  delete base.volume;
  const rows = [], control = render(makeThroatCore(craftLib()), base, 6 * SECOND), peak = peakOf(control);
  for (const [knob, to] of [['freq', TOP], ['freq', 0], ['tongue', 127], ['tongue', 0], ['mouth', 127], ['mouth', 0], ['lips', 127], ['lips', 0], ['breath', 127], ['breath', 0]]) {
    const core = makeThroatCore(craftLib()), out = new Int32Array(6 * SECOND * FRAMES);
    core.set(base);
    for (let n = 0; n < 6 * SECOND; n++) { if (n === 3 * SECOND) core.set({ [knob]: to }); out.set(core.block(FRAMES), n * FRAMES); }
    let start = 0, later = 0;
    for (let n = 3 * SECOND * FRAMES; n < 3 * SECOND * FRAMES + 8; n++) start = Math.max(start, Math.abs(out[n] - control[n]));
    for (let n = 3 * SECOND * FRAMES; n < 4 * SECOND * FRAMES; n++) later = Math.max(later, Math.abs(out[n] - control[n]));
    rows.push(knob + ' ' + base[knob] + ' to ' + to + ': ' + start + ' off in the first 8 samples, ' + later + ' in the next second');
    assert.ok(start <= 0.02 * peak, 'no click when ' + rows[rows.length - 1] + ' (the sound\'s peak is ' + peak + ')');
    assert.ok(later > 0.1 * peak, 'and the step is heard: ' + rows[rows.length - 1]);
  }
  console.log('     the sound\'s peak is ' + peak + '; the distance from the sound with no step:\n     ' + rows.join('\n     '));
});

/* ---- 8 (second part). no product leaves an int32 ---- */
test('8. no product leaves an int32: every corner and some random settings, with a checked multiply', () => {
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
  for (const freq of [0, 1, 500, TOP]) for (const tongue of [0, 64, 127]) for (const mouth of [0, 127]) for (const lips of [0, 127]) for (const breath of [0, 1, 64, 126, 127]) settings.push({ freq, tongue, mouth, lips, breath });
  let seed = 7;
  const random = (top) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed % (top + 1); };
  for (let n = 0; n < 40; n++) settings.push({ freq: random(1000), tongue: random(127), mouth: random(127), lips: random(127), breath: random(127) });
  settings.forEach((set) => {
    const core = makeThroatCore(checkedLib()), reference = makeThroatCore(craftLib()), calls = 12;
    const got = render(core, set, calls), want = render(reference, set, calls);
    assert.deepStrictEqual(Array.from(got), Array.from(want), 'the checked build gives the same samples');
    /* the extremes of a step: every knob moved from one end to the other in the middle of a sound */
    core.set({ freq: TOP - set.freq, tongue: 127 - set.tongue, mouth: 127 - set.mouth, lips: 127 - set.lips, breath: 127 - set.breath });
    for (let call = 0; call < 3; call++) core.block(FRAMES);
  });
  const one = makeThroatCore(checkedLib()); one.set({ freq: TOP, tongue: 127, mouth: 0, lips: 0, breath: 0 });      /* the one-frame calls, and the straight tube with the hook */
  for (let n = 0; n < 4000; n++) one.block(1);
  const straight = makeThroatCore(checkedLib()); straight.setDiameters(new Array(22).fill(1)); render(straight, { freq: 0, breath: 0 }, 20);
  console.log('     largest product: ' + checkedState.largest + ' (' + checkedState.at + '), 2^31 is 2147483648: ' + (checkedState.largest / 2147483648 * 100).toFixed(1) + ' % of it');
  assert.ok(checkedState.largest > 1e8, 'the check saw large products');
  const lib = craftLib();
  assert.ok(lib.pitch(1000) < 127 * 256 && lib.pitch(0) > 0);
  const top = makeThroatCore(craftLib()); top.set({ freq: TOP }); top.block(1);
  assert.ok(Math.abs(top.hz() - 800) < 0.5);
});

const failed = results.filter((r) => !r.ok);
console.log(failed.length ? '\nthroat.test.js: ' + failed.length + ' failed of ' + results.length : '\nthroat.test.js: all passed (' + results.length + ' tests, ' + results.reduce((a, r) => a + r.ms, 0) + ' ms)');
process.exit(failed.length ? 1 : 0);
