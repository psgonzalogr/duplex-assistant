'use strict';
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, nativeTheme } = require('electron');
const { pathToFileURL } = require('node:url');

const store = require('./store');
const compose = require('./compose');
const convert = require('./convert');
const officeApps = require('./officeapps');
const scanner = require('./scanner');
const updater = require('./updater');
const escl = require('./escl');
const escaneres = require('./escaneres');
const scanjoin = require('./scanjoin');
const calibfile = require('./calibfile');
const printing = process.platform === 'win32' ? require('./printing/windows') : require('./printing/linux');

const RENDERER = path.join(__dirname, '..', '..', 'dist', 'renderer');
const SELFTEST = process.env.DA_SELFTEST || null;

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

if (!app.requestSingleInstanceLock() && !SELFTEST) app.quit();

let win;

function createWindow() {
  nativeTheme.themeSource = 'dark';
  win = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 1040,
    minHeight: 680,
    show: false,
    backgroundColor: '#09111F',
    title: 'Duplex Assistant',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0C1626', symbolColor: '#DBE5F1', height: 52 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required', // la guía por voz habla apenas se abre la app
      // Con la ventana tapada (p. ej. detrás de WPS o de otra app mientras imprime), Chromium frena los
      // temporizadores hasta una vez por minuto: el avance y la detección del PDF exportado se atrasaban.
      backgroundThrottling: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadURL(SELFTEST ? `app://ui/index.html?selftest=${encodeURIComponent(SELFTEST)}` : 'app://ui/index.html');
  win.once('ready-to-show', () => (SELFTEST ? win.showInactive() : win.show()));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

// ---------- IPC ----------
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return await fn(...args);
    } catch (err) {
      console.error(`[${channel}]`, err);
      return { __error: true, message: err.message || String(err), code: err.code || null };
    }
  });
}

// Solo se entregan PDFs que la app preparó o que el usuario eligió.
const allowedPdfs = new Set();

function registerIpc() {
  handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    lastPrinter: store.get('lastPrinter', null),
    libreOffice: !!convert.findLibreOffice(),
    onlyOffice: !!convert.findOnlyOffice(),
  }));
  handle('app:open-external', (url) => {
    if (/^https:\/\/([a-z0-9-]+\.)*(safe-tech\.cl|github\.com)\//i.test(url)) shell.openExternal(url);
    // Reportar problemas o sugerencias: solo el correo de SafeTech
    else if (/^mailto:contacto@safe-tech\.cl(\?|$)/i.test(url)) shell.openExternal(url);
  });

  // Preferencias generales: voz, sonidos y primer inicio.
  handle('settings:get', () => ({ voice: true, sounds: true, onboarded: false, ...store.get('settings', {}) }));
  handle('settings:set', (patch) => {
    const s = { voice: true, sounds: true, onboarded: false, ...store.get('settings', {}), ...patch };
    store.set('settings', s);
    return s;
  });

  handle('update:state', () => updater.getState());
  handle('update:check', () => updater.check());
  handle('update:download', () => updater.download());
  handle('update:install', () => updater.install());

  handle('printers:list', async () => {
    const list = await win.webContents.getPrintersAsync();
    return list
      .filter((p) => !/^(Microsoft Print to PDF|Microsoft XPS|OneNote|Fax|PDF24|AnyDesk|Nitro|Send To OneNote)/i.test(p.name))
      .map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: !!p.isDefault, status: p.status }));
  });
  handle('printer:get', (name) => {
    const p = store.printer(name);
    return { ...p, effectiveInvert: store.effectiveInvert(p), keepsOrder: store.keepsOrder(p), driverProfile: printing.hasProfile(name) };
  });
  handle('printer:update', (name, patch) => store.updatePrinter(name, patch));
  handle('printer:set-last', (name) => store.set('lastPrinter', name));
  // Guardar la calibración en un archivo y cargarla en otro computador o sistema (sin gastar hojas).
  let pendingCalib = null;
  const safeName = (n) => String(n || 'impresora').replace(/[\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  handle('calibration:export', async (name, displayName) => {
    const prof = store.printer(name);
    if (!prof.calibrated) throw new Error('Esta impresora todavía no está calibrada: no hay nada que guardar.');
    const data = calibfile.toFile(prof, { printer: name, displayName, platform: process.platform, appVersion: app.getVersion() });
    const r = await dialog.showSaveDialog(win, {
      title: 'Guardar la calibración en un archivo',
      defaultPath: path.join(app.getPath('documents'), `Calibración ${safeName(displayName || name)}.json`),
      filters: [{ name: 'Calibración de Duplex Assistant', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, JSON.stringify(data, null, 2));
    return { path: r.filePath, name: path.basename(r.filePath), dir: path.dirname(r.filePath) };
  });
  handle('calibration:read', async (name, displayName) => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Elige el archivo de calibración',
      properties: ['openFile'],
      filters: [{ name: 'Calibración de Duplex Assistant', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const st = await fs.promises.stat(r.filePaths[0]);
    if (st.size > 256 * 1024) throw new Error('El archivo no es una calibración de Duplex Assistant.');
    const res = calibfile.fromFile(await fs.promises.readFile(r.filePaths[0], 'utf8'), { platform: process.platform, printer: name, displayName });
    pendingCalib = { printer: name, patch: res.patch };
    return { ...res.summary, file: path.basename(r.filePaths[0]) };
  });
  handle('calibration:apply', (name) => {
    if (!pendingCalib || pendingCalib.printer !== name) throw new Error('Vuelve a elegir el archivo de calibración.');
    const prof = store.updatePrinter(name, pendingCalib.patch);
    pendingCalib = null;
    return prof;
  });
  handle('printer:options', (name) => printing.printerOptions(name));
  handle('printer:driver-settings', (name) => printing.openDriverSettings(name));
  handle('printer:driver-reset', (name) => printing.resetDriverSettings(name));

  handle('scan:start', () => scanner.scan((files) => {
    if (win && !win.isDestroyed()) win.webContents.send('scan:batch', files);
  }));
  handle('scan:cancel', () => scanner.cancel());

  handle('file:pick', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Elige el documento que quieres imprimir',
      properties: ['openFile'],
      filters: [
        { name: 'Documentos', extensions: ['pdf', 'doc', 'docx', 'odt', 'rtf', 'xls', 'xlsx', 'ods', 'csv', 'ppt', 'pptx', 'odp', 'txt', 'md', 'html', 'htm'] },
        { name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'] },
        { name: 'Todos los archivos', extensions: ['*'] },
      ],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const p = r.filePaths[0];
    const st = fs.statSync(p);
    return { path: p, name: path.basename(p), dir: path.dirname(p), kind: convert.kindOf(p), size: st.size, mtime: st.mtimeMs };
  });
  handle('file:prepare', async (file, opts = {}) => {
    const res = await convert.toPdf(file, { pageSize: opts.pageSize || 'letter' });
    allowedPdfs.add(res.pdfPath);
    const pages = await compose.pageCount(res.pdfPath);
    return { ...res, pages };
  });
  // Exportación asistida: abrir en otro programa y recoger el PDF que la persona exporte
  const lastSize = new Map();
  // Solo se busca el PDF exportado junto a un documento que se abrió desde la app (office:open):
  // así la interfaz no puede autorizar la lectura de PDFs de cualquier carpeta.
  const assistFiles = new Set();
  const asPrepared = async (pdfPath, via) => {
    allowedPdfs.add(pdfPath);
    return { pdfPath, kind: 'pdf', via, pages: await compose.pageCount(pdfPath) };
  };
  handle('office:apps', (file) => {
    if (!fs.existsSync(file)) return [];
    return officeApps.appsFor(convert.kindOf(file)).map(({ id, name, hint }) => ({ id, name, hint }));
  });
  handle('office:open', async (id, file) => {
    if (!fs.existsSync(file)) throw new Error('El archivo ya no existe en esa carpeta.');
    const app = officeApps.appsFor(convert.kindOf(file)).find((a) => a.id === id);
    if (!app) throw new Error('Ese programa ya no está disponible.');
    lastSize.delete(file);
    assistFiles.add(file);
    await officeApps.openIn(app, file);
    return true;
  });
  handle('office:find-pdf', async (file, since, via) => {
    if (!assistFiles.has(file)) return null;
    const f = officeApps.findExported(file, Number(since) || 0);
    if (!f) return null;
    // Se acepta cuando el tamaño no cambió desde la revisión anterior (el programa terminó de escribirlo)
    const prev = lastSize.get(file);
    lastSize.set(file, `${f.path}|${f.size}`);
    if (prev !== `${f.path}|${f.size}`) return null;
    try { return await asPrepared(f.path, via || 'exportado a mano'); } catch { return null; }
  });
  handle('office:pick-pdf', async (file) => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Elige el PDF que exportaste',
      defaultPath: path.dirname(file),
      properties: ['openFile'],
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    return asPrepared(r.filePaths[0], 'exportado a mano');
  });
  handle('file:read-pdf', async (pdfPath) => {
    if (!allowedPdfs.has(pdfPath)) throw new Error('Archivo no autorizado.');
    return new Uint8Array(await fs.promises.readFile(pdfPath));
  });
  handle('file:reveal', (file) => shell.showItemInFolder(file));

  handle('job:plan', async ({ pdfPath, copies, range, printer, sheets }) => {
    if (!allowedPdfs.has(pdfPath)) throw new Error('Archivo no autorizado.');
    const prof = store.printer(printer);
    const outDir = path.join(os.tmpdir(), 'duplex-assistant', 'trabajos', String(Date.now()));
    const plan = await compose.buildJob(pdfPath, {
      copies, range, sheets, capacity: prof.capacity, invert: store.effectiveInvert(prof), rotate: prof.rotate, outDir, outputFace: prof.outputFace, stackReversed: prof.stackReversed,
    });
    for (const b of plan.batches) { allowedPdfs.add(b.fronts); if (b.backs) allowedPdfs.add(b.backs); }
    return { ...plan, secPerSheet: prof.secPerSheet };
  });
  handle('job:print', async ({ file, printer }) => {
    if (!allowedPdfs.has(file)) throw new Error('Archivo no autorizado.');
    const prof = store.printer(printer);
    store.set('lastPrinter', printer);
    return printing.print(file, printer, { paper: prof.paper, color: prof.color, cups: prof.cups });
  });
  handle('job:queue', (printer) => printing.queue(printer));
  handle('job:cancel', (printer, ref) => (typeof ref === 'string' ? printing.cancel(printer, ref) : false));
  // ---------- Escanear a doble cara (eSCL) ----------
  const scanImages = new Set(); // imágenes escaneadas que la interfaz puede leer
  let scanSignal = null;
  let scanDir = null;
  handle('escaneo:settings', () => ({ host: null, color: 'RGB24', dpi: 300, paper: 'letter', reverseBacks: true, rotateBacks: false, removeBlank: true, ...store.get('scan', {}) }));
  handle('escaneo:save-settings', (patch) => { const s = { ...store.get('scan', {}), ...patch }; store.set('scan', s); return s; });
  handle('escaneo:find', () => escaneres.find(store.get('scan', {}).host));
  handle('escaneo:probe', async (host) => {
    const h = String(host || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    if (!/^[\w.:[\]-]+$/.test(h)) throw new Error('Escribe la dirección del escáner, por ejemplo 192.168.1.20.');
    const r = await escl.probe(h);
    if (!r) throw new Error('No encontré un escáner en esa dirección. Revisa que esté encendido y en la misma red.');
    return r;
  });
  handle('escaneo:capabilities', (host) => escl.capabilities(host));
  handle('escaneo:status', (host) => escl.status(host));
  handle('escaneo:new-session', async () => {
    scanDir = path.join(os.tmpdir(), 'duplex-assistant', 'escaneos', String(Date.now()));
    await fs.promises.mkdir(scanDir, { recursive: true });
    return scanDir;
  });
  handle('escaneo:pass', async ({ host, pass, source, color, dpi, paper }) => {
    if (!scanDir) throw new Error('Falta empezar el escaneo.');
    if (!/^(fronts|backs)\d*$/.test(String(pass))) throw new Error('Pasada desconocida.');
    const caps = await escl.capabilities(host);
    const useFeeder = source !== 'Platen' && !!caps.adf;
    const src = useFeeder ? caps.adf : caps.platen;
    // Algunos equipos (Brother) escanean el vidrio si el alimentador está vacío: se revisa antes.
    if (useFeeder) {
      const st = await escl.status(host).catch(() => null);
      if (st && st.paperLoaded === false) throw Object.assign(new Error('El alimentador no tiene papel.'), { code: 'NO_PAPER' });
    }
    const signal = { cancelled: false };
    scanSignal = signal;
    let n = 0;
    try {
      n = await escl.scanPass(host, {
        source: useFeeder ? 'Feeder' : 'Platen', color, dpi, paper, version: caps.version,
        maxWidth: src?.maxWidth, maxHeight: src?.maxHeight,
      }, async (buf, i) => {
        const file = path.join(scanDir, `${pass}-${String(i).padStart(3, '0')}.jpg`);
        await fs.promises.writeFile(file, buf);
        scanImages.add(file);
        if (win && !win.isDestroyed()) win.webContents.send('escaneo:page', { pass, n: i, file });
      }, signal);
    } finally {
      if (scanSignal === signal) scanSignal = null;
    }
    return { pages: n, cancelled: signal.cancelled };
  });
  handle('escaneo:cancel', () => { if (scanSignal) scanSignal.cancelled = true; return true; });
  handle('escaneo:read-image', async (file) => {
    if (!scanImages.has(file)) throw new Error('Imagen no autorizada.');
    return new Uint8Array(await fs.promises.readFile(file));
  });
  handle('escaneo:build', async ({ pages, dpi }) => {
    if (!scanDir) throw new Error('Falta escanear.');
    for (const p of pages) if (!scanImages.has(p.file)) throw new Error('Imagen no autorizada.');
    const out = path.join(scanDir, `escaneo-doble-cara-${Date.now()}.pdf`);
    await scanjoin.buildFromImages(pages, out, dpi);
    allowedPdfs.add(out);
    return { pdfPath: out, pages: pages.length };
  });
  handle('escaneo:pick-pdf', async (title) => {
    const r = await dialog.showOpenDialog(win, { title: title || 'Elige el PDF', properties: ['openFile'], filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    allowedPdfs.add(r.filePaths[0]);
    return { path: r.filePaths[0], name: path.basename(r.filePaths[0]) };
  });
  handle('escaneo:merge', async ({ fronts, backs, reverseBacks, rotateBacks }) => {
    if (!allowedPdfs.has(fronts) || !allowedPdfs.has(backs)) throw new Error('Archivo no autorizado.');
    const dir = path.join(os.tmpdir(), 'duplex-assistant', 'escaneos', String(Date.now()));
    await fs.promises.mkdir(dir, { recursive: true });
    const r = await scanjoin.mergePdfs(fronts, backs, path.join(dir, 'unido-doble-cara.pdf'), { reverseBacks, rotateBacks });
    allowedPdfs.add(r.outPath);
    return { pdfPath: r.outPath, pages: r.pages, mismatch: r.mismatch };
  });
  handle('escaneo:save', async ({ pdfPath, suggested }) => {
    if (!allowedPdfs.has(pdfPath)) throw new Error('Archivo no autorizado.');
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.');
    const r = await dialog.showSaveDialog(win, {
      title: 'Guardar el escaneo como PDF',
      defaultPath: path.join(app.getPath('documents'), suggested || `Escaneo ${stamp}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.copyFile(pdfPath, r.filePath);
    allowedPdfs.add(r.filePath);
    return { path: r.filePath, name: path.basename(r.filePath), dir: path.dirname(r.filePath) };
  });
  handle('job:calibration', async () => {
    const cal = await compose.buildCalibration(path.join(os.tmpdir(), 'duplex-assistant', 'calibracion'));
    allowedPdfs.add(cal.fronts); allowedPdfs.add(cal.backs);
    return cal;
  });
  handle('job:learn-speed', (printer, sheets, seconds) => {
    if (!(sheets > 0 && seconds > 0)) return null;
    const prof = store.printer(printer);
    const measured = Math.min(60, Math.max(2, seconds / sheets));
    const secPerSheet = Math.round((prof.secPerSheet * 0.4 + measured * 0.6) * 10) / 10;
    return store.updatePrinter(printer, { secPerSheet });
  });
}

// ---------- autoprueba: capturas de cada pantalla ----------
function registerSelftest() {
  ipcMain.handle('selftest:capture', async (_e, name) => {
    const dir = path.resolve(process.env.DA_SELFTEST_OUT || 'selftest-out');
    fs.mkdirSync(dir, { recursive: true });
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dir, `${name}.png`), img.toPNG());
    return true;
  });
  ipcMain.handle('selftest:done', () => app.quit());
  ipcMain.handle('selftest:resize', (_e, w, h) => win.setContentSize(w, h));
}

app.whenReady().then(() => {
  protocol.handle('app', (req) => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(RENDERER, decodeURIComponent(pathname)));
    if (!file.startsWith(RENDERER)) return new Response('no', { status: 403 });
    return net.fetch(pathToFileURL(file).href);
  });
  registerIpc();
  if (SELFTEST) registerSelftest();
  createWindow();
  if (!SELFTEST) updater.init((s) => { if (win && !win.isDestroyed()) win.webContents.send('update:state', s); });
});

app.on('window-all-closed', () => app.quit());
