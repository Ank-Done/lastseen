// Circle: who is in, what each one may see, and when access ends. Nobody watches unseen: every room lists its
// viewers. For your own house this is also where people come in (a link or its QR code, six digits read aloud,
// the owner's yes), where the link between devices is told in plain words, and where the file lives that
// carries the house when two networks will not connect.
import type { Member, Room } from '../../model';
import type { Invite, InviteOptions } from '../../circle';
import { maySeeRoom } from '../answer';
import { askYesNo, fill, giveFile, h, more } from '../dom';
import { tr } from '../i18n';
import { housesHere, ownHouse, pickHouse, refill } from '../own';
import { REMOVED_PERSON } from './privacy';
import { qrSvg } from '../ports';
import { linkUp, onShare, pendingJoin, setPendingJoin, share } from '../share';
import type { Ctx, Screen } from '../shell';
import { app, changed, hasOwn, joinHouse, me, onChange, saveOwn } from '../state';
import { roomName } from '../words';
import { rightsWord } from './home';

const day = (at: number): string => new Date(at).toLocaleDateString(tr('en-GB', 'es-MX'), { weekday: 'long', day: 'numeric', month: 'long' });
const hour = (at: number): string => new Date(at).toLocaleString(tr('en-GB', 'es-MX'), { weekday: 'long', hour: '2-digit', minute: '2-digit' });
const fileName = (name: string, kind: string): string => `lastseen-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'house'}.${kind}`;
const JOIN_COLOURS = ['#1f6fb5', '#2d7d5a', '#d98e04', '#6b3fa0', '#b5532d', '#0f8f8f'];

/** A sentence to show once the screen has been drawn again (after a file was taken in). */
let toSay: string | undefined;

/** The invitation made in this page. It works once, so it is forgotten when somebody new is in. */
let made: { invite: Invite; members: number; rights: string } | undefined;

/** The screen of somebody who opened an invitation link. */
function joinPart(ctx: Ctx, text: string): HTMLElement {
  const name = h('input', { class: 'field', type: 'text', required: true, placeholder: tr('Your name', 'Tu nombre'), 'aria-label': tr('Your name', 'Tu nombre'), autocomplete: 'given-name' });
  const out = h('div', { class: 'join-out', role: 'status', 'aria-live': 'polite' });
  const btn = h('button', { class: 'btn btn-main', type: 'submit' }, tr('Ask to come in', 'Pedir entrar'));
  const form = h('form', { class: 'row-form', onsubmit: (e: Event) => {
    e.preventDefault(); const mine = name.value.trim(); if (!mine) { name.focus(); return; }
    btn.disabled = true; name.disabled = true;
    fill(out, h('p', null, tr('Looking for the device that invited you…', 'Buscando el dispositivo que te invitó…')));
    joinHouse(text, mine, JOIN_COLOURS[Math.floor(Math.random() * JOIN_COLOURS.length)] as string, code => fill(out,
      h('p', null, tr('Read these digits to the person who invited you:', 'Léele estos dígitos a quien te invitó:')),
      h('p', { class: 'digits', 'aria-label': code.split('').join(' ') }, code.replace(/(\d{3})(?=\d)/g, '$1 ')),
      h('p', { class: 'hint' }, tr('Waiting for them to say yes. Keep this page open.', 'Esperando a que diga que sí. Deja esta página abierta.'))))
      .then(() => { setPendingJoin(undefined); ctx.go(''); }, (err: unknown) => {
        btn.disabled = false; name.disabled = false;
        fill(out, h('p', { class: 'notice' }, sentence(err), ' ', tr('To try again, reload this page with the same link while the other person keeps theirs open, or ask for a new invitation.', 'Para intentar otra vez, recarga esta página con el mismo enlace mientras la otra persona deja la suya abierta, o pide una invitación nueva.')));
      });
  } }, name, btn);
  return h('div', { class: 'join' },
    h('h1', null, tr('You were invited to a house', 'Te invitaron a una casa')),
    h('p', { class: 'lede' }, tr('Say who you are. The person who invited you will see your name and six digits, and lets you in when you read them the same digits.', 'Di quién eres. Quien te invitó verá tu nombre y seis dígitos, y te deja entrar cuando le leas los mismos dígitos.')),
    hasOwn() ? h('p', { class: 'hint' }, tr('This device already keeps a house. It stays here; you can go back to it from My house.', 'Este dispositivo ya guarda una casa. Se queda aquí; puedes volver a ella desde Mi casa.')) : null,
    form, out,
    h('p', null, h('button', { class: 'link', type: 'button', onclick: () => { setPendingJoin(undefined); ctx.refresh(); } }, tr('Not now', 'Ahora no'))));
}

/** What went wrong, as the record says it, in a sentence that starts with a capital. */
function sentence(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err);
  const es: [RegExp, string][] = [
    [/no longer valid/, 'Esta invitación ya no sirve; pide una nueva.'], [/already in that house/, 'Este dispositivo ya está en esa casa.'],
    [/nobody answered/, 'Nadie respondió a la invitación.'], [/another house/, 'Este archivo es de otra casa.'], [/another member/, 'Este archivo se hizo para otra persona.'],
    [/is a backup/, 'Este archivo es un respaldo: restáuralo desde Privacidad.'], [/cannot be opened/, 'Este archivo no se puede abrir en este dispositivo.'],
    [/not made by a member/, 'El archivo no lo hizo alguien de esta casa.'], [/only an owner/, 'Solo quien es dueña o dueño de la casa puede hacer eso.'],
  ];
  const hit = es.find(([re]) => re.test(m));
  return tr(m.charAt(0).toUpperCase() + m.slice(1) + (/[.!?]$/.test(m) ? '' : '.'), hit ? hit[1] : 'No se pudo: ' + m + '.');
}

export function circleScreen(ctx: Ctx): Screen {
  const el = h('div', { class: 'screen screen-circle' });
  const asked = pendingJoin();
  if (asked) { el.append(joinPart(ctx, asked)); return { el, stage: !ctx.phone }; }

  const book = app.book; const mine = me(); const owner = mine.rights === 'owner';
  const house = app.demo ? undefined : ownHouse();
  const until = (m: Member): string => m.until === undefined ? '' : m.until < Date.now()
    ? tr('access has ended', 'su acceso ya terminó') : tr(`access ends ${day(m.until)}`, `su acceso termina el ${day(m.until)}`);
  const out = h('p', { class: 'notice', role: 'status', hidden: true });
  const say = (text: string): void => { out.hidden = false; out.textContent = text; };
  const fail = (err: unknown): void => say(sentence(err));
  if (toSay) { say(toSay); toSay = undefined; }

  // ---------- people ----------
  const remove = async (m: Member): Promise<void> => {
    if (!house) return;
    const yes = await askYesNo(tr(`Take ${m.name} out of the house?`, `¿Sacar a ${m.name} de la casa?`), [
      h('p', null, REMOVED_PERSON()),
    ], tr(`Take ${m.name} out`, `Sacar a ${m.name}`), tr('Keep', 'Dejar'), true);
    if (!yes) return;
    try { await house.revoke(m.id); changed(); ctx.refresh(); } catch (e) { fail(e); }
  };
  const endDate = (m: Member): HTMLElement => {
    const d = h('input', { class: 'field field-date', type: 'date', value: m.until ? new Date(m.until - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10) : '',
      'aria-label': tr(`Last day of ${m.name}'s access`, `Último día de acceso de ${m.name}`), onchange: () => {
        const at = d.value ? new Date(d.value + 'T23:59:59').getTime() : undefined;
        house?.setMember(m.id, { until: at }).then(() => { changed(); ctx.refresh(); }, fail);
      } });
    return h('label', { class: 'mini' }, tr('until ', 'hasta '), d);
  };
  const fileFor = (m: Member): HTMLElement => h('button', { class: 'btn btn-small', type: 'button', onclick: () => {
    house?.exportFor(m.id).then(b => giveFile(b, fileName(`${book.house.name}-for-${m.name}`, 'lastseen')), fail);
  } }, tr(`File for ${m.name}`, `Archivo para ${m.name}`));
  const people = h('ul', { class: 'people' });
  const paintPeople = (): void => fill(people, book.members.map(m => h('li', null,
    h('span', { class: 'who-dot', style: { background: m.colour }, 'aria-hidden': 'true' }),
    h('strong', null, m.name || tr('You', 'Tú')), ' ', h('span', { class: 'person-rights' }, rightsWord(m.rights), m.until !== undefined ? `, ${until(m)}` : ''),
    m.id === mine.id ? h('span', { class: 'person-you' }, tr(' (this device)', ' (este dispositivo)')) : null,
    house && m.id !== mine.id && share.peers.includes(m.name) ? h('span', { class: 'person-on' }, tr(' linked now', ' enlazado ahora')) : null,
    house && owner && m.id !== mine.id ? h('div', { class: 'person-tools' },
      m.rights === 'guest' ? endDate(m) : null,
      h('button', { class: 'link link-danger', type: 'button', onclick: () => void remove(m) }, tr('Take out', 'Sacar'))) : null,
    // A guest whose last day has passed gets nothing, but is still in the house until somebody takes them out.
    house && owner && m.id !== mine.id && m.until !== undefined && m.until < Date.now() ? h('p', { class: 'notice person-over' },
      tr(`${m.name}'s last day has passed. They get nothing any more, but their device can still notice when a device of the house is online, until you take them out. `, `El último día de ${m.name} ya pasó. Ya no recibe nada, pero su dispositivo todavía puede notar cuándo hay un dispositivo de la casa en línea, hasta que lo saques. `),
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => void remove(m) }, tr(`Take ${m.name} out`, `Sacar a ${m.name}`))) : null)));
  paintPeople();

  // ---------- the link, in plain words ----------
  const status = h('p', { class: 'link-status', role: 'status', 'aria-live': 'polite' });
  const fileBox = h('details', { class: 'file-way' });
  const others = book.members.filter(m => m.id !== mine.id);
  const paintStatus = (): void => {
    if (!house) return;
    const on = share.peers.length > 0;
    status.className = `link-status${on ? ' is-on' : ''}`;
    fill(status, h('span', { class: 'link-ring', 'aria-hidden': 'true' }),
      share.revoked ? tr('Your access to this house has ended.', 'Tu acceso a esta casa terminó.')
      : on ? tr(`Linked with ${share.peers.join(', ')}.`, `Enlazado con ${share.peers.join(', ')}.`)
      : others.length === 0 && !share.linked ? tr('Only this device is in the house. Nothing leaves it until you invite somebody.', 'Solo este dispositivo está en la casa. Nada sale de aquí hasta que invites a alguien.')
      : tr('Nobody else is online: what you add is kept and sent when they are.', 'No hay nadie más en línea: lo que agregues se guarda y se envía cuando lo estén.'),
      share.trouble ? h('span', { class: 'link-trouble' }, ' ', share.trouble) : null,
      !on && share.slow && !share.trouble ? h('span', { class: 'link-trouble' }, ' ', tr('No link after 20 seconds. Reloading the page tries again; the file below always works.', 'Sin enlace después de 20 segundos. Recargar la página lo intenta de nuevo; el archivo de abajo siempre funciona.')) : null);
    if ((share.trouble || share.slow) && !on) fileBox.open = true;
    paintPeople();
  };

  // ---------- the file: the way that always works ----------
  const takeFile = h('input', { type: 'file', class: 'sr-only', id: 'house-file', onchange: () => {
    const f = takeFile.files?.[0]; if (!f || !house) return;
    house.importFrom(f).then(r => {
      toSay = r.entries + r.pictures === 0 ? tr('The file was read: this device already had everything in it.', 'El archivo se leyó: este dispositivo ya tenía todo lo que trae.')
        : tr(`Taken in: ${r.entries} new entries, ${r.pictures} pictures.`, `Recibido: ${r.entries} entradas nuevas, ${r.pictures} fotos.`);
      changed(); ctx.refresh();
    }, fail);
  } });
  if (house) fill(fileBox,
    h('summary', null, tr('Send the house as a file instead', 'Mejor enviar la casa como archivo')),
    others.length ? h('p', null, tr('The file is encrypted and only the device of the person it is made for can open it. Send it any way you like.', 'El archivo va cifrado y solo lo puede abrir el dispositivo de la persona para quien se hace. Envíalo como quieras.')) : null,
    others.length ? h('p', { class: 'hint' }, owner
      ? tr('Somebody whose device was off for more than two weeks after a person was taken out does not find the house by itself any more. Give them their file: once they open it, their device finds the house again.', 'Alguien cuyo dispositivo estuvo apagado más de dos semanas después de que se sacó a una persona ya no encuentra la casa por sí solo. Dale su archivo: al abrirlo, su dispositivo vuelve a encontrar la casa.')
      : tr('Was this device off for more than two weeks? If somebody was taken out meanwhile, it does not find the house by itself any more. Ask the owner for your file and open it here: then it finds the house again.', '¿Este dispositivo estuvo apagado más de dos semanas? Si mientras tanto se sacó a alguien, ya no encuentra la casa por sí solo. Pide tu archivo a quien es dueño y ábrelo aquí: así vuelve a encontrarla.')) : null,
    others.length ? h('div', { class: 'row-form' }, others.map(fileFor)) : h('p', { class: 'hint' }, tr('A file is made for one person who is already in the house. Invite them first.', 'Un archivo se hace para una persona que ya está en la casa. Primero invítala.')),
    takeFile, h('label', { class: 'btn', for: 'house-file', tabIndex: 0, role: 'button', onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); takeFile.click(); } } }, tr('Open a file somebody sent me', 'Abrir un archivo que me enviaron')));

  // ---------- inviting ----------
  const inviteBox = h('section', { class: 'invite' });
  const paintInvite = (): void => {
    if (!house || !owner) return;
    if (made && (made.members !== book.members.length || made.invite.expires < Date.now())) made = undefined;
    if (made) {
      const link = made.invite.link;
      const field = h('input', { class: 'field field-link', type: 'text', readOnly: true, value: link, 'aria-label': tr('Invitation link', 'Enlace de invitación'), onfocus: () => field.select() });
      const copied = h('span', { class: 'hint', role: 'status' });
      const qr = h('div', { class: 'invite-qr', role: 'img', 'aria-label': tr('QR code of the invitation link', 'Código QR del enlace de invitación') }); qr.innerHTML = qrSvg(link);
      const canShare = typeof navigator.share === 'function';
      fill(inviteBox, h('h2', null, tr('Invitation ready', 'Invitación lista')),
        h('div', { class: 'invite-made' }, qr, h('div', null,
          h('p', null, tr(`They scan this with their phone's camera, or you send them the link. They come in as ${made.rights}.`, `Que lo escanee con la cámara de su celular, o envíale el enlace. Entra como ${made.rights}.`)),
          h('p', { class: 'hint' }, tr(`Works once, until ${hour(made.invite.expires)}. Keep this page open until they are in: you will be asked to compare six digits.`, `Sirve una vez, hasta el ${hour(made.invite.expires)}. Deja esta página abierta hasta que entre: se te pedirá comparar seis dígitos.`)))),
        h('div', { class: 'invite-send' },
          h('div', { class: 'row-form' }, field,
            h('button', { class: 'btn', type: 'button', onclick: () => { void navigator.clipboard?.writeText(link).then(() => { copied.textContent = tr('Copied.', 'Copiado.'); }, () => { field.focus(); field.select(); }); } }, tr('Copy', 'Copiar')),
            canShare ? h('button', { class: 'btn', type: 'button', onclick: () => { void navigator.share({ url: link, title: 'Lastseen' }).catch(() => undefined); } }, tr('Send', 'Enviar')) : null, copied),
          h('button', { class: 'link', type: 'button', onclick: () => { made = undefined; paintInvite(); } }, tr('Make another one', 'Hacer otra'))));
      return;
    }
    let rights: 'member' | 'guest' = 'member';
    const guestPart = h('div', { class: 'guest-part', hidden: true });
    const roomBoxes = book.house.rooms.map(r => ({ r, box: h('input', { type: 'checkbox' }) }));
    const thingBoxes = book.things.filter(t => !t.retired).map(t => ({ t, box: h('input', { type: 'checkbox' }) }));
    const last = h('input', { class: 'field field-date', type: 'date', 'aria-label': tr('Last day of access', 'Último día de acceso') });
    fill(guestPart,
      h('p', { class: 'mini-title' }, tr('Rooms the guest may see', 'Cuartos que la visita puede ver')),
      roomBoxes.length ? h('div', { class: 'ticks' }, roomBoxes.map(x => h('label', null, x.box, ' ', roomName(book, x.r)))) : h('p', { class: 'hint' }, tr('No rooms yet.', 'Aún no hay cuartos.')),
      h('p', { class: 'mini-title' }, tr('Things the guest may ask about', 'Cosas por las que la visita puede preguntar')),
      thingBoxes.length ? h('div', { class: 'ticks' }, thingBoxes.map(x => h('label', null, x.box, ' ', x.t.name))) : h('p', { class: 'hint' }, tr('No things yet.', 'Aún no hay cosas.')),
      h('label', { class: 'mini' }, tr('Last day of access (empty: no end) ', 'Último día de acceso (vacío: sin fin) '), last));
    const pick = (value: 'member' | 'guest', title: string, text: string): HTMLElement => h('label', { class: 'choice' },
      h('input', { type: 'radio', name: 'invite-rights', checked: value === rights, onchange: () => { rights = value; guestPart.hidden = value !== 'guest'; } }),
      h('span', null, h('strong', null, title), h('br'), text));
    fill(inviteBox, h('h2', null, tr('Invite somebody', 'Invitar a alguien')),
      h('fieldset', { class: 'choices' }, h('legend', { class: 'sr-only' }, tr('What they may do', 'Qué podrá hacer')),
        pick('member', tr('Member', 'Integrante'), tr('Sees every room that is not closed to them, reports sightings and registers things.', 'Ve todos los cuartos que no se le hayan cerrado, avisa de avistamientos y registra cosas.')),
        pick('guest', tr('Guest', 'Visita'), tr('Sees only the rooms and things you tick, until the day you set.', 'Ve solo los cuartos y las cosas que marques, hasta el día que pongas.'))),
      guestPart,
      h('button', { class: 'btn btn-main', type: 'button', onclick: () => {
        const o: InviteOptions = { rights };
        if (rights === 'guest') {
          o.rooms = roomBoxes.filter(x => x.box.checked).map(x => x.r.id); o.things = thingBoxes.filter(x => x.box.checked).map(x => x.t.id);
          if (last.value) o.until = new Date(last.value + 'T23:59:59').getTime();
        }
        // The address without its '#…' part: the invitation is added after a '#', which browsers do not send to servers.
        house.invite(o, location.origin + location.pathname + location.search).then(async invite => {
          made = { invite, members: book.members.length, rights: rights === 'guest' ? tr('a guest', 'visita') : tr('a member', 'integrante') };
          paintInvite(); await linkUp(house); paintStatus();
        }, fail);
      } }, tr('Make the invitation', 'Hacer la invitación')));
  };

  // ---------- rooms ----------
  // With a real house open, the house itself says who sees a room (its gate decides, for guests by their own list of
  // rooms); the demo has no house and keeps the small rule.
  const sees = (r: Room): Member[] => (house ? house.whoSees({ roomId: r.id }) : book.members.filter(m => maySeeRoom(r, m)));
  const rooms = h('ul', { class: 'room-rights' }, (house ? book.house.rooms : book.house.rooms.filter(r => maySeeRoom(r, mine))).map(r => {
    const viewers = sees(r);
    const line = h('li', null, h('strong', null, roomName(book, r)), h('span', null, tr(' can be seen by ', ' lo pueden ver '), viewers.map(v => v.name || tr('you', 'tú')).join(', ') || tr('nobody', 'nadie'), '.'));
    if (owner && !app.demo) line.append(h('div', { class: 'chips' }, book.members.filter(m => m.rights !== 'owner').map(m => {
      const on = viewers.some(x => x.id === m.id);
      return h('button', { class: 'chip', type: 'button', 'aria-pressed': String(on), onclick: () => { void toggle(r, m, !on).then(() => ctx.refresh(), fail); } }, m.name, m.rights === 'guest' ? tr(' (guest)', ' (visita)') : '');
    })));
    return line;
  }));
  const toggle = async (r: Room, m: Member, on: boolean): Promise<void> => {
    if (house && m.rights === 'guest') {
      // A guest has a list of rooms of their own: the whole list is written at once, by the house.
      const ids = new Set(book.house.rooms.filter(x => sees(x).some(v => v.id === m.id)).map(x => x.id));
      if (on) ids.add(r.id); else ids.delete(r.id);
      await house.setGuestRooms(m.id, [...ids]); refill(); return;
    }
    const now = new Set(sees(r).map(x => x.id));
    if (on) now.add(m.id); else now.delete(m.id);
    r.onlyFor = [...now]; saveOwn(); changed();
  };

  more(el, h('h1', null, tr('Circle', 'Círculo')),
    h('p', { class: 'lede' }, tr('The people who share this house. Each one sees only the rooms opened to them, and a sighting is signed by whoever reported it.', 'Las personas que comparten esta casa. Cada quien ve solo los cuartos que se le abrieron, y cada avistamiento va firmado por quien lo reportó.')),
    house ? status : null, people, out);
  if (house) { paintStatus(); paintInvite(); more(el, owner ? inviteBox : null, fileBox); }
  el.append(h('h2', null, tr('Who can see each room', 'Quién puede ver cada cuarto')),
    h('p', { class: 'hint' }, tr('Everybody in the circle can read this list, so nobody watches a room unseen. A room that is not opened to you does not appear here at all.', 'Todas las personas del círculo pueden leer esta lista, así nadie mira un cuarto a escondidas. Un cuarto que no se te abrió no aparece aquí.')),
    book.house.rooms.length ? rooms : h('p', { class: 'empty' }, tr('No rooms yet. Draw them in My house.', 'Aún no hay cuartos. Dibújalos en Mi casa.')));

  if (app.demo) {
    el.append(h('p', { class: 'notice' }, tr('In the demo you can look as each person from the Ask screen: as Tía Lupe, the guest, the bedrooms and what lies in them do not exist. Inviting real people starts once you have a house of your own, in My house.', 'En la demostración puedes ver como cada persona desde la pantalla Preguntar: como la tía Lupe, la visita, las recámaras y lo que hay en ellas no existen. Invitar a personas reales empieza cuando tengas tu propia casa, en Mi casa.')));
  } else {
    const list = h('div', { class: 'houses-here' }); el.append(list);
    void housesHere().then(all => { if (all.length > 1) fill(list, h('h2', null, tr('Houses on this device', 'Casas en este dispositivo')),
      h('ul', { class: 'mark-list' }, all.map(x => h('li', null, h('strong', null, x.name), x.open ? tr(' (open now)', ' (abierta ahora)') : [' ', h('button', { class: 'link', type: 'button', onclick: () => pickHouse(x.id) }, tr('Show this one', 'Mostrar esta'))])))); });
  }
  // Somebody came in, was taken out, or went on or off line: the lists follow without losing what is being typed.
  let members = book.members.length;
  const offShare = onShare(paintStatus);
  const offChange = onChange(() => { if (app.book.members.length !== members) { members = app.book.members.length; ctx.refresh(); } });
  return { el, stage: !ctx.phone, leave: () => { offShare(); offChange(); } };
}
