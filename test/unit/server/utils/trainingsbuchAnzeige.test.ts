import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Trainingsbuch } from '~~/shared/steuerung/trainingsbuch'
import { leseGrundlagen, wochenkoepfe } from '~~/shared/steuerung/grundlagen'

import { schreibeLegacyPlan, schreibeLegacyWoche } from '../../../helpers/legacyStore'
import { d1Sqlite } from '../../../helpers/d1Sqlite'
import { wochenZeilen } from '~~/server/utils/steuerung'

// Die Lesewege der Weboberfläche: Grundlagen-Seite (Issue #92), die Titel der Wochenköpfe
// und die Zeile über einer Woche auf Startseite und Körperdaten. Echtes Schema über
// `d1Sqlite`, Einträge über dasselbe Schreib-Modul wie der Connector.

let db: D1Database
const jetzt = () => new Date('2026-12-09T10:00:00Z')

async function schreibe(eintraege: Record<string, unknown>[]) {
  const antwort = await new Trainingsbuch(db, 'paul', jetzt).schreibe(eintraege)
  expect(antwort.fehler, antwort.text).toBeFalsy()
}

const REGEL = { art: 'regel', titel: 'Ampel vor harter Einheit', text: 'RHR ≤ 53.', status: 'aktiv', urheber: 'athlet' }
const FORM = { art: 'form', titel: 'Form', text: 'HM-Bestzeit 1:24.', status: 'aktiv', urheber: 'claude' }
const KOPF = { art: 'wochenkopf', titel: 'Entlastung nach dem Block', woche: '2026-W50', status: 'aktiv', urheber: 'claude' }

beforeEach(() => {
  db = d1Sqlite()
})

describe('leseGrundlagen', () => {
  it('liefert für einen Athleten ohne Einträge keine Gruppen, kein altes Markdown und keinen Umzug', async () => {
    expect(await leseGrundlagen(db, 'paul')).toEqual({ gruppen: [], legacy: null, imUmzug: false })
  })

  it('gruppiert Einträge ohne Woche in der Reihenfolge der Registry und trennt Geltendes von Früherem', async () => {
    await schreibe([
      REGEL,
      FORM,
      { ...REGEL, titel: 'Alte Regel', status: 'verworfen' },
      { ...KOPF },
    ])

    const { gruppen } = await leseGrundlagen(db, 'paul')

    expect(gruppen.map(g => g.gruppe)).toEqual(['Form', 'Regeln'])
    const regeln = gruppen.find(g => g.gruppe === 'Regeln')!
    expect(regeln.geltend.map(e => e.eintrag.stand.titel)).toEqual(['Ampel vor harter Einheit'])
    expect(regeln.frueher.map(e => e.eintrag.stand.titel)).toEqual(['Alte Regel'])
  })

  it('trägt zu jedem Eintrag seine Fassungen, die älteste zuerst', async () => {
    await schreibe([REGEL])
    await schreibe([{ id: 'e1', text: 'RHR ≤ 55.', warum: 'nachgeschärft' }])

    const regeln = (await leseGrundlagen(db, 'paul')).gruppen.find(g => g.gruppe === 'Regeln')!

    const [eintrag] = regeln.geltend
    expect(eintrag!.fassungen).toHaveLength(2)
    expect(eintrag!.fassungen![0]!.stand.text).toBe('RHR ≤ 53.')
    expect(eintrag!.fassungen![1]!.stand.text).toBe('RHR ≤ 55.')
  })

  it('zeigt die alten Grundlagen und den laufenden Umzug, bis er abgeschlossen ist', async () => {
    await schreibeLegacyPlan(db, 'paul', '  # Plan\n\nAlt.  ')

    const imUmzug = await leseGrundlagen(db, 'paul')
    expect(imUmzug.legacy).toContain('Alt.')
    expect(imUmzug.imUmzug).toBe(true)

    await new Trainingsbuch(db, 'paul', jetzt).schreibe([], { umzugAbschliessen: true })

    const danach = await leseGrundlagen(db, 'paul')
    expect(danach.legacy).toContain('Alt.')
    expect(danach.imUmzug).toBe(false)
  })

  it('liest nur die Grundlagen des eigenen Athleten', async () => {
    await schreibe([REGEL])

    expect((await leseGrundlagen(db, 'jonathan')).gruppen).toEqual([])
  })
})

describe('wochenkoepfe', () => {
  it('liefert den Titel des Wochenkopfs je Woche', async () => {
    await schreibe([KOPF, { ...KOPF, woche: '2026-W51', titel: 'Aufbau' }])

    expect(await wochenkoepfe(db, 'paul')).toEqual(new Map([
      ['2026-W50', 'Entlastung nach dem Block'],
      ['2026-W51', 'Aufbau'],
    ]))
  })

  it('übergeht verworfene Köpfe und Einträge ohne Woche', async () => {
    await schreibe([{ ...KOPF, status: 'verworfen' }, REGEL])

    expect((await wochenkoepfe(db, 'paul')).size).toBe(0)
  })

  it('trennt die Athleten', async () => {
    await schreibe([KOPF])

    expect((await wochenkoepfe(db, 'jonathan')).size).toBe(0)
  })
})

describe('wochenZeilen', () => {
  it('nimmt den Titel des Wochenkopfs vor dem alten Markdown', async () => {
    await schreibe([KOPF])
    await schreibeLegacyWoche(db, 'paul', '2026-W50', '## Alter Titel')

    const zeilen = await wochenZeilen(db, 'paul', ['2026-W50'])

    expect(zeilen.get('2026-W50')).toBe('Entlastung nach dem Block')
  })

  it('nimmt ohne Wochenkopf die erste Zeile des alten Markdowns, ohne Überschriftenzeichen', async () => {
    await schreibeLegacyWoche(db, 'paul', '2026-W49', '\n## Aufbauwoche\n\nMi: 5×1000')

    expect((await wochenZeilen(db, 'paul', ['2026-W49'])).get('2026-W49')).toBe('Aufbauwoche')
  })

  it('liefert für eine Woche ohne beides eine leere Zeile', async () => {
    expect((await wochenZeilen(db, 'paul', ['2026-W48'])).get('2026-W48')).toBe('')
  })

  it('beantwortet mehrere Wochen auf einmal', async () => {
    await schreibe([KOPF])
    await schreibeLegacyWoche(db, 'paul', '2026-W49', 'Alt')

    const zeilen = await wochenZeilen(db, 'paul', ['2026-W49', '2026-W50', '2026-W51'])

    expect([...zeilen]).toEqual([['2026-W49', 'Alt'], ['2026-W50', 'Entlastung nach dem Block'], ['2026-W51', '']])
  })

  it('liefert für keine gefragte Woche eine leere Auskunft', async () => {
    expect((await wochenZeilen(db, 'paul', [])).size).toBe(0)
  })
})

describe('Woche: hatInhalt', () => {
  const quellen = {
    ist: async () => ({ aktivitaeten: [], offeneTageAnzahl: 0, hinweise: [], koerperdaten: [] }),
    coachPlan: async () => ({ lage: 'nicht-verbunden' as const }),
  } as unknown as import('~~/shared/steuerung/woche').WochenQuellen

  it('ist falsch für eine leere Woche und wahr mit einem Wochenkopf', async () => {
    const { leseWoche } = await import('~~/shared/steuerung/woche')
    expect((await leseWoche(db, 'paul', '2026-W50', { quellen })).hatInhalt).toBe(false)

    await schreibe([KOPF])

    expect((await leseWoche(db, 'paul', '2026-W50', { quellen })).hatInhalt).toBe(true)
  })
})

describe('Web-Routen: ungültige Kalenderwoche', () => {
  // Die Routen nutzen Nitros Auto-Importe; hier als Globals nachgebaut.
  for (const route of ['woche', 'auszug']) {
    it(`${route}/[kw] antwortet bei 2026-W99, 2026-W00 und 2027-W53 mit 400`, async () => {
      vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
      vi.stubGlobal('getRouterParam', (e: { kw: string }) => e.kw)
      vi.stubGlobal('createError', (o: { statusCode: number }) => Object.assign(new Error('fehler'), o))
      const handler = (await import(`~~/server/api/steuerung/${route}/[kw].get.ts`)).default as (e: { kw: string }) => Promise<unknown>

      for (const kw of ['2026-W99', '2026-W00', '2027-W53']) {
        await expect(handler({ kw }), kw).rejects.toMatchObject({ statusCode: 400 })
      }
      vi.unstubAllGlobals()
    })
  }
})
