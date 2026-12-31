// From what a person typed or said to the thing they mean. Spanish and English, plurals, typos, "my", "de Ana".
// Pure functions; no model, no network. When it is not clear, the answer is a list of candidates, never a guess.

import type { Member, Thing } from '../model'
import { THING_CODE } from '../model'

/** Lower case, no accents, no punctuation. "¿Dónde están mis LLAVES?" gives "donde estan mis llaves". */
export function fold(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

/** One form for singular and plural in both languages. Rough on purpose: both sides go through it, so it only has to be consistent. */
export function stem(w: string): string {
  if (w.length <= 3 || /^\d+$/.test(w)) return w
  let s = w
  if (s.endsWith('ies')) s = s.slice(0, -3) + 'y'
  else if (s.endsWith('ces')) s = s.slice(0, -3) + 'z'
  const cut = s.replace(/[es]+$/, '')
  return cut.length >= 3 ? cut : s.replace(/s$/, '')
}

const STOP = new Set((
  'where is are was were my mine the a an did do does i we leave left put has have had who last you know find can could please it its of s to in at on ' +
  'looking for seen anyone anybody somebody someone took take taken lost cant can t ve what which this that there here now ' +
  'donde esta estan estaba estaban mi mis mio mia el la los las un una unos unas de del quien tiene tuvo deje puse quedo quedaron que se me lo le ha han he visto ' +
  'alguien sabes sabe por favor anda andan hay ultimo ultima vez encuentro encuentras puedo encontrar buscar busco estoy buscando tomo agarro perdi y o en al ' +
  'es son fue a ver cual ese esa esto eso ahora'
).split(' '))
const MINE = new Set(['my', 'mine', 'mi', 'mis', 'mio', 'mia', 'mios', 'mias'])

/** Words that mean the same thing in the two languages, already folded and stemmed by the loader below. */
const SAME: string[][] = [
  ['keys', 'llaves', 'key', 'llave'], ['wallet', 'cartera', 'billetera', 'monedero'], ['phone', 'telefono', 'celular', 'movil', 'cell', 'mobile', 'cel'],
  ['glasses', 'lentes', 'gafas', 'anteojos', 'spectacles'], ['remote', 'control', 'mando'], ['charger', 'cargador'], ['backpack', 'mochila', 'rucksack'],
  ['umbrella', 'paraguas', 'sombrilla'], ['passport', 'pasaporte'], ['headphones', 'audifonos', 'auriculares', 'earphones', 'earbuds'], ['watch', 'reloj'],
  ['laptop', 'computadora', 'portatil', 'notebook', 'compu'], ['bag', 'bolsa', 'bolso'], ['scissors', 'tijeras'], ['pen', 'pluma', 'boligrafo', 'lapicero'],
  ['pencil', 'lapiz'], ['book', 'libro'], ['card', 'tarjeta'], ['tablet', 'tableta'], ['camera', 'camara'], ['bottle', 'botella', 'termo'], ['jacket', 'chamarra', 'chaqueta'],
  ['shoes', 'zapatos'], ['hat', 'gorra', 'sombrero', 'cap'], ['cable', 'cord', 'wire'], ['tape', 'cinta'], ['hammer', 'martillo'], ['screwdriver', 'desarmador', 'destornillador'],
  ['flashlight', 'linterna', 'lampara', 'torch'], ['medicine', 'medicina', 'pills', 'pastillas', 'medicamento'], ['ring', 'anillo'], ['purse', 'handbag', 'bolsa'],
  ['car', 'carro', 'coche', 'auto'], ['house', 'casa', 'home'], ['office', 'oficina'], ['bike', 'bici', 'bicicleta', 'bicycle'], ['id', 'ine', 'credencial', 'identificacion'],
  ['mouse', 'raton'], ['keyboard', 'teclado'], ['toy', 'juguete'], ['ball', 'pelota', 'balon'], ['box', 'caja'], ['pallet', 'tarima', 'palet', 'pale'],
  ['rice', 'arroz'], ['milk', 'leche'], ['bread', 'pan'],
]
const GROUP = new Map<string, number[]>()
SAME.forEach((g, i) => { for (const w of g) { const k = stem(w); GROUP.set(k, [...(GROUP.get(k) ?? []), i]) } })

/** Damerau-Levenshtein with a cut-off: the number of slips between two words, or more than `max`. */
export function slips(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev2: number[] = []
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let low = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1)
      cur.push(v)
      if (v < low) low = v
    }
    if (low > max) return max + 1
    prev2 = prev
    prev = cur
  }
  return prev[b.length]!
}

/** How well two words match: 1 the same, 0.8 the same thing in the other language, 0.7 a typo, 0.6 both, 0 not at all. */
export function wordMatch(q: string, n: string): number {
  if (q === n) return 1
  const gq = GROUP.get(q)
  const gn = GROUP.get(n)
  if (gq && gn && gq.some((g) => gn.includes(g))) return 0.8
  // Numbers are never typos of each other: pallet 14 is not pallet 15.
  if (/\d/.test(q) || /\d/.test(n)) return 0
  if (typo(q, n)) return 0.7
  // A typo of a word that means the same in the other language: "walet" for a thing called "cartera".
  if (gn && !gq) for (const [word, groups] of GROUP) if (groups.some((g) => gn.includes(g)) && typo(q, word)) return 0.6
  return 0
}

function typo(a: string, b: string): boolean {
  const len = Math.min(a.length, b.length)
  const max = len <= 3 ? 0 : len <= 5 ? 1 : 2
  return max > 0 && slips(a, b, max) <= max
}

export interface Ask { words: string[]; mine: boolean; ownerId?: string }

/** Takes the question apart: the words that name the thing, whether "my" was said, and whose it is said to be. */
export function parseAsk(textIn: string, members: Member[]): Ask {
  const tokens = fold(textIn.replace(/[’']s\b/g, ' s')).split(' ').filter(Boolean)
  const mine = tokens.some((t) => MINE.has(t))
  let ownerId: string | undefined
  const names = members.map((m) => ({ id: m.id, parts: fold(m.name).split(' ').filter(Boolean) }))
  const used = new Set<number>()
  tokens.forEach((t, i) => {
    // "Ana's keys", "las llaves de Ana", "keys of Ana"
    const next = tokens[i + 1]
    const prev = tokens[i - 1]
    if (next !== 's' && prev !== 'de' && prev !== 'of' && prev !== 'del') return
    const hit = names.find((n) => n.parts[0] === t)
    if (hit) { ownerId = hit.id; used.add(i) }
  })
  const words = tokens.filter((t, i) => !used.has(i) && !STOP.has(t)).map(stem)
  return { words: [...new Set(words)], mine, ...(ownerId ? { ownerId } : {}) }
}

const nameWords = (name: string): string[] => [...new Set(fold(name).split(' ').filter((t) => t && !STOP.has(t)).map(stem))]

function scoreName(q: string[], name: string): number {
  const n = nameWords(name)
  if (q.length === 0 || n.length === 0) return 0
  let qSum = 0
  const nHit = new Array<number>(n.length).fill(0)
  for (const w of q) {
    let best = 0
    n.forEach((x, i) => { const m = wordMatch(w, x); if (m > best) best = m; if (m > nHit[i]!) nHit[i] = m })
    qSum += best
  }
  if (qSum === 0) return 0
  return (qSum / q.length + nHit.reduce((a, b) => a + b, 0) / n.length) / 2
}

export interface Candidate { thing: Thing; score: number }

/** Things that could be meant, best first. Retired things are left out. */
export function candidates(textIn: string, things: Thing[], members: Member[], askerId?: string): Candidate[] {
  const raw = textIn.trim()
  const byId = things.find((t) => t.id === raw || THING_CODE + t.id === raw)
  if (byId) return [{ thing: byId, score: 1 }]
  const ask = parseAsk(textIn, members)
  const out: Candidate[] = []
  for (const thing of things) {
    if (thing.retired) continue
    let score = Math.max(...[thing.name, ...thing.otherNames].map((n) => scoreName(ask.words, n)))
    if (score <= 0) continue
    if (ask.ownerId) score += thing.ownerId === ask.ownerId ? 0.2 : -0.2
    else if (ask.mine && askerId && thing.ownerId) score += thing.ownerId === askerId ? 0.15 : -0.15
    out.push({ thing, score })
  }
  return out.sort((a, b) => b.score - a.score || (a.thing.name < b.thing.name ? -1 : 1))
}

/** Below this nothing was meant; within `CLOSE` of the best, we ask which. */
export const ENOUGH = 0.5
export const CLOSE = 0.1

export function pick(list: Candidate[]): { one?: Thing; several?: Thing[] } {
  const best = list[0]
  if (!best || best.score < ENOUGH) return {}
  const near = list.filter((c) => c.score >= ENOUGH && best.score - c.score <= CLOSE)
  return near.length === 1 ? { one: best.thing } : { several: near.map((c) => c.thing) }
}
