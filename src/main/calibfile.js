'use strict';
// Archivo de calibración: se guarda en un computador y se carga en otro (o en otro sistema),
// para no gastar hojas calibrando la misma impresora en cada equipo.

const FORMAT = 'duplex-assistant-calibracion';
const VERSION = 1;

// Lo que depende de la impresora (cómo toma y entrega el papel): sirve en cualquier computador.
const PHYSICAL = ['calibrated', 'invert', 'invertFix', 'rotate', 'feed', 'faceUp', 'outputFace', 'capacity', 'secPerSheet'];
// Lo que depende del sistema o del driver: solo se carga si el archivo viene del mismo sistema.
// stackReversed = el driver imprime de la última página a la primera (pasa con algunos drivers de Windows).
// No afecta que cada reverso calce con su frente; solo el orden final del montón.
const SYSTEM = ['stackReversed'];

const OS_NAME = { win32: 'Windows', linux: 'Linux', darwin: 'macOS' };

/** Modelo de la impresora dentro del nombre de la cola, p. ej. «DCP-T710W» en «Brother_DCP-T710W_Brother». */
function modelOf(name) {
  const m = /\b([A-Z]{1,4})[-_ ]?([A-Z]?\d{2,5}[A-Z]{0,3})\b/i.exec(String(name || '').replace(/_/g, ' '));
  return m ? `${m[1]}-${m[2]}`.toUpperCase() : null;
}

function toFile(profile, { printer, displayName, platform, appVersion, now = new Date() }) {
  const out = {};
  for (const k of [...PHYSICAL, ...SYSTEM]) if (profile[k] !== undefined) out[k] = profile[k];
  return {
    format: FORMAT,
    version: VERSION,
    app: appVersion,
    exportedAt: now.toISOString(),
    system: platform,
    printer: { name: printer, displayName: displayName || printer, model: modelOf(displayName || printer) || modelOf(printer) },
    profile: out,
  };
}

const bool = (v) => typeof v === 'boolean';
const CHECK = {
  calibrated: bool,
  invert: bool,
  invertFix: bool,
  rotate: bool,
  faceUp: bool,
  stackReversed: (v) => v === null || bool(v),
  feed: (v) => v === null || v === 'bottom' || v === 'top',
  outputFace: (v) => v === null || v === 'up-in' || v === 'up-out' || v === 'down',
  capacity: (v) => Number.isInteger(v) && v >= 5 && v <= 500,
  secPerSheet: (v) => typeof v === 'number' && v > 0 && v < 120,
};

/**
 * Lee un archivo de calibración y devuelve lo que se aplicaría a `printer` en este sistema.
 * { patch, summary: { fromSystem, sameSystem, exportedAt, fromPrinter, model, targetModel, modelMismatch, skipped[] } }
 */
function fromFile(json, { platform, printer, displayName }) {
  let data = json;
  if (typeof json === 'string' || Buffer.isBuffer(json)) {
    try { data = JSON.parse(String(json).replace(/^﻿/, '')); } catch { throw new Error('El archivo no es una calibración de Duplex Assistant.'); }
  }
  if (!data || data.format !== FORMAT || typeof data.profile !== 'object' || !data.profile) {
    throw new Error('El archivo no es una calibración de Duplex Assistant.');
  }
  if (Number(data.version) > VERSION) throw new Error('Esta calibración se guardó con una versión más nueva de Duplex Assistant. Actualiza la app y vuelve a intentarlo.');
  if (data.profile.calibrated !== true) throw new Error('Ese archivo es de una impresora que no estaba calibrada.');

  const sameSystem = data.system === platform;
  const patch = {};
  const skipped = [];
  for (const k of PHYSICAL) {
    if (k in data.profile && CHECK[k](data.profile[k])) patch[k] = data.profile[k];
  }
  for (const k of SYSTEM) {
    if (!(k in data.profile)) continue;
    if (sameSystem && CHECK[k](data.profile[k])) patch[k] = data.profile[k];
    else if (!sameSystem && bool(data.profile[k])) { patch[k] = null; skipped.push(k); }
  }
  patch.calibrated = true;
  patch.riskAccepted = false;
  patch.importedFrom = { system: data.system || null, at: data.exportedAt || null, printer: data.printer?.displayName || data.printer?.name || null };

  const model = data.printer?.model || modelOf(data.printer?.displayName) || modelOf(data.printer?.name);
  const targetModel = modelOf(displayName) || modelOf(printer);
  return {
    patch,
    summary: {
      fromSystem: OS_NAME[data.system] || data.system || 'otro sistema',
      sameSystem,
      exportedAt: data.exportedAt || null,
      fromPrinter: data.printer?.displayName || data.printer?.name || 'impresora sin nombre',
      model,
      targetModel,
      modelMismatch: !!(model && targetModel && model !== targetModel),
      skipped,
    },
  };
}

module.exports = { toFile, fromFile, modelOf, FORMAT, VERSION, PHYSICAL, SYSTEM };
