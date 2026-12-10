// Asistente de impresión: papel → frentes → dar vuelta → reversos (por lote) → listo.
import { h, icon, plural, toast } from '../ui.js';
import { Flow, printPhase } from '../flow.js';
import { scene, paperGuide, voiceForMovement, feedPlace, isTop } from '../scenes.js';
import { askOutputFace, askFeed } from './calibrate.js';
import { DOUBLE_ACTION, doubleFeedStage } from '../doublefeed.js';
import { airTips, askGoodSheets, dryCountdown, drySeconds, offerSlowDry } from '../inkcare.js';

export async function runPrint(root, app, job) {
  const { api } = app;
  const printer = app.S.printer;
  let profile = await api.printerProfile(printer);
  let plan;
  const doc = { name: job.file.name, kind: job.file.kind, sub: `${plural(job.copies, 'copia', 'copias')} · ${printer}` };

  // Paso previo mientras se arman los PDF
  const prep = new Flow(root, { doc, steps: [{ id: 'prep', label: 'Preparando las hojas' }] });
  prep.mark('prep');
  prep.stage({ chip: 'wait', voice: 'run-preparando', title: 'Ordenando las páginas…', lead: 'Estoy armando el orden exacto de los frentes y los reversos de todas las copias.', scene: scene('print', { text: 'Ordenando…', outputFace: profile.outputFace }) });
  try {
    plan = await api.planJob({ pdfPath: job.pdfPath, copies: job.copies, range: job.range, printer });
  } catch (e) {
    toast(e.message, 'warn');
    app.go('home');
    return;
  }

  const multi = plan.batches.length > 1;
  // Textos de cada pasada. Con impresoras que dejan las hojas boca arriba van primero las caras de
  // atrás: así la última cara impresa (la que queda a la vista) es la de adelante y el mazo termina
  // ordenado con la primera página arriba.
  const BF = !!plan.backsFirst;
  const T = BF
    ? {
      step1: 'Imprimir caras de atrás', step2: 'Imprimir caras de adelante',
      go1: 'Imprimir caras de atrás', go2: 'Ya las puse · imprimir caras de adelante', redo: 'Se atascó: repetir las caras de atrás',
      title1: 'Imprimiendo las caras de atrás',
      lead1: 'Van primero las caras de atrás: así, al terminar, el mazo queda ordenado y con la primera página arriba. No toques las hojas mientras salen.',
      title2: 'Imprimiendo las caras de adelante',
      lead2: 'Ya casi. Al terminar, el mazo queda ordenado con la primera página arriba: solo tienes que separar las copias.',
      label1: 'Caras de atrás', label2: 'Caras de adelante',
      voicePaper: 'run-papel-atras', voice1: 'run-atras', voice2: 'run-adelante',
    }
    : {
      step1: 'Imprimir caras de adelante', step2: 'Imprimir reversos',
      go1: 'Imprimir caras de adelante', go2: 'Ya las puse · imprimir reversos', redo: 'Se atascó: repetir los frentes',
      title1: 'Imprimiendo las caras de adelante',
      lead1: 'No toques las hojas mientras salen. Te aviso cuando haya que darlas vuelta.',
      title2: 'Imprimiendo los reversos',
      lead2: 'Ya casi. Las hojas salen terminadas y en orden.',
      label1: 'Frentes', label2: 'Reversos',
      voicePaper: 'run-papel', voice1: 'run-frentes', voice2: 'run-reversos',
    };
  const fileOf = (b, face) => (face === 'backs' ? b.backs : b.fronts);

  const steps = [];
  for (const b of plan.batches) {
    const group = multi ? `Lote ${b.index} de ${plan.batches.length} · ${plural(b.sheets, 'hoja', 'hojas')}` : null;
    steps.push({ id: `paper${b.index}`, label: b.index === 1 ? 'Poner papel' : 'Poner papel nuevo', group });
    steps.push({ id: `pass1-${b.index}`, label: b.passes.length > 1 ? T.step1 : 'Imprimir', group });
    if (b.passes.length > 1) {
      steps.push({ id: `flip${b.index}`, label: 'Dar vuelta el mazo', group });
      steps.push({ id: `pass2-${b.index}`, label: T.step2, group });
    }
  }
  steps.push({ id: 'end', label: 'Listo' });

  const sideNote = plan.blanksPerCopy
    ? h('div.note.info', icon('info'), h('p', 'El documento tiene páginas impares: cada copia lleva una cara en blanco al final para que no se descuadren.'))
    : null;
  const flow = new Flow(root, { doc, steps, sideNote });

  // Se pregunta una sola vez por impresora: de esto dependen los textos y los dibujos.
  if (!profile.feed) {
    flow.mark(`paper${plan.batches[0].index}`);
    profile = await askFeed(flow, api, printer, { keepCalibration: true });
  }

  // Tinta: la primera vez se ofrece el «secado lento» del driver (menos hojas dobles y atascos)
  if (plan.batches.some((b) => b.passes.length > 1)) {
    flow.mark(`paper${plan.batches[0].index}`);
    profile = await offerSlowDry(flow, app, printer, profile);
  }

  /**
   * Algo salió mal en la segunda pasada de un lote: devuelve los lotes que hay que reimprimir (con hojas
   * nuevas) o null si la persona vuelve atrás. Con el orden de salida conocido se reimprimen solo las hojas
   * que fallaron; si no, el lote completo.
   */
  async function repair(item, jam) {
    const b = item.b;
    const step = item.step ?? b.index;
    if (!plan.ordered) {
      const ctl = flow.stage({
        chip: 'act', chipText: 'ATENCIÓN', sound: 'error',
        title: jam ? 'Saca la hoja atascada y repitamos este lote' : 'Repitamos este lote',
        lead: `${jam ? 'Detuve lo que quedaba en la cola. Saca la hoja atascada como indica la pantalla de la impresora y, si sigue imprimiendo, cancélala con su botón. ' : ''}Como aún no sé en qué orden salen las hojas de tu impresora, hay que repetir el lote completo (${plural(b.sheets, 'hoja', 'hojas')}) con hojas nuevas. Si calibras la impresora, la próxima vez se repiten solo las que fallaron.`,
        actions: [
          { key: 'go', label: 'Repetir el lote', primary: true, icon: 'refresh' },
          jam ? null : { key: 'back', label: 'Volver', ghost: true },
        ].filter(Boolean),
      });
      return (await ctl.wait()) === 'go' ? [{ ...item, retry: true }] : null;
    }
    const r = await askGoodSheets(flow, { sheets: b.sheets, jam });
    if (r === 'all') return [{ ...item, retry: true }];
    if (!r) return null;
    try {
      const p2 = await api.planJob({ pdfPath: job.pdfPath, printer, copies: 1, sheets: b.list.slice(0, b.sheets - r.good) });
      return p2.batches.map((pb, i, all) => ({ b: pb, step, patch: { good: r.good, redo: r.redo, last: i === all.length - 1 } }));
    } catch (e) {
      toast(e.message, 'warn');
      return null;
    }
  }

  const todo = plan.batches.map((b) => ({ b }));
  let last = null; // último lote terminado: por si después se ve que salió mal una hoja
  for (;;) {
    while (todo.length) {
      const item = todo.shift();
      const b = item.b;
      const step = item.step ?? b.index;
      const two = b.passes.length > 1;
      const patch = item.patch;
      // 1. Papel
      flow.mark(`paper${step}`);
      const first = step === 1 && !patch && !item.retry;
      const go1 = two ? T.go1 : 'Imprimir';
      let ctl = flow.stage({
        chip: 'act',
        voice: patch || item.retry ? null : first ? (two ? T.voicePaper : 'run-papel') : 'run-lote',
        title: patch
          ? `Pon ${plural(b.sheets, 'hoja nueva', 'hojas nuevas')} en ${feedPlace(profile)} para reimprimir las que fallaron`
          : item.retry ? `Saca las hojas de este lote y pon ${plural(b.sheets, 'hoja nueva', 'hojas nuevas')}`
            : first ? `Pon al menos ${plural(b.sheets, 'hoja', 'hojas')} en ${feedPlace(profile)}` : `Lote ${b.index}: saca las hojas terminadas y pon ${plural(b.sheets, 'hoja nueva', 'hojas nuevas')}`,
        lead: patch
          ? `Se imprimen de nuevo ${plural(b.sheets, 'hoja', 'hojas')}, por los dos lados.${patch.good ? ` Deja aparte las ${plural(patch.good, 'hoja', 'hojas')} que salieron bien: al final las juntamos.` : ''}`
          : multi && !item.retry
            ? `El trabajo va en <b>${plan.batches.length} lotes</b> de hasta ${profile.capacity} hojas${profile.inkjet ? ': con pocas hojas por vez la impresora casi no toma 2 juntas ni se atasca' : ''}. Este lote lleva las copias ${b.firstCopy}${b.lastCopy !== b.firstCopy ? `–${b.lastCopy}` : ''}.`
            : `Se usarán <b>${plural(b.sheets, 'hoja', 'hojas')}</b>. Cuando el papel esté listo, aprieta <b>${go1}</b>.`,
        scene: scene('load', { text: `${b.sheets} hojas`, feed: profile.feed }),
        actions: [
          { key: 'go', label: go1, primary: true, icon: 'printer' },
          last && !patch && !item.retry ? { key: 'bad', label: 'El lote anterior salió mal', icon: 'alert', ghost: true } : null,
          { key: 'cancel', label: 'Cancelar', ghost: true },
        ].filter(Boolean),
      });
      const k0 = await ctl.wait();
      if (k0 === 'cancel') return app.go('home');
      if (k0 === 'bad') {
        const fix = await repair(last, false);
        todo.unshift(...(fix || []), item);
        continue;
      }

      // 2. Primera pasada
      let again = true;
      let redoBatch = null;
      while (again) {
        again = false;
        flow.mark(`pass1-${step}`);
        ctl = flow.stage({
          chip: 'wait',
          voice: two ? T.voice1 : 'run-frentes',
          title: two ? T.title1 : 'Imprimiendo',
          lead: two ? T.lead1 : 'No toques las hojas mientras salen.',
          scene: scene('print', { outputFace: profile.outputFace }),
          progress: true,
        });
        // Con las caras de atrás primero, las hojas sin reverso salen en blanco en esta pasada
        if (two && BF && b.blankBacks) ctl.setNote(blankBacksNote(b.blankBacks, plan.lastPage, 'first'));
        const ok = await safePhase(flow, () => printPhase(api, ctl, { file: fileOf(b, b.passes[0]), printer, sheets: b.sheets, secPerSheet: plan.secPerSheet, label: two ? T.label1 : 'Hojas' }));
        if (!ok) return app.go('home');
        profile = await api.printerProfile(printer);
        plan.secPerSheet = profile.secPerSheet;

        if (!two) break;
        // 3. Dar vuelta (en tinta, primero se espera que seque)
        flow.mark(`flip${step}`);
        if (!profile.outputFace) profile = await askOutputFace(flow, api, printer);
        const dry = drySeconds(profile);
        const blankNote = b.blankBacks ? blankBacksNote(b.blankBacks, plan.lastPage, BF ? 'flip-bf' : 'flip') : null;
        ctl = flow.stage({
          chip: 'act',
          voice: voiceForMovement(profile),
          title: `Toma las ${b.sheets} hojas y ponlas de nuevo en ${feedPlace(profile)}`,
          lead: dry
            ? 'Sigue los 3 pasos de la animación, sin cambiar el orden de las hojas. Antes, deja que se seque la tinta y airéalas: así la impresora no toma 2 juntas ni se atasca.'
            : 'Sigue los 3 pasos de la animación, sin cambiar el orden de las hojas. Antes de ponerlas, airéalas un poco: así la impresora no toma 2 juntas.',
          scene: paperGuide(profile, { sheets: b.sheets }),
          note: dry ? h('div.notes', blankNote, airTips()) : blankNote || undefined,
          actions: [
            { key: 'go', label: T.go2, primary: true, icon: 'printer' },
            { key: 'redo', label: T.redo, icon: 'refresh', ghost: true },
          ],
        });
        const stopDry = dryCountdown(ctl, dry);
        const k = await ctl.wait();
        stopDry();
        if (k === 'redo') { again = true; continue; }

        // 4. Segunda pasada
        flow.mark(`pass2-${step}`);
        ctl = flow.stage({
          chip: 'wait',
          voice: T.voice2,
          title: T.title2,
          lead: T.lead2,
          scene: scene('print', { outputFace: profile.outputFace }),
          progress: true,
        });
        if (!BF && b.blankBacks) ctl.setNote(blankBacksNote(b.blankBacks, plan.lastPage, 'second'));
        const dbl = { ...DOUBLE_ACTION };
        const jam = { key: 'jam', label: 'Se atascó una hoja', icon: 'alert', cancel: true };
        let res2;
        const ok2 = await safePhase(flow, async () => { res2 = await printPhase(api, ctl, { file: fileOf(b, b.passes[1]), printer, sheets: b.sheets, secPerSheet: plan.secPerSheet, label: T.label2, extra: [dbl, jam] }); });
        if (!ok2) return app.go('home');
        if (res2 === 'aborted') return;
        if (res2 === 'double') {
          // Desde la hoja doble los reversos salen corridos: se repite el lote con hojas nuevas o se termina
          const k2 = await doubleFeedStage(flow, app, { context: 'run', cancelled: !!dbl.cancelled, sheets: b.sheets, place: feedPlace(profile) });
          if (k2 === 'quit') return app.go('home');
          again = true;
          continue;
        }
        if (res2 === 'jam') redoBatch = await repair(item, true);
      }
      if (redoBatch) { todo.unshift(...redoBatch); continue; }
      last = item;

      // Hojas reimpresas: se juntan con las que habían salido bien
      if (patch?.last && patch.good) {
        flow.mark(`pass2-${step}`);
        const j = flow.stage({
          chip: 'act',
          title: 'Junta las hojas',
          lead: `Pon las ${plural(patch.redo, 'hoja', 'hojas')} que acaban de salir <b>encima</b> de las ${plural(patch.good, 'hoja', 'hojas')} que habían salido bien. Así el mazo queda completo y en orden.`,
          scene: scene('done'),
          actions: [{ key: 'go', label: 'Listo, seguir', primary: true, icon: 'check' }],
        });
        await j.wait();
      }
    }

    flow.mark('__end');
    const end = flow.stage({
      chip: 'done',
      voice: 'run-listo',
      title: `¡Listo! ${plural(plan.copies, 'copia impresa', 'copias impresas')} a doble cara`,
      lead: `${BF ? 'El mazo quedó ordenado, con la primera página arriba: solo separa las copias. ' : ''}Usaste <b>${plural(plan.totalSheets, 'hoja', 'hojas')}</b> en vez de ${plan.totalSheets * 2 - plan.blanksPerCopy * plan.copies}. Si una hoja salió con el reverso girado o en otro orden, vuelve a calibrar la impresora en <b>Impresora</b>.`,
      scene: scene('done'),
      actions: [
        { key: 'home', label: 'Imprimir otro documento', primary: true, icon: 'fileText' },
        { key: 'again', label: 'Imprimir más copias de este', icon: 'refresh' },
        last ? { key: 'bad', label: 'Se atascó o salió mal una hoja', icon: 'alert', ghost: true } : null,
      ].filter(Boolean),
    });
    const k = await end.wait();
    if (k === 'bad') {
      const fix = await repair(last, false);
      if (fix) todo.push(...fix);
      continue;
    }
    app.go('home', { keepSelection: k === 'again' });
    return;
  }
}

async function safePhase(flow, fn) {
  for (;;) {
    try {
      await fn();
      return true;
    } catch (e) {
      const ctl = flow.stage({
        chip: 'act',
        chipText: 'ATENCIÓN',
        voice: 'run-error',
        sound: 'error',
        title: 'No se pudo enviar a la impresora',
        lead: e.message,
        note: h('div.note.warn', icon('alert'), h('p', 'Revisa que la impresora esté encendida y conectada. Ninguna hoja se imprimió en este paso.')),
        actions: [
          { key: 'retry', label: 'Reintentar', primary: true, icon: 'refresh' },
          { key: 'cancel', label: 'Cancelar impresión', ghost: true },
        ],
      });
      if ((await ctl.wait()) === 'cancel') return false;
    }
  }
}

/**
 * Aviso para documentos impares: la hoja de la última página no tiene reverso, pero igual pasa por la
 * impresora en las dos pasadas (sacarla descuadraría las copias). Sin aviso parece una falla.
 * when: 'flip' | 'second' (reversos después) · 'first' | 'flip-bf' (caras de atrás primero)
 */
function blankBacksNote(count, lastPage, when) {
  const one = count === 1;
  const cuales = one ? `La hoja de la <b>página ${lastPage}</b>` : `Las ${count} hojas de la <b>página ${lastPage}</b> (una por copia)`;
  const low = cuales.charAt(0).toLowerCase() + cuales.slice(1);
  const text = {
    flip: `${cuales} no ${one ? 'tiene' : 'tienen'} reverso: ${one ? 'pasará' : 'pasarán'} por la impresora y ${one ? 'saldrá' : 'saldrán'} sin nada atrás. Déja${one ? 'la' : 'las'} en el mazo igual, así las copias no se desordenan.`,
    second: `Es normal: ${low} ${one ? 'sale' : 'salen'} sin imprimir atrás porque el documento tiene páginas impares.`,
    first: `Es normal que ${one ? 'una hoja salga' : `${count} hojas salgan`} en blanco: ${one ? 'es la' : 'son las'} de la <b>página ${lastPage}</b>, que no tiene reverso. La página ${lastPage} se imprime en la próxima pasada.`,
    'flip-bf': `En el mazo ${one ? 'hay una hoja' : `hay ${count} hojas`} en blanco: ${one ? 'es la' : 'son las'} de la <b>página ${lastPage}</b>, que no tiene reverso. Déja${one ? 'la' : 'las'} en su lugar: en la próxima pasada se imprime la página ${lastPage}.`,
  }[when];
  return h('div.note.info', icon('info'), h('p', { html: text }));
}
