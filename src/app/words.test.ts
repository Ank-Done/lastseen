import { describe, expect, it } from 'vitest';
import { makeDemo } from './demo';
import { setLang } from './i18n';
import { floorOf } from '../see/place';
import { aboveFloor, bearing, directionWords, guideWords, inside, placeWords, roomAt, roomOf, steps } from './words';

describe('words for places and ways', () => {
  const book = makeDemo(Date.UTC(2026, 11, 30, 18));

  it('knows which room a point is in', () => {
    expect(roomAt(book.house.rooms, 1, 1)?.id).toBe('r1');
    expect(roomAt(book.house.rooms, 6, 1)?.id).toBe('r2');
    expect(roomAt(book.house.rooms, 40, 40)).toBeUndefined();
    expect(inside([[0, 0], [2, 0], [2, 2], [0, 2]], 1, 1)).toBe(true);
    expect(inside([[0, 0], [2, 0], [2, 2], [0, 2]], 3, 1)).toBe(false);
  });

  it('turns a bearing into the right side', () => {
    // Heading 0 looks along +z; positive bearing is to the left.
    const p = { at: [0, 0] as [number, number], heading: 0 };
    expect(Math.abs(bearing(p, [0, 0, 5]))).toBeLessThan(1e-9);
    expect(Math.abs(Math.abs(bearing(p, [0, 0, -5])) - Math.PI)).toBeLessThan(1e-9);
    const left = bearing(p, [5, 0, 0]), right = bearing(p, [-5, 0, 0]);
    expect(left * right).toBeLessThan(0);
    setLang('en');
    expect(directionWords(0)).toMatch(/ahead/i);
    expect(directionWords(Math.PI)).toMatch(/behind/i);
    expect(directionWords(left)).not.toBe(directionWords(right));
  });

  it('counts steps of about 0.7 m', () => {
    setLang('en');
    expect(steps(2.1)).toMatch(/3|three/i);
    setLang('es');
    expect(steps(2.1)).toMatch(/3|tres/i);
  });

  it('measures height from the floor of the room, also upstairs', () => {
    setLang('en');
    const two = makeDemo(Date.UTC(2026, 11, 30, 18));
    const up = { id: 'estudio', name: 'Estudio', floor: [[0, 0], [5, 0], [5, 4.5], [0, 4.5]] as [number, number][], level: 1, height: 2.5 };
    two.house.rooms.push(up);
    const floor = floorOf(up);
    expect(floor).toBeCloseTo(2.8);
    const at: [number, number, number] = [4.2, floor + 0.9, 3.9];
    expect(roomOf(two.house.rooms, at)?.id).toBe('estudio');
    expect(roomOf(two.house.rooms, [4.2, 0.9, 3.9])?.id).toBe('r1');
    expect(aboveFloor(two, at)).toBeCloseTo(0.9);
    expect(placeWords(two, at, undefined)).toMatch(/hip height/);
    expect(placeWords(two, at, undefined)).not.toMatch(/above your head/);
  });

  it('says a way in both languages and never as bare numbers only', () => {
    const keys = [2.42, 0.9, 0.24] as [number, number, number];
    setLang('en');
    const en = guideWords(book, { at: [2.4, 3], heading: 0 }, keys, 0.12);
    expect(en).toMatch(/behind/i);
    setLang('es');
    const es = guideWords(book, { at: [2.4, 3], heading: 0 }, keys, 0.12);
    expect(es).toMatch(/atrás|detrás/i);
    expect(es).not.toBe(en);
    const where = placeWords(book, keys, book.house.rooms.find(r => r.id === 'r1'));
    expect(where.toLowerCase()).toContain('sala');
    setLang('en');
  });
});
