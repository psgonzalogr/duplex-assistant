'use strict';
// Cliente eSCL (AirScan / Mopria): escanea por red, sin drivers, en Windows y Linux.
// Protocolo: GET /eSCL/ScannerCapabilities y /ScannerStatus; POST /eSCL/ScanJobs (XML) → Location;
// GET <Location>/NextDocument hasta 404; DELETE <Location> para cancelar.

const NS_SCAN = 'http://schemas.hp.com/imaging/escl/2011/05/03';
const NS_PWG = 'http://www.pwg.org/schemas/2010/12/sm';

// Tamaños en 1/300 de pulgada (unidad de eSCL)
const PAPER = {
  letter: { w: 2550, h: 3300, label: 'Carta' },
  legal: { w: 2550, h: 4200, label: 'Oficio (Legal)' },
  oficio: { w: 2551, h: 3898, label: 'Oficio chileno (21,6 × 33 cm)' },
  a4: { w: 2480, h: 3508, label: 'A4' },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const http = require('http');

/** POST del trabajo de escaneo (http de Node: cabeceras y XML en un solo envío). */
function postXml(url, body) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(body, 'utf8');
    const req = http.request(url, { method: 'POST', headers: { 'Content-Type': 'text/xml', 'Content-Length': data.length, Connection: 'close' }, timeout: 15000 }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location || null }));
    });
    req.on('timeout', () => req.destroy(new Error('El escáner no respondió a tiempo.')));
    req.on('error', reject);
    req.end(data);
  });
}

function baseUrl(host) {
  if (/^https?:\/\//i.test(host)) return host.replace(/\/+$/, '');
  return `http://${host.includes(':') && !host.startsWith('[') && host.split(':').length > 2 ? `[${host}]` : host}`;
}

async function get(url, { timeout = 8000 } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try { return await fetch(url, { signal: ctl.signal }); } finally { clearTimeout(t); }
}

const tag = (xml, name) => {
  const m = new RegExp(`<(?:\\w+:)?${name}[^>]*>([^<]*)</(?:\\w+:)?${name}>`).exec(xml);
  return m ? m[1].trim() : null;
};
const tags = (xml, name) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}[^>]*>([^<]*)</(?:\\w+:)?${name}>`, 'g'))].map((m) => m[1].trim());
const block = (xml, name) => {
  const m = new RegExp(`<(?:\\w+:)?${name}[\\s>][\\s\\S]*?</(?:\\w+:)?${name}>`).exec(xml);
  return m ? m[0] : null;
};

/** Qué puede hacer el escáner: modelo, fuentes (vidrio/alimentador), resoluciones, colores, tamaño máximo. */
async function capabilities(host) {
  const r = await get(`${baseUrl(host)}/eSCL/ScannerCapabilities`);
  if (!r.ok) throw new Error(`El escáner respondió ${r.status}.`);
  const xml = await r.text();
  const source = (name) => {
    const b = block(xml, name);
    if (!b) return null;
    return {
      resolutions: [...new Set(tags(b, 'XResolution').map(Number))].sort((a, b2) => a - b2),
      colorModes: [...new Set(tags(b, 'ColorMode'))],
      formats: [...new Set(tags(b, 'DocumentFormat'))],
      maxWidth: Number(tag(b, 'MaxWidth')) || 2550,
      maxHeight: Number(tag(b, 'MaxHeight')) || 3508,
      duplex: /AdfDuplexInputCaps/.test(b),
    };
  };
  return {
    model: tag(xml, 'MakeAndModel') || 'Escáner',
    version: tag(xml, 'Version') || '2.0',
    platen: source('Platen'),
    adf: source('Adf'),
  };
}

/** Estado: 'Idle' | 'Processing' | … y si hay papel en el alimentador. */
async function status(host) {
  const r = await get(`${baseUrl(host)}/eSCL/ScannerStatus`, { timeout: 5000 });
  if (!r.ok) throw new Error(`El escáner respondió ${r.status}.`);
  const xml = await r.text();
  const adf = tag(xml, 'AdfState');
  return { state: tag(xml, 'State') || 'Unknown', adf, paperLoaded: adf ? /Loaded/i.test(adf) : null };
}

function settingsXml({ source = 'Feeder', color = 'RGB24', dpi = 300, paper = 'letter', version = '2.63', maxWidth, maxHeight }) {
  const p = PAPER[paper] || PAPER.letter;
  const w = Math.min(p.w, maxWidth || p.w);
  const h = Math.min(p.h, maxHeight || p.h);
  return `<?xml version="1.0" encoding="UTF-8"?>
<scan:ScanSettings xmlns:scan="${NS_SCAN}" xmlns:pwg="${NS_PWG}">
  <pwg:Version>${version}</pwg:Version>
  <scan:Intent>Document</scan:Intent>
  <pwg:ScanRegions>
    <pwg:ScanRegion>
      <pwg:Height>${h}</pwg:Height>
      <pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits>
      <pwg:Width>${w}</pwg:Width>
      <pwg:XOffset>0</pwg:XOffset>
      <pwg:YOffset>0</pwg:YOffset>
    </pwg:ScanRegion>
  </pwg:ScanRegions>
  <pwg:InputSource>${source}</pwg:InputSource>
  <scan:ColorMode>${color}</scan:ColorMode>
  <scan:XResolution>${dpi}</scan:XResolution>
  <scan:YResolution>${dpi}</scan:YResolution>
  <pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat>
</scan:ScanSettings>`.replace(/>\s+</g, '><'); // la Brother DCP-T710W ignora el XML si hay espacios entre etiquetas
}

/**
 * Escanea todas las hojas de una pasada. onPage(buffer, n) se llama con cada JPEG apenas llega.
 * signal: { cancelled } para detener. Devuelve la cantidad de páginas.
 */
async function scanPass(host, opts, onPage, signal = {}) {
  const base = baseUrl(host);
  let r;
  for (let attempt = 0; ; attempt++) {
    r = await postXml(`${base}/eSCL/ScanJobs`, settingsXml(opts));
    if (r.status !== 503 || attempt >= 40) break; // ocupado (la Brother tarda ~25 s en liberarse tras un trabajo)
    await sleep(1500);
  }
  if (r.status === 409) throw Object.assign(new Error('El alimentador no tiene papel, o el escáner está ocupado.'), { code: 'NO_PAPER' });
  if (r.status !== 201) {
    // La Brother responde 500 (no 409) si se pide el alimentador vacío
    if (opts.source === 'Feeder' && (await status(host).catch(() => null))?.paperLoaded === false) {
      throw Object.assign(new Error('El alimentador no tiene papel.'), { code: 'NO_PAPER' });
    }
    throw new Error(`El escáner no aceptó el trabajo (código ${r.status}).`);
  }
  let loc = r.location;
  if (!loc) throw new Error('El escáner no indicó dónde recoger las páginas.');
  if (!/^https?:/i.test(loc)) loc = `${base}${loc.startsWith('/') ? '' : '/'}${loc}`;
  loc = loc.replace(/\/+$/, '');

  let n = 0;
  let busy = 0;
  try {
    for (;;) {
      if (signal.cancelled) break;
      const d = await get(`${loc}/NextDocument`, { timeout: 120000 });
      if (d.status === 200) {
        const buf = Buffer.from(await d.arrayBuffer());
        n++;
        busy = 0;
        await onPage(buf, n);
        continue;
      }
      if (d.status === 404) break; // no quedan hojas
      if (d.status === 503 && busy++ < 60) { await sleep(1000); continue; } // aún digitalizando
      if (d.status === 409 && n === 0) throw Object.assign(new Error('El alimentador no tiene papel.'), { code: 'NO_PAPER' });
      const st = await status(host).catch(() => null);
      if (st && /Jam/i.test(st.adf || '')) {
        throw Object.assign(new Error(`Se atascó una hoja en el alimentador después de ${n} ${n === 1 ? 'página' : 'páginas'}.`), { code: 'JAM', pages: n });
      }
      if (d.status === 409) break; // fin anticipado
      throw new Error(`El escáner respondió ${d.status} al entregar la página ${n + 1}.`);
    }
  } finally {
    if (signal.cancelled) await fetch(loc, { method: 'DELETE' }).catch(() => {});
  }
  return n;
}

/** ¿Hay un escáner eSCL en este host? Devuelve { host, model } o null. */
async function probe(host) {
  try {
    const caps = await capabilities(host);
    return { host, model: caps.model, adf: !!caps.adf };
  } catch {
    return null;
  }
}

module.exports = { capabilities, status, scanPass, probe, settingsXml, PAPER };
