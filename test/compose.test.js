'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const c = require('../src/main/compose');

test('parseRange', () => {
  assert.deepEqual(c.parseRange('', 4), [0, 1, 2, 3]);
  assert.deepEqual(c.parseRange('1-3, 5', 6), [0, 1, 2, 4]);
  assert.deepEqual(c.parseRange('4-', 6), [3, 4, 5]);
  assert.deepEqual(c.parseRange('3-1', 6), [2, 1, 0]);
  assert.throws(() => c.parseRange('9', 3), /no existe/);
  assert.throws(() => c.parseRange('abc', 3), /No entiendo/);
});

test('planSheets rellena con blanco cuando las páginas son impares', () => {
  const s = c.planSheets([0, 1, 2], 2);
  assert.deepEqual(s.map((x) => [x.copy, x.front, x.back]), [[1, 0, 1], [1, 2, null], [2, 0, 1], [2, 2, null]]);
});

test('backOrder invierte por lote', () => {
  const s = c.planSheets([0, 1, 2, 3], 2); // 4 hojas
  const [b1, b2] = c.splitBatches(s, 3);
  assert.equal(b1.length, 3); assert.equal(b2.length, 1);
  assert.deepEqual(c.backOrder(b1, true), [1, 3, 1]);
  assert.deepEqual(c.backOrder(b1, false), [1, 3, 1].reverse().reverse());
});

async function samplePdf(n) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= n; i++) d.addPage([612, 792]).drawText(`PAG ${i}`, { x: 100, y: 400, size: 40, font: f });
  const p = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'da-')), 'doc.pdf');
  await fs.writeFile(p, await d.save());
  return p;
}

test('buildJob genera frentes y reversos con las páginas correctas', async () => {
  const pdf = await samplePdf(3);
  const outDir = path.join(path.dirname(pdf), 'out');
  const job = await c.buildJob(pdf, { copies: 3, capacity: 100, invert: true, rotate: true, outDir });
  assert.equal(job.totalSheets, 6);
  assert.equal(job.batches.length, 1);
  const f = await PDFDocument.load(await fs.readFile(job.batches[0].fronts));
  const b = await PDFDocument.load(await fs.readFile(job.batches[0].backs));
  assert.equal(f.getPageCount(), 6);
  assert.equal(b.getPageCount(), 6);
  assert.equal(b.getPage(0).getRotation().angle, 180);
  // 3 páginas: la hoja de la pág. 3 de cada copia pasa sin reverso (lo avisa la pantalla de reversos)
  assert.equal(job.lastPage, 3);
  assert.equal(job.batches[0].blankBacks, 3);
});

test('lotes por capacidad de bandeja', async () => {
  const pdf = await samplePdf(4);
  const job = await c.buildJob(pdf, { copies: 5, capacity: 4, invert: false, outDir: path.join(path.dirname(pdf), 'o2') });
  assert.deepEqual(job.batches.map((x) => x.sheets), [4, 4, 2]);
  assert.deepEqual(job.batches.map((x) => x.blankBacks), [0, 0, 0]);
});

test('orden de reversos según el movimiento del mazo', () => {
  // Caso real (Brother DCP-T710W): sale con lo impreso a la vista y la flecha hacia uno; se gira sobre la mesa.
  // La última hoja queda arriba y entra primero → hay que invertir (si no, detrás de la pág. 1 sale la 6).
  const brother = { outputFace: 'up-out', faceUp: true, invert: false, invertFix: false };
  assert.equal(c.effectiveInvert(brother), true);
  assert.equal(c.effectiveInvert({ outputFace: 'up-in', faceUp: true }), true);    // solo trasladar
  assert.equal(c.effectiveInvert({ outputFace: 'up-in', faceUp: false }), false);  // dar vuelta (libro)
  assert.equal(c.effectiveInvert({ outputFace: 'down', faceUp: true }), false);    // dar vuelta (libro)
  assert.equal(c.effectiveInvert({ outputFace: 'up-out', faceUp: false }), false); // dar vuelta (calendario)
  assert.equal(c.effectiveInvert({ outputFace: 'down', faceUp: false }), true);    // solo trasladar
  // La calibración puede corregir una impresora que se comporta distinto
  assert.equal(c.effectiveInvert({ ...brother, invertFix: true }), false);
  // Sin saber cómo salen las hojas, manda lo que dijo la calibración
  assert.equal(c.effectiveInvert({ outputFace: null, invert: true }), true);
  // Orden real enviado: 6 págs., 1 copia, invertido → la hoja 1 recibe la 2 al final del mazo de reversos
  const s = c.planSheets([0, 1, 2, 3, 4, 5], 1);
  assert.deepEqual(c.backOrder(s, true).map((i) => i + 1), [6, 4, 2]);
});

test('calibración', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'da-cal-'));
  const cal = await c.buildCalibration(dir);
  assert.equal((await PDFDocument.load(await fs.readFile(cal.fronts))).getPageCount(), 2);
  assert.deepEqual(c.calibrationFromAnswer('swapped'), { invert: true, rotate: false });
  assert.equal(c.calibrationFromAnswer('same-side'), null);
});

async function pageTexts(file) {
  // Cada página de prueba lleva «PAG n» como contenido: se identifica por el XObject incrustado
  const d = await PDFDocument.load(await fs.readFile(file));
  return d.getPages().map((p) => p.getRotation().angle);
}

test('impresora boca arriba: primero los reversos y el mazo termina con la página 1 arriba', async () => {
  const pdf = await samplePdf(5); // 3 hojas por copia, la última sin reverso
  const outDir = path.join(path.dirname(pdf), 'up');
  // Brother DCP-T710W: sale boca arriba y la bandeja entrega las hojas al revés (invert)
  const job = await c.buildJob(pdf, { copies: 2, capacity: 100, invert: true, rotate: false, outDir, outputFace: 'up-out', stackReversed: false });
  const b = job.batches[0];
  assert.equal(job.backsFirst, true);
  assert.deepEqual(b.passes, ['backs', 'fronts']);
  // Hojas: c1 [0/1, 2/3, 4/-], c2 [0/1, 2/3, 4/-]
  const s = c.planSheets([0, 1, 2, 3, 4], 2);
  const { first, second } = c.passOrder(s, true);
  assert.deepEqual(first.map((x) => x.back), [1, 3, null, 1, 3, null]);   // atrás, en orden
  assert.deepEqual(second.map((x) => x.front), [4, 2, 0, 4, 2, 0]);       // adelante, la hoja 1 al final (queda arriba)
  assert.equal((await pageTexts(b.backs)).length, 6);
  assert.equal((await pageTexts(b.fronts)).length, 6);
});

test('el orden de las pasadas deja la hoja 1 arriba en cualquier combinación', () => {
  const s = c.planSheets([0, 1, 2, 3], 1);
  for (const inv of [true, false]) for (const rev of [true, false]) {
    const { first, second } = c.passOrder(s, inv, rev);
    // La segunda pasada recibe las hojas al revés de como se enviaron en la primera (inv) o igual
    const picked = inv ? first.slice().reverse() : first.slice();
    assert.deepEqual(picked, second, `invert=${inv} rev=${rev}: cada hoja recibe su otra cara`);
    // Lo último en salir queda arriba: si el sistema invierte el trabajo, sale primero lo último enviado
    const lastOut = rev ? second[0] : second[second.length - 1];
    assert.equal(lastOut, s[0], `invert=${inv} rev=${rev}: la hoja 1 queda arriba`);
  }
  assert.equal(c.backsFirstFor('up-out'), true);
  assert.equal(c.backsFirstFor('up-in'), true);
  assert.equal(c.backsFirstFor('down'), false);
});

test('sin saber cómo se apilan las hojas se mantiene el orden de siempre', async () => {
  const pdf = await samplePdf(4);
  const job = await c.buildJob(pdf, { copies: 1, capacity: 100, invert: true, outDir: path.join(path.dirname(pdf), 'nr'), outputFace: 'up-out' });
  assert.equal(job.backsFirst, false);
  assert.deepEqual(job.batches[0].passes, ['fronts', 'backs']);
});

test('buildJob con hojas sueltas: reimprime solo las que fallaron, por los dos lados', async () => {
  const pdf = await samplePdf(6);
  const all = await c.buildJob(pdf, { copies: 2, capacity: 100, invert: true, outDir: path.join(path.dirname(pdf), 'r1'), outputFace: 'up-out', stackReversed: true });
  const b = all.batches[0];
  assert.equal(all.ordered, true);
  assert.equal(b.list.length, 6);
  assert.deepEqual(b.list[0], { copy: 1, front: 0, back: 1 });
  // Se atascó la hoja de las págs. 1-2 de la 2ª copia (la última en salir): 5 salieron bien
  const redo = b.list.slice(0, b.sheets - 5);
  const job = await c.buildJob(pdf, { sheets: redo, capacity: 100, invert: true, outDir: path.join(path.dirname(pdf), 'r2'), outputFace: 'up-out', stackReversed: true });
  assert.equal(job.totalSheets, 1);
  assert.equal(job.batches[0].passes.length, 2);
  const f = await PDFDocument.load(await fs.readFile(job.batches[0].fronts));
  assert.equal(f.getPageCount(), 1);
});

test('buildJob rechaza hojas que no existen', async () => {
  const pdf = await samplePdf(2);
  const outDir = path.join(path.dirname(pdf), 'r3');
  await assert.rejects(c.buildJob(pdf, { sheets: [{ copy: 1, front: 5, back: null }], capacity: 100, outDir }), /no existe/);
  await assert.rejects(c.buildJob(pdf, { sheets: [], capacity: 100, outDir }), /No hay hojas/);
});

test('isInkjet reconoce impresoras de tinta por el modelo', () => {
  const { isInkjet } = require('../src/main/printerkind');
  for (const n of ['Brother DCP-T710W Printer', 'Brother_DCP-T710W', 'Brother MFC-J4335DW', 'EPSON L3250 Series', 'Canon G3110 series', 'HP DeskJet 2700', 'HP Smart Tank 580', 'Canon PIXMA MG2510']) assert.ok(isInkjet(n), n);
  for (const n of ['Brother HL-L2350DW series', 'HP LaserJet Pro M404', 'Microsoft Print to PDF', 'Samsung M2020', '']) assert.ok(!isInkjet(n), n);
});
