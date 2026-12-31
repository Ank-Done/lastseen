// The walk without a key: a rehearsed run through the house with the SAME site actions the agents call.
// No language model takes part. The questions are scripted, the tool calls are real, and each answer is a
// fixed sentence that code fills from the tool result (say.ts). The page labels it so, on every step.
import type { ActionDefinition } from './actions'
import type { guideFact, rightsFact, thingsFact, trailFact, whereFact } from './facts'
import { sayGuide, sayRights, sayShown, sayThings, sayTrail, sayWhere, type Lang } from './say'

export interface WalkStep {
  /** The scripted question, shown as such. */
  question: string
  /** The action called, and its arguments: exactly what an agent would send. */
  action: string
  args: Record<string, unknown>
  /** What the action returned. */
  result: unknown
  /** The sentence code made from the result. */
  answer: string
}

const Q = {
  en: {
    rights: 'Who am I here, and what may I see?', things: 'Which things does the house know?', where: (n: string) => `Where is: ${n}?`,
    who: (n: string) => `Who had ${n} last?`, show: (n: string) => `Show ${n} on the map.`, guide: (n: string) => `Take me to: ${n}.`,
    none: 'No thing in this house has a place yet, so there is nothing to walk to.',
  },
  es: {
    rights: '¿Quién soy aquí y qué puedo ver?', things: '¿Qué objetos conoce la casa?', where: (n: string) => `¿Dónde está: ${n}?`,
    who: (n: string) => `¿Quién tuvo ${n} por última vez?`, show: (n: string) => `Muestra ${n} en el mapa.`, guide: (n: string) => `Llévame a: ${n}.`,
    none: 'Ningún objeto de esta casa tiene lugar todavía, así que no hay a dónde caminar.',
  },
}

/**
 * Runs the walk and reports every step as it finishes. It reads the house it is given: in the demo house it shows
 * one thing of each kind (measured, estimated, with somebody, not allowed) when the house has them.
 */
export async function runWalk(actions: ActionDefinition[], lang: Lang, onStep: (step: WalkStep) => void): Promise<WalkStep[]> {
  const steps: WalkStep[] = []
  const call = async <R>(question: string, name: string, args: Record<string, unknown>, say: (result: R) => string): Promise<R> => {
    const action = actions.find((a) => a.name === name)
    if (!action) throw new Error(`The walk needs the action ${name}.`)
    const raw = (await action.execute(args)) as Record<string, unknown>
    // Same as the runtime: private context is taken out before anything is shown.
    const { sly_data: _private, ...result } = raw
    const step = { question, action: name, args, result, answer: say(result as R) }
    steps.push(step)
    onStep(step)
    return result as R
  }
  const q = Q[lang]

  await call<ReturnType<typeof rightsFact>>(q.rights, 'my_rights', {}, (r) => sayRights(r, lang))
  const list = await call<ReturnType<typeof thingsFact>>(q.things, 'list_things', {}, (r) => sayThings(r, lang))

  // One thing of each certainty, in the order a person would be most curious about.
  const picked = ['measured', 'estimated', 'with-somebody', 'unknown']
    .map((certainty) => list.things.find((t) => t.certainty === certainty))
    .filter((t): t is NonNullable<typeof t> => !!t)
  for (const thing of picked) {
    await call<ReturnType<typeof whereFact>>(q.where(thing.name), 'where_is', { thing: thing.id }, (r) => sayWhere(r, lang))
  }
  const moved = picked.find((t) => t.certainty === 'with-somebody') ?? picked[0]
  if (moved) await call<ReturnType<typeof trailFact>>(q.who(moved.name), 'who_had_it', { thing: moved.id, limit: 5 }, (r) => sayTrail(r, lang))

  const target = picked.find((t) => t.certainty === 'measured' || t.certainty === 'estimated')
  if (target) {
    await call<{ ok: true; room: string | null } | { ok: false; reason: string }>(q.show(target.name), 'show_on_map', { thing_id: target.id }, (r) => sayShown(r, target.name, lang))
    await call<ReturnType<typeof guideFact> | { ok: false; reason: string }>(q.guide(target.name), 'start_guide', { thing_id: target.id }, (r) => sayGuide(r, lang))
  } else {
    const step = { question: q.guide('…'), action: '(none)', args: {}, result: null, answer: q.none }
    steps.push(step)
    onStep(step)
  }
  return steps
}
