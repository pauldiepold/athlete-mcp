import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, it, expect, beforeEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

import { PRUEFUNGEN } from '@shared/steuerung/arten'

import { d1Sqlite } from '../../test/d1Sqlite'
import { buildMcpServer, TOOL_TRAININGSBUCH_SCHREIBEN as SCHREIBEN, TOOL_TRAININGSBUCH_SUCHEN as SUCHEN } from './mcpServer'
import type { McpKontext } from './mcpServer'

/**
 * Das Trainingsbuch aus Einträgen mit Fassungen (Issue #89, Spec #94), getestet an
 * **einer** Naht: dem MCP-Server. Rein gehen Tool-Aufrufe, raus kommt das Markdown, das
 * Claude liest. Kein Test greift auf Store, Schema oder SQL zu, auch nicht zum
 * Vorbelegen — Einträge entstehen über das Schreib-Tool, wie im Chat.
 *
 * Je Prüfung der Art-Registry gibt es genau einen Test, benannt nach ihr (ADR-0015);
 * der letzte Test hier hält das fest.
 */

const ORIGIN = 'https://dev.training.example.dev'
const GUELTIGER_KEY = JSON.stringify({ key: 'k', ablauf: '2099-01-01T00:00:00.000Z', token: null, token_ablauf: null })

/** Eine verstellbare Uhr: Fassungen an verschiedenen Tagen, ohne auf echte Zeit zu warten. */
let jetzt = new Date('2026-12-09T10:00:00Z')
const stelleUhr = (iso: string) => { jetzt = new Date(iso) }

/**
 * Ein Athlet auf einer gemeinsamen Datenbank. Garmin ist gültig verbunden, damit die
 * Verfahren ohne Vorspann antworten; KV und Bucket bleiben sonst leer.
 */
function kontext(db: D1Database, userId = 'paul'): McpKontext {
  return {
    userId,
    db,
    kv: { get: async (key: string) => (key === `user:${userId}:garmin` ? GUELTIGER_KEY : null) } as unknown as KVNamespace,
    bucket: {} as R2Bucket,
    origin: ORIGIN,
    jetzt: () => jetzt,
  }
}

async function verbinde(k: McpKontext) {
  const [clientSeite, serverSeite] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1.0.0' })
  await Promise.all([client.connect(clientSeite), buildMcpServer(k).connect(serverSeite)])
  return client
}

interface Antwort { text: string, isError: boolean }

function alsAntwort(ergebnis: unknown): Antwort {
  const { content, isError } = ergebnis as { content: { text?: string }[], isError?: boolean }
  return { text: content.map(b => b.text ?? '').join('\n'), isError: isError === true }
}

let db: D1Database
let claude: Client

/** Claude schreibt eine Liste von Einträgen. */
async function schreibe(eintraege: Record<string, unknown>[], client = claude, extra: Record<string, unknown> = {}): Promise<Antwort> {
  return alsAntwort(await client.callTool({ name: SCHREIBEN, arguments: { eintraege, ...extra } }))
}

/** Claude sucht im Trainingsbuch. */
async function suche(argumente: Record<string, unknown> = {}, client = claude): Promise<Antwort> {
  return alsAntwort(await client.callTool({ name: SUCHEN, arguments: argumente }))
}

/** Die IDs in einer Antwort, in Reihenfolge. */
const idsIn = (text: string) => [...text.matchAll(/id: (e\d+)/g)].map(m => m[1]!)

/** Legt Einträge an, die gelingen müssen, und liefert ihre IDs. */
async function lege(eintraege: Record<string, unknown>[], client = claude): Promise<string[]> {
  const antwort = await schreibe(eintraege, client)
  expect(antwort.isError, antwort.text).toBe(false)
  return idsIn(antwort.text)
}

const REGEL = { art: 'regel', titel: 'Ampel vor harter Einheit', text: 'RHR ≤ 53 und HRV-Wochenschnitt ≥ 37.', status: 'aktiv', urheber: 'athlet' }
const BEOBACHTUNG = { art: 'beobachtung', titel: 'Longrun bricht nach 25 km ein', status: 'aktiv', urheber: 'claude' }

beforeEach(async () => {
  stelleUhr('2026-12-09T10:00:00Z')
  db = d1Sqlite()
  claude = await verbinde(kontext(db))
})

describe('Prüfungen der Art-Registry', () => {
  it('feld.pflicht: eine neue Regel ohne Titel, Status und Urheber wird abgelehnt', async () => {
    const antwort = await schreibe([{ art: 'regel', text: 'nur Text' }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('feld.pflicht')
    for (const feld of ['titel', 'status', 'urheber']) expect(antwort.text).toContain(`\`${feld}\``)
  })

  it('feld.unbekannt: ein vertipptes Feld wird abgelehnt, statt still wegzufallen', async () => {
    const antwort = await schreibe([{ ...REGEL, title: 'Ampel' }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('feld.unbekannt')
    expect(antwort.text).toContain('`title`')
  })

  it('feld.nicht-erlaubt: eine Regel mit Datum wird abgelehnt', async () => {
    const antwort = await schreibe([{ ...REGEL, datum: '2026-12-09' }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('feld.nicht-erlaubt')
    expect(antwort.text).toContain('`datum`')
  })

  it('feld.format: Status, Urheber, Woche und ein mehrzeiliger Titel außerhalb ihrer Form werden abgelehnt', async () => {
    const antwort = await schreibe([
      { ...BEOBACHTUNG, titel: 'zwei\nZeilen', status: 'offen', urheber: 'trainer', woche: '2026-49' },
    ])

    expect(antwort.isError).toBe(true)
    for (const feld of ['titel', 'status', 'urheber', 'woche']) {
      expect(antwort.text).toMatch(new RegExp(`Feld \`${feld}\` · feld\\.format`))
    }
  })

  it('art.unbekannt: eine unbekannte Art wird abgelehnt', async () => {
    const antwort = await schreibe([{ ...REGEL, art: 'regle' }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('art.unbekannt')
    // Claude erfährt, welche Arten es gibt.
    expect(antwort.text).toContain('beobachtung')
  })

  it('art.noch-nicht-unterstuetzt: eine Kern-Art, die das Buch noch nicht kennt, wird abgelehnt', async () => {
    const antwort = await schreibe([{ ...REGEL, art: 'tag' }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('art.noch-nicht-unterstuetzt')
  })

  it('art.unveraenderlich: aus einer Beobachtung wird durch Ändern der Art keine Regel', async () => {
    const [id] = await lege([BEOBACHTUNG])

    const antwort = await schreibe([{ id, art: 'regel', warum: 'bestätigt' }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('art.unveraenderlich')
  })

  it('regel.ohne-woche: eine Regel mit Woche wird abgelehnt', async () => {
    const antwort = await schreibe([{ ...REGEL, woche: '2026-W50' }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('regel.ohne-woche')
    expect(antwort.text).toContain('`woche`')
  })

  it('warum.pflicht: eine Regel ändern ohne Warum wird abgelehnt', async () => {
    const [id] = await lege([REGEL])

    const antwort = await schreibe([{ id, text: 'RHR ≤ 52.' }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('warum.pflicht')
    expect(antwort.text).toContain(`(${id})`)
  })

  it('id.unbekannt: eine ID, die es nicht gibt, wird abgelehnt', async () => {
    const antwort = await schreibe([{ id: 'e999', status: 'erledigt', warum: 'Block vorbei' }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('id.unbekannt')
    expect(antwort.text).toContain('e999')
  })

  it('id.einmal-je-aufruf: zwei Fassungen desselben Eintrags in einem Aufruf werden abgelehnt', async () => {
    const [id] = await lege([REGEL])

    const antwort = await schreibe([
      { id, status: 'erledigt', warum: 'a' },
      { id, status: 'verworfen', warum: 'b' },
    ])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('id.einmal-je-aufruf')
  })

  it('eintrag.duplikat: ein doppelter Eintrag wird mit der ID des bestehenden abgelehnt', async () => {
    const [id] = await lege([REGEL])

    // Etwa die Wiederholung nach einem Timeout, der doch gespeichert hatte.
    const antwort = await schreibe([{ ...REGEL, text: 'anders formuliert' }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('eintrag.duplikat')
    expect(antwort.text).toContain(id)
  })

  it('verweis.unbekannt: ein Block-Verweis auf eine ID, die es nicht gibt, wird abgelehnt', async () => {
    const antwort = await schreibe([{ ...REGEL, block: 'e77' }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('verweis.unbekannt')
    expect(antwort.text).toContain('`block`')
  })

  it('verweis.art: ein Block-Verweis auf eine Regel statt auf einen Block wird abgelehnt', async () => {
    const [regel] = await lege([REGEL])

    const antwort = await schreibe([{ ...BEOBACHTUNG, block: regel }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('verweis.art')
  })

  it('sperre.nur-verworfen: eine Sperre an einer aktiven Regel wird abgelehnt', async () => {
    const antwort = await schreibe([{ ...REGEL, sperre: true }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('sperre.nur-verworfen')
  })

  it('sperre.hoechstens-zehn: eine elfte Sperre wird abgelehnt', async () => {
    const zehn = Array.from({ length: 10 }, (_, i) => ({
      art: 'beobachtung', titel: `Fehler ${i + 1}`, status: 'verworfen', urheber: 'claude', sperre: true,
    }))
    await lege(zehn)

    const antwort = await schreibe([{ ...REGEL, status: 'verworfen', sperre: true }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('sperre.hoechstens-zehn')
    expect((await suche({ art: 'regel' })).text).not.toContain(REGEL.titel)
  })

  it('umzug.noch-nicht-unterstuetzt: den Umzug abzuschließen wird noch abgelehnt', async () => {
    const antwort = await schreibe([REGEL], claude, { umzug_abgeschlossen: true })

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('umzug.noch-nicht-unterstuetzt')
    expect((await suche()).text).not.toContain(REGEL.titel)
  })

  it('hat für jede Prüfung der Registry genau einen Test, benannt nach ihr', () => {
    // ADR-0015: Eine Prüfung ohne Test fällt sonst erst im Chat auf.
    const quelle = readFileSync(fileURLToPath(import.meta.url), 'utf8')

    for (const name of Object.keys(PRUEFUNGEN)) {
      const tests = quelle.split(`it('${name}: `).length - 1
      expect(tests, name).toBe(1)
    }
  })
})

describe('Schreiben', () => {
  it('antwortet mit den gespeicherten Einträgen als Kopfzeilen samt neuer IDs', async () => {
    const antwort = await schreibe([REGEL, BEOBACHTUNG])

    expect(antwort.isError).toBe(false)
    expect(antwort.text).toContain('### Ampel vor harter Einheit\nid: e1 · art: regel · status: aktiv · urheber: athlet · stand: 2026-12-09')
    expect(antwort.text).toContain('### Longrun bricht nach 25 km ein\nid: e2 · art: beobachtung · status: aktiv · urheber: claude · stand: 2026-12-09')
    // Kopfzeilen, nicht der ganze Text.
    expect(antwort.text).not.toContain('RHR ≤ 53')
  })

  it('übernimmt nicht übergebene Felder aus der letzten Fassung', async () => {
    const [id] = await lege([{ ...BEOBACHTUNG, woche: '2026-W50', text: 'Bei Hitze früher.' }])

    await lege([{ id, status: 'erledigt', warum: 'drei Longruns ohne Einbruch' }])

    const text = (await suche({ art: 'beobachtung' })).text
    expect(text).toContain(`id: ${id} · art: beobachtung · status: erledigt · urheber: claude · woche: 2026-W50`)
    expect(text).toContain(BEOBACHTUNG.titel)
    expect(text).toContain('Bei Hitze früher.')
  })

  it('leert ein Feld mit explizitem null', async () => {
    const [id] = await lege([{ ...BEOBACHTUNG, woche: '2026-W50', text: 'vorläufig' }])

    // Hochstufen in die Grundlagen: die Woche fällt weg.
    await lege([{ id, woche: null, text: null, warum: 'gilt über die Woche hinaus' }])

    const text = (await suche({ art: 'beobachtung' })).text
    expect(text).not.toContain('woche:')
    expect(text).not.toContain('vorläufig')
  })

  it('speichert bei einem fehlerhaften Eintrag in der Liste keinen und nennt alle Fehler', async () => {
    const [id] = await lege([REGEL])

    const antwort = await schreibe([
      BEOBACHTUNG,
      { ...REGEL, titel: 'Schlaf vor Qualitätstagen', woche: '2026-W50' },
      { id, text: 'geändert' },
      { art: 'regle', titel: 'x', status: 'aktiv', urheber: 'athlet' },
      REGEL,
    ])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('Nichts gespeichert: 4 Verstöße')
    expect(antwort.text).toMatch(/Eintrag 2 · Feld `woche` · regel\.ohne-woche/)
    expect(antwort.text).toMatch(new RegExp(`Eintrag 3 \\(${id}\\) · Feld \`warum\` · warum\\.pflicht`))
    expect(antwort.text).toMatch(/Eintrag 4 · Feld `art` · art\.unbekannt/)
    // Auch der Duplikat-Schutz meldet sich im selben Aufruf, nicht erst im nächsten.
    expect(antwort.text).toMatch(new RegExp(`Eintrag 5 · Feld \`titel\` · eintrag\\.duplikat: .*${id}`))
    // Eintrag 1 war fehlerfrei und ist trotzdem nicht gespeichert.
    const bestand = (await suche()).text
    expect(bestand).not.toContain(BEOBACHTUNG.titel)
    expect(bestand).not.toContain('geändert')
  })

  it('lehnt zwei gleiche neue Einträge in derselben Liste ab', async () => {
    const antwort = await schreibe([REGEL, { ...REGEL, text: 'nochmal' }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toMatch(/Eintrag 2 · Feld `titel` · eintrag\.duplikat/)
    expect(antwort.text).toContain('Eintrag 1 dieser Liste')
  })

  it('lässt einen neuen Eintrag mit dem Titel eines verworfenen zu', async () => {
    const [alt] = await lege([REGEL])
    await lege([{ id: alt, status: 'verworfen', warum: 'zusammengeführt' }])

    const [neu] = await lege([REGEL])

    expect(neu).not.toBe(alt)
  })

  it('behandelt eine fremde ID wie eine unbekannte', async () => {
    const [fremd] = await lege([REGEL, BEOBACHTUNG], await verbinde(kontext(db, 'anna'))).then(ids => ids.slice(1))
    // paul hat nur e1; e2 gehört anna.
    await lege([REGEL])

    const aufFremde = await schreibe([{ id: fremd, status: 'verworfen', warum: 'x' }])
    const aufUnbekannte = await schreibe([{ id: 'e3', status: 'verworfen', warum: 'x' }])

    expect(fremd).toBe('e2')
    expect(aufFremde.isError).toBe(true)
    expect(aufFremde.text).toBe(aufUnbekannte.text.replaceAll('e3', 'e2'))
    // Und annas Eintrag ist unverändert.
    const beiAnna = (await suche({}, await verbinde(kontext(db, 'anna')))).text
    expect(beiAnna).toContain('id: e2 · art: beobachtung · status: aktiv')
  })

  it('lässt die Sperre fallen, wenn ein gesperrter Eintrag wieder aktiv wird, und sagt das', async () => {
    const [id] = await lege([{ ...BEOBACHTUNG, status: 'verworfen', sperre: true }])

    const antwort = await schreibe([{ id, status: 'aktiv', warum: 'doch bestätigt' }])

    expect(antwort.isError).toBe(false)
    expect(antwort.text).toContain(`Sperre an ${id} aufgehoben`)
    expect(antwort.text).not.toContain('sperre: true')
    const verfahren = alsAntwort(await claude.callTool({ name: 'get_playbook_week', arguments: {} })).text
    expect(verfahren).not.toContain('## Sperren')
  })
})

describe('Suchen und Lieferformat', () => {
  it('findet nach Art, Status und Woche', async () => {
    await lege([
      REGEL,
      { ...BEOBACHTUNG, woche: '2026-W50' },
      { ...BEOBACHTUNG, titel: 'Schläft vor Rennen schlecht', status: 'verworfen' },
    ])

    expect(idsIn((await suche({ art: 'regel' })).text)).toEqual(['e1'])
    expect(idsIn((await suche({ status: 'verworfen' })).text)).toEqual(['e3'])
    expect(idsIn((await suche({ woche: '2026-W50' })).text)).toEqual(['e2'])
  })

  it('findet die Einträge mit einer Fassung seit einem Tag', async () => {
    stelleUhr('2026-11-02T10:00:00Z')
    const [alt, geaendert] = await lege([REGEL, BEOBACHTUNG])
    stelleUhr('2026-12-07T10:00:00Z')
    await lege([{ id: geaendert, text: 'neu', warum: 'nachgeschärft' }])

    const ids = idsIn((await suche({ seit: '2026-12-01' })).text)

    expect(ids).toEqual([geaendert])
    expect(ids).not.toContain(alt)
  })

  it('zeigt mit Fassungen die alte Fassung samt Warum', async () => {
    stelleUhr('2026-10-14T08:00:00Z')
    const [id] = await lege([{ ...REGEL, text: 'RHR ≤ 55.' }])
    stelleUhr('2026-12-07T08:00:00Z')
    await lege([{ id, text: 'RHR ≤ 53.', warum: 'Ruhepuls seit dem Block niedriger' }])

    const ohne = (await suche({ art: 'regel' })).text
    const mit = (await suche({ art: 'regel', fassungen: true })).text

    expect(ohne).not.toContain('RHR ≤ 55.')
    expect(ohne).toContain('stand: 2026-12-07')
    expect(mit).toContain('Fassung 1 · stand: 2026-10-14')
    expect(mit).toContain('RHR ≤ 55.')
    expect(mit).toContain('Fassung 2 · stand: 2026-12-07 · warum: Ruhepuls seit dem Block niedriger')
  })

  it('gruppiert nach der Registry und stuft Überschriften im Text herab', async () => {
    await lege([
      { ...BEOBACHTUNG, text: '# Messung\nWerte aus Oktober' },
      REGEL,
    ])

    const text = (await suche()).text

    // Regeln vor Beobachtungen, je unter ihrer Gruppenüberschrift.
    expect(text.indexOf('## Regeln')).toBeGreaterThan(-1)
    expect(text.indexOf('## Regeln')).toBeLessThan(text.indexOf('## Beobachtungen'))
    expect(text).toContain('#### Messung')
    expect(text).not.toMatch(/^# Messung/m)
  })

  it('sagt, wenn nichts gefunden wurde', async () => {
    const antwort = await suche({ art: 'regel' })

    expect(antwort.isError).toBe(false)
    expect(antwort.text).toContain('Keine Einträge')
  })
})

describe('Verfahren tragen die Grundlagen', () => {
  const verfahren = async (name: string) =>
    alsAntwort(await claude.callTool({ name, arguments: {} }))

  for (const name of ['get_playbook_week', 'get_playbook_season']) {
    it(`${name} zeigt eine geänderte Regel in ihrer neuen Fassung`, async () => {
      const [id] = await lege([{ ...REGEL, text: 'RHR ≤ 55.' }])
      stelleUhr('2026-12-10T10:00:00Z')
      await lege([{ id, text: 'RHR ≤ 53.', warum: 'nachgeschärft' }])

      const { text, isError } = await verfahren(name)

      expect(isError).toBe(false)
      expect(text).toMatch(/^# Verfahren: /)
      expect(text).toContain(`### ${REGEL.titel}\nid: ${id} · art: regel · status: aktiv · urheber: athlet · stand: 2026-12-10\nRHR ≤ 53.`)
      expect(text).not.toContain('RHR ≤ 55.')
    })

    it(`${name} trägt Aktives und Vorgeschlagenes, ohne Woche, Erledigtes und Verworfenes, und die Titel der Sperren`, async () => {
      await lege([
        REGEL,
        { ...BEOBACHTUNG, titel: 'Vorschlag', status: 'vorgeschlagen' },
        { ...BEOBACHTUNG, titel: 'Nur diese Woche', woche: '2026-W50' },
        { ...BEOBACHTUNG, titel: 'Schon erledigt', status: 'erledigt' },
        { ...BEOBACHTUNG, titel: 'Widerlegt, ohne Sperre', status: 'verworfen' },
        { ...BEOBACHTUNG, titel: 'Nach Krafttraining keine Schwelle', status: 'verworfen', sperre: true, text: 'Begründung' },
      ])

      const { text } = await verfahren(name)

      expect(text).toContain(`### ${REGEL.titel}`)
      expect(text).toContain('### Vorschlag')
      expect(text).not.toContain('Nur diese Woche')
      expect(text).not.toContain('Schon erledigt')
      expect(text).not.toContain('Widerlegt, ohne Sperre')
      expect(text).toContain('## Sperren')
      expect(text).toContain('- Nach Krafttraining keine Schwelle (e6)')
      expect(text).not.toContain('Begründung')
    })
  }

  it('hängt bei leerem Buch nichts an', async () => {
    const ergebnis = await claude.callTool({ name: 'get_playbook_week', arguments: {} })

    expect((ergebnis.content as unknown[]).length).toBe(1)
  })

  it('lässt den Einstieg unverändert', async () => {
    await lege([REGEL])

    const { text } = await verfahren('get_playbook_onboarding')

    expect(text).toMatch(/^# Verfahren: Onboarding/)
    expect(text).not.toContain(REGEL.titel)
  })
})
