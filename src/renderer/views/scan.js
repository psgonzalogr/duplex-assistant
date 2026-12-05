// Escanear a doble cara con un escáner que solo escanea una cara (alimentador automático, eSCL):
// se escanean las caras de adelante, se da vuelta el mazo, se escanean las de atrás y la app intercala
// las planas sola. También une dos PDF escaneados con otro programa.
import { h, icon, clear, toast, plural } from '../ui.js';
import { Flow } from '../flow.js';
import { say, play } from '../audio.js';

const COLORS = [['RGB24', 'Color'], ['Grayscale8', 'Escala de grises'], ['BlackAndWhite1', 'Blanco y negro']];
const DPIS = [[200, '200 ppp (rápido, liviano)'], [300, '300 ppp (recomendado)'], [600, '600 ppp (máxima calidad, lento)']];
const PAPERS = [['letter', 'Carta'], ['oficio', 'Oficio chileno (21,6 × 33 cm)'], ['legal', 'Oficio (Legal)'], ['a4', 'A4']];

/** Escena: multifuncional con alimentador arriba. mode: 'load' | 'scan' | 'flip' | 'done' */
export function adfScene(mode, { text } = {}) {
  const sheet = (cls = '') => h('div.adf-sheet', { class: cls }, h('i'), h('i'), h('i'));
  return h('div.scene.adf-scene', { class: mode, role: 'img', 'aria-label': text || '' },
    h('div.adf-body', h('div.adf-lid'), h('div.adf-tray'), h('div.adf-out'), h('div.adf-beam')),
    mode === 'load' ? [sheet('in s1'), sheet('in s2'), sheet('in s3')] : null,
    mode === 'scan' ? [sheet('pass p1'), sheet('pass p2'), sheet('stack')] : null,
    mode === 'flip' ? [sheet('stack'), sheet('flipper')] : null,
    mode === 'done' ? [sheet('stack'), h('span.stamp.in-scene', 'ESCANEADO')] : null,
    text ? h('span.scene-tag.amber.adf-tag', text) : null);
}

/** ¿Es una cara en blanco? Cuenta los puntos oscuros de una versión reducida, sin mirar los bordes. */
async function isBlankImage(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const w = 120, hgt = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * w));
  const c = new OffscreenCanvas(w, hgt);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, hgt);
  const { data } = g.getImageData(0, 0, w, hgt);
  const mx = Math.round(w * 0.06), my = Math.round(hgt * 0.04);
  let dark = 0, total = 0;
  for (let y = my; y < hgt - my; y++) {
    for (let x = mx; x < w - mx; x++) {
      const i = (y * w + x) * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (lum < 150) dark++;
      total++;
    }
  }
  return dark / total < 0.002;
}

export async function runScan(root, app, { mode } = {}) {
  const { api } = app;
  let cfg = await api.scanSettings();
  const pages = { fronts: [], backs: [] }; // [{ file, url, n }]
  const blank = new Set();
  let stopPage = null;
  let statusTimer = null;
  const urls = [];

  const glass = cfg.source === 'Platen'; // vidrio: hoja por hoja, sin dar vuelta el mazo
  const steps = glass ? [
    { id: 'setup', label: 'Elegir escáner y ajustes' },
    { id: 'sheets', label: 'Escanear hoja por hoja' },
    { id: 'review', label: 'Revisar las hojas' },
    { id: 'end', label: 'Guardar el PDF' },
  ] : [
    { id: 'setup', label: 'Elegir escáner y ajustes' },
    { id: 'fronts', label: 'Escanear caras de adelante' },
    { id: 'flip', label: 'Dar vuelta el mazo' },
    { id: 'backs', label: 'Escanear caras de atrás' },
    { id: 'review', label: 'Revisar las hojas' },
    { id: 'end', label: 'Guardar el PDF' },
  ];
  const cleanup = () => { clearInterval(statusTimer); stopPage?.(); urls.forEach((u) => URL.revokeObjectURL(u)); api.cancelScanJob?.(); };
  const flow = new Flow(root, {
    doc: { name: 'Escanear a doble cara', kind: 'printer', sub: glass ? 'Vidrio, hoja por hoja' : 'Alimentador de una cara' },
    steps,
    exit: { label: 'Salir del escaneo', onExit: () => { cleanup(); app.go('home'); } },
  });
  flow.el.querySelector('.flow-doc .badge')?.replaceChildren(icon('scan'));

  if (mode === 'merge') return mergeFlow(flow, app, cfg);

  // ---------- 1. Escáner y ajustes ----------
  flow.mark('setup');
  let scanners = [];
  const scSel = h('select.field', { 'aria-label': 'Escáner' });
  const scNote = h('p.hint');
  const ipIn = h('input.field', { placeholder: 'O escribe su dirección, p. ej. 192.168.1.20', 'aria-label': 'Dirección del escáner' });
  const colorSel = h('select.field', { 'aria-label': 'Color' }, COLORS.map(([v, l]) => h('option', { value: v, selected: cfg.color === v }, l)));
  const dpiSel = h('select.field', { 'aria-label': 'Resolución' }, DPIS.map(([v, l]) => h('option', { value: v, selected: Number(cfg.dpi) === v }, l)));
  const paperSel = h('select.field', { 'aria-label': 'Tamaño del papel' }, PAPERS.map(([v, l]) => h('option', { value: v, selected: cfg.paper === v }, l)));
  const blankChk = h('input', { type: 'checkbox', checked: cfg.removeBlank !== false });
  const srcSel = h('select.field', { 'aria-label': 'Dónde pones las hojas' },
    h('option', { value: 'Feeder', selected: !glass }, 'Alimentador: todo el mazo de una vez'),
    h('option', { value: 'Platen', selected: glass }, 'Vidrio: una hoja a la vez'));
  // Cambiar el modo cambia los pasos: se guarda lo elegido y se vuelve a armar la pantalla.
  srcSel.addEventListener('change', async () => {
    await api.saveScanSettings({ source: srcSel.value, host: scSel.value || cfg.host, color: colorSel.value, dpi: Number(dpiSel.value), paper: paperSel.value, removeBlank: blankChk.checked });
    cleanup();
    app.go('scan');
  });

  async function searchScanners() {
    clear(scSel, h('option', { value: '' }, 'Buscando escáneres en tu red…'));
    scNote.textContent = '';
    try { scanners = await api.findScanners(); } catch { scanners = []; }
    clear(scSel, scanners.length
      ? scanners.map((s) => h('option', { value: s.host, selected: s.host === cfg.host }, `${s.model} · ${s.host}${s.adf ? '' : ' (sin alimentador)'}`))
      : h('option', { value: '' }, 'No encontré escáneres: escribe su dirección abajo'));
    if (scanners.length && !scanners.some((s) => s.host === cfg.host)) scSel.value = scanners[0].host;
    scNote.textContent = scanners.length ? 'Lo encontré a partir de tus impresoras instaladas.' : 'Tu impresora tiene que estar encendida y en la misma red (WiFi o cable).';
  }
  async function useIp() {
    try {
      const s = await api.probeScanner(ipIn.value);
      if (!scanners.some((x) => x.host === s.host)) scanners.unshift(s);
      clear(scSel, scanners.map((x) => h('option', { value: x.host }, `${x.model} · ${x.host}`)));
      scSel.value = s.host;
      toast(`Escáner encontrado: ${s.model}.`);
    } catch (e) { toast(e.message, 'warn'); }
  }

  let ctl = flow.stage({
    chip: 'act',
    voice: glass ? undefined : 'scan-intro',
    title: glass ? 'Escanea tus hojas por los dos lados' : 'Escanea un mazo por los dos lados',
    lead: glass
      ? 'Pones cada hoja en el vidrio, escaneas lo de adelante, la das vuelta y escaneas lo de atrás. La app arma un solo PDF con todas las planas en orden.'
      : 'Tu escáner lee una sola cara por pasada. Escaneamos las caras de adelante, das vuelta el mazo una vez y escaneamos las de atrás: la app ordena todas las planas sola.',
    body: h('div.scan-setup',
      h('div.scan-row',
        h('div', h('label.label', 'Dónde pones las hojas'), srcSel,
          h('p.hint', glass ? 'Escaneas la cara de adelante, das vuelta la hoja sobre el vidrio y escaneas la de atrás. Así con cada hoja.' : 'El alimentador lee una cara por pasada: escaneas todo el mazo, lo das vuelta una vez y lo escaneas de nuevo.'))),
      h('div.scan-row',
        h('div', h('label.label', 'Escáner'), h('div.scan-pick', scSel, h('button.btn.ghost.sm', { onclick: searchScanners, title: 'Buscar de nuevo' }, icon('refresh', 'sm'), 'Buscar')), scNote),
        h('div', h('label.label', 'Dirección (si no aparece)'), h('div.scan-pick', ipIn, h('button.btn.ghost.sm', { onclick: useIp }, 'Usar')))),
      h('div.scan-row.three',
        h('div', h('label.label', 'Color'), colorSel),
        h('div', h('label.label', 'Resolución'), dpiSel),
        h('div', h('label.label', 'Tamaño del papel'), paperSel)),
      h('label.check-row', blankChk, h('span', 'Quitar sola las caras de atrás que estén en blanco'))),
    actions: [
      { key: 'go', label: 'Empezar a escanear', primary: true, icon: 'scan' },
      { key: 'merge', label: 'Ya escaneé: unir 2 PDF', icon: 'combine', ghost: true },
    ],
  });
  searchScanners();
  const k0 = await ctl.wait();
  if (k0 === 'merge') return mergeFlow(flow, app, cfg);
  const host = scSel.value;
  if (!host) { toast('Elige un escáner o escribe su dirección.', 'warn'); return app.go('scan'); }
  cfg = await api.saveScanSettings({ host, source: srcSel.value, color: colorSel.value, dpi: Number(dpiSel.value), paper: paperSel.value, removeBlank: blankChk.checked });
  await api.newScanSession();

  stopPage = api.onScanPage(async (p) => {
    const key = p.pass.startsWith('backs') ? 'backs' : 'fronts';
    try {
      const bytes = await api.readScanImage(p.file);
      const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
      urls.push(url);
      const item = { file: p.file, url, n: p.n };
      pages[key].push(item);
      if (key === 'backs' && await isBlankImage(url).catch(() => false)) blank.add(item);
      onPageCb?.(key, item);
    } catch { /* la imagen se puede volver a pedir al revisar */ }
  });
  let onPageCb = null;

  // ---------- 2–4. Pasadas ----------
  async function waitPaper(ctl2, pill) {
    clearInterval(statusTimer);
    const tick = async () => {
      try {
        const s = await api.scannerStatus(host);
        if (s.paperLoaded === true) clear(pill, icon('check', 'sm'), 'Papel en el alimentador').className = 'pill ok';
        else if (s.paperLoaded === false) clear(pill, icon('alert', 'sm'), 'Esperando el papel…').className = 'pill warn';
        else clear(pill, 'Listo para escanear').className = 'pill neutral';
      } catch { clear(pill, icon('alert', 'sm'), 'No responde el escáner').className = 'pill warn'; }
    };
    tick();
    statusTimer = setInterval(tick, 1500);
    const k = await ctl2.wait();
    clearInterval(statusTimer);
    return k;
  }

  async function doPass(which, expected) {
    const isBack = which === 'backs';
    for (;;) {
      flow.mark(isBack ? 'flip' : which);
      const pill = h('span.pill.neutral', 'Revisando el escáner…');
      const ctlA = flow.stage({
        chip: 'act',
        voice: isBack ? 'scan-vuelta' : 'scan-poner',
        title: isBack ? 'Da vuelta el mazo y ponlo de nuevo en el alimentador' : 'Pon el mazo en el alimentador',
        lead: isBack
          ? `Toma las ${expected} hojas que salieron, <b>sin desordenarlas</b>, dalas vuelta como la página de un libro y ponlas otra vez en el alimentador, con la parte de arriba entrando primero, igual que antes.`
          : 'Con lo escrito <b>hacia arriba</b> y la parte de arriba de las hojas entrando primero. No pongas más hojas de las que admite tu alimentador (en la mayoría, unas 20).',
        scene: adfScene(isBack ? 'flip' : 'load'),
        body: h('div.scan-status', pill),
        actions: [{ key: 'go', label: isBack ? 'Escanear caras de atrás' : 'Escanear caras de adelante', primary: true, icon: 'scan' }],
      });
      await waitPaper(ctlA, pill);
      if (isBack) flow.mark('backs');

      // Escaneando
      pages[which] = [];
      if (isBack) blank.clear();
      const strip = h('div.scan-strip');
      const ctlB = flow.stage({
        chip: 'wait',
        voice: isBack ? 'scan-reversos' : 'scan-frentes',
        title: isBack ? 'Escaneando las caras de atrás' : 'Escaneando las caras de adelante',
        lead: 'No toques las hojas mientras pasan por el alimentador.',
        scene: adfScene('scan'),
        progress: true,
        body: strip,
        actions: [{ key: 'stop', label: 'Detener', ghost: true }],
      });
      ctlB.setProgress(0.03, 'Empezando…', '');
      onPageCb = (key, item) => {
        if (key !== which) return;
        const n = pages[which].length;
        strip.append(h('img.scan-thumb', { src: item.url, alt: `Página ${n}` }));
        strip.scrollLeft = strip.scrollWidth;
        ctlB.setProgress(expected ? Math.min(1, n / expected) : 1 - 1 / (1 + n * 0.35),
          `${plural(n, 'hoja escaneada', 'hojas escaneadas')}${expected ? ` de ${expected}` : ''}`, '');
        play('paso');
      };
      const stopP = ctlB.wait().then((k) => { if (k === 'stop') api.cancelScanJob(); });
      let res;
      try {
        res = await api.scanPass({ host, pass: which, color: cfg.color, dpi: cfg.dpi, paper: cfg.paper });
      } catch (e) {
        onPageCb = null;
        void stopP;
        const ctlE = flow.stage({
          chip: 'act', chipText: 'ATENCIÓN', sound: 'error',
          title: e.code === 'NO_PAPER' ? 'El alimentador no tiene papel' : e.code === 'JAM' ? 'Se atascó una hoja' : 'No se pudo escanear',
          lead: e.code === 'NO_PAPER' ? 'Pon el mazo en el alimentador, con la parte de arriba entrando primero, y vuelve a intentarlo.'
            : e.code === 'JAM' ? `${e.message.replace(/[<>&]/g, '')} Abre la tapa del alimentador, saca la hoja con cuidado y quita el aviso de la pantalla de la impresora. Después junta otra vez <b>todo el mazo en el mismo orden</b> y escanea esta pasada de nuevo.`
              : e.message,
          actions: [{ key: 'retry', label: e.code === 'JAM' ? 'Escanear esta pasada de nuevo' : 'Intentar de nuevo', primary: true, icon: 'refresh' }],
        });
        await ctlE.wait();
        continue;
      }
      onPageCb = null;
      // Las imágenes llegan un poco después del final de la pasada: se espera a tenerlas todas
      for (let i = 0; i < 40 && pages[which].length < res.pages; i++) await new Promise((r) => setTimeout(r, 100));
      if (res.cancelled) {
        const ctlC = flow.stage({ chip: 'act', title: 'Escaneo detenido', lead: `Se alcanzaron a escanear ${plural(pages[which].length, 'hoja', 'hojas')}.`, actions: [{ key: 'retry', label: 'Escanear esta pasada de nuevo', primary: true, icon: 'refresh' }, { key: 'keep', label: 'Seguir con lo escaneado', ghost: true }] });
        if ((await ctlC.wait()) === 'retry') continue;
      }
      ctlB.setProgress(1, `${plural(pages[which].length, 'hoja escaneada', 'hojas escaneadas')}`, 'listo', true);
      play('exito');
      return;
    }
  }

  // ---------- Vidrio: hoja por hoja ----------
  async function scanOne(pass, key) {
    const before = pages[key].length;
    const res = await api.scanPass({ host, pass, source: 'Platen', color: cfg.color, dpi: cfg.dpi, paper: cfg.paper });
    for (let i = 0; i < 50 && pages[key].length < before + res.pages; i++) await new Promise((r) => setTimeout(r, 100));
    return pages[key].length > before;
  }
  async function glassLoop() {
    pages.fronts = []; pages.backs = []; blank.clear();
    flow.mark('sheets');
    for (let i = 1; ; i++) {
      const first = i === 1;
      const ctlA = flow.stage({
        chip: 'act',
        voice: first ? 'scan-vidrio-adelante' : undefined,
        title: `Hoja ${i}: pon la cara de adelante en el vidrio`,
        lead: 'Boca abajo sobre el vidrio, con la parte de arriba de la hoja hacia la esquina que marca el escáner. Cierra la tapa.',
        body: pages.fronts.length ? h('div.scan-strip', pages.fronts.map((f, k) => [h('img.scan-thumb', { src: f.url, alt: `Hoja ${k + 1} adelante` }), pages.backs[k] ? h('img.scan-thumb', { src: pages.backs[k].url, alt: `Hoja ${k + 1} atrás` }) : null])) : null,
        actions: [
          { key: 'go', label: 'Escanear cara de adelante', primary: true, icon: 'scan' },
          first ? null : { key: 'done', label: `Terminé: revisar ${plural(i - 1, 'hoja', 'hojas')}`, icon: 'check', ghost: true },
        ].filter(Boolean),
      });
      if ((await ctlA.wait()) === 'done') return;
      if (!(await glassScan(`fronts${i}`, 'fronts', `Escaneando la cara de adelante de la hoja ${i}`))) { i--; continue; }
      for (;;) {
        const ctlB = flow.stage({
          chip: 'act',
          voice: first ? 'scan-vidrio-atras' : undefined,
          title: `Hoja ${i}: dale vuelta sobre el vidrio`,
          lead: 'Levanta la tapa, da vuelta la hoja <b>como la página de un libro</b> y déjala en la misma esquina. Cierra la tapa.',
          body: h('div.scan-strip', h('img.scan-thumb', { src: pages.fronts[pages.fronts.length - 1].url, alt: 'Cara de adelante' })),
          actions: [
            { key: 'go', label: 'Escanear cara de atrás', primary: true, icon: 'scan' },
            { key: 'none', label: 'No tiene nada atrás', ghost: true },
          ],
        });
        if ((await ctlB.wait()) === 'none') { pages.backs.push(null); break; }
        if (await glassScan(`backs${i}`, 'backs', `Escaneando la cara de atrás de la hoja ${i}`)) break;
      }
    }
  }
  async function glassScan(pass, key, title) {
    const ctl = flow.stage({ chip: 'wait', title, lead: 'No levantes la tapa hasta que termine.', progress: true });
    ctl.setProgress(0.3, 'Escaneando…', '');
    try {
      const ok = await scanOne(pass, key);
      if (!ok) throw new Error('El escáner no entregó la imagen. Inténtalo de nuevo.');
      ctl.setProgress(1, 'Listo', 'listo', true);
      play('paso');
      return true;
    } catch (e) {
      const ctlE = flow.stage({ chip: 'act', chipText: 'ATENCIÓN', sound: 'error', title: 'No se pudo escanear', lead: e.message, actions: [{ key: 'retry', label: 'Intentar de nuevo', primary: true, icon: 'refresh' }] });
      await ctlE.wait();
      return false;
    }
  }

  if (glass) {
    await glassLoop();
    if (!pages.fronts.length) { cleanup(); return app.go('scan'); }
  } else {
    await doPass('fronts', 0);
    await doPass('backs', pages.fronts.length);
  }

  // ---------- 5. Revisar ----------
  for (;;) {
    flow.mark('review');
    const res = await reviewStage(flow, cfg, pages, blank, glass);
    if (res.key === 'redo-all' && glass) { await glassLoop(); if (!pages.fronts.length) { cleanup(); return app.go('scan'); } continue; }
    if (res.key === 'redo-backs') { await doPass('backs', pages.fronts.length); continue; }
    if (res.key === 'redo-all') { await doPass('fronts', 0); await doPass('backs', pages.fronts.length); continue; }
    cfg = await api.saveScanSettings(glass ? { rotateBacks: res.rotateBacks, removeBlank: res.removeBlank } : { reverseBacks: res.reverseBacks, rotateBacks: res.rotateBacks, removeBlank: res.removeBlank });
    // ---------- 6. Guardar ----------
    flow.mark('end');
    let built;
    try {
      built = await api.buildScanPdf({ pages: res.order.map((o) => ({ file: o.item.file, rotate180: o.rotate180 })), dpi: cfg.dpi });
    } catch (e) { toast(e.message, 'warn'); continue; }
    const saved = await api.saveScanPdf({ pdfPath: built.pdfPath });
    if (!saved) continue; // canceló el diálogo: vuelve a la revisión
    cleanup();
    return doneStage(flow, app, saved, built.pages);
  }
}

/** Arma el orden final según las opciones (igual que scanjoin.pageOrder en el proceso principal). */
export function orderPages(fronts, backs, { reverseBacks, rotateBacks, removeBlank }, blank) {
  const b = reverseBacks ? backs.slice().reverse() : backs.slice();
  const n = Math.max(fronts.length, b.length);
  const sheets = [];
  const order = [];
  for (let i = 0; i < n; i++) {
    const s = { front: fronts[i] || null, back: b[i] || null };
    sheets.push(s);
    if (s.front) order.push({ item: s.front, rotate180: false });
    if (s.back && !(removeBlank && blank.has(s.back))) order.push({ item: s.back, rotate180: rotateBacks });
  }
  return { sheets, order };
}

async function reviewStage(flow, cfg, pages, blank, glass = false) {
  const opt = { reverseBacks: !glass && cfg.reverseBacks !== false, rotateBacks: !!cfg.rotateBacks, removeBlank: cfg.removeBlank !== false };
  const grid = h('div.scan-review');
  const summary = h('p.hint');
  const mk = (key, label) => {
    const box = h('input', { type: 'checkbox', checked: opt[key] });
    box.addEventListener('change', () => { opt[key] = box.checked; draw(); });
    return h('label.check-row.sm', box, h('span', label));
  };
  const mismatch = pages.fronts.length !== pages.backs.length;
  function draw() {
    const { sheets, order } = orderPages(pages.fronts, pages.backs, opt, blank);
    clear(grid, sheets.map((s, i) => h('div.scan-sheet',
      h('div.scan-face', s.front ? h('img', { src: s.front.url, alt: '' }) : h('span.missing', 'Falta'), h('span.tag', `Hoja ${i + 1} · adelante`)),
      h('div.scan-face', { class: [opt.rotateBacks && 'rot', s.back && blank.has(s.back) && 'is-blank', s.back && blank.has(s.back) && opt.removeBlank && 'removed'].filter(Boolean).join(' ') },
        s.back ? h('img', { src: s.back.url, alt: '' }) : h('span.missing', glass ? 'Sin nada atrás' : 'Falta'),
        h('span.tag', s.back && blank.has(s.back) ? (opt.removeBlank ? 'En blanco · se quita' : 'En blanco') : 'atrás')))));
    summary.textContent = `El PDF tendrá ${plural(order.length, 'página', 'páginas')} (${plural(sheets.length, 'hoja', 'hojas')}${blank.size && opt.removeBlank ? `, sin ${plural(blank.size, 'cara en blanco', 'caras en blanco')}` : ''}).`;
  }
  draw();
  const ctl = flow.stage({
    chip: 'act',
    voice: mismatch ? 'scan-distintos' : 'scan-revisar',
    title: 'Revisa que cada hoja tenga su reverso',
    lead: 'Cada fila es una hoja: a la izquierda lo de adelante y a la derecha lo de atrás. Si los reversos no calzan, corrígelo con las casillas.',
    note: mismatch
      ? h('div.note.warn', icon('alert'), h('div', h('strong', `Escaneaste ${plural(pages.fronts.length, 'cara de adelante', 'caras de adelante')} y ${plural(pages.backs.length, 'cara de atrás', 'caras de atrás')}`),
        h('p', 'Puede que el alimentador haya tomado 2 hojas juntas o que una se haya quedado. Lo más seguro es escanear de nuevo las caras de atrás.')))
      : undefined,
    body: h('div.scan-review-wrap',
      h('div.scan-opts', glass ? null : mk('reverseBacks', 'Los reversos van en orden inverso (al dar vuelta el mazo)'), mk('rotateBacks', 'Girar los reversos 180° (salieron de cabeza)'), blank.size ? mk('removeBlank', blank.size === 1 ? 'Quitar la cara en blanco' : `Quitar las ${blank.size} caras en blanco`) : null),
      summary, grid),
    actions: [
      { key: 'save', label: 'Guardar el PDF', primary: true, icon: 'save' },
      glass ? null : { key: 'redo-backs', label: 'Escanear de nuevo las caras de atrás', icon: 'refresh', ghost: true },
      { key: 'redo-all', label: 'Empezar de nuevo', ghost: true },
    ].filter(Boolean),
  });
  const key = await ctl.wait();
  return { key, ...opt, order: orderPages(pages.fronts, pages.backs, opt, blank).order };
}

async function doneStage(flow, app, saved, nPages) {
  flow.mark('__end');
  const ctl = flow.stage({
    chip: 'done',
    voice: 'scan-listo',
    title: '¡Listo! Escaneo guardado',
    lead: `Guardé <b>${plural(nPages, 'página', 'páginas')}</b> en orden en «${saved.name.replace(/[<>&]/g, '')}».`,
    scene: adfScene('done'),
    actions: [
      { key: 'print', label: 'Imprimir este PDF', primary: true, icon: 'printer' },
      { key: 'folder', label: 'Abrir la carpeta', icon: 'folderOpen', ghost: true },
      { key: 'again', label: 'Escanear otro', icon: 'scan', ghost: true },
    ],
  });
  for (;;) {
    const k = await ctl.wait();
    if (k === 'folder') { app.api.reveal(saved.path); return app.go('home'); }
    if (k === 'again') return app.go('scan');
    app.S.selected = { path: saved.path, name: saved.name, dir: saved.dir, kind: 'pdf', size: 1, mtime: Date.now() };
    app.S.prepared = null;
    return app.go('home', { keepSelection: true });
  }
}

/** Unir 2 PDF ya escaneados (frentes y reversos) con otro programa o escáner. */
async function mergeFlow(flow, app, cfg) {
  const { api } = app;
  const picked = { fronts: null, backs: null };
  const opt = { reverseBacks: cfg.reverseBacks !== false, rotateBacks: !!cfg.rotateBacks };
  flow.mark('setup');
  const row = (key, label) => {
    const name = h('span.merge-name', 'Sin elegir');
    const btn = h('button.btn.sm', { onclick: async () => {
      const f = await api.pickScanPdf(label);
      if (f) { picked[key] = f; name.textContent = f.name; name.classList.add('ok'); go.disabled = !(picked.fronts && picked.backs); }
    } }, icon('folderOpen', 'sm'), 'Elegir PDF');
    return h('div.merge-row', h('b', label), name, btn);
  };
  const box = (key, label) => {
    const b = h('input', { type: 'checkbox', checked: opt[key] });
    b.addEventListener('change', () => { opt[key] = b.checked; });
    return h('label.check-row.sm', b, h('span', label));
  };
  let go;
  const ctl = flow.stage({
    chip: 'act',
    voice: 'scan-unir',
    title: 'Une las caras de adelante y las de atrás',
    lead: 'Elige el PDF con las caras de adelante y el PDF con las caras de atrás, escaneados con cualquier programa. La app los intercala en un solo PDF.',
    body: h('div.scan-setup', row('fronts', 'Caras de adelante'), row('backs', 'Caras de atrás'),
      box('reverseBacks', 'Las caras de atrás están en orden inverso (se dio vuelta el mazo)'), box('rotateBacks', 'Girar las caras de atrás 180°')),
    actions: [{ key: 'go', label: 'Unir y guardar', primary: true, icon: 'combine' }],
  });
  go = ctl.actionsEl.querySelector('.primary');
  go.disabled = true;
  await ctl.wait();
  flow.mark('end');
  try {
    const r = await api.mergeScanPdfs({ fronts: picked.fronts.path, backs: picked.backs.path, ...opt });
    if (r.mismatch) toast(`Ojo: había ${r.mismatch.fronts} caras de adelante y ${r.mismatch.backs} de atrás.`, 'warn');
    await api.saveScanSettings(opt);
    const saved = await api.saveScanPdf({ pdfPath: r.pdfPath, suggested: picked.fronts.name.replace(/\.pdf$/i, '') + ' (doble cara).pdf' });
    if (!saved) return app.go('scan', { mode: 'merge' });
    return doneStage(flow, app, saved, r.pages);
  } catch (e) {
    toast(e.message, 'warn');
    return app.go('scan', { mode: 'merge' });
  }
}

export { isBlankImage };
void say;
