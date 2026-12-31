// The words every part of the app shares. Metres; right-handed; y is up. Times are ms since 1970.
export type Vec3 = [number, number, number];
/** Unit quaternion x, y, z, w. */
export type Quat = [number, number, number, number];
/** Maps a point of the thing (mark, camera) to the house: p' = rot * p + pos.
 *  A camera looks along its own -z with +y up. A mark lies in its own xy plane, +z out of the paper, +y to its top. */
export interface Pose { pos: Vec3; rot: Quat }

export interface Lens { width: number; height: number; fx: number; fy: number; cx: number; cy: number }

export type Rights = 'owner' | 'member' | 'guest';
export interface Member { id: string; name: string; colour: string; rights: Rights; until?: number }

export interface Room {
  id: string; name: string;
  /** Corners of the floor as [x, z], in order. */
  floor: [number, number][];
  /** Storey: 0 is the ground floor, 1 the one above, -1 a cellar. */
  level: number;
  /** Height of this room's floor in the house frame, metres. Measured by the scan; absent: level * (height + 0.3). */
  floorY?: number;
  /** Floor to ceiling, metres. */
  height: number;
  /** Members who may know about this room. Absent: everybody but guests. */
  onlyFor?: string[];
}
export interface Anchor { id: string; name: string; size: number; pose?: Pose; error?: number }
export interface Keyframe { id: string; picture: string; lens: Lens; pose: Pose; error: number; at: number; roomId?: string }
export interface Scan { mesh?: { blob: string; kind: 'glb' | 'ply' | 'obj'; pose: Pose; scale: number }; cloud?: string; keyframes: Keyframe[] }
export interface House { id: string; name: string; rooms: Room[]; anchors: Anchor[]; scan: Scan; demo?: boolean }

export interface Thing { id: string; name: string; otherNames: string[]; ownerId?: string; labelSize?: number; picture?: string; colour?: string; retired?: boolean }

/** How a place was found out. Order is from best to worst. */
export type How = 'label-and-anchor' | 'label-and-match' | 'marked-in-photo' | 'camera' | 'by-hand';
export interface Place { at: Vec3; /** Radius in metres that holds the true place 9 times out of 10. */ doubt: number; how: How; roomId?: string }

export interface Sighting {
  id: string; thingId: string; at: number;
  /** Signed-in member who reported it, or the camera. Never guessed from a picture. */
  by: { kind: 'member' | 'camera'; id: string };
  /** 'seen': it lies there. 'took': this member says they have it now. 'left': this member put it there. */
  what: 'seen' | 'took' | 'left';
  place?: Place; picture?: string; note?: string;
}

export type Answer =
  | { state: 'measured' | 'estimated'; thing: Thing; last: Sighting & { place: Place }; room?: Room; ageMs: number }
  | { state: 'with-somebody'; thing: Thing; last: Sighting; ageMs: number }
  | { state: 'unknown'; reason: 'never-seen' | 'no-such-thing' | 'not-allowed' }
  | { state: 'ask-which'; candidates: Thing[] };

/** Above this doubt a place counts as estimated, not measured. */
export const MEASURED_WITHIN = 0.35;
/** Text of the QR codes. Anchors: LS1A:<id>  things: LS1T:<id> */
export const ANCHOR_CODE = 'LS1A:';
export const THING_CODE = 'LS1T:';
