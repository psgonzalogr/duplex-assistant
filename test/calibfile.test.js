'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { toFile, fromFile, modelOf } = require('../src/main/calibfile.js');

const PROF = {
  calibrated: true, invert: true, invertFix: false, rotate: false, feed: 'bottom', faceUp: true,
  outputFace: 'up-out', stackReversed: true, capacity: 100, secPerSheet: 8.4,
  riskAccepted: false, paper: 'letter', color: 'auto', cups: { BRSlowDrying: 'ON' },
};

test('modelOf saca el modelo de nombres de Windows y de colas CUPS', () => {
  assert.strictEqual(modelOf('Brother DCP-T710W Printer'), 'DCP-T710W');
  assert.strictEqual(modelOf('Brother_DCP-T710W_Brother'), 'DCP-T710W');
  assert.strictEqual(modelOf('Brother_DCP_T710W'), 'DCP-T710W');
  assert.strictEqual(modelOf('EPSON L3250 Series'), 'L-3250');
  assert.strictEqual(modelOf('Impresora'), null);
});

test('el archivo guarda solo la calibración, sin opciones del driver ni preferencias', () => {
  const f = toFile(PROF, { printer: 'Brother DCP-T710W Printer', platform: 'win32', appVersion: '1.10.0', now: new Date('2026-12-05T12:00:00Z') });
  assert.strictEqual(f.format, 'duplex-assistant-calibracion');
  assert.strictEqual(f.system, 'win32');
  assert.strictEqual(f.printer.model, 'DCP-T710W');
  assert.ok(!('cups' in f.profile));
  assert.ok(!('paper' in f.profile));
  assert.ok(!('riskAccepted' in f.profile));
  assert.strictEqual(f.profile.stackReversed, true);
});

test('en el mismo sistema se carga todo', () => {
  const f = toFile(PROF, { printer: 'Brother DCP-T710W Printer', platform: 'win32', appVersion: '1.10.0' });
  const { patch, summary } = fromFile(JSON.stringify(f), { platform: 'win32', printer: 'Brother DCP-T710W Printer' });
  assert.strictEqual(patch.stackReversed, true);
  assert.strictEqual(patch.outputFace, 'up-out');
  assert.strictEqual(patch.calibrated, true);
  assert.strictEqual(summary.sameSystem, true);
  assert.deepStrictEqual(summary.skipped, []);
  assert.strictEqual(summary.modelMismatch, false);
});

test('en otro sistema no se copia el orden del montón (depende del driver)', () => {
  const f = toFile(PROF, { printer: 'Brother DCP-T710W Printer', platform: 'win32', appVersion: '1.10.0' });
  const { patch, summary } = fromFile(JSON.stringify(f), { platform: 'linux', printer: 'Brother_DCP-T710W_Brother' });
  assert.strictEqual(patch.stackReversed, null);
  assert.deepStrictEqual(summary.skipped, ['stackReversed']);
  assert.strictEqual(patch.invert, true);
  assert.strictEqual(patch.feed, 'bottom');
  assert.strictEqual(summary.fromSystem, 'Windows');
  assert.strictEqual(summary.modelMismatch, false);
});

test('avisa si el modelo no coincide', () => {
  const f = toFile(PROF, { printer: 'Brother DCP-T710W Printer', platform: 'linux', appVersion: '1.10.0' });
  const { summary } = fromFile(f, { platform: 'linux', printer: 'EPSON L3250 Series' });
  assert.strictEqual(summary.modelMismatch, true);
});

test('rechaza archivos ajenos, sin calibrar o de una versión más nueva', () => {
  assert.throws(() => fromFile('{"hola":1}', { platform: 'linux', printer: 'x' }), /no es una calibración/);
  assert.throws(() => fromFile('no es json', { platform: 'linux', printer: 'x' }), /no es una calibración/);
  const f = toFile({ ...PROF, calibrated: false }, { printer: 'x', platform: 'linux', appVersion: '1' });
  assert.throws(() => fromFile(f, { platform: 'linux', printer: 'x' }), /no estaba calibrada/);
  const g = { ...toFile(PROF, { printer: 'x', platform: 'linux', appVersion: '1' }), version: 99 };
  assert.throws(() => fromFile(g, { platform: 'linux', printer: 'x' }), /más nueva/);
});

test('descarta valores inválidos en vez de cargarlos', () => {
  const f = toFile(PROF, { printer: 'x', platform: 'linux', appVersion: '1' });
  f.profile.outputFace = 'de lado';
  f.profile.capacity = 99999;
  f.profile.__proto__evil = true;
  const { patch } = fromFile(JSON.stringify(f), { platform: 'linux', printer: 'x' });
  assert.ok(!('outputFace' in patch));
  assert.ok(!('capacity' in patch));
  assert.ok(!('__proto__evil' in patch));
});

test('acepta archivos con BOM (guardados con el Bloc de notas)', () => {
  const f = toFile(PROF, { printer: 'x', platform: 'win32', appVersion: '1' });
  const { patch } = fromFile('﻿' + JSON.stringify(f), { platform: 'win32', printer: 'x' });
  assert.strictEqual(patch.calibrated, true);
});
