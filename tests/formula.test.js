/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* The FORMULA engine, run in node with no browser: node tests/formula.test.js  (PIN=1 prints the pins) */
'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { craftLib, makeCraftEngine } = require('../kit/lib.js');
const { formulaTables, makeFormulaCore, formulaShow } = require('../voices/formula/engine.js');
const FRAMES = 256, RATE = 24000000 / 544;
const lib = craftLib();
const START = formulaShow.start;

const results = [];
function test(name, body) {
  const began = Date.now();
  try { body(); results.push({ name, ok: true, ms: Date.now() - began }); console.log('ok   ' + name + ' (' + (Date.now() - began) + ' ms)'); }
  catch (error) { results.push({ name, ok: false }); console.log('FAIL ' + name + '\n' + (error && error.stack || error)); }
}
function render(set, calls) {      /* a core from rest with these values, run for `calls` calls of 256 frames: the samples */
  const core = makeFormulaCore(lib), out = new Int32Array(calls * FRAMES);
  core.set(set);
  for (let n = 0; n < calls; n++) out.set(core.block(FRAMES), n * FRAMES);
  return out;
}
function fnv(samples, bytes) {      /* FNV-1a over the bytes of each sample (4 for an int32, 1 for a byte) */
  let hash = 0x811c9dc5;
  for (const sample of samples) for (let shift = 0; shift < 8 * bytes; shift += 8) hash = Math.imul(hash ^ ((sample >> shift) & 255), 0x01000193) >>> 0;
  return hash;
}
function bytes(core, index, a, b, from, count) { const out = new Uint8Array(count); for (let n = 0; n < count; n++) out[n] = core.at(index, from + n, a, b); return out; }
const core0 = makeFormulaCore(lib);

test('bounded and finite at every corner of the five knobs', () => {
  const ends = [0, 127];
  for (const clock of ends) for (const formula of [0, 127]) for (const a of ends) for (const b of ends) for (const loop of ends) {
    const out = render({ clock, formula, a, b, loop }, 40);
    for (const sample of out) assert.ok(Number.isInteger(sample) && sample >= -32767 && sample <= 32767, 'sample ' + sample);
  }
  for (let formula = 0; formula < 128; formula += 8) for (const a of [0, 64, 127]) {
    const out = render({ clock: 127, formula, a, b: a, loop: 124 }, 20);
    for (const sample of out) assert.ok(sample >= -32767 && sample <= 32767);
  }
});

test('CLOCK: t advances at the shown rate within 0.1 %', () => {
  for (const clock of [0, 85, 127]) {
    const core = makeFormulaCore(lib), seconds = 10, calls = Math.round(seconds * RATE / FRAMES);
    core.set({ clock, formula: 0, loop: 124 });
    for (let n = 0; n < calls; n++) core.block(FRAMES);
    const hz = formulaShow.clock(clock), steps = core.view().t, expected = calls * FRAMES / RATE * hz;
    assert.ok(Math.abs(steps - expected) <= 0.001 * expected, 'clock ' + clock + ': ' + steps + ' steps, ' + expected + ' expected');
  }
  assert.ok(Math.abs(formulaShow.clock(0) - 500) < 1e-9 && Math.abs(formulaShow.clock(127) - 32000) < 1e-6);
});

test('each of the 16 formulas is never constant, and the start gives 16 different hashes', () => {
  const hashes = new Set();
  for (let index = 0; index < 16; index++) {
    for (let a = 0; a < 16; a++) for (let b = 0; b < 16; b++) {
      const first = core0.at(index, 0, a, b);
      let moved = false;
      for (let t = 1; t < 65536 && !moved; t++) moved = core0.at(index, t, a, b) !== first;
      assert.ok(moved, 'formula ' + index + ' is constant at A ' + a + ', B ' + b);
    }
    hashes.add(fnv(bytes(core0, index, formulaShow.a(START.a), formulaShow.b(START.b), 0, 65536), 1));
  }
  assert.strictEqual(hashes.size, 16);
});

test('for each formula, A or B changes the values', () => {
  for (let index = 0; index < 16; index++) {
    const base = fnv(bytes(core0, index, 5, 8, 0, 8192), 1);
    let changed = false;
    for (let x = 0; x < 16 && !changed; x++) changed = fnv(bytes(core0, index, x, 8, 0, 8192), 1) !== base || fnv(bytes(core0, index, 5, x, 0, 8192), 1) !== base;
    assert.ok(changed, 'formula ' + index + ': neither A nor B does anything');
  }
});

test('LOOP: the values repeat after the shown count, and ENDLESS does not within 2^17 steps', () => {
  for (let zone = 0; zone < 15; zone++) {
    const count = formulaShow.steps(zone * 8 + 4), core = makeFormulaCore(lib), seen = new Map();
    assert.strictEqual(count, 256 << zone);
    core.set({ clock: 127, formula: 28, a: 44, b: 68, loop: zone * 8 + 4 });
    let before = 0, laps = 0, top = 0;
    for (let n = 0; laps < 2 && n < 200000; n++) {
      core.block(FRAMES);
      const view = core.view(), now = view.t, steps = (now - before + count) % count;
      for (let k = 0; k < steps; k++) {      /* the new values, oldest first, end the ring */
        const t = (before + 1 + k) % count, value = view.values[4096 - steps + k];
        if (seen.has(t)) assert.strictEqual(value, seen.get(t), 'loop ' + count + ' at t ' + t); else seen.set(t, value);
        assert.strictEqual(value, core.at(3, t, 5, 8), 'the value is the formula\'s at t');
        if (t === 0) laps++;
        if (t > top) top = t;
      }
      before = now;
    }
    assert.strictEqual(top, count - 1, 'the zone reaches its last step');
    assert.ok(laps >= 2 || count > 65536, 'two laps seen at ' + count);
  }
  const core = makeFormulaCore(lib); core.set({ clock: 127, formula: 3, a: 120, b: 100, loop: 127 });
  let last = 0;
  for (let n = 0; last < 131072 + 4096; n++) { core.block(FRAMES); const t = core.view().t; assert.ok(t > last, 't only goes up'); last = t; }
  assert.notDeepStrictEqual(bytes(core0, 3, 15, 12, 0, 4096), bytes(core0, 3, 15, 12, 131072, 4096), 'the 2^17 steps later do not repeat');
});

test('the DC blocker: the mean over 2 s is under 1 % of full, and the peak is above 30 %', () => {
  for (let formula = 0; formula < 16; formula++) {
    const out = render({ clock: START.clock, formula: formula * 8 + 4, a: START.a, b: START.b, loop: START.loop }, Math.round(2 * RATE / FRAMES));
    let sum = 0, peak = 0;
    for (const sample of out) { sum += sample; peak = Math.max(peak, Math.abs(sample)); }
    assert.ok(Math.abs(sum / out.length) < 327.67, 'formula ' + formula + ' mean ' + sum / out.length);
    assert.ok(peak > 9830, 'formula ' + formula + ' peak ' + peak);
  }
});

const SETTINGS = [
  { name: 'the start', set: { clock: START.clock, formula: START.formula, a: START.a, b: START.b, loop: START.loop } },
  { name: 'rhythm, fast, loop 4096', set: { clock: 110, formula: 4 * 8 + 4, a: 100, b: 30, loop: 4 * 8 + 4 } },
  { name: 'noise, slow, loop 2^22', set: { clock: 20, formula: 13 * 8 + 4, a: 60, b: 120, loop: 14 * 8 + 4 } }
];
const PINNED = {
  "the start": { hash: 1632654501, samples: [-23040,-23017,-22995,-22972,-22950,-22927,-22905,-22882,-22860,-22838,-22815,-22793,-22771,-22749,-22726,-22704,-22682,-22660,-22638,-22616,-22594,-22572,-22550,-22528,-22506,-22484,-22462,-22440,-22418,-22396,-22374,-22352,-22330,-22308,-22287,-22265,-22243,-22221,-22200,-22178,-22156,-22135,-22113,-22092,-22070,-22048,-22027,-22005,-21984,-21962,-21941,-21920,-21898,-21877,-21855,-21834,-21813,-21791,-21770,-21749,-21728,-21706,-21685,-21664] },
  "rhythm, fast, loop 4096": { hash: 2165076310, samples: [-23040,-23017,-22995,-22972,-22950,-22927,-22905,-22882,-22860,-22838,-22815,-22793,-22771,-22749,-22726,-22704,-22682,-22660,-22638,-22616,-22594,-22392,-22370,-22348,-22506,-22484,-22282,-22260,-22419,-22397,-22375,-22173,-22151,-22310,-22288,-22266,-22064,-22043,-22201,-22180,-21798,-21777,-21755,-21734,-21713,-22052,-22030,-22009,-21987,-21966,-21584,-21563,-21542,-21521,-21500,-21839,-21818,-21797,-21775,-21754,-21193,-21172,-21331,-21311] },
  "noise, slow, loop 2^22": { hash: 3265586264, samples: [-23040,-23017,-22995,-22972,-22950,-22927,-22905,-22882,-22860,-22838,-22815,-22793,-22771,-22749,-22726,-22704,-22682,-22660,-22638,-22616,-22594,-22572,-22550,-22528,-22506,-22484,-22462,-22440,-22418,-22396,-22374,-22352,-22330,-22308,-22287,-22265,-22243,-22221,-22200,-22178,-22156,-22135,-22113,-22092,-22070,-22048,-22027,-22005,-21984,-21962,-21941,-21920,-21898,-21877,-21855,-21834,-21813,-21791,-21770,-21749,-21728,-21706,-21685,-21664] }
};      /* name -> { hash of 2 s, samples: the first 64 }, from PIN=1 */
test('the same knobs give the same samples, and the engine text runs alone in a vm', () => {
  for (const one of SETTINGS) {
    const out = render(one.set, Math.round(2 * RATE / FRAMES)), hash = fnv(out, 4);
    if (process.env.PIN) { console.log(JSON.stringify({ name: one.name, hash, samples: Array.from(out.slice(0, 64)) })); continue; }
    assert.deepStrictEqual(Array.from(out.slice(0, 64)), PINNED[one.name].samples, one.name + ': first 64 samples');
    assert.strictEqual(hash, PINNED[one.name].hash, one.name + ': hash of 2 s');
    assert.deepStrictEqual(Array.from(render(one.set, 8)), Array.from(out.slice(0, 8 * FRAMES)), 'a second core gives the same');
  }
  const alone = vm.runInNewContext([craftLib, makeCraftEngine, formulaTables, makeFormulaCore].map(String).join('\n') + '\n({ craftLib, makeFormulaCore })', {});
  const a = alone.makeFormulaCore(alone.craftLib()), b = makeFormulaCore(lib);
  a.set(SETTINGS[1].set); b.set(SETTINGS[1].set);
  for (let n = 0; n < 20; n++) assert.deepStrictEqual(Array.from(a.block(FRAMES)), Array.from(b.block(FRAMES)));
});

test('formulaShow: the real value of each knob', () => {
  assert.strictEqual(formulaShow.formula(START.formula), 't*(t>>A|t>>B)');
  assert.strictEqual(formulaShow.a(0) + ',' + formulaShow.a(127), '0,15');
  assert.strictEqual(formulaShow.loop(0, 127), '256 steps, 0.01 s');
  assert.strictEqual(formulaShow.loop(127), 'ENDLESS');
  assert.ok(/^4194304 steps$/.test(formulaShow.loop(14 * 8, 127)), formulaShow.loop(14 * 8, 127));
});

test('the CLOCK table is the step of each shown rate, and clockStep rules until clock is set again', () => {
  const T = formulaTables();
  for (let i = 0; i < 128; i++) assert.strictEqual(T.step[i], lib.stepHz(formulaShow.clock(i)), 'step ' + i);
  const knob = makeFormulaCore(lib), given = makeFormulaCore(lib), same = { formula: 12 * 8, a: 50, b: 90, loop: 124 };
  knob.set(Object.assign({ clock: 60 }, same)); given.set(Object.assign({ clockStep: T.step[60] }, same));
  assert.deepStrictEqual(Array.from(given.block(FRAMES)), Array.from(knob.block(FRAMES)), 'clockStep = the knob\'s step');
  given.set({ clockStep: 0xffffffff });
  for (const sample of given.block(FRAMES)) assert.ok(sample >= -32767 && sample <= 32767);
  given.set({ clock: 60 }); given.block(FRAMES);      /* glides back over this call */
  const t0 = given.view().t; given.block(FRAMES);
  assert.ok(Math.abs((given.view().t - t0) - FRAMES * T.step[60] / 4294967296) <= 1, 'clock set again takes the knob back');
});

test('the glide is whole numbers: the last frame of a call is at the new step, up or down', () => {
  for (const [from, to] of [[1000, 4000000000], [4000000000, 1000], [123456789, 123456790], [7, 7]]) {
    const core = makeFormulaCore(lib);
    core.set({ clockStep: from, formula: 0, a: 0, loop: 124 }); core.block(FRAMES);
    core.set({ clockStep: to }); core.block(FRAMES);
    const before = core.view().t; core.block(FRAMES);
    assert.ok(Math.abs((core.view().t - before) - FRAMES * to / 4294967296) <= 1, from + ' to ' + to);
  }
});

const failed = results.filter((r) => !r.ok);
console.log(failed.length ? '\nformula.test.js: ' + failed.length + ' failed of ' + results.length : '\nformula.test.js: all passed (' + results.length + ' tests, ' + results.reduce((a, r) => a + r.ms, 0) + ' ms)');
process.exit(failed.length ? 1 : 0);
