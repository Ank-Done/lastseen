// The house as the agents may use it, for the member who is looking at this device.
// The screen parts (guide, map, where the phone is) are the app's own. The reading and writing parts follow the
// same contract as src/circle and answer from the open book, with rights applied before a result exists.
import type { Answer, Place, Room, Sighting, Thing } from '../model';
import type {
  GuideStatus, HouseTools, Landmark, NewSighting, Refusal, RightsReport, SightingPreview, ThingRow, Trail, Whereabouts,
} from '../agent/house-tools';
import { answerFor, findThings, maySeeRoom, maySeeSighting, member, namesOf, norm, trail } from './answer';
import { byName } from './say';
import { picturesToModel } from './screens/privacy';
import { addSighting, app, me } from './state';
import { centre, roomAt } from './words';

/** What the screen has to do for the agents. The shell fills it. */
export interface ScreenPart {
  showThing(thing: Thing, answer: Answer): void;
  showRoom(room: Room): void;
  openGuide(thing: Thing, answer: Answer): void;
  closeGuide(): void;
  /** True when the guide screen is open with the camera view. */
  cameraView(): boolean;
}

/** When the phone's place was last measured from a wall mark (set by the Find screen). Memory only. */
export const lastFix: { at?: number; doubt?: number; how?: 'anchor' | 'match' | 'camera' } = {};

const refuse = (reason: string): Refusal => ({ ok: false, reason });
const yaw = (heading: number): [number, number, number, number] => [0, Math.sin((heading + Math.PI) / 2), 0, Math.cos((heading + Math.PI) / 2)];

function lookUp(text: string): Thing[] {
  const byId = app.book.things.find(t => t.id === text && !t.retired);
  return byId ? [byId] : findThings(app.book, text);
}

function whereabouts(): Whereabouts {
  if (lastFix.at === undefined) return { state: 'unknown', reason: app.book.house.anchors.some(a => a.pose) ? 'not-started' : 'no-anchor-in-view' };
  const p = app.person; const doubt = lastFix.doubt ?? 1;
  return {
    state: doubt <= 0.35 ? 'measured' : 'estimated', pose: { pos: [p.at[0], 1.5, p.at[1]], rot: yaw(p.heading) }, doubt,
    roomId: roomAt(app.book.house.rooms, p.at[0], p.at[1])?.id, ageMs: Date.now() - lastFix.at, how: lastFix.how ?? 'anchor',
  };
}

export function houseTools(screen: ScreenPart): HouseTools {
  const asker = (): string => me().id;
  const expired = (): boolean => { const m = me(); return m.until !== undefined && m.until < Date.now(); };

  const preview = (report: NewSighting): SightingPreview | Refusal => {
    if (expired()) return refuse('Your access to this house has ended.');
    const thing = app.book.things.find(t => t.id === report.thingId && !t.retired);
    if (!thing) return refuse('No thing with that id is registered in this house.');
    let place: Place | undefined; let room: Room | undefined;
    if (report.what !== 'took' && report.roomId) {
      room = app.book.house.rooms.find(r => r.id === report.roomId);
      if (!room || !maySeeRoom(room, me())) return refuse('That room is not known to you in this house.');
      const [x, z] = centre(room);
      // A room named in words is never a measured place: the doubt covers the room.
      const reach = Math.max(...room.floor.map(p => Math.hypot(p[0] - x, p[1] - z)));
      place = { at: [x, 0.8, z], doubt: Math.max(1, reach), how: 'by-hand', roomId: room.id };
    }
    if (report.what !== 'took' && !place) return refuse('Say which room it is in, or report that you have it with you.');
    return { ok: true, thing, what: report.what, byName: me().name, room, place, note: report.note?.slice(0, 200) };
  };

  return {
    async myRights(): Promise<RightsReport> {
      const m = me(); const rooms = app.book.house.rooms.filter(r => maySeeRoom(r, m));
      return {
        member: { id: m.id, name: m.name, rights: m.rights }, until: m.until,
        house: { id: app.book.house.id, name: app.book.house.name, demo: app.demo },
        rooms, someRoomsHidden: rooms.length < app.book.house.rooms.length,
        mayReportSightings: !expired(), mayRegisterThings: !expired() && m.rights !== 'guest', picturesToModel: picturesToModel(),
      };
    },

    async listThings(filter): Promise<ThingRow[]> {
      const q = filter?.text ? norm(filter.text) : '';
      const rows: ThingRow[] = [];
      for (const thing of app.book.things) {
        if (thing.retired) continue;
        if (q && !namesOf(app.book, thing).some(n => n.includes(q) || q.includes(n))) continue;
        const a = answerFor(app.book, thing, asker());
        // A thing whose newest entry is hidden is listed as unknown, with nothing else about it.
        const seen = trail(app.book, thing.id, asker());
        rows.push({
          thing, state: a.state,
          roomId: a.state === 'measured' || a.state === 'estimated' ? a.last.place.roomId : undefined,
          lastAt: a.state === 'unknown' || a.state === 'ask-which' ? undefined : seen[seen.length - 1]?.at,
        });
      }
      return rows;
    },

    async whereIs(text): Promise<Answer> {
      const found = lookUp(text);
      if (found.length === 0) return { state: 'unknown', reason: 'no-such-thing' };
      if (found.length > 1) return { state: 'ask-which', candidates: found };
      return answerFor(app.book, found[0] as Thing, asker());
    },

    async whoHadIt(text, limit = 5): Promise<Trail> {
      const found = lookUp(text);
      if (found.length === 0) return { state: 'unknown', reason: 'no-such-thing' };
      if (found.length > 1) return { state: 'ask-which', candidates: found };
      const thing = found[0] as Thing;
      const all = app.book.sightings.filter(s => s.thingId === thing.id);
      if (all.length === 0) return { state: 'unknown', reason: 'never-seen' };
      const seen = trail(app.book, thing.id, asker()).reverse();
      if (seen.length === 0) return { state: 'unknown', reason: 'not-allowed' };
      const n = Math.max(1, Math.min(20, Math.floor(limit) || 5));
      return {
        state: 'ok', thing, withheld: seen.length < all.length,
        entries: seen.slice(0, n).map((sighting: Sighting) => ({
          sighting, byName: byName(app.book, sighting),
          room: app.book.house.rooms.find(r => r.id === sighting.place?.roomId),
        })),
      };
    },

    async listLandmarks(): Promise<Landmark[]> {
      const m = member(app.book, asker()); const out: Landmark[] = [];
      for (const a of app.book.house.anchors) {
        if (!a.pose) continue;
        const room = roomAt(app.book.house.rooms, a.pose.pos[0], a.pose.pos[2]);
        if (!maySeeRoom(room, m)) continue;
        out.push({ id: a.id, name: a.name, at: a.pose.pos, room });
      }
      for (const f of app.book.furniture) {
        const room = app.book.house.rooms.find(r => r.id === f.roomId);
        if (!maySeeRoom(room, m)) continue;
        out.push({ id: f.id, name: f.name.en, at: [(f.min[0] + f.max[0]) / 2, f.max[1], (f.min[2] + f.max[2]) / 2], room });
      }
      return out;
    },

    async whereAmI(): Promise<Whereabouts> { return whereabouts(); },

    async checkSighting(report): Promise<SightingPreview | Refusal> { return preview(report); },

    async reportSighting(report): Promise<{ ok: true; sighting: Sighting } | Refusal> {
      const p = preview(report);
      if (!p.ok) return p;
      const sighting = addSighting({ thingId: p.thing.id, at: Date.now(), by: { kind: 'member', id: asker() }, what: p.what, place: p.place, note: p.note });
      return { ok: true, sighting };
    },

    async startGuide(thingId): Promise<GuideStatus | Refusal> {
      const thing = app.book.things.find(t => t.id === thingId && !t.retired);
      if (!thing) return refuse('No thing with that id is registered in this house.');
      const a = answerFor(app.book, thing, asker());
      if (a.state !== 'measured' && a.state !== 'estimated') {
        return refuse(a.state === 'with-somebody' ? 'Somebody reported taking it; there is no place to guide to.' : 'No place is known for it that you may see.');
      }
      if (!maySeeSighting(app.book, a.last, me())) return refuse('No place is known for it that you may see.');
      screen.openGuide(thing, a);
      const you = whereabouts();
      const p = app.person; const t = a.last.place.at;
      return {
        ok: true, thing, target: a.last.place, targetRoom: a.room, you,
        distance: you.state === 'unknown' ? undefined : Math.round(Math.hypot(t[0] - p.at[0], t[2] - p.at[1]) * 10) / 10,
        view: screen.cameraView() ? 'camera' : 'map',
      };
    },

    async stopGuide(): Promise<{ ok: true }> { screen.closeGuide(); return { ok: true }; },

    async showOnMap(target): Promise<{ ok: true; shown: 'thing' | 'room'; room?: Room } | Refusal> {
      if ('thingId' in target) {
        const thing = app.book.things.find(t => t.id === target.thingId && !t.retired);
        if (!thing) return refuse('No thing with that id is registered in this house.');
        const a = answerFor(app.book, thing, asker());
        if (a.state !== 'measured' && a.state !== 'estimated') return refuse('No place is known for it that you may see.');
        screen.showThing(thing, a);
        return { ok: true, shown: 'thing', room: a.room };
      }
      const room = app.book.house.rooms.find(r => r.id === target.roomId);
      if (!room || !maySeeRoom(room, me())) return refuse('That room is not known to you in this house.');
      screen.showRoom(room);
      return { ok: true, shown: 'room', room };
    },
  };
}
