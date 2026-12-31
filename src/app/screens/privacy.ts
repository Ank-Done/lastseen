// Privacy: what is stored where, and what the language model gets. Said plainly, with the switches beside the words.
import { giveFile, h } from '../dom';
import { tr } from '../i18n';
import type { Ctx, Screen } from '../shell';
import { backupOwn, restoreOwn } from '../own';
import { app, forgetOwn } from '../state';

/** What taking a person out does and does not do: said here and in the question before it is done. */
export const REMOVED_PERSON = (): string => tr("A person you remove gets nothing new and cannot write, but keeps everything their device had already received, and for two weeks they can still notice that some device of the house is online and see its network address.", "Una persona que sacas no recibe nada nuevo y no puede escribir, pero conserva todo lo que su dispositivo ya había recibido, y durante dos semanas todavía puede notar que algún dispositivo de la casa está en línea y ver su dirección de red.");

/** Pictures are never sent to a language model: no code of this site does it, so there is nothing to switch on. */
export const picturesToModel = (): boolean => false;

/** Brings a backup file back onto this device. Used here and where a first house is started. */
export function restoreForm(): HTMLElement {
  const file = h('input', { class: 'field', type: 'file', required: true, 'aria-label': tr('Backup file', 'Archivo de respaldo') });
  const pass = h('input', { class: 'field', type: 'password', required: true, autocomplete: 'off', placeholder: tr('Its passphrase', 'Su frase secreta'), 'aria-label': tr('Passphrase of the backup', 'Frase secreta del respaldo') });
  const out = h('p', { class: 'notice', role: 'status', hidden: true });
  return h('form', { class: 'row-form', onsubmit: (e: Event) => {
    e.preventDefault(); const f = file.files?.[0]; if (!f) return;
    out.hidden = false; out.textContent = tr('Opening the backup…', 'Abriendo el respaldo…');
    restoreOwn(f, pass.value).then(name => { out.textContent = tr(`“${name}” is back on this device. Opening it…`, `“${name}” está de vuelta en este dispositivo. Abriéndola…`); setTimeout(() => location.reload(), 900); },
      (err: unknown) => { const m = err instanceof Error ? err.message : ''; out.textContent = /made for one member/.test(m)
        ? tr('That file was made for one member, not a backup: open the house and take it in from Circle.', 'Ese archivo se hizo para una persona, no es un respaldo: abre la casa y recíbelo desde Círculo.')
        : tr('That did not open. Either the passphrase is not the one the backup was made with, or the file is not a Lastseen backup. Nothing was changed.', 'No abrió. O la frase secreta no es la del respaldo, o el archivo no es un respaldo de Lastseen. No se cambió nada.'); });
  } }, file, pass, h('button', { class: 'btn', type: 'submit' }, tr('Restore', 'Restaurar')), out);
}

function backupForm(): HTMLElement {
  const pass = h('input', { class: 'field', type: 'password', required: true, minLength: 8, autocomplete: 'new-password', placeholder: tr('A passphrase, 8 characters or more', 'Una frase secreta, 8 caracteres o más'), 'aria-label': tr('Passphrase for the backup', 'Frase secreta para el respaldo') });
  const out = h('p', { class: 'notice', role: 'status', hidden: true });
  return h('form', { class: 'row-form', onsubmit: (e: Event) => {
    e.preventDefault(); out.hidden = false;
    if (pass.value.length < 8) { out.textContent = tr('The passphrase needs 8 characters or more.', 'La frase secreta necesita 8 caracteres o más.'); pass.focus(); return; }
    out.textContent = tr('Making the backup…', 'Haciendo el respaldo…');
    backupOwn(pass.value).then(blob => giveFile(blob, `lastseen-backup-${new Date().toISOString().slice(0, 10)}.lastseen`))
      .then(() => { pass.value = ''; out.textContent = tr('Backup made. Keep the file and the passphrase apart: there is no way to recover a forgotten passphrase.', 'Respaldo hecho. Guarda el archivo y la frase secreta por separado: no hay forma de recuperar una frase olvidada.'); },
        () => { out.textContent = tr('The backup could not be made. Nothing was changed.', 'No se pudo hacer el respaldo. No se cambió nada.'); });
  } }, pass, h('button', { class: 'btn btn-main', type: 'submit' }, tr('Save a backup file', 'Guardar un archivo de respaldo')), out);
}

export function privacyScreen(ctx: Ctx): Screen {
  const el = h('div', { class: 'screen screen-privacy' });
  const usage = h('p', { class: 'hint' });
  void navigator.storage?.estimate?.().then(e => {
    if (e.usage !== undefined) usage.textContent = tr(`This site uses about ${(e.usage / 1e6).toFixed(1)} MB on this device.`, `Este sitio ocupa unos ${(e.usage / 1e6).toFixed(1)} MB en este dispositivo.`);
  }).catch(() => undefined);

  const item = (title: string, text: string): HTMLElement => h('div', { class: 'fact' }, h('h2', null, title), h('p', null, text));
  el.append(h('h1', null, tr('Privacy', 'Privacidad')),
    h('p', { class: 'lede' }, tr('A scan of a home is a sensitive thing. Here is where every part of it lives.', 'El escaneo de una casa es algo delicado. Aquí está dónde vive cada parte.')),
    item(tr('On this device', 'En este dispositivo'), tr('The rooms, the marks, your things, every sighting and every picture are kept in this browser’s storage on this device. There is no Lastseen account and no server of ours that holds a home.', 'Los cuartos, las marcas, tus cosas, cada avistamiento y cada foto se guardan en el almacenamiento de este navegador, en este dispositivo. No hay cuenta de Lastseen ni servidor nuestro que guarde una casa.')),
    item(tr('To your circle', 'A tu círculo'), tr('What you share travels encrypted from browser to browser, and only to people you added. A room that is not opened to somebody is never sent to their device.', 'Lo que compartes viaja cifrado de navegador a navegador, y solo a quienes agregaste. Un cuarto que no se le abrió a alguien nunca se envía a su dispositivo.')),
    // The three sentences below are the circle part's own words for what its code does.
    item(tr('What others can learn', 'Lo que otros pueden saber'), tr("To find each other, devices use public relay servers and an address helper (STUN) that are not ours: these learn each device’s network address and when it is online, and never what is in your house, which is encrypted before it leaves the device. People whose devices are linked learn each other’s network address, because the devices talk to each other directly.", "Para encontrarse, los dispositivos usan servidores públicos de enlace y un ayudante de direcciones (STUN) que no son nuestros: estos conocen la dirección de red de cada dispositivo y cuándo está en línea, y nunca lo que hay en tu casa, que se cifra antes de salir del dispositivo. Las personas cuyos dispositivos están enlazados conocen la dirección de red de la otra, porque los dispositivos se hablan directamente.")),
    item(tr('When you take somebody out', 'Cuando sacas a alguien'), REMOVED_PERSON()),
    item(tr('To the language model', 'Al modelo de lenguaje'), tr('The assistant works with a model and a key that you choose. It receives text facts only: names of things and rooms, distances, times, who reported. It answers from those results and nothing else. Pictures and the scan are never sent to the model. Without a key the app still answers by itself.', 'El asistente trabaja con el modelo y la llave que tú eliges. Recibe solo datos en texto: nombres de cosas y cuartos, distancias, horas, quién avisó. Responde con esos resultados y nada más. Las fotos y el escaneo nunca se envían al modelo. Sin llave, la app sigue respondiendo por sí sola.')),
    item(tr('Never', 'Nunca'), tr('No faces are recognised. “Who” is the person signed in on the phone that reported a sighting. Where you walk while being guided is not written down: it lives in memory and is gone when you close the page.', 'No se reconocen caras. “Quién” es la persona con sesión en el celular que avisó. Por dónde caminas mientras te guían no se anota: vive en la memoria y desaparece al cerrar la página.')),
    usage);

  if (app.demo) el.append(h('p', { class: 'notice' }, tr('You are looking at the demo house. It is made by code on every visit and nothing about it is stored.', 'Estás viendo la casa de demostración. Se construye con código en cada visita y no se guarda nada de ella.')));
  else {
    const btn = h('button', { class: 'btn btn-danger', type: 'button', onclick: () => {
      if (btn.dataset.sure !== 'yes') { btn.dataset.sure = 'yes'; btn.textContent = tr('Yes, delete it for good', 'Sí, borrarla para siempre'); return; }
      void forgetOwn().then(() => ctx.go(''));
    } }, tr('Delete my house from this device', 'Borrar mi casa de este dispositivo'));
    el.append(h('h2', null, tr('A backup', 'Un respaldo')),
      h('p', null, tr('One file with everything of this house on this device, pictures and this device’s keys included, locked with a passphrase you choose. The file together with the passphrase is you in this house: whoever has both can read and write as you.', 'Un archivo con todo lo de esta casa en este dispositivo, fotos y las llaves de este dispositivo incluidas, cerrado con una frase secreta que tú eliges. El archivo junto con la frase eres tú en esta casa: quien tenga los dos puede leer y escribir como tú.')),
      backupForm(),
      h('details', { class: 'file-way' }, h('summary', null, tr('Restore from a backup', 'Restaurar desde un respaldo')),
        h('p', null, tr('Entries and pictures of the backup are added to what is here; nothing on this device is lost.', 'Las entradas y fotos del respaldo se suman a lo que hay aquí; no se pierde nada de este dispositivo.')), restoreForm()),
      h('h2', null, tr('Delete', 'Borrar')), h('p', null, tr('Removes the rooms, marks, things and sightings of your house from this device. Copies that members of your circle already hold stay with them.', 'Quita de este dispositivo los cuartos, marcas, cosas y avistamientos de tu casa. Las copias que ya tienen las personas de tu círculo se quedan con ellas.')), btn);
  }
  return { el, stage: !ctx.phone };
}
