// Cuidados para impresoras de tinta en la doble cara manual: la segunda pasada vuelve a tomar hojas recién
// impresas (húmedas, curvadas, pegadas) y ahí aparecen las hojas dobles y los atascos. Aquí: la espera de
// secado antes de la segunda pasada, la oferta de «secado lento» del driver y el arreglo de un atasco.
import { h, icon, plural, toast } from './ui.js';
import { scene } from './scenes.js';

/** Segundos de secado antes de volver a poner las hojas (la autoprueba lo acorta). */
export const drySeconds = (profile) => (profile.inkjet ? (window.__daDrySecs ?? 45) : 0);

/** Consejos cortos para la pantalla de dar vuelta el mazo. */
export function airTips() {
  return h('div.note.info.tips', icon('info'), h('div',
    h('strong', 'Mientras se seca la tinta'),
    h('ul',
      h('li', 'No las pongas aún: las hojas húmedas se pegan y la impresora toma 2 juntas.'),
      h('li', 'Airéalas: sepáralas una por una y vuelve a juntarlas, sin cambiar el orden.'),
      h('li', 'Golpéalas de canto contra la mesa para alinearlas y endereza las que se curvaron.'))));
}

/**
 * Bloquea el botón principal de la etapa durante `secs` segundos con una cuenta regresiva,
 * con la opción «No esperar». Devuelve una función para cortarla.
 */
export function dryCountdown(ctl, secs) {
  const go = ctl.actionsEl.querySelector('button.primary');
  if (!go || !(secs > 0)) return () => {};
  const text = [...go.childNodes].reverse().find((n) => n.nodeType === Node.TEXT_NODE);
  const label = text ? text.textContent : '';
  const skip = h('button.btn.ghost', { type: 'button', onclick: () => stop() }, icon('hourglass'), 'No esperar');
  go.after(skip);
  go.disabled = true;
  go.classList.add('drying');
  let left = Math.round(secs);
  const show = () => { if (text) text.textContent = `Secando la tinta · ${left} s`; };
  show();
  const timer = setInterval(() => {
    if (!go.isConnected) return stop(true);
    left -= 1;
    if (left <= 0) return stop();
    show();
  }, 1000);
  function stop(silent = false) {
    clearInterval(timer);
    skip.remove();
    if (!go.isConnected || silent) return;
    if (text) text.textContent = label;
    go.disabled = false;
    go.classList.remove('drying');
    go.focus({ preventScroll: true });
  }
  return () => stop(true);
}

/**
 * La primera vez que se imprime a doble cara en una impresora de tinta, ofrece activar el «secado lento»
 * del driver: imprime un poco más lento, pero las hojas llegan secas a la segunda pasada.
 * En Linux se activa la opción CUPS si existe; en Windows se abre la ventana del driver con instrucciones.
 */
export async function offerSlowDry(flow, app, printer, profile) {
  if (!profile.inkjet || profile.slowDryAsked) return profile;
  const { api } = app;
  const done = () => api.updatePrinter(printer, { slowDryAsked: true });
  const win = app.S.info.platform === 'win32';
  let cups = null;
  if (!win) {
    try {
      const res = await api.printerOptions(printer);
      const o = (res.options || []).find((x) => /slow.?dry/i.test(x.key));
      const on = o && o.choices.find((c) => /^(on|true|yes)$/i.test(c));
      if (o && on) cups = { key: o.key, on, active: String(profile.cups?.[o.key] ?? o.default) === on };
    } catch { /* sin opciones del driver */ }
    if (!cups || cups.active) return done();
  }
  const ctl = flow.stage({
    chip: 'act',
    title: 'Recomendado: activa el secado lento',
    lead: win
      ? 'En las impresoras de tinta, las hojas recién impresas salen húmedas y se pegan, y al volver a ponerlas la impresora puede tomar 2 juntas o atascarse. Tu impresora tiene un modo de <b>secado lento</b>: imprime un poco más despacio, pero la tinta llega seca. Se activa solo para Duplex Assistant: los demás programas no cambian.'
      : 'En las impresoras de tinta, las hojas recién impresas salen húmedas y se pegan, y al volver a ponerlas la impresora puede tomar 2 juntas o atascarse. Tu impresora tiene un modo de <b>secado lento</b>: imprime un poco más despacio, pero la tinta llega seca. Se activa solo cuando imprimes con Duplex Assistant.',
    scene: scene('print', { outputFace: profile.outputFace }),
    note: win
      ? h('div.note.info', icon('info'), h('div', h('strong', 'En la ventana que se abre'),
        h('p', 'Busca la casilla «Papel de secado lento» (en algunas impresoras está en «Tipo de papel» o en «Avanzado»), márcala y aprieta «Aceptar». Si no la encuentras, cierra la ventana: igual puedes imprimir.')))
      : null,
    actions: [
      { key: 'on', label: win ? 'Abrir ajustes de la impresora' : 'Activar secado lento', primary: true, icon: win ? 'sliders' : 'check' },
      { key: 'skip', label: 'Ahora no', ghost: true },
    ],
  });
  const k = await ctl.wait();
  if (k === 'on') {
    try {
      if (win) {
        await api.driverSettings(printer);
        toast('Listo: lo que elegiste se usa solo en Duplex Assistant.');
      } else {
        await api.updatePrinter(printer, { cups: { ...(profile.cups || {}), [cups.key]: cups.on } });
        toast('Secado lento activado para Duplex Assistant.');
      }
    } catch (e) { toast(e.message, 'warn'); }
  }
  return done();
}

/**
 * Algo salió mal en la segunda pasada (atasco u hojas que salieron mal). Pregunta cuántas hojas salieron
 * bien. La segunda pasada imprime primero la ÚLTIMA hoja del lote, así que las buenas son las últimas
 * del lote (quedan abajo del montón) y hay que reimprimir las primeras.
 * Devuelve { good, redo }, 'all' (repetir el lote completo, tras un atasco) o null (volver atrás).
 */
export async function askGoodSheets(flow, { sheets, jam }) {
  const input = h('input.field.tnum', { type: 'number', min: '0', max: String(sheets - 1), value: '0', id: 'good-sheets', 'aria-describedby': 'good-hint' });
  const ctl = flow.stage({
    chip: 'act',
    chipText: 'ATENCIÓN',
    sound: 'error',
    title: jam ? 'Saca la hoja atascada y cuenta las que salieron bien' : 'Cuenta las hojas que salieron bien',
    lead: jam
      ? 'Detuve lo que quedaba en la cola. Saca la hoja atascada como indica la pantalla de la impresora y, si la impresora sigue imprimiendo, cancélala con su botón. Después mira el montón de hojas que salió.'
      : 'Mira el montón de hojas que salió en esta pasada.',
    body: h('div.good-count',
      h('label.label', { for: 'good-sheets' }, 'Hojas con las dos caras bien impresas'),
      input,
      h('p.hint', { id: 'good-hint', html: `Las primeras en salir quedan <b>abajo</b> del montón: cuéntalas desde abajo hasta la primera que salió mal. Esas se quedan como están; la que se atascó y todas las que vienen después se imprimen de nuevo en hojas nuevas (incluidas las que quedaron en ${sheets === 1 ? 'la bandeja' : 'la bandeja con un solo lado impreso'}).` })),
    actions: [
      { key: 'go', label: 'Reimprimir las que faltan', primary: true, icon: 'refresh' },
      jam ? { key: 'all', label: 'Repetir todo el lote', ghost: true } : { key: 'back', label: 'Volver', ghost: true },
    ],
  });
  setTimeout(() => input.select(), 80);
  const k = await ctl.wait();
  if (k === 'all') return 'all';
  if (k !== 'go') return null;
  const good = Math.min(sheets - 1, Math.max(0, parseInt(input.value, 10) || 0));
  return { good, redo: sheets - good, text: `${plural(sheets - good, 'hoja', 'hojas')}` };
}
