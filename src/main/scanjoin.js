'use strict';
// Escaneo dúplex manual: intercala las caras de adelante y las de atrás (escaneadas en dos pasadas)
// y arma el PDF final.
const fs = require('node:fs/promises');
const { PDFDocument, degrees } = require('pdf-lib');

/**
 * Empareja frentes y reversos en hojas.
 * Al dar vuelta el mazo, el alimentador toma primero la última hoja: los reversos llegan al revés
 * (reverseBacks). Si se dio vuelta por el borde corto, llegan de cabeza (rotateBacks).
 * Devuelve { sheets: [{ front, back }], mismatch } con back = null si faltan reversos.
 */
function pairSheets(fronts, backs, { reverseBacks = true } = {}) {
  const b = reverseBacks ? backs.slice().reverse() : backs.slice();
  const n = Math.max(fronts.length, b.length);
  const sheets = [];
  for (let i = 0; i < n; i++) sheets.push({ front: fronts[i] ?? null, back: b[i] ?? null });
  return { sheets, mismatch: fronts.length !== backs.length ? { fronts: fronts.length, backs: backs.length } : null };
}

/**
 * Orden final de las planas. blank: Set de reversos en blanco que se quitan.
 * Cada plana: { item, rotate180 }.
 */
function pageOrder(fronts, backs, { reverseBacks = true, rotateBacks = false, removeBlank = true, blank = new Set() } = {}) {
  const { sheets } = pairSheets(fronts, backs, { reverseBacks });
  const out = [];
  for (const s of sheets) {
    if (s.front != null) out.push({ item: s.front, rotate180: false });
    if (s.back != null && !(removeBlank && blank.has(s.back))) out.push({ item: s.back, rotate180: rotateBacks });
  }
  return out;
}

/** PDF con imágenes JPEG del escáner. pages: [{ file, rotate180 }], dpi: resolución del escaneo. */
async function buildFromImages(pages, outPath, dpi = 300) {
  const doc = await PDFDocument.create();
  doc.setProducer('Duplex Assistant · SafeTech');
  doc.setCreator('Duplex Assistant (escaneo a doble cara)');
  const k = 72 / (dpi || 300);
  for (const p of pages) {
    const img = await doc.embedJpg(await fs.readFile(p.file));
    const w = img.width * k, h = img.height * k;
    const page = doc.addPage([w, h]);
    page.drawImage(img, { x: 0, y: 0, width: w, height: h });
    if (p.rotate180) page.setRotation(degrees(180));
  }
  await fs.writeFile(outPath, await doc.save());
  return outPath;
}

/** Une dos PDF (frentes y reversos escaneados con otro programa) intercalando sus páginas. */
async function mergePdfs(frontsPdf, backsPdf, outPath, { reverseBacks = true, rotateBacks = false } = {}) {
  const F = await PDFDocument.load(await fs.readFile(frontsPdf), { ignoreEncryption: true });
  const B = await PDFDocument.load(await fs.readFile(backsPdf), { ignoreEncryption: true });
  const fi = F.getPageIndices().map((i) => ({ src: 'F', i }));
  const bi = B.getPageIndices().map((i) => ({ src: 'B', i }));
  const order = pageOrder(fi, bi, { reverseBacks, rotateBacks, removeBlank: false });
  const doc = await PDFDocument.create();
  doc.setProducer('Duplex Assistant · SafeTech');
  for (const o of order) {
    const from = o.item.src === 'F' ? F : B;
    const [pg] = await doc.copyPages(from, [o.item.i]);
    if (o.rotate180) pg.setRotation(degrees((pg.getRotation().angle + 180) % 360));
    doc.addPage(pg);
  }
  await fs.writeFile(outPath, await doc.save());
  return { outPath, pages: order.length, mismatch: fi.length !== bi.length ? { fronts: fi.length, backs: bi.length } : null };
}

module.exports = { pairSheets, pageOrder, buildFromImages, mergePdfs };
