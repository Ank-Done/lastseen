// Sharing a house between devices. One live link per page load (connecting a second time in the same page
// links badly: measured by src/circle), the owner's yes with six digits read aloud, and a file as the way out
// when two networks do not let the phones reach each other.
import { broadcastTransport, trysteroTransport } from '../circle';
import type { House, JoinAsk, LinkTrouble, Session, Transport, TrysteroJoin } from '../circle';
import { askYesNo, h } from './dom';
import { tr } from './i18n';

export const share = {
  /** A live link was started in this page. */
  linked: false,
  /** Names of members whose devices are linked right now. */
  peers: [] as string[],
  /** A sentence about why the link does not come up, when the transport said so. */
  trouble: undefined as string | undefined,
  /** Twenty seconds went by without anybody: time to offer the file. */
  slow: false,
  revoked: false,
  full: false,
};
const listeners = new Set<() => void>();
export const onShare = (f: () => void): (() => void) => { listeners.add(f); return () => listeners.delete(f); };
const tell = (): void => { for (const f of [...listeners]) f(); };

let pending: string | undefined;
/** The invitation this page was opened with, if any. It is taken out of the address at once. */
export function takeJoinFromAddress(): void {
  if (!/^#join=/.test(location.hash)) return;
  pending = location.href;
  history.replaceState(null, '', location.pathname + location.search + '#/circle');
}
export const pendingJoin = (): string | undefined => pending;
export const setPendingJoin = (text: string | undefined): void => { pending = text; };

function onTrouble(t: LinkTrouble): void {
  share.trouble = t.code === 'peer-connect-failed' ? tr('These two networks do not let the phones reach each other directly.', 'Estas dos redes no dejan que los celulares se alcancen directamente.')
    : t.code === 'relay-failed' ? tr('The meeting place cannot be reached from this network.', 'Desde esta red no se llega al punto de encuentro.')
    : share.trouble;
  if (share.trouble) tell();
}

let maker: Promise<() => Transport> | undefined;
/** The way to other devices. The library behind it is loaded only when a house is really shared. */
export function linkMaker(): Promise<() => Transport> {
  return (maker ??= import('trystero').then(m => () => trysteroTransport(m.joinRoom as unknown as TrysteroJoin, { onTrouble })));
}

const rightsWord = (r: string): string => r === 'guest' ? tr('a guest', 'visita') : r === 'owner' ? tr('an owner', 'dueña o dueño') : tr('a member', 'integrante');
const digits = (code: string): string => code.replace(/(\d{3})(?=\d)/g, '$1 ');

/** The owner's yes. Never automatic: the digits must be heard from the person who joins. */
function confirmJoin(a: JoinAsk): Promise<boolean> {
  return askYesNo(tr('Somebody wants to join', 'Alguien quiere entrar'), [
    h('p', null, h('strong', null, a.name), tr(` wants to join as ${rightsWord(a.rights)}. Their screen shows`, ` quiere entrar como ${rightsWord(a.rights)}. Su pantalla muestra`)),
    h('p', { class: 'digits', 'aria-label': a.code.split('').join(' ') }, digits(a.code)),
    h('p', null, tr('Ask them to read it to you. Same digits?', 'Pídele que te lo lea. ¿Son los mismos dígitos?')),
  ], tr('Yes, the same digits', 'Sí, son los mismos'), tr('No, do not let them in', 'No, que no entre'));
}

const sessions: Session[] = [];
const names = (): string[] => [...new Set(sessions.flatMap(s => s.peers().map(m => m.name)))].sort();

/** Listens to a house that was just opened on this device, and keeps a second tab of the same browser in step. */
export function watch(house: House): void {
  house.on('peers', () => { share.peers = names(); if (share.peers.length) { share.slow = false; share.trouble = undefined; } tell(); });
  house.on('revoked', () => { share.revoked = true; tell(); });
  house.on('full', () => { share.full = true; tell(); });
  sessions.push(house.connect(broadcastTransport(), { confirmJoin }));
  // A house with one person and no open invitation has nobody to reach: it stays off the network.
  void (async () => {
    const others = house.members().length > 1;
    const invited = house.member?.rights === 'owner' ? (await house.openInvites()).length > 0 : false;
    if (others || invited) await linkUp(house);
  })().catch(e => console.warn('the live link did not start', e));
}

let started = false;
/** Starts the live link, once per page load. */
export async function linkUp(house: House): Promise<void> {
  if (started) return;
  started = true;
  try {
    const make = await linkMaker();
    sessions.push(house.connect(make(), { confirmJoin }));
    share.linked = true;
    setTimeout(() => { if (!share.peers.length && house.members().length > 1) { share.slow = true; tell(); } }, 20_000);
  } catch (e) {
    console.warn('the live link did not start', e);
    share.trouble = tr('The part that links devices did not load on this network.', 'La parte que enlaza dispositivos no cargó en esta red.');
  }
  tell();
}

export function noteFull(): void { share.full = true; tell(); }
export function clearFull(): void { share.full = false; tell(); }
