import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

import { AktivitaetArchive } from '~~/shared/garmin/aktivitaetArchive'
import { erstbefuellungKey } from '~~/shared/garmin/erstbefuellung'
import type { ErstbefuellungNachricht } from '~~/shared/garmin/erstbefuellung'
import { synthetischesFitZip } from '../../../helpers/garmin/synthetischesFit'
import { IMPORT_JE_ABRUF } from '~~/shared/garmin/aktivitaetenReadThrough'

import { d1Sqlite } from '../../../helpers/d1Sqlite'
import { buildMcpServer } from '~~/server/utils/mcpServer'
import type { McpKontext } from '~~/server/utils/mcpServer'

/**
 * Unvollständige Wochen und das Nachladen im Hintergrund (Issue #113), an der Naht des
 * MCP-Servers: Garmin über gestubbtes `fetch`, D1 echt (SQLite), KV und Queue im
 * Speicher. Rein gehen Tool-Aufrufe, raus kommt, was Claude liest — und was die Queue
 * bekam.
 */

const GUELTIGER_KEY = JSON.stringify({ key: 'k', ablauf: '2099-01-01T00:00:00.000Z', token: 't', token_ablauf: '2099-01-01T00:00:00.000Z' })
const BUCKET = { put: async () => {}, get: async () => null } as unknown as R2Bucket
const JETZT = new Date('2026-12-09T10:00:00Z')

let garminSuche: Record<string, unknown>[] = []
let db: D1Database
let kvWerte: Map<string, string>
/** Wie oft ein Schlüssel einzeln gelesen wurde (Bulk-Gets zählen nicht). */
let kvLesevorgaenge: Map<string, number>
let gesendet: ErstbefuellungNachricht[]

function netz(eingabe: string | URL | Request): Promise<Response> {
  const url = String(eingabe instanceof Request ? eingabe.url : eingabe)
  const json = (wert: unknown) => Promise.resolve(new Response(JSON.stringify(wert), { status: 200 }))
  if (url.includes('/activitylist-service/')) return json(garminSuche)
  if (url.includes('/activity-service/activity/')) return json({})
  if (url.includes('/download-service/files/activity/')) return Promise.resolve(new Response(synthetischesFitZip() as BodyInit, { status: 200 }))
  if (url.includes('connectapi.garmin.com')) return Promise.resolve(new Response('', { status: 200 }))
  throw new Error(`Unerwarteter Abruf im Test: ${url}`)
}

/** Ein KV im Speicher, mit Bulk-Get wie im echten KV. */
function speicherKv(): KVNamespace {
  return {
    async get(key: string | string[]) {
      if (Array.isArray(key)) return new Map(key.map(k => [k, kvWerte.get(k) ?? null]))
      kvLesevorgaenge.set(key, (kvLesevorgaenge.get(key) ?? 0) + 1)
      return kvWerte.get(key) ?? null
    },
    async put(key: string, wert: string) { kvWerte.set(key, wert) },
    async delete(key: string) { kvWerte.delete(key) },
  } as unknown as KVNamespace
}

function fakeQueue(): Queue<ErstbefuellungNachricht> {
  return {
    async send(body: ErstbefuellungNachricht) { gesendet.push(body) },
    async sendBatch(nachrichten: Iterable<{ body: ErstbefuellungNachricht }>) {
      for (const n of nachrichten) gesendet.push(n.body)
    },
  } as unknown as Queue<ErstbefuellungNachricht>
}

function kontext({ mitQueue = true } = {}): McpKontext {
  return {
    userId: 'paul',
    db,
    kv: speicherKv(),
    bucket: BUCKET,
    origin: 'https://dev.training.example.dev',
    jetzt: () => JETZT,
    zeitlimits: { garminMs: 5_000, finalSurgeMs: 100 },
    ...(mitQueue ? { erstbefuellungQueue: fakeQueue() } : {}),
  }
}

async function verbinde(k: McpKontext) {
  const [clientSeite, serverSeite] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1.0.0' })
  await Promise.all([client.connect(clientSeite), buildMcpServer(k).connect(serverSeite)])
  return client
}

async function rufe(client: Client, name: string, argumente: Record<string, unknown>): Promise<string> {
  const { content } = await client.callTool({ name, arguments: argumente }) as { content: { text?: string }[] }
  return content.map(b => b.text ?? '').join('\n')
}

/**
 * `anzahl` Aktivitäten, die sich ab `start` auf die Tage verteilen (zwei je Tag), alle noch
 * nicht im Archiv — **neueste zuerst**, wie Garmins Suche sie liefert; der Import holt in
 * dieser Reihenfolge und lässt bei knappem Budget die ältesten liegen.
 */
function suchtreffer(start: string, anzahl: number): Record<string, unknown>[] {
  return Array.from({ length: anzahl }, (_, i) => {
    const tag = new Date(Date.parse(`${start}T00:00:00Z`) + Math.floor(i / 2) * 86_400_000).toISOString().slice(0, 10)
    return {
      activityId: 7000 + i,
      activityName: `Lauf ${i}`,
      startTimeLocal: `${tag} 0${i % 2 === 0 ? 7 : 8}:00:00`,
      startTimeGMT: `${tag} 0${i % 2 === 0 ? 5 : 6}:00:00`,
      activityType: { typeKey: 'running' },
      distance: 10_000,
      duration: 3000,
      manualActivity: false,
    }
  }).reverse()
}

beforeEach(() => {
  garminSuche = []
  kvWerte = new Map([['user:paul:garmin', GUELTIGER_KEY]])
  gesendet = []
  kvLesevorgaenge = new Map()
  vi.stubGlobal('fetch', vi.fn(netz))
  db = d1Sqlite()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

// 26 Aktivitäten, zwei je Tag ab dem 15.6. (13 Tage: KW25 und KW26): mehr als ein Abruf holt.
const VIELE = IMPORT_JE_ABRUF + 6

describe('get_training_volume mit offenen Tagen', () => {
  it('markiert jede betroffene Woche einzeln, vollständige nicht, und stößt die Erstbefüllung für genau ihren Monat an', async () => {
    garminSuche = suchtreffer('2026-06-15', VIELE)
    const client = await verbinde(kontext())

    // Die letzten Tage von KW24 sind leer und vollständig; offen sind nur die ältesten Tage nach dem Budget.
    const text = await rufe(client, 'get_training_volume', { start_date: '2026-06-08', end_date: '2026-06-28' })

    expect(text).toContain('unvollständig (')
    expect(text).toContain('noch nicht geholt)')
    // Die jüngsten Aktivitäten kamen sofort: KW26 ist vollständig, KW25 nicht.
    const zeilen = JSON.parse(text.slice(text.indexOf('[')))
    expect(zeilen.find((z: { week: string }) => z.week === '2026-W25').unvollstaendig).toMatch(/^unvollständig \(\d+ Tage? noch nicht geholt\)$/)
    expect(zeilen.find((z: { week: string }) => z.week === '2026-W26').unvollstaendig).toBeUndefined()
    // Hinweis an Claude: welche Wochen, Hintergrund, ein Satz an den Athleten, später noch einmal.
    expect(text).toContain('2026-W25')
    expect(text).toContain('im Hintergrund')
    expect(text).toContain('in einem Satz')
    expect(text).toContain('in etwa einer Stunde noch einmal fragen')
    expect(gesendet.map(n => n.monat)).toEqual(['2026-06'])
  })

  it('stößt nichts doppelt an: Läuft schon ein Lauf, holt der es mit', async () => {
    garminSuche = suchtreffer('2026-06-15', VIELE)
    const client = await verbinde(kontext())
    await rufe(client, 'get_training_volume', { start_date: '2026-06-08', end_date: '2026-06-28' })
    expect(gesendet).toHaveLength(1)

    await rufe(client, 'get_training_volume', { start_date: '2026-06-08', end_date: '2026-06-28' })

    // Der zweite Aufruf holt die sechs übrigen selbst — und reiht trotzdem nichts nach.
    expect(gesendet).toHaveLength(1)
    expect(kvWerte.has(erstbefuellungKey('paul'))).toBe(true)
  })

  it('liest den Zustand der Erstbefüllung je Aufruf nur einmal', async () => {
    garminSuche = suchtreffer('2026-06-15', VIELE)
    const client = await verbinde(kontext())

    await rufe(client, 'get_training_volume', { start_date: '2026-06-08', end_date: '2026-06-28' })

    expect(gesendet).toHaveLength(1)
    expect(kvLesevorgaenge.get(erstbefuellungKey('paul'))).toBe(1)
  })

  it('markiert nichts und stößt nichts an, wenn der Zeitraum vollständig ist', async () => {
    garminSuche = suchtreffer('2026-06-15', 4)
    const client = await verbinde(kontext())

    const text = await rufe(client, 'get_training_volume', { start_date: '2026-06-15', end_date: '2026-06-28' })

    expect(text).not.toContain('unvollständig')
    expect(gesendet).toEqual([])
  })

  it('sagt ohne Queue wie bisher „noch einmal abrufen" und verspricht nichts im Hintergrund', async () => {
    garminSuche = suchtreffer('2026-06-15', VIELE)
    const client = await verbinde(kontext({ mitQueue: false }))

    const text = await rufe(client, 'get_training_volume', { start_date: '2026-06-08', end_date: '2026-06-28' })

    expect(text).toContain('unvollständig (')
    expect(text).not.toContain('im Hintergrund')
    expect(text).toContain('noch einmal abrufen')
  })

  it('stößt Tage, die älter als das Jahresfenster sind, nicht an', async () => {
    garminSuche = suchtreffer('2024-06-15', VIELE)
    const client = await verbinde(kontext())

    const text = await rufe(client, 'get_training_volume', { start_date: '2024-06-08', end_date: '2024-06-28' })

    expect(text).toContain('unvollständig (')
    expect(text).not.toContain('im Hintergrund')
    expect(gesendet).toEqual([])
  })
})

describe('get_activities und get_week mit offenen Tagen', () => {
  it('get_activities nennt die unvollständigen Wochen und das Nachladen', async () => {
    garminSuche = suchtreffer('2026-06-15', VIELE)
    const client = await verbinde(kontext())

    const text = await rufe(client, 'get_activities', { start_date: '2026-06-15', end_date: '2026-06-28' })

    expect(text).toContain('Unvollständige Wochen')
    expect(text).toContain('im Hintergrund')
    expect(gesendet.map(n => n.monat)).toEqual(['2026-06'])
  })

  it('get_week trägt die Unvollständigkeit an der Summe', async () => {
    // 26 Aktivitäten in einer Woche: Der Abruf holt 20, die ältesten Tage bleiben offen.
    garminSuche = Array.from({ length: VIELE }, (_, i) => {
      const t = suchtreffer('2026-06-15', 1)[0]!
      const tag = `2026-06-${String(15 + (i % 7)).padStart(2, '0')}`
      return { ...t, activityId: 8000 + i, startTimeLocal: `${tag} 0${7 + (i % 2)}:00:00`, startTimeGMT: `${tag} 0${5 + (i % 2)}:00:00` }
    }).sort((a, b) => String(b.startTimeLocal).localeCompare(String(a.startTimeLocal)))
    const client = await verbinde(kontext())

    const text = await rufe(client, 'get_week', { woche: '2026-W25' })

    expect(text).toMatch(/Summe der Woche — unvollständig \(\d+ Tage? noch nicht geholt\):/)
    expect(text).toContain('im Hintergrund')
    expect(gesendet.map(n => n.monat)).toEqual(['2026-06'])
  })

  it('get_week einer vollständigen Woche sagt nichts von Unvollständigkeit', async () => {
    garminSuche = suchtreffer('2026-06-15', 4)
    const client = await verbinde(kontext())

    const text = await rufe(client, 'get_week', { woche: '2026-W25' })

    expect(text).toContain('Summe der Woche:')
    expect(text).not.toContain('unvollständig')
  })
})

describe('Nachladen und die Fälle der Startseite', () => {
  async function stand(): Promise<void> {
    garminSuche = suchtreffer('2026-06-15', VIELE)
  }

  it('ein gescheiterter Lauf wird beim Lesen nicht ungefragt neu gestartet', async () => {
    await stand()
    kvWerte.set(erstbefuellungKey('paul'), JSON.stringify({ begonnen: '2026-12-08T10:00:00.000Z', monate: ['2026-11'] }))
    kvWerte.set(`${erstbefuellungKey('paul')}:2026-11`, JSON.stringify({
      lauf: '2026-12-08T10:00:00.000Z', status: 'gescheitert', versuche: 8, aktualisiert: '2026-12-08T11:00:00.000Z', geschrieben: 0, importiert: 0,
    }))
    const client = await verbinde(kontext())

    const text = await rufe(client, 'get_training_volume', { start_date: '2026-06-08', end_date: '2026-06-28' })

    expect(gesendet).toEqual([])
    expect(text).not.toContain('im Hintergrund')
    expect(text).toContain('noch einmal abrufen')
  })

  it('ein abgebrochener Lauf wird mit allen offenen Monaten fortgesetzt, nicht nur mit dem gefragten', async () => {
    await stand()
    // Der Lauf vom 1.12. steht seit Tagen still; im Oktober fehlt ebenfalls noch alles.
    kvWerte.set(erstbefuellungKey('paul'), JSON.stringify({ begonnen: '2026-12-01T10:00:00.000Z', monate: ['2026-10', '2026-06'] }))
    const client = await verbinde(kontext())

    await rufe(client, 'get_training_volume', { start_date: '2026-06-08', end_date: '2026-06-28' })

    const monate = gesendet.map(n => n.monat)
    expect(monate).toContain('2026-06')
    expect(monate).toContain('2026-10')
  })

  it('ein fertiger Lauf wird ersetzt, ohne dass die Startseite ihren Zustand verliert: schmal, nur der gefragte Monat', async () => {
    await stand()
    kvWerte.set(erstbefuellungKey('paul'), JSON.stringify({ begonnen: '2026-12-08T10:00:00.000Z', monate: ['2026-11'] }))
    kvWerte.set(`${erstbefuellungKey('paul')}:2026-11`, JSON.stringify({
      lauf: '2026-12-08T10:00:00.000Z', status: 'fertig', versuche: 1, aktualisiert: '2026-12-08T11:00:00.000Z', geschrieben: 3, importiert: 1,
    }))
    const client = await verbinde(kontext())

    await rufe(client, 'get_training_volume', { start_date: '2026-06-08', end_date: '2026-06-28' })

    expect(gesendet.map(n => n.monat)).toEqual(['2026-06'])
    expect(JSON.parse(kvWerte.get(erstbefuellungKey('paul'))!).monate).toEqual(['2026-06'])
  })

  it('eine Queue, die nicht antwortet, macht die Antwort nicht zum Fehler', async () => {
    await stand()
    const k = kontext()
    k.erstbefuellungQueue = { sendBatch: () => Promise.reject(new Error('Queue down')) } as unknown as Queue<ErstbefuellungNachricht>
    const client = await verbinde(k)

    const text = await rufe(client, 'get_training_volume', { start_date: '2026-06-08', end_date: '2026-06-28' })

    expect(text).toContain('unvollständig (')
    expect(text).toContain('noch einmal abrufen')
    expect(kvWerte.has(erstbefuellungKey('paul'))).toBe(false)
  })
})

describe('Archiv nach dem Lesen', () => {
  it('holt der Aufruf selbst nur das Budget — der Rest bleibt dem Nachladen', async () => {
    garminSuche = suchtreffer('2026-06-15', VIELE)
    const client = await verbinde(kontext())
    await rufe(client, 'get_activities', { start_date: '2026-06-15', end_date: '2026-06-28' })

    const archiviert = await new AktivitaetArchive(db, BUCKET).readRange('paul', '2026-06-15', '2026-06-28')

    expect(archiviert).toHaveLength(IMPORT_JE_ABRUF)
  })
})
