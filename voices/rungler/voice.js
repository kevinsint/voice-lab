/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* RUNGLER: the page description. The sound is in engine.js; kit/craft.js builds the page from this. */
(function () {
  function hertz(hz) { return (hz < 10 ? hz.toFixed(2) : hz < 100 ? hz.toFixed(1) : String(Math.round(hz))) + ' Hz'; }      /* in a function: all the voices' scripts share one global scope */
  function percent(value) { return Math.round(value) + ' %'; }
  function repeats(steps) {      /* true when the last 32 rungs are one pattern of 8 that went round 4 times */
    for (var i = 8; i < steps.length; i++) if (steps[i] !== steps[i - 8]) return false;
    return true;
  }
craft.voice({
  key: 'rungler',
  name: 'RUNGLER',
  line: 'Two oscillators and a shift register that drive each other.',
  draft: 1,
  engine: [runglerTables, makeRunglerCore],
  start: runglerShow.start,
  groups: [
    { name: 'Oscillators', knobs: [
      { name: 'freq', label: 'FREQ', max: 1000, text: function (v) { return hertz(runglerShow.freq(v)); } },
      { name: 'rate', label: 'RATE', max: 127, text: function (v) { return hertz(runglerShow.rate(v)); } }
    ] },
    { name: 'Register', knobs: [
      { name: 'rung', label: 'RUNG', max: 127, text: function (v) { return v < 1 ? 'OFF' : runglerShow.rung(v).toFixed(1) + ' semitones'; } },
      { name: 'loop', label: 'LOOP', max: 127, text: function (v) { return percent(runglerShow.loop(v)); } }
    ] },
    { name: 'Sound', knobs: [
      { name: 'tone', label: 'XOR', max: 127, text: function (v) { return percent(runglerShow.tone(v)); } }
    ] }
  ],
  picture: {
    hint: 'The register: eight cells, lit or not. The last three make the rung. Under it, the last 32 rungs.',
    rest: 'The register has not played yet.',
    draw: function (c, view, w, h, colours) {
      var gap = 6, cell = Math.max(8, Math.min(44, (w - 20 - 7 * gap) / 8)), left = (w - (8 * cell + 7 * gap)) / 2, top = 10, i, x, y, base, rise, run;
      for (i = 0; i < 8; i++) {
        x = left + i * (cell + gap);
        c.strokeStyle = colours.line; c.lineWidth = 2; c.strokeRect(x, top, cell, cell);
        if (view && view.bits[i]) { c.fillStyle = colours.lit; c.fillRect(x + 3, top + 3, cell - 6, cell - 6); }
      }
      c.strokeStyle = colours.text; c.lineWidth = 2;      /* a bracket under the last three: they are the rung */
      x = left + 5 * (cell + gap); c.beginPath(); c.moveTo(x, top + cell + 8); c.lineTo(x, top + cell + 13); c.lineTo(left + 8 * cell + 7 * gap, top + cell + 13); c.lineTo(left + 8 * cell + 7 * gap, top + cell + 8); c.stroke();
      base = top + cell + 30; rise = Math.max(10, h - base - 8); run = (w - 20) / 31;
      c.strokeStyle = colours.dim; c.lineWidth = 1;
      for (i = 0; i < 8; i += 7) { y = base + rise - i / 7 * rise; c.beginPath(); c.moveTo(10, y); c.lineTo(w - 10, y); c.stroke(); }      /* rung 0 and rung 7 */
      if (!view) return;
      c.strokeStyle = colours.lit; c.lineWidth = 2; c.lineJoin = 'round'; c.beginPath();
      for (i = 0; i < view.steps.length; i++) {
        y = base + rise - view.steps[i] / 7 * rise; x = 10 + i * run;
        if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);      /* up or down at the clock, then along */
        if (i < view.steps.length - 1) c.lineTo(x + run, y);
      }
      c.stroke();
    },
    words: function (view) { return repeats(view.steps) ? 'The pattern repeats every 8 steps.' : 'The pattern does not repeat.'; }
  },
  about: {
    made: [
      'Two oscillators, A and B, and a shift register of 8 bits. Each time B’s square rises, the register shifts. Its new first bit is the state of A’s square at that moment, or, by LOOP, the last bit put back.',
      'The last three bits make a number from 0 to 7, the rung. The rung bends both oscillators: A up and B down, from their own notes. So the two drive each other, and the register drives them both.',
      'With RATE slow you can count the steps. With RATE fast the steps blur into noise and metal. With LOOP at 100 % the register goes round in a pattern of 8 steps. With LOOP at 0 % it always takes a new bit.'
    ],
    controls: [
      ['FREQ', 'A’s own note, from 30 Hz to 800 Hz.'],
      ['RATE', 'B’s own frequency, from 0.2 Hz to 2000 Hz. Each rise of B moves the register one step.'],
      ['RUNG', 'How far a full rung bends A up and B down. OFF gives two plain oscillators. At the top it is 3 octaves.'],
      ['LOOP', 'The chance that the register takes its last bit back, in place of A’s state. At 0 % it never repeats. At 100 % it repeats every 8 steps.'],
      ['XOR', 'What you hear, from A’s triangle at 0 % to the exclusive-or of the two squares at 100 %. That end is raw and hard.']
    ],
    fm1: 'RUNGLER has been part of BOURDON since V0.40, as RUNG. This page is where it was tried first.'
  }
});
}());
