// Two things the person must hear wherever they are in the app: this device has no room left for pictures,
// and their access to the house has ended. Each says what happened and offers the one thing that helps.
import { fill, h } from '../dom';
import { tr } from '../i18n';
import { makeRoom, takeTrouble } from '../own';
import { clearFull, onShare, share } from '../share';
import type { Ctx } from '../shell';
import { forgetOwn, onChange } from '../state';

export function mountAlerts(ctx: Ctx): void {
  const host = h('div', { class: 'alerts', role: 'alert' });
  document.body.append(host);
  let freed: string | undefined; let refused: string | undefined;
  const paint = (): void => {
    fill(host,
      share.full ? h('div', { class: 'alert' },
        h('p', null, h('strong', null, tr('No room for more pictures on this device.', 'Ya no caben más fotos en este dispositivo.')), ' ',
          freed ?? tr('The last picture was not kept. Lastseen can drop pictures of sightings that a newer sighting replaced; the entries themselves stay, and so does the newest picture of every thing.', 'La última foto no se guardó. Lastseen puede quitar fotos de avistamientos que uno más nuevo reemplazó; las entradas se quedan, y también la foto más reciente de cada cosa.')),
        h('div', { class: 'row-form' },
          h('button', { class: 'btn btn-main', type: 'button', onclick: () => {
            void makeRoom().then(bytes => {
              freed = bytes > 0 ? tr(`Freed ${(bytes / 1e6).toFixed(1)} MB. Take the picture again.`, `Se liberaron ${(bytes / 1e6).toFixed(1)} MB. Vuelve a tomar la foto.`)
                : tr('There was no old picture to drop. Free space on the device itself (other apps, downloads), then take the picture again.', 'No había fotos viejas que quitar. Libera espacio en el dispositivo (otras apps, descargas) y vuelve a tomar la foto.');
              paint();
            });
          } }, tr('Drop old pictures', 'Quitar fotos viejas')),
          h('button', { class: 'btn', type: 'button', onclick: () => { freed = undefined; clearFull(); } }, tr('Close', 'Cerrar')))) : null,
      share.revoked ? h('div', { class: 'alert' },
        h('p', null, h('strong', null, tr('Your access to this house has ended.', 'Tu acceso a esta casa terminó.')), ' ',
          tr('It answers nothing from now on. What this device already received is still stored here until you delete it.', 'Desde ahora ya no responde nada. Lo que este dispositivo ya recibió sigue guardado aquí hasta que lo borres.')),
        h('button', { class: 'btn btn-danger', type: 'button', onclick: () => { void forgetOwn().then(() => { share.revoked = false; paint(); ctx.go(''); }); } }, tr('Delete it from this device', 'Borrarla de este dispositivo'))) : null,
      // The house did not take a change (for a guest: a report outside what was opened to them). It is not in the record, and is said so.
      refused ? h('div', { class: 'alert' },
        h('p', null, h('strong', null, tr('That was not saved.', 'Eso no se guardó.')), ' ', tr('The house answered: ', 'La casa respondió: '), refused, '. ',
          tr('Nobody else has it, and it is no longer shown here.', 'Nadie más lo tiene, y ya no se muestra aquí.')),
        h('button', { class: 'btn', type: 'button', onclick: () => { refused = undefined; paint(); } }, tr('Close', 'Cerrar'))) : null);
    host.hidden = !share.full && !share.revoked && !refused;
  };
  onChange(() => { const t = takeTrouble(); if (t) { refused = t; paint(); } });
  onShare(paint); paint();
}
