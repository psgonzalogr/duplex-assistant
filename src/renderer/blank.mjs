// ¿Una cara escaneada está en blanco? Función pura (gris 0–255) para poder probarla fuera del navegador.
//
// No sirve contar solo los puntos muy oscuros de una miniatura: al achicar la página, las líneas finas de una
// tabla o la letra a lápiz quedan gris claro y la página parecía vacía (v1.9.0 quitaba reversos con contenido).
// Aquí se mide el color del papel (percentil 90) y se cuenta lo que sea claramente más oscuro que él.
// Medido con escaneos reales de la Brother DCP-T710W a 400 px de ancho: reversos con tabla 0,09–0,16;
// vidrio vacío con polvo 0,00001. El umbral (0,0002 ≈ 35 puntos) deja pasar notas cortas a mano.

export const BLANK_WIDTH = 400;
export const INK_MARGIN = 45; // cuánto más oscuro que el papel tiene que ser un punto para contar como tinta
export const BLANK_MAX_INK = 0.0002;

/** Fracción de la página (sin los bordes) que tiene tinta. gray: Uint8Array/Array de w*h valores. */
export function inkRatio(gray, w, h) {
  const mx = Math.round(w * 0.06), my = Math.round(h * 0.04);
  const hist = new Uint32Array(256);
  let total = 0;
  for (let y = my; y < h - my; y++) {
    for (let x = mx; x < w - mx; x++) { hist[gray[y * w + x]]++; total++; }
  }
  if (!total) return 0;
  // Color del papel: el valor bajo el cual queda el 90 % de los puntos
  let acc = 0, paper = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * 0.9) { paper = v; break; } }
  const limit = paper - INK_MARGIN;
  let ink = 0;
  for (let v = 0; v < limit && v < 256; v++) ink += hist[v];
  return ink / total;
}

export function isBlankGray(gray, w, h) {
  return inkRatio(gray, w, h) < BLANK_MAX_INK;
}

/** Pasa RGBA (ImageData.data) a gris. */
export function toGray(rgba) {
  const n = rgba.length / 4;
  const g = new Uint8Array(n);
  for (let i = 0; i < n; i++) g[i] = (0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]) | 0;
  return g;
}
