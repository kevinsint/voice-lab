/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* SWARM: the page description. The sound is in engine.js; kit/craft.js builds the page from this. */
(function () {
  function cents(c) { return c ? '±' + Math.round(c) + ' cents' : 'OFF'; }      /* in a function: all the voices' scripts share one global scope */
craft.voice({
  key: 'swarm',
  name: 'SWARM',
  line: 'Eight oscillators that pull on each other.',
  draft: 1,
  engine: [swarmTables, makeSwarmCore],
  start: swarmShow.start,
  groups: [{
    name: 'Swarm',
    knobs: [
      { name: 'freq', label: 'FREQ', max: 1000, step: 'any', text: function (v) { var hz = swarmShow.freq(v), tenths = Math.round(hz * 10); return (tenths < 1000 ? (tenths / 10).toFixed(1) : Math.round(hz)) + ' Hz'; } },
      { name: 'spread', label: 'SPREAD', max: 127, text: function (v) { return cents(swarmShow.spread(v)); } },
      { name: 'pull', label: 'PULL', max: 127, text: function (v) { return cents(swarmShow.pull(v)); } },
      { name: 'twist', label: 'TWIST', max: 127, text: function (v) { return Math.round(swarmShow.twist(v)) + '°'; } },
      { name: 'buzz', label: 'BUZZ', max: 127, text: function (v) { return Math.round(swarmShow.buzz(v)) + ' %'; } }
    ]
  }],
  picture: {
    hint: 'The hive: each dot is a bee, and the line points to where the swarm is.',
    rest: 'The swarm has not played yet.',
    draw: function (c, view, w, h, colours) {      /* a circle, the eight bees at their phases (0 at the top, clockwise), and a line from the centre toward the mean of the bees, as long as `order` of the radius */
      var cx = w / 2, cy = h / 2, r = Math.max(1, Math.min(w, h) / 2 - 14), i, sin = 0, cos = 0, turn;
      c.strokeStyle = colours.line; c.lineWidth = 2; c.beginPath(); c.arc(cx, cy, r, 0, 2 * Math.PI); c.stroke();
      c.lineWidth = 1; c.beginPath(); c.moveTo(cx, cy - r - 6); c.lineTo(cx, cy - r + 6); c.stroke();      /* the top: phase 0 */
      if (!view) return;
      for (i = 0; i < view.phases.length; i++) { turn = view.phases[i] * 2 * Math.PI; sin += Math.sin(turn); cos += Math.cos(turn); }
      if (view.order > 0 && (sin || cos)) {
        turn = Math.atan2(sin, cos);
        c.strokeStyle = colours.lit; c.lineWidth = 3; c.lineCap = 'round'; c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.sin(turn) * view.order * r, cy - Math.cos(turn) * view.order * r); c.stroke();
      }
      c.fillStyle = colours.layer;
      for (i = 0; i < view.phases.length; i++) {
        turn = view.phases[i] * 2 * Math.PI;
        c.beginPath(); c.arc(cx + Math.sin(turn) * r, cy - Math.cos(turn) * r, 6, 0, 2 * Math.PI); c.fill();
      }
    },
    words: function (view) { return view.order > 0.9 ? 'The bees are together.' : view.order < 0.4 ? 'The bees fly apart.' : 'The bees leave and come back.'; }
  },
  about: {
    made: [
      'The voice is eight oscillators, the bees. Each has its own note, a little above or below FREQ, and SPREAD says how far apart those notes are.',
      'Each bee is also pulled toward the mean of all eight. PULL says how hard. The pull against the spread decides what you hear. With PULL above SPREAD the bees give in and lock to one note. With PULL below SPREAD each keeps its own note, and the eight make a cloud of beats. When the two are near equal the bees leave the swarm and come back, again and again.',
      'The hive picture shows it. The circle is one turn of the wave: a bee at the top is at the start of its turn, and the turn goes clockwise. When the bees are together, the dots sit in one place and the line is long. When they fly apart, the dots spread round the circle and the line is short.'
    ],
    controls: [
      ['FREQ', 'The swarm’s note, from 30 Hz to 800 Hz.'],
      ['SPREAD', 'How far apart the bees’ own notes are, in cents, up to an octave each way. At OFF they all have the same note.'],
      ['PULL', 'How hard each bee is pulled to the swarm, on the same scale as SPREAD. Above SPREAD the swarm locks to one note, below it you hear beats, and near equal the bees leave and come back.'],
      ['TWIST', 'A lag in the pull, in degrees. It bends the note of a locked swarm and makes the lock harder to hold. At 90° there is no lock.'],
      ['BUZZ', 'Each bee’s wave, from a sine at 0 % to a saw at 100 %.']
    ],
    fm1: 'SWARM is not on the FM-1 yet. This page is where it is tried first, as a draft of a voice for BOURDON, the firmware of the FM-1.'
  }
});
}());
