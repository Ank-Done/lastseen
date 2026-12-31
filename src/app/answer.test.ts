import { describe, expect, it } from 'vitest';
import { answerFor, currentPlaces, findThings, maySeeRoom, member, seenParts, trail, wantsWho, whereIs, whoHadItLast } from './answer';
import { makeDemo } from './demo';

const now = Date.UTC(2026, 11, 30, 18);

describe('the demo house', () => {
  const book = makeDemo(now);

  it('is a furnished house with a family and a week of sightings', () => {
    expect(book.house.demo).toBe(true);
    expect(book.house.rooms.length).toBeGreaterThanOrEqual(6);
    expect(book.things.length).toBeGreaterThanOrEqual(8);
    expect(book.members.length).toBeGreaterThanOrEqual(3);
    expect(book.furniture.length).toBeGreaterThanOrEqual(15);
    const oldest = Math.min(...book.sightings.map(s => s.at));
    expect(now - oldest).toBeGreaterThan(4 * 86400_000);
    expect(now - oldest).toBeLessThan(8 * 86400_000);
    for (const s of book.sightings) {
      expect(s.at).toBeLessThanOrEqual(now);
      expect(book.things.some(t => t.id === s.thingId)).toBe(true);
      if (s.place?.roomId) expect(book.house.rooms.some(r => r.id === s.place?.roomId)).toBe(true);
    }
  });

  it('keeps every thing with a place inside the room it names', async () => {
    const { roomAt } = await import('./words');
    for (const s of book.sightings) if (s.place?.roomId) expect(roomAt(book.house.rooms, s.place.at[0], s.place.at[2])?.id, s.id).toBe(s.place.roomId);
  });
});

describe('answers', () => {
  const book = makeDemo(now);

  it('finds the keys in both languages, measured', () => {
    for (const q of ['where are the keys?', '¿Dónde están las llaves?', 'LLAVES']) {
      const a = whereIs(book, q, 'marisol', now);
      expect(a.state, q).toBe('measured');
      if (a.state === 'measured') { expect(a.thing.id).toBe('t1'); expect(a.last.place.doubt).toBeLessThanOrEqual(0.35); expect(a.room?.id).toBe('r1'); }
    }
  });

  it('never calls a by-hand place measured', () => {
    const a = whereIs(book, 'the remote', 'marisol', now);
    expect(a.state).toBe('estimated');
  });

  it('says with-somebody after a took', () => {
    const a = whereIs(book, 'umbrella', 'marisol', now);
    expect(a.state).toBe('with-somebody');
  });

  it('says unknown for what was never seen and for what does not exist', () => {
    expect(whereIs(book, 'passport', 'marisol', now)).toEqual({ state: 'unknown', reason: 'never-seen' });
    expect(whereIs(book, 'the piano', 'marisol', now)).toEqual({ state: 'unknown', reason: 'no-such-thing' });
    expect(findThings(book, 'piano')).toHaveLength(0);
  });

  it('hides a private room from everybody it is not for', () => {
    const bedroom = book.house.rooms.find(r => r.id === 'r5');
    expect(maySeeRoom(bedroom, member(book, 'marisol'), now)).toBe(true);
    expect(maySeeRoom(bedroom, member(book, 'iker'), now)).toBe(false);
    expect(maySeeRoom(bedroom, member(book, 'lupe'), now)).toBe(false);
    // The wallet's newest place is in that bedroom: others get "not allowed", never an older place.
    expect(whereIs(book, 'wallet', 'marisol', now).state).toBe('measured');
    expect(whereIs(book, 'wallet', 'iker', now)).toEqual({ state: 'unknown', reason: 'not-allowed' });
    expect(trail(book, 't2', 'iker', now).every(s => s.place?.roomId !== 'r5')).toBe(true);
    for (const row of currentPlaces(book, 'lupe', now)) {
      if (row.answer.state === 'measured' || row.answer.state === 'estimated') expect(maySeeRoom(row.answer.room, member(book, 'lupe'), now)).toBe(true);
    }
  });

  it('draws for each person only the rooms that are theirs to know', () => {
    const all = seenParts(book, 'marisol', now);
    expect(all.rooms).toHaveLength(book.house.rooms.length);
    const iker = seenParts(book, 'iker', now);
    expect(iker.rooms.some(r => r.id === 'r5')).toBe(false);
    expect(iker.furniture.some(f => f.roomId === 'r5')).toBe(false);
    expect(iker.rooms.length).toBe(book.house.rooms.length - 1);
    const lupe = seenParts(book, 'lupe', now);
    expect(lupe.rooms.map(r => r.id).sort()).toEqual(['r1', 'r2', 'r7']);
    for (const f of lupe.furniture) expect(['r1', 'r2', 'r7']).toContain(f.roomId);
    expect(lupe.doors.length).toBeLessThan(book.doors.length);
    expect(seenParts(book, 'lupe', now + 30 * 86400_000).rooms).toHaveLength(0);
  });

  it('tells nothing to a guest whose time is over', () => {
    const later = now + 30 * 86400_000;
    for (const t of book.things) expect(answerFor(book, t, 'lupe', later).state).toBe('unknown');
    expect(trail(book, 't1', 'lupe', later)).toHaveLength(0);
  });

  it('shows the answer to the little mystery in the trail', () => {
    const steps = trail(book, 't7', 'marisol', now);
    expect(steps.length).toBeGreaterThanOrEqual(4);
    expect(steps.map(s => s.at)).toEqual([...steps.map(s => s.at)].sort((a, b) => a - b));
    const last = whoHadItLast(book, 't7', 'marisol', now);
    expect(last?.by.id).toBe('chema');
    expect(steps.some(s => s.by.id === 'iker' && s.what === 'left')).toBe(true);
    const a = whereIs(book, 'scissors', 'marisol', now);
    expect(a.state === 'measured' || a.state === 'estimated').toBe(true);
    if (a.state === 'measured' || a.state === 'estimated') expect(a.room?.id).toBe('r3');
  });

  it('hears a question about who', () => {
    expect(wantsWho('Who had the scissors last?')).toBe(true);
    expect(wantsWho('¿Quién tuvo las tijeras?')).toBe(true);
    expect(wantsWho('where are the keys')).toBe(false);
  });
});
