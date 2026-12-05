import test from 'node:test';
import assert from 'node:assert';
import { inkRatio, isBlankGray } from '../src/renderer/blank.mjs';

const W = 400, H = 520;
const page = (paper = 254) => new Uint8Array(W * H).fill(paper);
const rect = (g, x0, y0, x1, y1, v) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) g[y * W + x] = v; };

test('una página vacía, con motas de polvo, está en blanco', () => {
  const g = page();
  for (const [x, y] of [[50, 60], [300, 400], [120, 333]]) g[y * W + x] = 30;
  assert.ok(isBlankGray(g, W, H));
});

test('una tabla de líneas finas y grises NO está en blanco (error de v1.9.0)', () => {
  const g = page();
  // líneas de 1 punto, gris medio (como quedan al achicar un escaneo a 400 px)
  for (let y = 40; y < 500; y += 14) rect(g, 30, y, 370, y + 1, 175);
  for (const x of [30, 90, 250, 370]) rect(g, x, 40, x + 1, 500, 175);
  assert.ok(!isBlankGray(g, W, H), `tinta ${inkRatio(g, W, H)}`);
});

test('una nota corta a mano NO está en blanco', () => {
  const g = page();
  rect(g, 200, 300, 215, 306, 90); // ~90 puntos de lápiz
  assert.ok(!isBlankGray(g, W, H), `tinta ${inkRatio(g, W, H)}`);
});

test('lo que se transparenta del otro lado (gris muy claro) se considera en blanco', () => {
  const g = page();
  for (let y = 40; y < 500; y += 14) rect(g, 30, y, 370, y + 3, 228);
  assert.ok(isBlankGray(g, W, H));
});

test('papel amarillento u oscuro: se compara con el color del papel, no con el blanco', () => {
  const g = page(205);
  assert.ok(isBlankGray(g, W, H));
  for (let y = 40; y < 500; y += 14) rect(g, 30, y, 370, y + 1, 140);
  assert.ok(!isBlankGray(g, W, H));
});

test('la sombra del borde de la tapa (fuera del margen) no cuenta', () => {
  const g = page();
  rect(g, 0, 0, 20, H, 60); // borde izquierdo oscuro, dentro del 6 % que se ignora
  assert.ok(isBlankGray(g, W, H));
});
