'use strict';
// ¿La impresora es de tinta? Se deduce del nombre del modelo. Importa porque al volver a pasar hojas
// recién impresas, la tinta húmeda y el papel curvado hacen que la impresora tome 2 juntas o se atasque:
// conviene secar, airear y pasar pocas hojas por vez.

const INKJET = [
  /\b(DCP|MFC)[-_ ]?[JT]\d/i, // Brother de tinta (DCP-T710W, MFC-J4335DW…)
  /\b(Eco|Ink|Smart)[ _-]?Tank\b/i,
  /\bEPSON\b.*\b(L|ET|XP|WF|M)[-_ ]?\d{3,5}/i,
  /\b(Stylus|WorkForce|Expression)\b/i,
  /\b(PIXMA|MAXIFY|MegaTank)\b/i,
  /\bCanon\b.*\bG\d{3,4}\b/i,
  /\b(DeskJet|OfficeJet|ENVY|Ink ?Advantage|InkJet)\b/i,
];

function isInkjet(name) {
  const n = String(name || '').replace(/_/g, ' ');
  return INKJET.some((re) => re.test(n));
}

/** Hojas por lote que se proponen si la persona no eligió otra cantidad. */
const INKJET_BATCH = 15;

module.exports = { isInkjet, INKJET_BATCH };
