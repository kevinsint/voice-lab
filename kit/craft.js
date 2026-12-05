/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kevin Sint */
/* The page code of the Voice Lab: the front, the router on location.hash, and the page of one voice built from its description (voices/<key>/voice.js calls craft.voice).
 * The sound engine is in kit/lib.js and in the voice's engine.js; this file only plays it and draws it. */
var craft = (function () {
  'use strict';
  var voices = [], described = {}, files = {}, shownPage = null, app = null, LOCAL_VOLUME = 'voice-lab-volume-', MAX_VOLUME = 127;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function add(parent) { for (var n = 1; n < arguments.length; n++) parent.appendChild(arguments[n]); return parent; }
  function volumeText(v) { var db = Math.round(20 * Math.log10(Math.max(0, Math.min(MAX_VOLUME, v)) / MAX_VOLUME) * 10) / 10; return !v ? 'Off' : (db ? (db < 0 ? '−' : '') + Math.abs(db).toFixed(1) : '0') + ' dB'; }

  /* ---- the description of a voice: one call, checked, kept by its key ---- */
  function isText(x) { return typeof x === 'string' && x !== ''; }
  function problemOf(d) {      /* '' when the description is whole, else what is wrong */
    var names = {}, pic = d && d.picture;
    if (!d || typeof d !== 'object') return 'not an object';
    if (!/^[a-z]+$/.test(d.key || '')) return 'key is not lowercase letters';
    if (!isText(d.name) || !isText(d.line) || typeof d.draft !== 'number') return 'name, line or draft is missing';
    if (!Array.isArray(d.engine) || !d.engine.length || d.engine.some(function (f) { return typeof f !== 'function' || !f.name; })) return 'engine is not a list of named functions';
    if (!d.start || typeof d.start !== 'object') return 'start is missing';
    if (!Array.isArray(d.groups) || !d.groups.length) return 'groups is missing';
    for (var g = 0; g < d.groups.length; g++) {
      var group = d.groups[g];
      if (!group || !isText(group.name) || !Array.isArray(group.knobs) || !group.knobs.length) return 'group ' + g + ' is wrong';
      for (var k = 0; k < group.knobs.length; k++) {
        var knob = group.knobs[k];
        if (!knob || !/^[a-z]+$/.test(knob.name || '') || knob.name === 'volume' || names[knob.name] || !isText(knob.label) || !(knob.max > 0) || typeof knob.text !== 'function') return 'knob ' + g + '.' + k + ' is wrong';
        if (typeof d.start[knob.name] !== 'number') return 'start has no number for ' + knob.name;
        names[knob.name] = true;
      }
    }
    if (pic !== null && !(pic && isText(pic.hint) && isText(pic.rest) && typeof pic.draw === 'function' && typeof pic.words === 'function')) return 'picture is wrong';
    if (!d.about || !Array.isArray(d.about.made) || !Array.isArray(d.about.controls) || !isText(d.about.fm1)) return 'about is wrong';
    if (d.about.controls.some(function (c) { return !Array.isArray(c) || !isText(c[0]) || !isText(c[1]); })) return 'about.controls is wrong';
    return '';
  }
  function voice(description) {
    var problem;
    try { problem = problemOf(description); } catch (error) { problem = 'it could not be read: ' + error.message; }
    if (problem) { console.error('Voice Lab: a voice description is wrong: ' + problem + '.', description && description.key); return; }
    described[description.key] = description;
  }

  /* ---- the files of a voice: engine.js then voice.js, added once and kept ---- */
  function addScript(src, done, failed) {
    var tag = document.createElement('script');
    tag.src = src; tag.onload = done;
    tag.onerror = function () { console.error('Voice Lab: ' + src + ' did not load.'); failed(); };
    document.head.appendChild(tag);
  }
  function load(key, done) {      /* done(true) when the description is there, done(false) when not */
    var file = files[key];
    if (file) { if (file.waiting) file.waiting.push(done); else done(file.ok); return; }
    file = files[key] = { ok: false, waiting: [done] };
    function end(ok) { var waiting = file.waiting; file.ok = ok; file.waiting = null; waiting.forEach(function (f) { f(ok); }); }
    addScript('voices/' + key + '/engine.js', function () {
      addScript('voices/' + key + '/voice.js', function () {
        if (!described[key]) console.error('Voice Lab: voices/' + key + '/voice.js gave no description for ' + key + '.');
        end(!!described[key]);
      }, function () { end(false); });
    }, function () { end(false); });
  }

  /* ---- the front ---- */
  function front() {
    var page = el('section'), list = el('ul', 'voices');
    add(page, add(el('div', 'top'), el('h1', '', 'Voice Lab'), add(el('p', 'marks'), el('span', 'beta', 'BETA'))),
      el('p', '', 'These are test voices for BOURDON, the firmware of the FM-1. Each one is a page that you play in the browser.'),
      el('p', '', 'They are beta. A voice can change or go at any time. RUNGLER, METAL and FORMULA have been part of BOURDON since V0.40.'), list);
    voices.forEach(function (v) {
      var link = el('a', '', v.name);
      link.href = '#' + v.key;
      add(list, add(el('li'), link, el('span', '', v.line)));
    });
    document.title = 'Voice Lab';
    return { node: page, destroy: function () {} };
  }
  function failure() {
    var page = el('section'), back = el('a', 'back', 'All Voices');
    back.href = '#';
    add(page, el('h1', '', 'Voice Lab'), el('p', 'problem', 'This voice did not load.'), back);
    document.title = 'Voice Lab';
    return { node: page, destroy: function () {} };
  }

  /* ---- the page of one voice ---- */
  function voicePage(d) {
    var page = document.createDocumentFragment(), destroyed = false;
    var picture = d.picture, S = d.start, KEPT = LOCAL_VOLUME + d.key;
    var value = {}, controls = {}, knobList = [];
    var instrument = el('section', 'instrument'), back = el('a', 'back', 'All Voices'), play = el('button', 'btn main', 'Play'), reset = el('button', 'btn', 'Reset');
    var scope = el('canvas'), second = picture ? el('canvas') : null, secondWords = el('p', 'hint');
    var engineLine = el('span'), pageStatus = el('span'), problem = el('span', 'problem');
    var groupsBox = el('div', 'groups');
    back.href = '#'; play.type = reset.type = 'button';
    scope.setAttribute('role', 'img'); scope.setAttribute('aria-label', 'The wave of ' + d.name + '.');
    if (second) { second.setAttribute('role', 'img'); second.setAttribute('aria-label', picture.hint); }
    engineLine.setAttribute('role', 'status'); pageStatus.setAttribute('role', 'status'); problem.setAttribute('role', 'alert');

    function fail(text) { problem.textContent = text; }
    function tell(words) { pageStatus.textContent = ''; setTimeout(function () { pageStatus.textContent = words; }, 50); }      /* empty first, then the words, so that the same words twice are announced twice */
    function picturebox(canvas, hint, extra) { var box = el('div'); add(box, add(el('div', 'scope'), canvas), el('p', 'hint', hint)); if (extra) add(box, extra); return box; }

    /* the knobs: the voice's groups, then the Output group with VOLUME, which belongs to the page */
    knobList = [];
    d.groups.forEach(function (g) { g.knobs.forEach(function (k) { knobList.push(k); }); });
    knobList.forEach(function (k) { value[k.name] = S[k.name]; });
    var volumeKnob = { name: 'volume', label: 'VOLUME', max: MAX_VOLUME, text: volumeText };
    value.volume = typeof S.volume === 'number' ? S.volume : 90;
    try {      /* VOLUME is the page's own: this browser keeps it. A bad or missing record leaves the start value */
      var kept = JSON.parse(localStorage.getItem(KEPT));
      if (typeof kept === 'number' && Number.isInteger(kept) && kept >= 0 && kept <= MAX_VOLUME) value.volume = kept;
    } catch (e) { /* no storage, or text that is not JSON */ }
    function keepVolume() { try { localStorage.setItem(KEPT, JSON.stringify(value.volume)); } catch (e) { /* no storage: the page opens at the start volume */ } }
    function forEngine() { return Object.assign({}, value); }

    /* ---- the sound: the engine in the browser's audio thread, in the page's own thread when the browser refuses it ---- */
    var audio = null, post = null, pending = [], playing = false, node = null, slowTimer = 0, lastLocal = 0, makeCore = d.engine[d.engine.length - 1];
    var WORKLET = 'registerProcessor("craft-voice", class extends AudioWorkletProcessor {' +
      'constructor() { super(); var me = this; this.engine = makeCraftEngine(' + makeCore.name + '(craftLib()), sampleRate); this.frames = 0; this.port.onmessage = function (m) { me.engine.message(m.data); }; }' +
      'process(inputs, outputs) { var out = outputs[0][0]; this.engine.process(out); this.frames += out.length;' +
      ' if (this.frames >= sampleRate / 30 && this.engine.active()) { this.frames = 0; this.port.postMessage({ wave: this.engine.picture(), view: this.engine.view() }); } return true; }' +
      '});';      /* the post copies the wave and the view: nothing is transferred, so the engine keeps its buffers */
    function send(m) { if (post) post(m); else pending.push(m); }
    function engineReady(how, words) {
      post = how;
      post({ set: forEngine() });
      pending.forEach(post); pending = [];
      engineLine.textContent = 'Sound: ' + words + ', ' + audio.sampleRate + ' samples a second.';
    }
    function inPage(reason, words) {
      if (post || destroyed) return;
      console.warn('Voice Lab: the audio thread is not available, the engine runs in the page.', reason && reason.name);
      var local;
      try {
        local = makeCraftEngine(makeCore(craftLib()), audio.sampleRate); node = audio.createScriptProcessor(1024, 0, 1);
      } catch (error) { console.error('Voice Lab: the engine did not start in the page.', d.key, error && error.name, error && error.message); fail('The sound did not start. Reload the page and try again.'); return; }
      node.onaudioprocess = function (e) {
        var now = Date.now();
        local.process(e.outputBuffer.getChannelData(0));
        if (now - lastLocal >= 33 && local.active()) { lastLocal = now; shown(local.picture(), local.view()); }      /* about 30 a second, as the audio thread */
      };
      node.connect(audio.destination);
      engineReady(local.message, words || 'in the page');
    }
    function context() {      /* 44 100 Hz is what the engine plays one to one; a browser that refuses it gives its own rate */
      var Context = window.AudioContext || window.webkitAudioContext;
      try { return new Context({ sampleRate: 44100, latencyHint: 'interactive' }); }
      catch (error) { console.warn('Voice Lab: no audio context at 44100 Hz, the default rate is used.', error && error.name); }
      return new Context({ latencyHint: 'interactive' });
    }
    function resume() {      /* a browser can hold the sound until a click: Play is that click, and a refusal is said */
      if (audio.state === 'running') return;
      audio.resume().catch(function (error) { console.error('Voice Lab: the audio did not resume.', error && error.name); fail('The browser blocked the sound. Select Play to try again.'); });
    }
    function ready() {
      if (audio) { resume(); return true; }
      if (!(window.AudioContext || window.webkitAudioContext)) { console.error('Voice Lab: no AudioContext in this browser.'); fail('This browser cannot play sound from a web page. Try another browser.'); return false; }
      try { audio = context(); }
      catch (error) { console.error('Voice Lab: no audio context.', error && error.name); fail('The sound did not start. Reload the page and try again.'); audio = null; return false; }
      resume();
      if (location.protocol !== 'file:' && audio.audioWorklet && window.AudioWorkletNode) {      /* a page from a file cannot load a worklet from a blob: the engine runs in the page */
        var url = URL.createObjectURL(new Blob([[craftLib, makeCraftEngine].concat(d.engine).map(String).join('\n'), '\n', WORKLET], { type: 'text/javascript' }));
        audio.audioWorklet.addModule(url).then(function () {
          if (destroyed) return;
          var thread = new AudioWorkletNode(audio, 'craft-voice', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
          thread.port.onmessage = function (m) { shown(m.data.wave, m.data.view); };
          thread.onprocessorerror = function () { console.error('Voice Lab: the audio thread stopped.', d.key); fail('The sound stopped. Reload the page and try again.'); };
          if (post) return;
          node = thread; node.connect(audio.destination);
          engineReady(function (m) { thread.port.postMessage(m); }, 'audio thread');
        }).catch(function (error) { console.error('Voice Lab: the audio thread refused the engine.', d.key, error && error.name, error && error.message); inPage(error, 'in the page, the audio thread refused the engine'); });
        slowTimer = setTimeout(function () { inPage({ name: 'timeout' }, 'in the page, the audio thread was too slow'); }, 1500);
      } else inPage(null, 'in the page');
      return true;
    }

    /* ---- the pictures: the engine's wave, and the voice's own picture. Colours come from the page's tokens ---- */
    var sc = scope.getContext('2d'), pc = second && second.getContext('2d');
    var wave = null, view = null, drawDue = false, lastShown = 0, still = false, brokenPicture = false, colours = {};
    var style = getComputedStyle(document.documentElement);
    [['lit', '--lit'], ['dim', '--dev-muted'], ['line', '--dev-edge'], ['text', '--dev-text'], ['layer', '--layer']].forEach(function (pair) { colours[pair[0]] = style.getPropertyValue(pair[1]).trim(); });
    colours.back = '#000';
    try { still = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* no media query: the picture moves */ }
    function shown(nextWave, nextView) {      /* a new wave and a new view from the engine; with reduced motion, two a second */
      var now = Date.now();
      if (destroyed || (still && now - lastShown < 500)) return;
      lastShown = now; if (nextWave) wave = nextWave; if (playing) view = nextView;      /* the picture is still when stopped, whatever the engine sends */
      redraw();
    }
    function redraw() { if (!drawDue) { drawDue = true; requestAnimationFrame(draw); } }
    function drawScope() {      /* 1 unit is 1 CSS pixel: fit() scales the context */
      var w = scope.clientWidth, h = scope.clientHeight, top = 10, bottom = h - 10, mid = (top + bottom) / 2, amp = (bottom - top) / 2, i;
      function Y(v) { return mid - v * amp; }
      sc.clearRect(0, 0, w, h);
      sc.font = '600 16px ui-monospace, Menlo, monospace'; sc.textBaseline = 'middle';
      sc.strokeStyle = colours.line; sc.globalAlpha = 0.5; sc.lineWidth = 1; sc.beginPath();
      [1, 0.5, 0, -0.5, -1].forEach(function (v) { sc.moveTo(0, Math.round(Y(v)) + 0.5); sc.lineTo(w, Math.round(Y(v)) + 0.5); });
      sc.stroke(); sc.globalAlpha = 1;
      sc.strokeStyle = colours.line; sc.beginPath(); sc.moveTo(0, Math.round(Y(0)) + 0.5); sc.lineTo(w, Math.round(Y(0)) + 0.5); sc.stroke();
      sc.strokeStyle = colours.layer; sc.lineWidth = 2; sc.lineJoin = 'round'; sc.beginPath();
      if (wave) for (i = 0; i < wave.length; i++) { var x = i / (wave.length - 1) * w; if (i) sc.lineTo(x, Y(wave[i])); else sc.moveTo(x, Y(wave[i])); }
      else { sc.moveTo(0, Y(0)); sc.lineTo(w, Y(0)); }
      sc.stroke();
      sc.fillStyle = colours.text; sc.textAlign = 'left';
      sc.fillText('+1', 6, Y(1) + 12); sc.fillText('0', 6, Y(0) - 12); sc.fillText('−1', 6, Y(-1) - 12);
    }
    function drawSecond() {
      var w = second.clientWidth, h = second.clientHeight, words;
      pc.clearRect(0, 0, w, h); pc.save();
      try { if (!brokenPicture) picture.draw(pc, view, w, h, colours); }
      catch (error) { brokenPicture = true; console.error('Voice Lab: the picture of ' + d.key + ' did not draw.', error && error.message); fail('The picture did not draw.'); }
      pc.restore();
      try { words = view ? picture.words(view) : picture.rest; } catch (error) { words = ''; }
      if (secondWords.textContent !== words) secondWords.textContent = words;
    }
    function draw() { drawDue = false; if (destroyed) return; drawScope(); if (second) drawSecond(); }
    function fit() {
      var ratio = window.devicePixelRatio || 1, changedSize = false;
      [[scope, sc], [second, pc]].forEach(function (pair) {
        var canvas = pair[0], context2d = pair[1];
        if (!canvas) return;
        var w = Math.max(1, Math.round(canvas.clientWidth * ratio)), h = Math.max(1, Math.round(canvas.clientHeight * ratio));
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; changedSize = true; }
        context2d.setTransform(ratio, 0, 0, ratio, 0, 0);
      });
      if (changedSize) redraw();
    }
    window.addEventListener('resize', fit);

    /* ---- the knobs: a dial and a real slider, which move the same value, with the value in real units ---- */
    function build(k, parent) {
      var box = el('div', 'knob'), head = el('div', 'head'), labels = el('div', 'labels'), name = el('label', 'name', k.label), out = el('output');
      var dial = el('span', 'dial'), input = el('input'), dragY = 0, dragFrom = 0;
      dial.setAttribute('aria-hidden', 'true');
      input.type = 'range'; input.min = 0; input.max = k.max; input.step = k.step || 1; input.id = 'in-' + k.name; name.htmlFor = input.id; out.htmlFor = input.id; out.setAttribute('aria-live', 'off');     /* the slider says its value itself: not twice */
      function show() {
        var text = k.text(value[k.name]);
        input.value = value[k.name]; out.textContent = text; input.setAttribute('aria-valuetext', text);
        dial.style.setProperty('--turn', value[k.name] / k.max * 270 - 135 + 'deg');      /* from 7 o'clock to 5 o'clock */
      }
      function turn(v) { value[k.name] = Math.max(0, Math.min(k.max, k.step ? v : Math.round(v))); show(); send({ set: forEngine() }); if (k.name === 'volume') keepVolume(); }
      input.addEventListener('input', function () { turn(Number(input.value)); });
      dial.addEventListener('pointerdown', function (e) { e.preventDefault(); dial.setPointerCapture(e.pointerId); dragY = e.clientY; dragFrom = value[k.name]; });
      dial.addEventListener('pointermove', function (e) { if (dial.hasPointerCapture(e.pointerId)) turn(dragFrom + (dragY - e.clientY) * k.max / 150); });      /* 150 px for the whole travel */
      add(labels, name, out); add(head, dial, labels); add(box, head, input); parent.appendChild(box);
      controls[k.name] = { show: show };
    }
    function group(name, knobs, wide) {
      var box = el('div', wide ? 'group wide' : 'group'), list = el('div', 'knobs');
      box.setAttribute('role', 'group');
      add(box, el('h2', '', name), list); groupsBox.appendChild(box);
      knobs.forEach(function (k) { build(k, list); });
    }
    d.groups.forEach(function (g) { group(g.name, g.knobs, g.knobs.length > 4); });
    group('Output', [volumeKnob], false);
    for (var id in controls) controls[id].show();

    /* ---- Play, Stop and Reset ---- */
    play.addEventListener('click', function () {
      if (playing) { playing = false; send({ play: false }); play.textContent = 'Play'; redraw(); }
      else if (ready()) { playing = true; send({ play: true }); play.textContent = 'Stop'; problem.textContent = ''; redraw(); }
    });
    reset.addEventListener('click', function () {      /* the voice's knobs back at its start values; VOLUME stays */
      knobList.forEach(function (k) { value[k.name] = S[k.name]; controls[k.name].show(); });
      send({ set: forEngine() }); tell('Back at the start values.'); redraw();
    });

    /* ---- the page: the instrument, then the three texts ---- */
    var readout = el('p', 'readout'), marks = el('p', 'marks'), top = el('div', 'top'), pictures = el('div', second ? 'pictures' : 'pictures single'), device = el('div', 'device');
    add(readout, engineLine, document.createTextNode(' '), pageStatus, document.createTextNode(' '), problem);
    add(marks, el('span', 'beta', 'BETA'), el('span', 'version', 'Draft ' + d.draft));
    add(top, el('h1', '', d.name), marks);
    add(pictures, picturebox(scope, 'The wave'));
    if (second) add(pictures, picturebox(second, picture.hint, secondWords));
    add(device, add(el('div', 'row'), play, reset), pictures, readout, groupsBox, el('p', 'hint', 'The dial and the slider of a knob move the same value.'));
    add(instrument, add(el('p'), back), top, el('p', '', d.line), device);
    function text(title, nodes) { var s = el('section'); add(s, el('h2', '', title)); nodes.forEach(function (n) { s.appendChild(n); }); return s; }
    var controlsList = el('ul');
    [['Play / Stop', 'Play starts the voice, and Stop ends it. Reset puts every knob back at its start value. VOLUME stays.']].concat(d.about.controls, [['VOLUME', 'The level of this page. Your browser keeps it.']]).forEach(function (row) {
      var item = el('li'); add(item, el('strong', '', row[0]), document.createTextNode(' ' + row[1])); controlsList.appendChild(item);
    });
    add(page, instrument, text('How the Sound Is Made', d.about.made.map(function (p) { return el('p', '', p); })), text('The Controls', [controlsList]), text('On the FM-1', [el('p', '', d.about.fm1)]));
    document.title = d.name + ' - Voice Lab';

    return {
      node: page,
      start: function () { fit(); redraw(); },      /* once the page is in the document, where the canvases have a size */
      destroy: function () {      /* the sound stops, the audio thread's node ends */
        destroyed = true; clearTimeout(slowTimer); window.removeEventListener('resize', fit);
        if (post) post({ play: false });
        pending = [];
        if (node) { try { node.disconnect(); } catch (e) { /* already apart */ } }
        if (audio) audio.close().catch(function (error) { console.warn('Voice Lab: the audio did not close.', error && error.name); });
      }
    };
  }

  /* ---- the router: #<key> is a voice, anything else the front ---- */
  function show(page) {
    app.textContent = '';
    shownPage = page;
    app.appendChild(page.node);
    if (page.start) page.start();
    window.scrollTo(0, 0);
  }
  function route() {
    var key = location.hash.slice(1), known;
    if (shownPage) { shownPage.destroy(); shownPage = null; app.textContent = ''; }      /* the sound stops at once, also while the next voice's files come */
    known = voices.some(function (v) { return v.key === key; });
    if (!known) { show(front()); return; }
    load(key, function (ok) {
      if (location.hash.slice(1) !== key) return;      /* the person went elsewhere while the files came */
      show(ok ? voicePage(described[key]) : failure());
    });
  }
  function lab(list) {
    voices = list; app = document.getElementById('lab');
    if (typeof craftLib !== 'function' || typeof makeCraftEngine !== 'function') {
      console.error('Voice Lab: kit/lib.js did not give craftLib and makeCraftEngine.');
      app.appendChild(failure().node); return;
    }
    window.addEventListener('hashchange', route);
    route();
  }

  return { voice: voice, lab: lab };
}());
