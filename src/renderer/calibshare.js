// Llevar la calibración a otro computador: «Guardar en un archivo» y «Cargar desde un archivo».
// (Se evita «exportar/importar»: son fáciles de confundir.)
import { h, icon, toast } from './ui.js';

const displayName = (S) => S.printers.find((p) => p.name === S.printer)?.displayName || S.printer;

/** Guarda la calibración de la impresora elegida en un archivo .json. */
export async function saveCalibrationFile(app) {
  const { S, api } = app;
  try {
    const r = await api.exportCalibration(S.printer, displayName(S));
    if (r) toast(`Guardé la calibración en «${r.name}». Llévala al otro computador (pendrive, correo o nube) y cárgala ahí.`);
    return r;
  } catch (e) {
    toast(e.message, 'warn');
    return null;
  }
}

function when(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** Pide confirmación con lo que trae el archivo. Resuelve true si se cargó. */
function confirmDialog(app, info) {
  return new Promise((resolve) => {
    document.querySelector('dialog.calib')?.remove();
    const target = displayName(app.S);
    const done = (ok) => { dlg.close(); dlg.remove(); resolve(ok); };
    const dlg = h('dialog.feedback.calib', { 'aria-labelledby': 'cal-title' },
      h('button.btn.ghost.icon-only.sm.fb-close', { 'aria-label': 'Cerrar', onclick: () => done(false) }, icon('x', 'sm')),
      h('h2', { id: 'cal-title' }, '¿Cargar esta calibración?'),
      h('dl.kv.calib-kv',
        h('dt', 'Viene de'), h('dd', `${info.fromPrinter} · ${info.fromSystem}${when(info.exportedAt) ? ` · ${when(info.exportedAt)}` : ''}`),
        h('dt', 'Se carga en'), h('dd', target)),
      info.modelMismatch
        ? h('div.note.warn', icon('alert'), h('div', h('strong', 'Parece otra impresora'),
          h('p', `El archivo es de una ${info.model} y la impresora elegida es una ${info.targetModel}. Cada modelo mueve el papel distinto: cárgala solo si sabes que es la misma.`)))
        : null,
      info.skipped.length
        ? h('div.note.info', icon('info'), h('div', h('strong', `Se guardó en ${info.fromSystem}`),
          h('p', 'Cada reverso va a calzar con su frente igual que allá. Lo único que puede cambiar en este sistema es el orden en que se apila el mazo al terminar; si quieres que quede con la página 1 arriba, vuelve a calibrar cuando quieras (es opcional).')))
        : null,
      h('div.fb-actions',
        h('button.btn.primary', { autofocus: true, onclick: async () => {
          try {
            app.S.profile = await app.api.applyCalibration(app.S.printer);
            toast(`Listo: ${target} quedó calibrada sin gastar hojas.`);
            done(true);
          } catch (e) { toast(e.message, 'warn'); done(false); }
        } }, icon('check'), 'Cargar calibración'),
        h('button.btn.ghost', { onclick: () => done(false) }, 'Cancelar')),
      h('p.hint', 'Reemplaza la calibración que tenga ahora esta impresora en este computador.'));
    dlg.addEventListener('click', (e) => { if (e.target === dlg) done(false); });
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

/** Elige un archivo de calibración, muestra qué trae y lo carga en la impresora elegida. */
export async function loadCalibrationFile(app) {
  const { S, api } = app;
  let info;
  try {
    info = await api.readCalibration(S.printer, displayName(S));
  } catch (e) {
    toast(e.message, 'warn');
    return false;
  }
  if (!info) return false;
  return confirmDialog(app, info);
}

export { confirmDialog as _confirmCalibration };
