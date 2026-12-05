'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const j = require('../src/main/scanjoin');
const escl = require('../src/main/escl');

test('pageOrder intercala frentes con los reversos al revés (mazo dado vuelta)', () => {
  // 3 hojas: frentes F1 F2 F3; al dar vuelta el mazo el alimentador entrega R3 R2 R1
  const order = j.pageOrder(['F1', 'F2', 'F3'], ['R3', 'R2', 'R1']).map((p) => p.item);
  assert.deepEqual(order, ['F1', 'R1', 'F2', 'R2', 'F3', 'R3']);
});

test('pageOrder sin invertir, con giro y quitando reversos en blanco', () => {
  const order = j.pageOrder(['F1', 'F2'], ['R1', 'R2'], { reverseBacks: false, rotateBacks: true, blank: new Set(['R2']) });
  assert.deepEqual(order.map((p) => [p.item, p.rotate180]), [['F1', false], ['R1', true], ['F2', false]]);
});

test('pairSheets avisa cuando no calza la cantidad (hoja doble)', () => {
  const r = j.pairSheets(['F1', 'F2', 'F3'], ['R3', 'R1']);
  assert.deepEqual(r.mismatch, { fronts: 3, backs: 2 });
  assert.equal(r.sheets.length, 3);
});

test('mergePdfs une dos PDF escaneados con otro programa', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'da-sj-'));
  const mk = async (name, labels) => {
    const d = await PDFDocument.create();
    const f = await d.embedFont(StandardFonts.Helvetica);
    for (const l of labels) d.addPage([612, 792]).drawText(l, { x: 50, y: 700, size: 30, font: f });
    const p = path.join(dir, name);
    await fs.writeFile(p, await d.save());
    return p;
  };
  const F = await mk('frentes.pdf', ['F1', 'F2']);
  const B = await mk('reversos.pdf', ['R2', 'R1']);
  const out = path.join(dir, 'unido.pdf');
  const r = await j.mergePdfs(F, B, out, { rotateBacks: true });
  assert.equal(r.pages, 4);
  const doc = await PDFDocument.load(await fs.readFile(out));
  assert.equal(doc.getPage(1).getRotation().angle, 180);
  assert.equal(doc.getPage(0).getRotation().angle, 0);
});

test('settingsXml pide el alimentador en JPEG y respeta el tamaño máximo', () => {
  const x = escl.settingsXml({ source: 'Feeder', color: 'Grayscale8', dpi: 200, paper: 'legal', maxHeight: 4000 });
  assert.match(x, /<pwg:InputSource>Feeder<\/pwg:InputSource>/);
  assert.match(x, /<pwg:Height>4000<\/pwg:Height>/);
  assert.match(x, /<scan:XResolution>200<\/scan:XResolution>/);
  assert.match(x, /image\/jpeg/);
});
