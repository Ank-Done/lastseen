// The assistant panel: the official runtime (unchanged, in runtime/) with its own key panel, this site's
// confirmation dialog for a new sighting, and the walk without a key.
//
//   const chat = await mountAssistant(document.querySelector('#agent-chat')!, tools, { lang: 'es' })
//   chat.setTools(otherTools)   // when the house or the member changes
//
// It never throws: if the runtime cannot load, the panel says so and the walk still works.
import type { HouseTools } from './house-tools'
import { siteActions } from './actions'
import { currentTools, setHouseTools } from './entry'
import { previewFact } from './facts'
import { runWalk, type WalkStep } from './walk'
import type { Lang } from './say'

export type { HouseTools } from './house-tools'
export { fakeHouse } from './fake-house'
export { runWalk } from './walk'

export interface AssistantHandle {
  setTools(tools: HouseTools): void
  /** The runtime's engine, or null when it could not load. */
  engine: unknown
  /** Runs the walk without a key and shows it in the panel. */
  walk(): Promise<WalkStep[]>
}

const WORDS = {
  en: {
    heading: 'Ask Lastseen',
    lead: 'Ask where a thing was last seen, who the record says had it, or to be led to it. Every answer says measured, estimated or unknown, and how old it is.',
    note: 'With a key, your messages and the text facts the tools return go to the AI provider you choose below. Pictures and the scan stay on this device. You confirm every new entry in the record before it is written.',
    connecting: 'Connecting the assistant…',
    needsKey: 'The assistant needs your own AI provider key: add it in the settings below. Or take the walk without a key.',
    ready: 'Assistant connected to this page.',
    failed: 'The assistant could not load. The walk without a key and the rest of the page still work.',
    greeting: 'I can tell where a thing was last seen and how sure that is, read out who reported having it, lead you to it, and note a sighting for you.',
    walkButton: 'Walk through without a key',
    walkTitle: 'Rehearsed walk: no AI model is answering',
    walkLead: 'The questions are scripted. Each call below is the same tool an agent would call, run now on the house that is open. Each answer is a fixed sentence filled in by code from that result.',
    scripted: 'Scripted question', tool: 'Tool call', result: 'What the tool returned', fixed: 'Fixed sentence from the result',
    walkFailed: 'The walk stopped: ',
    dialog: { title: 'Write this into the record?', sentence: 'An entry signed with your name is added. Everybody in the circle can read it. It can be corrected later, not erased.', confirm: 'Write the entry', decline: 'Do not write it' },
    technical: 'Technical details',
    labels: { thing: 'Thing', what: 'You', signedBy: 'Signed by', room: 'Room', storedAs: 'Stored as', note: 'Note' },
  },
  es: {
    heading: 'Pregunta a Lastseen',
    lead: 'Pregunta dónde se vio un objeto por última vez, quién dice el registro que lo tuvo, o pide que te lleve. Cada respuesta dice si es medido, estimado o desconocido, y qué tan vieja es.',
    note: 'Con una clave, tus mensajes y los datos en texto que devuelven las herramientas van al proveedor de IA que elijas abajo. Las fotos y el escaneo se quedan en este dispositivo. Tú confirmas cada entrada nueva antes de que se escriba.',
    connecting: 'Conectando el asistente…',
    needsKey: 'El asistente necesita tu propia clave de un proveedor de IA: agrégala en los ajustes de abajo. O prueba el recorrido sin clave.',
    ready: 'Asistente conectado a esta página.',
    failed: 'El asistente no pudo cargar. El recorrido sin clave y el resto de la página siguen funcionando.',
    greeting: 'Puedo decirte dónde se vio un objeto por última vez y qué tan seguro es, leerte quién avisó que lo tuvo, llevarte hasta él y anotar un avistamiento.',
    walkButton: 'Recorrido sin clave',
    walkTitle: 'Recorrido ensayado: ningún modelo de IA está respondiendo',
    walkLead: 'Las preguntas están escritas de antemano. Cada llamada es la misma herramienta que usaría un agente, ejecutada ahora sobre la casa abierta. Cada respuesta es una frase fija que el código llena con ese resultado.',
    scripted: 'Pregunta escrita', tool: 'Llamada a la herramienta', result: 'Lo que devolvió la herramienta', fixed: 'Frase fija a partir del resultado',
    walkFailed: 'El recorrido se detuvo: ',
    dialog: { title: '¿Escribir esto en el registro?', sentence: 'Se agrega una entrada firmada con tu nombre. Todo el círculo puede leerla. Se puede corregir después, no borrar.', confirm: 'Escribir la entrada', decline: 'No escribirla' },
    technical: 'Detalles técnicos',
    labels: { thing: 'Objeto', what: 'Tú', signedBy: 'Firmado por', room: 'Cuarto', storedAs: 'Se guarda como', note: 'Nota' },
  },
}

interface ReviewItem { action: string; origin: string; effect: string; arguments: Record<string, unknown> }
interface Engine {
  onActionConfirm: (items: ReviewItem[]) => Promise<boolean>
  onConsent: (info: unknown) => Promise<string>
  mockLLM?: boolean; publisherFundedLLM?: boolean; byokKey?: string
}

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  if (text !== undefined) node.textContent = text
  return node
}

export async function mountAssistant(host: HTMLElement, tools: HouseTools, options: { lang?: Lang } = {}): Promise<AssistantHandle> {
  const lang: Lang = options.lang ?? (document.documentElement.lang.startsWith('es') ? 'es' : 'en')
  const w = WORDS[lang]
  setHouseTools(tools)

  if (!document.querySelector('link[data-lastseen-assistant]')) {
    document.head.append(make('link', { rel: 'stylesheet', href: new URL('assistant.css', document.baseURI).href, 'data-lastseen-assistant': '' }))
  }
  const status = make('p', { id: 'assistant-status', role: 'status' }, w.connecting)
  const walkButton = make('button', { type: 'button', class: 'assistant-walk-button' }, w.walkButton)
  const walkBox = make('section', { class: 'assistant-walk', 'aria-live': 'polite', hidden: '' })
  const app = make('div', { id: 'agent-app' })
  const panels = make('div', { class: 'assistant-panels' })
  panels.append(make('div', { 'data-ns-slot': 'chat' }), make('div', { 'data-ns-slot': 'agents' }))
  app.append(make('div', { 'data-ns-slot': 'header' }), panels, make('div', { 'data-ns-slot': 'settings' }))
  const section = make('section', { id: 'assistant', class: 'assistant', 'aria-labelledby': 'assistant-heading' })
  section.append(make('h2', { id: 'assistant-heading' }, w.heading), make('p', {}, w.lead), make('p', { class: 'assistant-note' }, w.note), status, walkButton, walkBox, app)
  host.replaceChildren(section)

  const walk = async (): Promise<WalkStep[]> => {
    walkBox.hidden = false
    walkBox.replaceChildren(make('h3', {}, w.walkTitle), make('p', { class: 'assistant-note' }, w.walkLead))
    const list = make('ol', { class: 'assistant-walk-steps' })
    walkBox.append(list)
    walkButton.disabled = true
    try {
      return await runWalk(siteActions(currentTools), lang, (step) => {
        const item = make('li')
        const details = make('details')
        details.append(make('summary', {}, w.result), make('pre', {}, JSON.stringify(step.result, null, 2)))
        item.append(
          make('p', { class: 'walk-q' }, `${w.scripted}: ${step.question}`),
          make('p', { class: 'walk-call' }, `${w.tool}: ${step.action} ${JSON.stringify(step.args)}`),
          details,
          make('p', { class: 'walk-a' }, `${w.fixed}: ${step.answer}`),
        )
        list.append(item)
      })
    } catch (error) {
      walkBox.append(make('p', { role: 'alert' }, w.walkFailed + (error instanceof Error ? error.message : String(error))))
      return []
    } finally {
      walkButton.disabled = false
    }
  }
  walkButton.addEventListener('click', () => void walk())

  let engine: Engine | null = null
  try {
    const base = new URL('./', document.baseURI).href
    const runtime = (await import(/* @vite-ignore */ new URL('runtime/index.js', base).href)) as {
      boot(selector: string, o: { originUrl: string; sandboxWorkerUrl: string }): Promise<{ engine: Engine }>
    }
    engine = (await runtime.boot('#agent-app', { originUrl: base, sandboxWorkerUrl: new URL('runtime/sandbox-worker.js', base).href })).engine
    const runtimeReview = engine.onActionConfirm
    engine.onActionConfirm = (items) => review(items, runtimeReview, w)
    const runtimeConsent = engine.onConsent
    engine.onConsent = async (info) => {
      const answer = runtimeConsent(info)
      focusConsentCard()
      const decision = await answer
      keepFocusInChat()
      return decision
    }
    const needsKey = !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === 'demo')
    status.textContent = needsKey ? w.needsKey : w.ready
    if (!needsKey) {
      const first = document.querySelector('#ns-msgs .ns-msg.bot')
      if (first) first.textContent = w.greeting
    }
  } catch (error) {
    status.textContent = w.failed
    console.error('Assistant startup failed', error)
  }

  return { setTools: (next) => setHouseTools(next), engine, walk }
}

/** One of this page's own report_sighting calls gets this page's dialog; everything else gets the runtime's. */
async function review(items: ReviewItem[], runtimeReview: (items: ReviewItem[]) => Promise<boolean>, w: (typeof WORDS)[Lang]): Promise<boolean> {
  const pageOrigin = new URL(document.URL).origin
  const isOurs = (item: ReviewItem) => item.origin === pageOrigin && item.action === 'report_sighting'
  if (items.length > 1 && items.some(isOurs)) {
    throw new Error(`Nothing ran. "${w.dialog.confirm}" needs its own confirmation, so ask the assistant to do that on its own.`)
  }
  const only = items[0]
  let confirmed: boolean
  if (items.length === 1 && only && isOurs(only)) {
    const preview = await currentTools().checkSighting(reportOf(only.arguments))
    // The site's own check refuses: no dialog with a button that cannot work. The agent gets the reason.
    if (!preview.ok) throw new Error(preview.reason)
    const facts = previewFact(preview)
    const details: [string, string][] = [
      [w.labels.thing, facts.thing], [w.labels.what, facts.what], [w.labels.signedBy, facts.signedBy],
      ...(facts.room ? [[w.labels.room, facts.room] as [string, string]] : []),
      [w.labels.storedAs, facts.storedAs],
      ...(facts.note ? [[w.labels.note, facts.note] as [string, string]] : []),
    ]
    confirmed = await openDialog(w, details, `${only.action} on ${only.origin} (${only.effect})\n${JSON.stringify(only.arguments, null, 2)}`)
  } else {
    confirmed = await runtimeReview(items)
  }
  keepFocusInChat()
  return confirmed
}

export const reportOf = (args: Record<string, unknown>) => ({
  thingId: String(args.thing_id ?? ''), what: args.what as 'seen' | 'took' | 'left',
  ...(typeof args.room_id === 'string' && args.room_id ? { roomId: args.room_id } : {}),
  ...(typeof args.note === 'string' && args.note ? { note: args.note } : {}),
})

function openDialog(w: (typeof WORDS)[Lang], details: [string, string][], exact: string): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = make('dialog', { class: 'assistant-review', 'aria-labelledby': 'assistant-review-title' })
    // Start on the heading, which Enter cannot activate, so a stray Enter confirms nothing.
    const heading = make('h2', { id: 'assistant-review-title', tabindex: '-1', autofocus: '' }, w.dialog.title)
    const list = make('dl')
    for (const [label, value] of details) list.append(make('dt', {}, label), make('dd', {}, value))
    const technical = make('details')
    technical.append(make('summary', {}, w.technical), make('pre', {}, exact))
    const yes = make('button', { type: 'button' }, w.dialog.confirm)
    const no = make('button', { type: 'button', class: 'assistant-decline' }, w.dialog.decline)
    yes.addEventListener('click', () => dialog.close('confirm'))
    no.addEventListener('click', () => dialog.close('decline'))
    // Escape also closes the dialog, without "confirm".
    dialog.addEventListener('close', () => { dialog.remove(); resolve(dialog.returnValue === 'confirm') })
    dialog.append(heading, make('p', {}, w.dialog.sentence), list, technical, yes, no)
    document.body.append(dialog)
    dialog.showModal()
  })
}

function focusConsentCard(): void {
  const cards = document.querySelectorAll('#ns-msgs .ns-consent')
  const card = cards[cards.length - 1]
  const title = card?.querySelector<HTMLElement>('.ns-consent-title')
  if (!card || !title) return
  card.setAttribute('role', 'group')
  card.setAttribute('aria-label', title.textContent ?? '')
  const active = document.activeElement
  if (active && active !== document.body && !active.closest('#agent-app')) return
  title.tabIndex = -1
  title.focus()
}

function keepFocusInChat(): void {
  if (document.activeElement === document.body || document.activeElement === null) {
    document.querySelector<HTMLElement>('#ns-input')?.focus()
  }
}
