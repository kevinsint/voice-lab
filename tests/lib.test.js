/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* The shared library kit/lib.js, run in node with no browser: node tests/lib.test.js */
'use strict';
const assert = require('node:assert');
const { craftLib, makeCraftEngine } = require('../kit/lib.js');

const results = [];
function test(name, body) {
  try { body(); results.push({ name, ok: true }); console.log('ok   ' + name); }
  catch (error) { results.push({ name, ok: false }); console.log('FAIL ' + name + '\n' + (error && error.stack || error)); }
}

test('constants, pitch, step and sine give the swarm engine\'s numbers', () => {
  const lib = craftLib();
  assert.strictEqual(lib.RATE, 24000000 / 544); assert.strictEqual(lib.FRAMES, 256);
  assert.deepStrictEqual([lib.pitch(0), lib.pitch(500), lib.pitch(1000), lib.pitch(-5), lib.pitch(5000)], [5762, 13038, 20314, 5762, 20314]);
  assert.deepStrictEqual([lib.step(0), lib.step(60 * 256), lib.step(69 * 256), lib.step(127 * 256), lib.step(-1), lib.step(99999)], [795935, 25469927, 42835140, 1221176704, 795935, 1221176704]);
  assert.deepStrictEqual([0, 0x20000000, 0x40000000, 0x80000000, 0xC0000000].map(lib.sine), [0, 24576, 32767, 0, -32767]);
  assert.ok(Math.abs(lib.hz(0) - 30) < 1e-9 && Math.abs(lib.hz(1000) - 800) < 1e-9 && lib.hz(-9) === lib.hz(0));
});

test('stepHz is within 0.01 % of the exact step, and of drone_step_q8 at A 440', () => {
  const lib = craftLib();
  for (const hertz of [30, 110, 440, 800, 3000]) assert.ok(Math.abs(lib.stepHz(hertz) / (hertz * 4294967296 / lib.RATE) - 1) < 1e-4, hertz + ' Hz');
  assert.ok(Math.abs(lib.stepHz(440) / lib.step(69 * 256) - 1) < 1e-4);
});

test('random is the firmware\'s 32 bit noise, exactly', () => {
  const lib = craftLib();
  let seed = 1, big = 1n;
  for (let n = 0; n < 1000; n++) { seed = lib.random(seed); big = (big * 1664525n + 1013904223n) & 0xFFFFFFFFn; assert.strictEqual(seed, Number(big)); }
  assert.strictEqual(lib.random(0xFFFFFFFF), Number((0xFFFFFFFFn * 1664525n + 1013904223n) & 0xFFFFFFFFn));
});

test('a core reads lib.mul when it is made: a swapped multiply is the one used', () => {
  const lib = craftLib(); let calls = 0;
  lib.mul = (a, b) => { calls++; return a * b; };
  lib.sine(0x12345678);
  assert.strictEqual(calls, 1, 'lib.sine goes through the swapped multiply');
});

/* a tiny core: a sine at `freq` Hz (FREQ place 0 .. 1000), through the lib's step and sine */
function makeTestCore(lib) {
  let phase = 0, freq = 500;
  return {
    set(values) { if ('freq' in values) freq = values.freq; },
    rest() { phase = 0; },
    block(n) { const out = new Int32Array(n), step = lib.step(lib.pitch(freq)); for (let i = 0; i < n; i++) { phase = (phase + step) >>> 0; out[i] = lib.sine(phase); } return out; },
    hz() { return 440 * Math.pow(2, (lib.pitch(freq) / 256 - 69) / 12); },
    view() { return { freq }; }
  };
}
function run(rate, seconds, volume, chunk) {
  const engine = makeCraftEngine(makeTestCore(craftLib()), rate), out = new Float32Array(Math.round(seconds * rate));
  engine.message({ set: { freq: 500, volume } }); engine.message({ play: true });
  for (let at = 0; at < out.length; at += chunk) engine.process(out.subarray(at, at + chunk));
  return { engine, out };
}
const peak = (list) => Math.max(...list.map(Math.abs));

test('the engine fades in and out, and obeys VOLUME', () => {
  const idle = makeCraftEngine(makeTestCore(craftLib()), 44100), quiet = new Float32Array(4410);
  idle.process(quiet); assert.ok(quiet.every((v) => v === 0) && !idle.active(), 'stopped: silence');
  const a = run(44100, 1, 127, 128);
  assert.ok(Math.abs(a.out[0]) < 0.01 && peak(a.out.subarray(0, 4410)) < peak(a.out.subarray(30000)) * 0.5, 'it fades in over 0.3 s');
  assert.ok(peak(a.out) <= 1 && peak(a.out) > 0.5, 'loud at VOLUME 127: ' + peak(a.out));
  assert.ok(peak(run(44100, 1, 64, 128).out.subarray(20000)) < 0.6 * peak(a.out.subarray(20000)), 'VOLUME 64 is quieter');
  a.engine.message({ play: false }); assert.ok(a.engine.active(), 'still fading');
  const tail = new Float32Array(44100); a.engine.process(tail);
  assert.ok(!a.engine.active() && tail[44099] === 0 && peak(tail.subarray(0, 100)) > 0, 'Stop fades out over 0.3 s, then the core is not run');
  assert.deepStrictEqual(a.engine.view(), { freq: 500 }, 'view() is the core\'s');
});

test('the same pitch at 44100 and 48000, and a picture of about 4 periods', () => {
  const crossings = (rate) => { const out = run(rate, 2, 127, 128).out; let count = 0; for (let n = rate + 1; n < out.length; n++) if (out[n - 1] < 0 && out[n] >= 0) count++; return count; };
  const want = makeTestCore(craftLib()); want.set({ freq: 500 });
  assert.ok(Math.abs(crossings(48000) - want.hz()) <= 1.5 && Math.abs(crossings(44100) - want.hz()) <= 1.5, 'FREQ ' + want.hz() + ' Hz at both rates');
  assert.strictEqual(makeCraftEngine(makeTestCore(craftLib()), 44100).picture(), null, 'null before there is anything to show');
  const shown = run(44100, 1, 90, 128).engine.picture(), period = craftLib().RATE / want.hz();
  assert.ok(shown instanceof Float32Array && Math.abs(shown.length - 4 * period) < 2 && shown[0] >= 0 && shown.some((v) => v < 0), 'a rising crossing first, 4 periods');
});

test('a core with no pitch (hz 0) shows the last 20 ms as they are', () => {
  const core = makeTestCore(craftLib()); core.hz = () => 0;
  const engine = makeCraftEngine(core, 44100); engine.message({ play: true }); engine.process(new Float32Array(4410));
  const shown = engine.picture();
  assert.ok(shown && Math.abs(shown.length - 0.02 * craftLib().RATE) <= 1);
});

const failed = results.filter((r) => !r.ok);
console.log(failed.length ? '\nlib.test.js: ' + failed.length + ' failed of ' + results.length : '\nlib.test.js: all passed (' + results.length + ' tests)');
process.exit(failed.length ? 1 : 0);
