/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* FORMULA: the page description. The sound is in engine.js; kit/craft.js builds the page from this. */
(function () {
  var clockNow = formulaShow.start.clock;      /* the CLOCK knob as the page last showed it: LOOP shows its seconds at this rate (CLOCK comes first, so its text is made first) */
craft.voice({
  key: 'formula', name: 'FORMULA', line: 'One formula of whole numbers makes all the sound.', draft: 1,
  engine: [formulaTables, makeFormulaCore],
  start: formulaShow.start,
  groups: [{
    name: 'Formula',
    knobs: [
      { name: 'clock', label: 'CLOCK', max: 127, text: function (value) { clockNow = value; return Math.round(formulaShow.clock(value)) + ' Hz'; } },
      { name: 'formula', label: 'FORMULA', max: 127, text: function (value) { return formulaShow.formula(value); } },
      { name: 'a', label: 'A', max: 127, text: function (value) { return String(formulaShow.a(value)); } },
      { name: 'b', label: 'B', max: 127, text: function (value) { return String(formulaShow.b(value)); } },
      { name: 'loop', label: 'LOOP', max: 127, text: function (value) { return formulaShow.loop(value, clockNow); } }
    ]
  }],
  picture: {
    hint: 'The last 4096 values of the formula: light is a high value, and the newest row is at the bottom.',
    rest: 'The formula has not played yet.',
    draw: function (c, view, w, h, colours) {      /* 256 columns by 16 rows, one small box a value */
      var columns = 256, rows = 16, boxW = w / columns, boxH = h / rows, row, column;
      if (!view) return;
      c.fillStyle = colours.lit;
      for (row = 0; row < rows; row++) for (column = 0; column < columns; column++) {
        c.globalAlpha = 0.06 + 0.94 * view.values[row * columns + column] / 255;
        c.fillRect(column * boxW, row * boxH, boxW, boxH);
      }
      c.globalAlpha = 1;
    },
    words: function (view) { return view ? 'Each step the sound is the low 8 bits of this formula of t. Now t is ' + view.t + '.' : 'The formula has not played yet.'; }
  },
  about: {
    made: [
      'The sound is one formula. A counter t counts up, and each step the formula turns t into a number. The low 8 bits of that number are the sample. There is no oscillator and no filter.',
      'All the math is whole numbers that wrap around, as in the firmware. A product that wraps is part of the sound. Sixteen formulas go from a plain saw to noise.'
    ],
    controls: [
      ['CLOCK', 'How many steps t takes each second, from 500 Hz to 32000 Hz.'],
      ['FORMULA', 'Which of the 16 formulas. Its text is on the knob.'],
      ['A', 'The first number inside the formula, from 0 to 15.'],
      ['B', 'The second number inside the formula, from 0 to 15.'],
      ['LOOP', 'Where t goes back to 0, from 256 steps to about 4 million steps. At the top it never goes back.']
    ],
    fm1: 'FORMULA has been part of BOURDON since V0.40, as FORM. This page is where it was tried first.'
  }
});
})();
