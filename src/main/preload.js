'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (ch, ...a) => ipcRenderer.invoke(ch, ...a).then((r) => {
  if (r && r.__error) {
    const e = new Error(r.message);
    e.code = r.code;
    throw e;
  }
  return r;
});

contextBridge.exposeInMainWorld('da', {
  info: () => invoke('app:info'),
  settings: () => invoke('settings:get'),
  setSettings: (patch) => invoke('settings:set', patch),
  openExternal: (url) => invoke('app:open-external', url),
  printers: () => invoke('printers:list'),
  printerProfile: (name) => invoke('printer:get', name),
  updatePrinter: (name, patch) => invoke('printer:update', name, patch),
  printerOptions: (name) => invoke('printer:options', name),
  driverSettings: (name) => invoke('printer:driver-settings', name),
  resetDriverSettings: (name) => invoke('printer:driver-reset', name),
  setLastPrinter: (name) => invoke('printer:set-last', name),
  exportCalibration: (name, displayName) => invoke('calibration:export', name, displayName),
  readCalibration: (name, displayName) => invoke('calibration:read', name, displayName),
  applyCalibration: (name) => invoke('calibration:apply', name),

  scan: () => invoke('scan:start'),
  cancelScan: () => invoke('scan:cancel'),
  onScanBatch: (cb) => {
    const h = (_e, files) => cb(files);
    ipcRenderer.on('scan:batch', h);
    return () => ipcRenderer.removeListener('scan:batch', h);
  },
  pickFile: () => invoke('file:pick'),
  pathForFile: (f) => webUtils.getPathForFile(f),
  prepare: (file, opts) => invoke('file:prepare', file, opts),
  readPdf: (pdfPath) => invoke('file:read-pdf', pdfPath),
  reveal: (file) => invoke('file:reveal', file),
  officeApps: (file) => invoke('office:apps', file),
  openInOffice: (id, file) => invoke('office:open', id, file),
  findExportedPdf: (file, since, via) => invoke('office:find-pdf', file, since, via),
  pickExportedPdf: (file) => invoke('office:pick-pdf', file),

  scanSettings: () => invoke('escaneo:settings'),
  saveScanSettings: (patch) => invoke('escaneo:save-settings', patch),
  findScanners: () => invoke('escaneo:find'),
  probeScanner: (host) => invoke('escaneo:probe', host),
  scannerCaps: (host) => invoke('escaneo:capabilities', host),
  scannerStatus: (host) => invoke('escaneo:status', host),
  newScanSession: () => invoke('escaneo:new-session'),
  scanPass: (args) => invoke('escaneo:pass', args),
  cancelScanJob: () => invoke('escaneo:cancel'),
  readScanImage: (file) => invoke('escaneo:read-image', file),
  buildScanPdf: (args) => invoke('escaneo:build', args),
  pickScanPdf: (title) => invoke('escaneo:pick-pdf', title),
  mergeScanPdfs: (args) => invoke('escaneo:merge', args),
  saveScanPdf: (args) => invoke('escaneo:save', args),
  onScanPage: (cb) => {
    const h = (_e, p) => cb(p);
    ipcRenderer.on('escaneo:page', h);
    return () => ipcRenderer.removeListener('escaneo:page', h);
  },

  planJob: (args) => invoke('job:plan', args),
  print: (args) => invoke('job:print', args),
  queue: (printer) => invoke('job:queue', printer),
  cancelJob: (printer, ref) => invoke('job:cancel', printer, ref),
  calibration: () => invoke('job:calibration'),
  learnSpeed: (printer, sheets, seconds) => invoke('job:learn-speed', printer, sheets, seconds),

  updateState: () => invoke('update:state'),
  checkUpdate: () => invoke('update:check'),
  downloadUpdate: () => invoke('update:download'),
  installUpdate: () => invoke('update:install'),
  onUpdate: (cb) => {
    const h = (_e, s) => cb(s);
    ipcRenderer.on('update:state', h);
    return () => ipcRenderer.removeListener('update:state', h);
  },
});

// Solo responde cuando la app se abrió en modo autoprueba (DA_SELFTEST).
contextBridge.exposeInMainWorld('daTest', {
  capture: (name) => ipcRenderer.invoke('selftest:capture', name),
  resize: (w, h) => ipcRenderer.invoke('selftest:resize', w, h),
  done: () => ipcRenderer.invoke('selftest:done'),
});
