/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* METAL on the Voice Lab page: what the page shows and says. The sound is engine.js. */
craft.voice({
  key: 'metal', name: 'METAL', line: 'The ringing modes of a bar or a bell, hit by dust.', draft: 1,
  engine: [metalTables, makeMetalCore],
  start: metalShow.start,
  groups: [
    {
      name: 'Metal',
      knobs: [
        { name: 'freq', label: 'FREQ', max: 1000, text: function (value) { var hz = metalShow.freq(value); return (hz < 100 ? hz.toFixed(1) : Math.round(hz)) + ' Hz'; } },
        { name: 'shape', label: 'SHAPE', max: 127, text: function (value) { return value === 0 ? 'STRING' : value === 64 ? 'BAR' : value === 127 ? 'BELL' : Math.round(metalShow.shape(value)) + ' %'; } },
        { name: 'ring', label: 'RING', max: 127, text: function (value) { var seconds = metalShow.ring(value); return (seconds < 1 ? seconds.toFixed(2) : seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)) + ' s'; } },
        { name: 'dust', label: 'DUST', max: 127, text: function (value) { var rate = metalShow.dust(value); return (rate < 10 ? rate.toFixed(1) : Math.round(rate)) + ' hits a second'; } },
        { name: 'hit', label: 'HIT', max: 127, text: function (value) { return Math.round(metalShow.hit(value)) + ' %'; } }
      ]
    }
  ],
  picture: {
    hint: 'The eight modes, as a multiple of the lowest one. Each line is as high as its level now.',
    rest: 'Press Play. Each hit makes the lines jump, and they fall as the metal rings out.',
    draw: function (c, view, w, h, colours) {
      var MULTIPLE_TOP = 32, left = 12, right = w - 12, top = 14, base = h - 22, span = right - left, k, at, x, ticks = [1, 2, 4, 8, 16, 32];
      function placeOf(multiple) { return left + span * Math.log(multiple) / Math.log(MULTIPLE_TOP); }
      c.lineWidth = 1; c.strokeStyle = colours.line; c.fillStyle = colours.text; c.font = '12px ui-monospace, Menlo, monospace'; c.textAlign = 'center';
      c.beginPath(); c.moveTo(left, base + 0.5); c.lineTo(right, base + 0.5); c.stroke();
      for (k = 0; k < ticks.length; k++) { x = Math.round(placeOf(ticks[k])); c.beginPath(); c.moveTo(x + 0.5, base); c.lineTo(x + 0.5, base + 5); c.stroke(); c.fillText(ticks[k] + 'x', Math.min(Math.max(x, left + 8), right - 8), h - 6); }
      if (!view) return;
      c.lineWidth = 3; c.lineCap = 'round';
      for (k = 0; k < view.ratios.length; k++) {
        x = placeOf(view.ratios[k]); at = view.levels[k];
        c.strokeStyle = at > 0.01 ? colours.lit : colours.dim;
        c.beginPath(); c.moveTo(x, base); c.lineTo(x, base - Math.max(2, at * (base - top))); c.stroke();
      }
    },
    words: function (view) {
      var sounding = 0, k;
      if (!view) return 'Nothing has played yet.';
      for (k = 0; k < view.levels.length; k++) if (view.levels[k] >= 0.05) sounding++;
      return sounding + (sounding === 1 ? ' mode of 8 sounds.' : ' modes of 8 sound.');
    }
  },
  about: {
    made: [
      'A bar, a string or a bell does not ring on one note. It rings on many at once, and each one is a mode. METAL has eight modes. FREQ sets the lowest one. SHAPE sets where the other seven sit, as multiples of it: whole numbers for a string, odd and widely spread ones for a bar, close and uneven ones for a bell.',
      'Dust hits the metal. A hit is a small grain at a random time with a random strength. A soft grain is a rounded bump a few milliseconds long, so only the low modes move. A hard grain is a click, so all of them move. A higher mode rings shorter than the lowest one, by one over the square root of its multiple. A mode above 18 kHz is silent.',
      'Each mode is a rotation in two numbers with a small step, so it holds its pitch and its ring time even at 30 Hz with 20 seconds of ring. The loudness stays the same from 0.5 to 2000 hits a second: at the top the grains run together into a steady rub.'
    ],
    controls: [
      ['FREQ', 'The lowest mode, from 30 Hz to 800 Hz.'],
      ['SHAPE', 'Where the other seven modes are: a string, a free bar or a bell, and the steps between.'],
      ['RING', 'How long the lowest mode rings, until it is 60 dB down. A higher mode rings shorter.'],
      ['DUST', 'How many grains hit the metal each second, from half a hit to 2000. They come at random times.'],
      ['HIT', 'How hard a grain is. Soft moves the low modes only. Hard moves all of them.']
    ],
    fm1: 'METAL has been part of BOURDON since V0.40. This page is where it was tried first.'
  }
});
