// What the app knows beyond the shared model: furniture and doors of a house (for drawing and for words like
// "on the shelf"), house cameras, and the whole book of one house that the screens read.
import type { House, Member, Sighting, Thing, Vec3 } from '../model';
import type { Two } from './i18n';

export interface Furniture {
  id: string; name: Two; roomId: string;
  min: Vec3; max: Vec3; colour: string;
  /** How it is drawn. 'box' by default. */
  shape?: 'box' | 'plant' | 'bed' | 'shelf' | 'sofa' | 'table' | 'console' | 'tv' | 'sink' | 'fridge' | 'counter' | 'drawers' | 'bench' | 'rack' | 'basin' | 'toilet';
}
export interface Door { at: [number, number]; width: number }
export interface HouseCamera { id: string; name: Two; roomId: string; at: Vec3 }

export interface Book {
  house: House;
  /** Names of rooms in both languages, where the house has them (the demo). */
  roomNames: Record<string, Two>;
  thingNames: Record<string, Two>;
  /** What a thing is called in the language the page is not in (the demo): it answers to these too, but they are not shown. */
  aliases?: Record<string, string[]>;
  furniture: Furniture[];
  doors: Door[];
  cameras: HouseCamera[];
  members: Member[];
  things: Thing[];
  sightings: Sighting[];
  /** Who is looking at the app on this device. */
  meId: string;
}

export const emptyBook = (name: string, me: Member): Book => ({
  house: { id: 'home', name, rooms: [], anchors: [], scan: { keyframes: [] } },
  roomNames: {}, thingNames: {}, furniture: [], doors: [], cameras: [], members: [me], things: [], sightings: [], meId: me.id,
});
