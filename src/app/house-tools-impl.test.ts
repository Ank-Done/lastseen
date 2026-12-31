import { beforeEach, describe, expect, it } from 'vitest';
import type { Answer, Room, Thing } from '../model';
import { houseTools } from './house-tools-impl';
import type { ScreenPart } from './house-tools-impl';
import { setLang } from './i18n';
import { app, openDemo } from './state';

const seen: string[] = [];
const screen: ScreenPart = {
  showThing: (t: Thing, _a: Answer) => { seen.push(`thing:${t.id}`); },
  showRoom: (r: Room) => { seen.push(`room:${r.id}`); },
  openGuide: (t: Thing) => { seen.push(`guide:${t.id}`); },
  closeGuide: () => { seen.push('stop'); },
  cameraView: () => false,
};
const tools = houseTools(screen);
const as = (id: string): void => { app.book.meId = id; };

describe('the house as the agents get it', () => {
  beforeEach(() => { setLang('en'); openDemo(); seen.length = 0; });

  it('answers for the member on this device and for nobody else', async () => {
    as('marisol');
    expect((await tools.whereIs('t2')).state).toBe('measured');
    as('iker');
    expect(await tools.whereIs('t2')).toEqual({ state: 'unknown', reason: 'not-allowed' });
    const rights = await tools.myRights();
    expect(rights.member.id).toBe('iker');
    expect(rights.someRoomsHidden).toBe(true);
    expect(rights.rooms.some(r => r.id === 'r5')).toBe(false);
    expect(rights.house.demo).toBe(true);
    expect(rights.picturesToModel).toBe(false);
  });

  it('leaves private rooms out of every list', async () => {
    as('lupe');
    const rows = await tools.listThings();
    for (const r of rows) if (r.roomId) expect((await tools.myRights()).rooms.some(x => x.id === r.roomId)).toBe(true);
    const marks = await tools.listLandmarks();
    const mine = new Set((await tools.myRights()).rooms.map(r => r.id));
    for (const m of marks) expect(m.room && mine.has(m.room.id)).toBe(true);
    expect(JSON.stringify(rows) + JSON.stringify(marks)).not.toContain('r5');
  });

  it('gives the record newest first and says when part is withheld', async () => {
    as('marisol');
    const t = await tools.whoHadIt('t7', 3);
    expect(t.state).toBe('ok');
    if (t.state === 'ok') {
      expect(t.entries).toHaveLength(3);
      expect(t.entries[0]?.byName).toMatch(/Chema/);
      expect(t.entries.map(e => e.sighting.at)).toEqual([...t.entries.map(e => e.sighting.at)].sort((a, b) => b - a));
    }
    expect(await tools.whoHadIt('the piano')).toEqual({ state: 'unknown', reason: 'no-such-thing' });
  });

  it('moves the screen only for places this member may see', async () => {
    as('iker');
    expect((await tools.showOnMap({ thingId: 't2' })).ok).toBe(false);
    expect((await tools.showOnMap({ roomId: 'r5' })).ok).toBe(false);
    expect((await tools.startGuide('t2')).ok).toBe(false);
    expect(seen).toEqual([]);
    const g = await tools.startGuide('t1');
    expect(g.ok).toBe(true);
    if (g.ok) { expect(g.you.state).toBe('unknown'); expect(g.distance).toBeUndefined(); expect(g.view).toBe('map'); }
    expect((await tools.showOnMap({ roomId: 'r2' })).ok).toBe(true);
    expect(seen).toEqual(['guide:t1', 'room:r2']);
  });

  it('writes a report typed in words as estimated, signed by this member', async () => {
    as('iker');
    const before = app.book.sightings.length;
    const check = await tools.checkSighting({ thingId: 't5', what: 'left', roomId: 'r1' });
    expect(check.ok).toBe(true);
    if (check.ok) { expect(check.place?.how).toBe('by-hand'); expect(check.place?.doubt).toBeGreaterThan(0.35); expect(check.byName).toBe('Iker'); }
    expect(app.book.sightings.length).toBe(before);
    const done = await tools.reportSighting({ thingId: 't5', what: 'left', roomId: 'r1' });
    expect(done.ok).toBe(true);
    if (done.ok) expect(done.sighting.by).toEqual({ kind: 'member', id: 'iker' });
    expect(app.book.sightings.length).toBe(before + 1);
    expect((await tools.whereIs('t5')).state).toBe('estimated');
    expect((await tools.reportSighting({ thingId: 't5', what: 'left', roomId: 'r5' })).ok).toBe(false);
    expect((await tools.reportSighting({ thingId: 't5', what: 'seen' })).ok).toBe(false);
    expect((await tools.reportSighting({ thingId: 'nothing', what: 'took' })).ok).toBe(false);
  });
});
