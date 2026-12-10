import { startTour } from './tour.js';
import { _confirmCalibration } from './calibshare.js';
// Autoprueba visual: recorre las pantallas con una impresora simulada y guarda capturas.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, timeout = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const v = fn();
    if (v) return v;
    await wait(100);
  }
  throw new Error('selftest: tiempo agotado');
}

function clickText(text) {
  const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(text) && !x.disabled);
  if (!b) throw new Error(`selftest: no hay botón «${text}»`);
  b.click();
}

export async function selftest(app, samplePath) {
  const T = window.daTest;
  const real = window.da;
  // Las capturas son públicas: se desenfocan los nombres de archivo de la lista.
  document.head.append(Object.assign(document.createElement('style'), {
    textContent: '.file-row .fname { filter: blur(5px); }',
  }));
  // Impresora simulada: nada llega al papel y la configuración real no cambia.
  let fakeProfile = null;
  app.api = {
    ...real,
    print: async () => { await wait(300); return { ref: 'test' }; },
    queue: async () => [{ name: '', printed: 0, total: 0, status: '' }],
    cancelJob: async () => true,
    learnSpeed: async () => null,
    printerProfile: async (n) => (fakeProfile ||= { ...(await real.printerProfile(n)), calibrated: true, secPerSheet: 9, faceUp: true, outputFace: 'up-out', feed: 'bottom', stackReversed: false }),
    updatePrinter: async (_n, patch) => (fakeProfile = { ...fakeProfile, ...patch }),
    settings: async () => fakeSettings,
    setSettings: async (p) => (fakeSettings = { ...fakeSettings, ...p }),
  };
  // Sin audio y con preferencias simuladas: la autoprueba no suena ni cambia la configuración real.
  window.__daMute = true;
  window.__daDrySecs = 2; // la espera de secado, corta en la autoprueba
  let fakeSettings = { voice: true, sounds: true, onboarded: true };
  app.S.settings = fakeSettings;
  app.applySettings();
  // Documentos de ejemplo: las capturas son públicas y no deben mostrar archivos reales del equipo.
  const name0 = samplePath.split(/[\\/]/).pop();
  const dir0 = samplePath.slice(0, -name0.length - 1);
  const H = 3600e3, D = 24 * H, now = Date.now();
  const FIX = [
    [name0, dir0, 'pdf', 0.4 * H],
    ['Contrato de arriendo.docx', 'Documentos/Casa', 'word', 2 * H],
    ['Presupuesto familiar 2026.xlsx', 'Documentos/Finanzas', 'excel', 5 * H],
    ['Reunión de apoderados.pptx', 'Escritorio/Colegio', 'powerpoint', 1.5 * D],
    ['Boleta de luz noviembre.pdf', 'Descargas', 'pdf', 2 * D],
    ['Foto credencial.jpg', 'Imágenes', 'image', 3 * D],
    ['Informe de práctica.docx', 'Documentos/Universidad', 'word', 9 * D],
    ['Lista de útiles escolares.pdf', 'Descargas', 'pdf', 12 * D],
    ['Recetas de la abuela.txt', 'Documentos', 'text', 20 * D],
    ['Horario de clases.xlsx', 'Escritorio/Colegio', 'excel', 34 * D],
    ['Manual de la impresora.pdf', 'Documentos/Manuales', 'pdf', 60 * D],
    ['Certificado de alumno regular.pdf', 'Descargas', 'pdf', 75 * D],
  ].map(([name, dir, kind, ago]) => ({ path: `${dir}/${name}`, name, dir, kind, size: 1, mtime: now - ago }));
  FIX[0].path = samplePath;
  app.rescan = async () => { app.S.files = FIX.slice(); app.S.scanning = false; app.current?.onFiles?.(); };

  app.S.printer ||= 'Impresora de prueba';
  app.S.printers = app.S.printers.length ? app.S.printers : [{ name: 'Impresora de prueba', displayName: 'Impresora de prueba' }];
  const sizes = [[1320, 840], [1040, 680]];

  for (const [w, hgt] of sizes) {
    const tag = `${w}`;
    await T.resize(w, hgt);
    fakeProfile = null;
    app.go('welcome');
    await wait(1200);
    await T.capture(`${tag}-00-bienvenida`);
    app.S.selected = null; app.S.prepared = null; app.S.copies = 10; app.S.range = ''; app.S.previewMode = 'pages';
    app.go('home');
    app.rescan();
    await wait(2500);
    await T.capture(`${tag}-01-inicio`);

    app.updater.show({ status: 'available', version: '1.2.0', notes: 'Actualizaciones automáticas desde GitHub.\nMejoras de diseño.' });
    await wait(500);
    await T.capture(`${tag}-12-actualizacion`);
    app.updater.show({ status: 'downloading', version: '1.2.0', percent: 46, transferred: 58e6, total: 125e6 });
    await wait(300);
    await T.capture(`${tag}-13-descargando`);
    app.updater.show({ status: 'ready', version: '1.2.0' });
    await wait(300);
    await T.capture(`${tag}-14-lista`);
    document.querySelector('.uc-close')?.click();
    await wait(300);
    await T.capture(`${tag}-15-boton-barra`);
    app.updater.show({ status: 'none' });

    // Reportar un problema o sugerencia
    clickText('Reportar un problema');
    await until(() => document.querySelector('dialog.feedback[open]'));
    await wait(500);
    await T.capture(`${tag}-25-reportar`);
    document.querySelector('dialog.feedback .fb-close').click();
    await wait(300);

    const name = samplePath.split(/[\\/]/).pop();
    app.current.select({ path: samplePath, name, dir: samplePath.slice(0, -name.length - 1), kind: 'pdf', size: 1, mtime: Date.now() });
    await until(() => app.S.prepared);
    await wait(1500);
    await T.capture(`${tag}-02-vista-previa`);
    {
      const tour = startTour({});
      for (const [k, n] of [[1, 'documentos'], [4, 'hojas'], [7, 'imprimir'], [9, 'botones']]) {
        tour.go(k);
        await wait(700);
        await T.capture(`${tag}-20-tour-${n}`);
      }
      tour.end(false);
      await wait(300);
    }

    app.current.setMode('sheets');
    await wait(1800);
    document.querySelector('.flip')?.classList.add('back');
    await wait(900);
    await T.capture(`${tag}-03-hojas`);
    app.current.setMode('pages');

    app.go('printer');
    await wait(1200);
    await T.capture(`${tag}-04-impresora`);
    document.querySelector('.guide')?.scrollIntoView({ block: 'center' });
    await wait(2600);
    await T.capture(`${tag}-17-impresora-guia`);
    await until(() => document.querySelector('.cups-grid'), 15000).catch(() => null);
    document.querySelector('.cups-grid')?.scrollIntoView({ block: 'center' });
    await wait(700);
    await T.capture(`${tag}-17b-opciones`);

    // Advertencia al saltar la calibración
    app.go('calibrate', { returnTo: 'home', skipFirst: true });
    await until(() => document.querySelector('.risk'));
    await wait(700);
    await T.capture(`${tag}-19-riesgo`);
    document.querySelector('#risk-ok').click();
    await wait(300);
    await T.capture(`${tag}-19b-riesgo-aceptado`);
    app.go('home');
    await wait(600);

    // Flujo de impresión
    app.go('run', { job: { file: app.S.selected, pdfPath: app.S.prepared.pdfPath, copies: 10, range: '' } });
    // Impresora de tinta: la primera vez ofrece el secado lento del driver
    await until(() => /secado lento|bandeja/.test(document.querySelector('.stage h1')?.textContent || ''));
    if (document.querySelector('.stage h1').textContent.includes('secado lento')) {
      await wait(700);
      await T.capture(`${tag}-43-secado-lento`);
      clickText('Ahora no');
    }
    await until(() => document.querySelector('.stage h1')?.textContent.includes('bandeja'));
    await wait(700);
    await T.capture(`${tag}-05-papel`);
    // Según la impresora real, primero van las caras de adelante o las de atrás
    clickText('Imprimir caras de');
    await until(() => document.querySelector('.fill')?.style.width && document.querySelector('.stage h1')?.textContent.includes('Imprimiendo las caras'));
    await wait(3200);
    await T.capture(`${tag}-06-imprimiendo`);
    clickText('Ya salieron todas');
    await until(() => document.querySelector('.stage h1')?.textContent.includes('Toma las'));
    if (fakeProfile?.inkjet) {
      await wait(400);
      await T.capture(`${tag}-44-secando`);
    }
    await wait(2600);
    document.querySelector('.guide').goTo(0);
    await wait(1200);
    await T.capture(`${tag}-07-dar-vuelta`);
    document.querySelector('.guide').goTo(1);
    await wait(1000);
    await T.capture(`${tag}-07b-girar`);
    await wait(1200);
    await T.capture(`${tag}-07c-girado`);
    document.querySelector('.guide').goTo(2);
    await wait(1400);
    await T.capture(`${tag}-07d-bandeja`);
    clickText('Ya las puse');
    await until(() => /reversos|caras de adelante/.test(document.querySelector('.stage h1')?.textContent || ''));
    await wait(1200);
    await T.capture(`${tag}-07e-segunda-pasada`);
    // Se atascó una hoja en la segunda pasada: se reimprimen solo las que fallaron
    await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Se atascó una hoja')));
    clickText('Se atascó una hoja');
    await until(() => document.querySelector('#good-sheets'));
    document.querySelector('#good-sheets').value = '3';
    await wait(600);
    await T.capture(`${tag}-45-atasco-contar`);
    clickText('Reimprimir las que faltan');
    await until(() => document.querySelector('.stage h1')?.textContent.includes('reimprimir las que fallaron'));
    await wait(700);
    await T.capture(`${tag}-46-atasco-reimprimir`);
    // (los lotes reimpresos siguen el flujo normal; aquí se vuelve al final)
    app.go('home');
    await wait(600);
    app.go('run', { job: { file: app.S.selected, pdfPath: app.S.prepared.pdfPath, copies: 1, range: '' } });
    await until(() => document.querySelector('.stage h1')?.textContent.includes('bandeja'));
    clickText('Imprimir caras de');
    await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Ya salieron todas')));
    clickText('Ya salieron todas');
    await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Ya las puse') && !b.disabled));
    clickText('Ya las puse');
    await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Ya salieron todas')));
    clickText('Ya salieron todas');
    await until(() => document.querySelector('.stage h1')?.textContent.includes('Listo'));
    await wait(1200);
    await T.capture(`${tag}-08-listo`);

    // Calibración
    app.go('calibrate', { returnTo: 'home' });
    await until(() => document.querySelector('.feed-choices'));
    await wait(700);
    await T.capture(`${tag}-21-tipo-impresora`);
    document.querySelectorAll('.feed-choices .choice')[0].click();
    await until(() => document.querySelector('.stage h1')?.textContent.includes('Enseñémosle'));
    await wait(1600);
    await T.capture(`${tag}-09-calibrar`);
    clickText('Empezar la prueba');
    await until(() => document.querySelector('.stage h1')?.textContent.includes('Pon 2 hojas'));
    clickText('Imprimir frentes');
    await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Ya salieron todas')));
    clickText('Ya salieron todas');
    await until(() => document.querySelector('.out-choices'));
    await wait(600);
    await T.capture(`${tag}-16-salida`);
    document.querySelectorAll('.out-choices .choice')[2].click();
    await until(() => document.querySelector('.stack-choices'));
    await wait(600);
    await T.capture(`${tag}-16b-apilado`);
    document.querySelector('.stack-choices .choice').click();
    await until(() => document.querySelector('.stage h1')?.textContent.includes('Toma las 2'));
    await wait(2000);
    await T.capture(`${tag}-18-calibrar-guia-blanco`);
    clickText('Ya las puse');
    await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Ya salieron todas')));
    clickText('Ya salieron todas');
    await until(() => document.querySelector('.choices'));
    await wait(700);
    await T.capture(`${tag}-10-pregunta`);
    document.querySelector('.choice').click();
    await until(() => document.querySelector('.stage h1')?.textContent.includes('calibrada'));
    await wait(1200);
    await T.capture(`${tag}-11-calibrada`);

    // La impresora tomó 2 hojas juntas en los reversos de prueba
    app.go('calibrate', { returnTo: 'printer' });
    await until(() => document.querySelector('.feed-choices'));
    document.querySelectorAll('.feed-choices .choice')[0].click();
    await until(() => document.querySelector('.stage h1')?.textContent.includes('Enseñémosle'));
    clickText('Empezar la prueba');
    await until(() => document.querySelector('.stage h1')?.textContent.includes('Pon 2 hojas'));
    clickText('Imprimir frentes');
    await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Ya salieron todas')));
    clickText('Ya salieron todas');
    await until(() => document.querySelector('.out-choices'));
    document.querySelectorAll('.out-choices .choice')[1].click();
    await until(() => document.querySelector('.stack-choices'));
    document.querySelector('.stack-choices .choice').click();
    await until(() => document.querySelector('.stage h1')?.textContent.includes('Toma las 2'));
    clickText('Ya las puse');
    await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Tomó 2 hojas')));
    await wait(600);
    await T.capture(`${tag}-27-reversos-hoja-doble-boton`);
    clickText('Tomó 2 hojas');
    await until(() => document.querySelector('.stage h1')?.textContent.includes('2 hojas juntas'));
    await wait(700);
    await T.capture(`${tag}-27b-hoja-doble`);
    clickText('Repetir la prueba');
    await until(() => document.querySelector('.stage h1')?.textContent.includes('Pon 2 hojas'));
    document.querySelector('.flow-exit').click();
    await wait(600);

    // Word sin conversor automático: abrirlo en otro programa y recoger el PDF exportado
    {
      const realApi = app.api;
      const sample = await real.prepare(samplePath, { pageSize: 'letter' });
      let polls = 0;
      app.api = {
        ...realApi,
        prepare: async () => { const e = new Error('No encontré un programa que convierta este documento solo. Puedes abrirlo en tu programa de oficina y exportarlo a PDF desde aquí abajo, o instalar ONLYOFFICE o LibreOffice para que se convierta automáticamente.'); e.code = 'NO_OFFICE'; throw e; },
        officeApps: async () => [
          { id: 'wps-wps', name: 'WPS Writer', hint: 'En WPS: Menú › Exportar a PDF.' },
          { id: 'softmaker', name: 'SoftMaker TextMaker', hint: 'En SoftMaker: Archivo › Exportar como PDF.' },
          { id: 'default', name: 'Programa predeterminado', hint: 'En tu programa, busca «Exportar a PDF».' },
        ],
        openInOffice: async () => true,
        findExportedPdf: async () => (++polls >= 3 ? { ...sample, via: 'WPS Writer' } : null),
      };
      app.go('home');
      await wait(800);
      app.current.select(FIX[1]);
      await until(() => document.querySelector('.assist-apps'));
      await wait(500);
      await T.capture(`${tag}-28-exportar-asistido`);
      clickText('Abrir en WPS Writer');
      await until(() => document.querySelector('.assist-wait'));
      await wait(400);
      await T.capture(`${tag}-28b-esperando-pdf`);
      await until(() => document.querySelector('.page-canvas-wrap canvas'), 15000);
      await wait(800);
      await T.capture(`${tag}-28c-pdf-recibido`);
      app.api = realApi;
    }

    // Salir de la calibración a mitad de camino: vuelve a donde estaba
    app.go('calibrate', { returnTo: 'printer' });
    await until(() => document.querySelector('.feed-choices'));
    document.querySelectorAll('.feed-choices .choice')[0].click();
    await until(() => document.querySelector('.stage h1')?.textContent.includes('Enseñémosle'));
    await wait(800);
    await T.capture(`${tag}-26-calibrar-salir`);
    document.querySelector('.flow-exit').click();
    await until(() => document.querySelector('h1')?.textContent.includes('Impresora'));
    await wait(600);
    await T.capture(`${tag}-26b-salio`);

    // Impresora con alimentador de arriba: calibración e instrucciones para dar vuelta el mazo
    app.go('calibrate', { returnTo: 'home' });
    await until(() => document.querySelector('.feed-choices'));
    document.querySelectorAll('.feed-choices .choice')[1].click();
    await until(() => document.querySelector('.stage h1')?.textContent.includes('Enseñémosle'));
    await wait(3000);
    await T.capture(`${tag}-22-calibrar-arriba`);
    clickText('Empezar la prueba');
    await until(() => document.querySelector('.stage h1')?.textContent.includes('Pon 2 hojas'));
    await wait(1200);
    await T.capture(`${tag}-23-papel-arriba`);
    fakeProfile = { ...fakeProfile, outputFace: 'up-out', calibrated: true };
    app.go('printer');
    await wait(1200);
    document.querySelector('.guide')?.scrollIntoView({ block: 'center' });
    for (const i of [0, 1, 2]) {
      document.querySelector('.guide').goTo(i);
      await wait(1800);
      await T.capture(`${tag}-24-guia-arriba-paso${i + 1}`);
    }
    fakeProfile = { ...fakeProfile, feed: 'bottom', faceUp: true };

    // Llevar la calibración a otro computador
    app.go('printer');
    await until(() => document.querySelector('.calib-share'));
    document.querySelector('.calib-share').scrollIntoView({ block: 'center' });
    await wait(700);
    await T.capture(`${tag}-41-calibracion-archivo`);
    const dlgP = _confirmCalibration(app, { fromPrinter: 'Brother DCP-T710W Printer', fromSystem: 'Windows', exportedAt: '2026-12-05T13:00:00Z', model: 'DCP-T710W', targetModel: 'DCP-T710W', modelMismatch: false, skipped: ['stackReversed'] });
    await wait(600);
    await T.capture(`${tag}-42-cargar-calibracion`);
    document.querySelector('dialog.calib button.btn.ghost:not(.fb-close)').click();
    await dlgP;
    app.go('home');
    await wait(300);

    // Escanear a doble cara (escáner simulado)
    await scanSelftest(app, real, tag, T);
  }
  await T.done();
}

/** Páginas de mentira para las capturas: una hoja con título y líneas, o en blanco. */
async function fakeScanPage(label, blank) {
  const c = new OffscreenCanvas(510, 660);
  const g = c.getContext('2d');
  g.fillStyle = '#fdfdfb'; g.fillRect(0, 0, 510, 660);
  if (!blank) {
    g.fillStyle = '#1f3a5f'; g.fillRect(40, 40, 430, 34);
    g.fillStyle = '#fff'; g.font = 'bold 20px sans-serif'; g.fillText(label, 54, 64);
    g.fillStyle = '#9aa3ad';
    for (let y = 110; y < 600; y += 22) g.fillRect(40, y, 160 + ((y * 37) % 270), 8);
  }
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 })).arrayBuffer());
}

async function scanSelftest(app, real, tag, T) {
  const SHEETS = 4;
  let listener = null;
  let scanCfg = { host: '192.168.1.20', color: 'RGB24', dpi: 300, paper: 'letter', reverseBacks: true, rotateBacks: false, removeBlank: true };
  const content = new Map();
  const base = app.api;
  app.api = {
    ...base,
    scanSettings: async () => scanCfg,
    saveScanSettings: async (p) => (scanCfg = { ...scanCfg, ...p }),
    findScanners: async () => { await wait(400); return [{ host: '192.168.1.20', model: 'Brother DCP-T710W', adf: true }]; },
    scannerStatus: async () => ({ state: 'Idle', adf: 'ScannerAdfLoaded', paperLoaded: true }),
    newScanSession: async () => 'selftest',
    onScanPage: (cb) => { listener = cb; return () => { listener = null; }; },
    cancelScanJob: async () => true,
    readScanImage: async (file) => content.get(file)(),
    scanPass: async ({ pass, source }) => {
      if (source === 'Platen') {
        await wait(700);
        const sheet = Number(pass.replace(/\D/g, ''));
        const file = `${pass}-001.jpg`;
        content.set(file, () => fakeScanPage(`Hoja ${sheet} · ${pass.startsWith('backs') ? 'atrás' : 'adelante'}`, false));
        listener?.({ pass, n: 1, file });
        return { pages: 1, cancelled: false };
      }
      for (let i = 1; i <= SHEETS; i++) {
        await wait(900);
        // Al dar vuelta el mazo, los reversos salen de la última hoja a la primera; la 3 no tiene nada atrás.
        const sheet = pass === 'backs' ? SHEETS + 1 - i : i;
        const file = `${pass}-${String(i).padStart(3, '0')}.jpg`;
        content.set(file, () => fakeScanPage(`Hoja ${sheet} · ${pass === 'backs' ? 'atrás' : 'adelante'}`, pass === 'backs' && sheet === 3));
        listener?.({ pass, n: i, file });
      }
      return { pages: SHEETS, cancelled: false };
    },
    buildScanPdf: async ({ pages }) => ({ pdfPath: 'selftest.pdf', pages: pages.length }),
    saveScanPdf: async () => ({ path: 'Documentos/Escaneo doble cara.pdf', name: 'Escaneo doble cara.pdf', dir: 'Documentos' }),
  };
  const h1 = () => document.querySelector('.stage h1')?.textContent || '';
  try {
    app.go('scan');
    await until(() => [...document.querySelectorAll('.scan-setup option')].some((o) => o.textContent.includes('DCP')));
    await wait(900);
    await T.capture(`${tag}-30-escanear-ajustes`);
    clickText('Empezar a escanear');
    await until(() => h1().includes('Pon el mazo'));
    await wait(1600);
    await T.capture(`${tag}-31-poner-mazo`);
    clickText('Escanear caras de adelante');
    await until(() => document.querySelectorAll('.scan-thumb').length >= 2);
    await wait(300);
    await T.capture(`${tag}-32-escaneando`);
    await until(() => h1().includes('Da vuelta'));
    await wait(1600);
    await T.capture(`${tag}-33-dar-vuelta`);
    clickText('Escanear caras de atrás');
    await until(() => h1().includes('Revisa'), 30000);
    await wait(1200);
    await T.capture(`${tag}-34-revisar`);
    clickText('Guardar el PDF');
    await until(() => h1().includes('Listo'));
    await wait(1200);
    await T.capture(`${tag}-35-escaneo-listo`);
    app.go('scan', { mode: 'merge' });
    await until(() => h1().includes('Une'));
    await wait(900);
    await T.capture(`${tag}-36-unir-pdf`);
    // Vidrio: hoja por hoja (la hoja 2 no tiene nada atrás)
    scanCfg = { ...scanCfg, source: 'Platen' };
    app.go('scan');
    await until(() => [...document.querySelectorAll('.scan-setup option')].some((o) => o.textContent.includes('DCP')));
    await wait(700);
    await T.capture(`${tag}-37-vidrio-ajustes`);
    clickText('Empezar a escanear');
    await until(() => h1().includes('Hoja 1: pon'));
    await wait(400);
    clickText('Escanear cara de adelante');
    await until(() => h1().includes('Hoja 1: dale vuelta'));
    await wait(900);
    await T.capture(`${tag}-38-vidrio-dar-vuelta`);
    clickText('Escanear cara de atrás');
    await until(() => h1().includes('Hoja 2: pon'));
    await wait(900);
    await T.capture(`${tag}-39-vidrio-hoja-2`);
    clickText('Escanear cara de adelante');
    await until(() => h1().includes('Hoja 2: dale vuelta'));
    await wait(400);
    clickText('No tiene nada atrás');
    await until(() => h1().includes('Hoja 3: pon'));
    await wait(400);
    clickText('Terminé');
    await until(() => h1().includes('Revisa'));
    await wait(1200);
    await T.capture(`${tag}-40-vidrio-revisar`);
    scanCfg = { ...scanCfg, source: 'Feeder' };
  } finally {
    app.api = base;
    app.go('home');
    await wait(300);
  }
}
