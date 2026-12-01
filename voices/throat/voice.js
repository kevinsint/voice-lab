/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* THROAT: the page description. The sound is in engine.js; kit/craft.js builds the page from this. */
craft.voice({
  key: 'throat',
  name: 'THROAT',
  line: 'A voice in a tube with a tongue and lips.',
  draft: 1,
  engine: [throatTables, makeThroatCore],
  start: throatShow.start,
  groups: [{
    name: 'Throat',
    knobs: [
      { name: 'freq', label: 'FREQ', max: 1000, step: 'any', text: function (v) { var hz = throatShow.freq(v), tenths = Math.round(hz * 10); return (tenths < 1000 ? (tenths / 10).toFixed(1) : Math.round(hz)) + ' Hz'; } },
      { name: 'tongue', label: 'TONGUE', max: 127, text: function (v) { var p = Math.round(throatShow.tongue(v)); return p <= 0 ? 'BACK' : p >= 100 ? 'FRONT' : p + ' %'; } },
      { name: 'mouth', label: 'MOUTH', max: 127, text: function (v) { return Math.round(throatShow.mouth(v)) + ' %'; } },
      { name: 'lips', label: 'LIPS', max: 127, text: function (v) { return Math.round(throatShow.lips(v)) + ' %'; } },
      { name: 'breath', label: 'BREATH', max: 127, text: function (v) { var p = Math.round(throatShow.breath(v)); return p >= 100 ? 'WHISPER' : p + ' %'; } }
    ]
  }],
  picture: {
    hint: 'The throat: the voice box is at the left, the lips at the right.',
    rest: 'The throat has not played yet.',
    draw: function (c, view, w, h, colours) {      /* the tube from the side: voice box at the left, lips at the right; each section's wall is half its diameter above and below the middle, drawn as smooth curves, filled between; the tongue's place is a mark under the tube */
      var left = 14, right = w - 14, mid = h * 0.45, half = h * 0.3, i, n, xs = [], up = [], down = [], d;
      c.font = '600 14px ui-monospace, Menlo, monospace'; c.textBaseline = 'alphabetic';
      c.fillStyle = colours.dim; c.textAlign = 'left'; c.fillText('voice box', left, h - 8); c.textAlign = 'right'; c.fillText('lips', right, h - 8);
      c.strokeStyle = colours.line; c.lineWidth = 1; c.setLineDash([4, 4]); c.beginPath(); c.moveTo(left, mid); c.lineTo(right, mid); c.stroke(); c.setLineDash([]);
      if (!view) return;
      n = view.diameters.length;
      for (i = 0; i < n; i++) { d = Math.max(0, Math.min(1, view.diameters[i])); xs.push(left + (right - left) * (n > 1 ? i / (n - 1) : 0)); up.push(mid - d * half); down.push(mid + d * half); }
      function wall(ys, backwards) {      /* smooth: quadratic curves through the middle of each pair of points */
        var k, order = backwards ? function (j) { return n - 1 - j; } : function (j) { return j; }, a, b;
        for (k = 0; k < n - 1; k++) { a = order(k); b = order(k + 1); var mx = (xs[a] + xs[b]) / 2, my = (ys[a] + ys[b]) / 2; if (k === 0) { if (backwards) c.lineTo(xs[a], ys[a]); else c.moveTo(xs[a], ys[a]); } c.quadraticCurveTo(xs[a], ys[a], mx, my); }
        c.lineTo(xs[order(n - 1)], ys[order(n - 1)]);
      }
      c.beginPath(); wall(up, false); wall(down, true); c.closePath();
      c.globalAlpha = 0.3; c.fillStyle = colours.layer; c.fill(); c.globalAlpha = 1;
      c.strokeStyle = colours.layer; c.lineWidth = 2; c.lineJoin = 'round';
      c.beginPath(); wall(up, false); c.stroke(); c.beginPath(); wall(down, false); c.stroke();
      c.fillStyle = colours.lit; var tx = left + (right - left) * Math.max(0, Math.min(1, view.tongue)), ty = mid + half + 10;
      c.beginPath(); c.moveTo(tx, ty); c.lineTo(tx - 6, ty + 10); c.lineTo(tx + 6, ty + 10); c.closePath(); c.fill();
    },
    words: function (view) { return view.tongue < 0.33 ? 'The tongue is at the back.' : view.tongue > 0.66 ? 'The tongue is at the front.' : 'The tongue is in the middle.'; }
  },
  about: {
    made: [
      'The voice is a pulse for each cycle of the note, as the vocal cords make. The pulse goes into a tube about 17 cm long, as a throat and a mouth.',
      'The shape of the tube makes some parts of the sound strong, and others weak. That is a vowel. The tongue and the lips change the shape of the tube, and so the vowel.',
      'The throat picture shows the tube from the side: the voice box at the left, the lips at the right. The gap between the two lines is how wide the tube is, and the mark under it is where the tongue’s hump is.'
    ],
    controls: [
      ['FREQ', 'The note, from 30 Hz to 800 Hz.'],
      ['TONGUE', 'Where the tongue’s hump is, from the back of the throat to behind the teeth.'],
      ['MOUTH', 'How open the mouth is under the tongue, from a narrow gap as in “ee” and “oo” to wide open as in “ah”.'],
      ['LIPS', 'How open the lips are, from almost closed, a dark hum, to wide.'],
      ['BREATH', 'From a pressed, bright voice, to a soft voice with air, to a whisper with no note.'],
      ['Vowels', 'Three vowels to try: “ee” is TONGUE front, MOUTH low, LIPS wide. “ah” is TONGUE back, MOUTH high, LIPS wide. “oo” is TONGUE back, MOUTH low, LIPS low.']
    ],
    fm1: 'THROAT is not on the FM-1 yet. This page is where it is tried first, as a draft of a voice for BOURDON, the firmware of the FM-1.'
  }
});
