import { describe, expect, it } from 'vitest';
import { makeDemo } from './demo';
import { furnitureModel, kindOf, shownScale, thingModel } from './models';

describe('models: every demo thing looks like what it is', () => {
  const want: Record<string, string> = {
    t1: 'keys', t2: 'wallet', t3: 'phone', t4: 'glasses', t5: 'remote', t6: 'charger', t7: 'scissors', t8: 'backpack', t9: 'umbrella', t10: 'container', t11: 'passport',
  };
  for (const lang of ['en', 'es'] as const) it(`in ${lang}`, () => {
    const book = makeDemo(Date.UTC(2026, 11, 30, 18), lang);
    expect(book.things).toHaveLength(11);
    for (const t of book.things) expect(kindOf([t.name]), t.name).toBe(want[t.id]);
  });
  it('a thing of one\'s own gets a shape from its name, else its label tag', () => {
    expect(kindOf(['Phone charger'])).toBe('charger');
    expect(kindOf(['Audífonos'])).toBe('headphones');
    expect(kindOf(['Libro de recetas'])).toBe('book');
    expect(kindOf(['Termo'])).toBe('bottle');
    expect(kindOf(['Dinosaurio de Leo'])).toBe('tag');
    expect(kindOf(['Thing'])).toBe('tag');
  });
  it('is built at true size and enlarged for the overview only', () => {
    const keys = thingModel(['keys'], '#d9a514'), bag = thingModel(['backpack'], '#28457a');
    expect(keys.size).toBeGreaterThan(0.05); expect(keys.size).toBeLessThan(0.13);
    expect(bag.size).toBeGreaterThan(0.35); expect(bag.size).toBeLessThan(0.55);
    expect(keys.size * shownScale(keys.size, false)).toBeGreaterThan(0.25);
    expect(shownScale(keys.size, true)).toBeLessThanOrEqual(1.5);
    expect(shownScale(bag.size, false)).toBeLessThan(1.4);
  });
});

describe('models: furniture keeps its top where the words expect it', () => {
  it('stays on its footprint, the television aside', () => {
    const book = makeDemo(Date.UTC(2026, 11, 30, 18), 'en');
    for (const f of book.furniture) {
      const room = book.house.rooms.find(r => r.id === f.roomId)!;
      const cx = room.floor.reduce((s, p) => s + p[0], 0) / room.floor.length, cz = room.floor.reduce((s, p) => s + p[1], 0) / room.floor.length;
      const g = furnitureModel(f, [cx, cz]); g.updateMatrixWorld(true);
      // Footprint by the group's own placing: its middle is the middle of the piece.
      expect(g.position.x, f.id).toBeCloseTo((f.min[0] + f.max[0]) / 2, 5); expect(g.position.z, f.id).toBeCloseTo((f.min[2] + f.max[2]) / 2, 5);
      expect(g.children.length, f.id).toBeGreaterThan(f.shape && f.shape !== 'box' ? 1 : 0);
    }
  });
});

describe('demo: names follow the language of the page', () => {
  it('rooms, things, marks and notes', () => {
    const en = makeDemo(Date.UTC(2026, 11, 30, 18), 'en'), es = makeDemo(Date.UTC(2026, 11, 30, 18), 'es');
    expect(en.things.find(t => t.id === 't1')?.name).toBe('keys'); expect(es.things.find(t => t.id === 't1')?.name).toBe('llaves');
    expect(en.house.rooms.find(r => r.id === 'r1')?.name).toBe('Living room'); expect(es.house.rooms.find(r => r.id === 'r1')?.name).toBe('Sala y comedor');
    expect(en.house.anchors[0]?.name).toBe('Front door'); expect(es.house.anchors[0]?.name).toBe('Puerta de entrada');
    // Nothing a tool result of the English page can carry is Spanish: names, other names, notes, marks, and the ids too.
    const shown = JSON.stringify([en.house, en.things, en.sightings, en.cameras.map(c => c.id), en.furniture.map(f => [f.id, f.roomId])]);
    for (const word of ['llaves', 'Sala y comedor', 'Recámara', 'Para la maqueta', 'Pasillo', 'tijeras', 'cartera', 'cocina', 'sala']) expect(shown, word).not.toContain(word);
    const mostrado = JSON.stringify([es.house, es.things, es.sightings]);
    for (const word of ['Living room', 'scissors', 'wallet', 'keys', 'Hallway']) expect(mostrado, word).not.toContain(word);
  });
});
