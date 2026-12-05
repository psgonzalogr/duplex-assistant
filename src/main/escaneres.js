'use strict';
// Busca escáneres eSCL a partir de las impresoras instaladas (la mayoría de las multifuncionales de red
// escanea por eSCL en la misma dirección) y de la dirección que la persona haya escrito antes.
const { spawn } = require('node:child_process');
const escl = require('./escl');

function run(cmd, args, timeout = 15000) {
  return new Promise((resolve) => {
    let out = '';
    let p;
    try { p = spawn(cmd, args, { windowsHide: true, env: { ...process.env, LC_ALL: 'C' } }); } catch { return resolve(''); }
    const t = setTimeout(() => { try { p.kill(); } catch { /* ya salió */ } resolve(out); }, timeout);
    p.stdout.on('data', (d) => (out += d));
    p.on('error', () => { clearTimeout(t); resolve(''); });
    p.on('close', () => { clearTimeout(t); resolve(out); });
  });
}

/** Direcciones de red de las impresoras instaladas. */
async function printerHosts() {
  const hosts = new Set();
  if (process.platform === 'win32') {
    const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Get-PrinterPort | Where-Object { $_.PrinterHostAddress } | ForEach-Object { $_.PrinterHostAddress }']);
    for (const l of out.split(/\r?\n/)) if (l.trim()) hosts.add(l.trim());
    // Puertos WSD: el nombre del puerto no es una dirección; se prueba el nombre de red habitual (.local)
    const names = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Get-PrinterPort | ForEach-Object { $_.Name }']);
    for (const l of names.split(/\r?\n/)) if (/^BRW[0-9A-F]{12}$/i.test(l.trim())) hosts.add(`${l.trim()}.local`);
  } else {
    const out = await run('lpstat', ['-v']);
    for (const m of out.matchAll(/(?:ipps?|socket|lpd|https?):\/\/([^/:\s]+)/g)) hosts.add(m[1]);
  }
  return [...hosts].filter((h) => !/^(localhost|127\.|::1)/.test(h));
}

/** Escáneres eSCL disponibles: [{ host, model, adf }], el último usado primero. */
async function find(savedHost) {
  const cands = [...new Set([savedHost, ...(await printerHosts())].filter(Boolean))];
  const found = (await Promise.all(cands.map((h) => escl.probe(h)))).filter(Boolean);
  // Una misma impresora puede aparecer por IP y por nombre: se deja la primera
  const seen = new Set();
  return found.filter((s) => { const k = s.model; if (seen.has(k) && s.host !== savedHost) return false; seen.add(k); return true; });
}

module.exports = { find, printerHosts };
