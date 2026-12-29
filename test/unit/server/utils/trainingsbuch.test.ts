import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

import { AktivitaetArchive } from '~~/shared/garmin/aktivitaetArchive'
import type { Aktivitaet } from '~~/shared/garmin/formatAktivitaet'
import type { Koerperdaten } from '~~/shared/garmin/formatKoerperdaten'
import { KoerperdatenArchive } from '~~/shared/garmin/koerperdatenArchive'
import { synthetischesFitZip } from '../../../helpers/garmin/synthetischesFit'
import { HOECHSTENS_SPERREN, PRUEFUNGEN, SPERREN_IM_UMZUG } from '~~/shared/steuerung/arten'
import { TOOL_SCHREIBEN as SCHREIBEN, TOOL_SUCHEN as SUCHEN } from '~~/shared/steuerung/trainingsbuch'

import uebernommenerLauf from '../../../fixtures/uebernommener-lauf.json'
import coachEinheitAbsolviert from '../../../fixtures/coach-einheit-absolviert.json'
import grundlagenNachUmzug from '../../../fixtures/grundlagen-nach-umzug.json'
import { schreibeLegacyPlan, schreibeLegacyWoche } from '../../../helpers/legacyStore'
import { d1Sqlite } from '../../../helpers/d1Sqlite'
import { buildMcpServer, VERFAHRENS_ZEILE } from '~~/server/utils/mcpServer'
import type { McpKontext } from '~~/server/utils/mcpServer'

/**
 * Das Trainingsbuch aus Einträgen mit Fassungen (Issue #89, Spec #94), getestet an
 * **einer** Naht: dem MCP-Server. Rein gehen Tool-Aufrufe, raus kommt das Markdown, das
 * Claude liest. Kein Test greift auf Store, Schema oder SQL zu, auch nicht zum
 * Vorbelegen — Einträge entstehen über das Schreib-Tool, wie im Chat. Ausnahme ist,
 * wie beim Archiv der Aktivitäten, was kein Tool mehr schreibt: Der Altbestand (alte
 * Grundlagen und Wochen) entsteht seit #97 nirgends mehr neu und wird über den Store
 * vorbelegt, dem die alten Tabellen gehören (`altbestand`).
 *
 * Je Prüfung der Art-Registry gibt es genau einen Test, benannt nach ihr (ADR-0015);
 * der letzte Test hier hält das fest.
 */

const ORIGIN = 'https://dev.training.example.dev'
// Ein gültiger Key mit frischem Token: Garmin wird ohne Token-Tausch gefragt.
const GUELTIGER_KEY = JSON.stringify({ key: 'k', ablauf: '2099-01-01T00:00:00.000Z', token: 't', token_ablauf: '2099-01-01T00:00:00.000Z' })

/** Eine verstellbare Uhr: Fassungen an verschiedenen Tagen, ohne auf echte Zeit zu warten. */
let jetzt = new Date('2026-12-09T10:00:00Z')
const stelleUhr = (iso: string) => {
  jetzt = new Date(iso)
}

/**
 * Garmin und Final Surge aus der Sicht des Netzes (Spec #94: Live-Abrufe über gestubbte
 * Netzwerkaufrufe). `garminSuche` sind die Treffer der Aktivitätssuche, `coachPlan` die
 * Workouts von Final Surge oder `'haengt'` für eine Quelle, die nicht antwortet.
 * `abrufe` hält fest, wohin gefragt wurde.
 */
let garminSuche: Record<string, unknown>[] = []
let coachPlan: Record<string, unknown>[] | 'haengt' = []
let abrufe: string[] = []

function netz(eingabe: string | URL | Request): Promise<Response> {
  const url = String(eingabe instanceof Request ? eingabe.url : eingabe)
  abrufe.push(url)
  const json = (wert: unknown) => Promise.resolve(new Response(JSON.stringify(wert), { status: 200 }))
  if (url.includes('finalsurge.com')) {
    if (coachPlan === 'haengt') return new Promise(() => {})
    return json({ success: true, data: coachPlan })
  }
  if (url.includes('/activitylist-service/')) return json(garminSuche)
  if (url.includes('/activity-service/activity/')) return json({})
  if (url.includes('/download-service/files/activity/')) return Promise.resolve(new Response(synthetischesFitZip() as BodyInit, { status: 200 }))
  // Körperdaten: Garmin hat für die gefragten Tage nichts (leerer Body, ADR-0003).
  if (url.includes('connectapi.garmin.com')) return Promise.resolve(new Response('', { status: 200 }))
  throw new Error(`Unerwarteter Abruf im Test: ${url}`)
}

/** Ein KV im Speicher: Garmin ist gültig verbunden, Final Surge auf Wunsch auch. */
function speicherKv(userId: string, { finalSurge = false } = {}): KVNamespace {
  const werte = new Map<string, string>([[`user:${userId}:garmin`, GUELTIGER_KEY]])
  if (finalSurge) {
    werte.set(`user:${userId}:finalsurge`, JSON.stringify({ email: 'a@b.c', password: 'p' }))
    werte.set(`user:${userId}:finalsurge:session`, JSON.stringify({ userKey: 'u', token: 't' }))
  }
  return {
    async get(key: string, typ?: string) {
      const wert = werte.get(key) ?? null
      return wert !== null && typ === 'json' ? JSON.parse(wert) : wert
    },
    async put(key: string, wert: string) { werte.set(key, wert) },
    async delete(key: string) { werte.delete(key) },
  } as unknown as KVNamespace
}

/** Ein Bucket, der nur annimmt: Der Import legt Original, Detail und Verläufe ab. */
const BUCKET = { put: async () => {}, get: async () => null } as unknown as R2Bucket

/**
 * Ein Athlet auf einer gemeinsamen Datenbank. Garmin ist gültig verbunden, damit die
 * Verfahren ohne Vorspann antworten; Final Surge nur mit `finalSurge`.
 */
function kontext(db: D1Database, userId = 'paul', { finalSurge = false } = {}): McpKontext {
  return {
    userId,
    db,
    kv: speicherKv(userId, { finalSurge }),
    bucket: BUCKET,
    origin: ORIGIN,
    jetzt: () => jetzt,
    zeitlimits: { garminMs: 2_000, finalSurgeMs: 100 },
  }
}

async function verbinde(k: McpKontext) {
  const [clientSeite, serverSeite] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1.0.0' })
  await Promise.all([client.connect(clientSeite), buildMcpServer(k).connect(serverSeite)])
  return client
}

interface Antwort { text: string, isError: boolean }

/** Eine Tool-Antwort als ein Text, ohne die `VERFAHRENS_ZEILE` davor (eigener Test unter „Verfahrenszeile"). */
function alsAntwort(ergebnis: unknown): Antwort {
  const { content, isError } = ergebnis as { content: { text?: string }[], isError?: boolean }
  return { text: content.filter(b => b.text !== VERFAHRENS_ZEILE).map(b => b.text ?? '').join('\n'), isError: isError === true }
}

let db: D1Database
let claude: Client

/** Claude schreibt eine Liste von Einträgen. */
async function schreibe(eintraege: Record<string, unknown>[], client = claude): Promise<Antwort> {
  return alsAntwort(await client.callTool({ name: SCHREIBEN, arguments: { eintraege } }))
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
const KONFIGURATION = { art: 'konfiguration', titel: 'Konfiguration', text: 'Coach: ja, Plan aus Final Surge.', status: 'aktiv', urheber: 'athlet' }
const FORM = { art: 'form', titel: 'Form', text: 'HM-Bestzeit 1:24, VDOT 52.', status: 'aktiv', urheber: 'claude' }
const RENNEN = { art: 'rennen', titel: 'Halbmarathon Berlin', datum: '2027-04-04', distanz_km: 21.1, status: 'aktiv', urheber: 'athlet' }
const BLOCK = { art: 'block', titel: 'Grundlage Winter', von_kw: '2026-W49', bis_kw: '2027-W04', status: 'aktiv', urheber: 'athlet' }
// Die Woche der Uhr (Mittwoch, 2026-12-09) ist 2026-W50: Montag 2026-12-07 bis Sonntag 2026-12-13.
const WOCHENKOPF = { art: 'wochenkopf', titel: 'Entlastung nach dem Block', woche: '2026-W50', status: 'aktiv', urheber: 'claude' }
const RUECKBLICK = { art: 'rueckblick', titel: 'Rückblick', woche: '2026-W50', status: 'aktiv', urheber: 'claude' }
const TAG = { art: 'tag', titel: 'Schwelle 3×10 min', datum: '2026-12-08', status: 'aktiv', urheber: 'athlet', schluessel: true }
const MELDUNG = { art: 'meldung', titel: 'Beine schwer nach der Schwelle', datum: '2026-12-08T19:30', status: 'aktiv', urheber: 'athlet' }
const TERMIN = { art: 'termin', titel: 'Skiurlaub', datum: '2026-12-26', bis: '2027-01-02', status: 'aktiv', urheber: 'athlet' }

/** Claude ruft ein Verfahren (oder ein anderes Tool ohne Argumente) auf. */
async function rufe(name: string, client = claude): Promise<Antwort> {
  return alsAntwort(await client.callTool({ name, arguments: {} }))
}

/** Claude liest eine Woche. */
async function woche(kw: string, argumente: Record<string, unknown> = {}, client = claude): Promise<Antwort> {
  return alsAntwort(await client.callTool({ name: 'get_week', arguments: { woche: kw, ...argumente } }))
}

/** Der Anhang eines Verfahrens: der letzte Text-Block hinter dem Verfahrenstext. */
async function anhang(name = 'get_playbook'): Promise<string | undefined> {
  const { content } = await claude.callTool({ name, arguments: {} }) as { content: { text: string }[] }
  // Das Verfahren steht immer da (ADR-0016: mit den Buchregeln in einem Text); alles danach ist der Anhang.
  return content.length > 1 ? content.at(-1)!.text : undefined
}

/** Eine Aktivität, wie der Import des Garmin-Kontexts sie archiviert. */
function aktivitaet(id: number, datum: string, felder: Partial<Aktivitaet> = {}): Aktivitaet {
  return {
    id, date: datum, name: 'Lauf', type: 'running', sport: 'running', start_local: `${datum}T08:00:00`,
    distance_km: 10, duration_s: 3000, moving_duration_s: 3000, pace: '5:00', elevation_gain_m: 20,
    avg_hr: 140, max_hr: 155, cadence_spm: 176, avg_power_w: null, calories: 600,
    training_effect_aerobic: 3.1, training_effect_anaerobic: 0.4, rpe: null, feel: null,
    normalized_power_w: null, running_dynamics: null, hr_time_in_zone_s: null, laps: [], has_streams: false,
    ...felder,
  }
}

/** Körperdaten eines Tages, wie das Archiv sie hält. */
function koerper(datum: string): Koerperdaten {
  return {
    date: datum,
    hrv: { status: 'BALANCED', last_night_avg: 52, weekly_avg: 50, baseline_low: 45, baseline_high: 60 },
    sleep: { duration_seconds: 27_000, deep_seconds: null, light_seconds: null, rem_seconds: null, awake_seconds: null, score: 82, score_qualifier: null, avg_stress: null, resting_heart_rate: 47 },
    stress: { avg: 25, max: 80 },
    body_battery: { charged: 60, drained: 55 },
  }
}

/**
 * Belegt das Archiv des Garmin-Kontexts vor (Spec #94: Aktivitäten und Körperdaten als
 * Archivzeilen) und markiert die Tage der Woche 2026-W50 als abgefragt, so dass nur heute
 * und gestern live geholt werden.
 */
async function archiviere(aktivitaeten: Aktivitaet[], koerperdaten: Koerperdaten[] = []) {
  const archiv = new AktivitaetArchive(db, BUCKET)
  for (const a of aktivitaeten) await archiv.schreibe('paul', a, { original: null, detail: '{}', verlaeufe: null })
  await archiv.markiereTage('paul', ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'])
  for (const k of koerperdaten) await new KoerperdatenArchive(db).upsert('paul', k.date, k)
}

/**
 * Belegt den Altbestand vor: Grundlagen und Wochen im alten Format, wie sie vor dem
 * Umstieg mit den alten Schreib-Tools entstanden sind (seit #97 entfallen).
 */
const altbestand = {
  grundlagen: (content: string) => schreibeLegacyPlan(db, 'paul', content),
  woche: (kw: string, content: string) => schreibeLegacyWoche(db, 'paul', kw, content),
}

beforeEach(async () => {
  stelleUhr('2026-12-09T10:00:00Z')
  garminSuche = []
  coachPlan = []
  abrufe = []
  vi.stubGlobal('fetch', vi.fn(netz))
  db = d1Sqlite()
  claude = await verbinde(kontext(db))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Prüfungen der Art-Registry', () => {
  it('feld.pflicht: eine neue Regel ohne Titel, Status und Urheber, ein Block ohne von_kw, ein Rennen, Tag oder eine Meldung ohne Datum, ein Rennen ohne distanz_km und ein Wochenkopf oder Rückblick ohne Woche werden abgelehnt', async () => {
    const { von_kw: _ohneVon, ...blockOhneVon } = BLOCK
    const { datum: _ohneDatum, ...rennenOhneDatum } = RENNEN
    const { datum: _tagOhneDatum, ...tagOhneDatum } = TAG
    const { datum: _meldungOhneDatum, ...meldungOhneDatum } = MELDUNG
    const { woche: _kopfOhneWoche, ...kopfOhneWoche } = WOCHENKOPF
    const { woche: _rueckblickOhneWoche, ...rueckblickOhneWoche } = RUECKBLICK
    const { distanz_km: _ohneDistanz, ...rennenOhneDistanz } = RENNEN

    const antwort = await schreibe([
      { art: 'regel', text: 'nur Text' }, blockOhneVon, rennenOhneDatum,
      tagOhneDatum, meldungOhneDatum, kopfOhneWoche, rueckblickOhneWoche, rennenOhneDistanz,
    ])

    expect(antwort.isError).toBe(true)
    for (const feld of ['titel', 'status', 'urheber']) {
      expect(antwort.text).toMatch(new RegExp(`Eintrag 1 · Feld \`${feld}\` · feld\\.pflicht`))
    }
    expect(antwort.text).toMatch(/Eintrag 2 · Feld `von_kw` · feld\.pflicht/)
    expect(antwort.text).toMatch(/Eintrag 3 · Feld `datum` · feld\.pflicht/)
    // Ein Tag ohne Datum hätte keinen Platz in der Woche.
    expect(antwort.text).toMatch(/Eintrag 4 · Feld `datum` · feld\.pflicht/)
    expect(antwort.text).toMatch(/Eintrag 5 · Feld `datum` · feld\.pflicht/)
    // Wochenkopf und Rückblick brauchen die Woche ausdrücklich.
    expect(antwort.text).toMatch(/Eintrag 6 · Feld `woche` · feld\.pflicht/)
    expect(antwort.text).toMatch(/Eintrag 7 · Feld `woche` · feld\.pflicht/)
    // Ohne Distanz ist ein Rennen nicht einzuordnen (Issue #112).
    expect(antwort.text).toMatch(/Eintrag 8 · Feld `distanz_km` · feld\.pflicht/)
  })

  it('feld.unbekannt: ein vertipptes Feld wird abgelehnt, statt still wegzufallen', async () => {
    const antwort = await schreibe([{ ...REGEL, title: 'Ampel' }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('feld.unbekannt')
    expect(antwort.text).toContain('`title`')
  })

  it('feld.nicht-erlaubt: eine Regel mit Datum, eine Form mit Woche oder Block, ein Block mit Block, eine Regel mit Distanz, Zielzeit oder Ergebnis und eine Form mit aufgeraeumt werden abgelehnt', async () => {
    const [block] = await lege([BLOCK])

    const antwort = await schreibe([
      { ...REGEL, datum: '2026-12-09' },
      { ...FORM, woche: '2026-W50', block },
      { ...BLOCK, titel: 'Spezifik', von_kw: '2027-W05', bis_kw: '2027-W10', block },
      { ...REGEL, titel: 'Zehner', distanz_km: 10, zielzeit: '40:00', ergebnis: '39:50' },
      { ...FORM, aufgeraeumt: '2026-12-09' },
    ])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toMatch(/Eintrag 1 · Feld `datum` · feld\.nicht-erlaubt/)
    expect(antwort.text).toMatch(/Eintrag 2 · Feld `woche` · feld\.nicht-erlaubt/)
    expect(antwort.text).toMatch(/Eintrag 2 · Feld `block` · feld\.nicht-erlaubt/)
    expect(antwort.text).toMatch(/Eintrag 3 · Feld `block` · feld\.nicht-erlaubt/)
    // Distanz, Zielzeit und Ergebnis trägt nur ein Rennen.
    for (const feld of ['distanz_km', 'zielzeit', 'ergebnis']) {
      expect(antwort.text).toMatch(new RegExp(`Eintrag 4 · Feld \`${feld}\` · feld\\.nicht-erlaubt`))
    }
    // Den Tag des Aufräumens trägt nur die Konfiguration.
    expect(antwort.text).toMatch(/Eintrag 5 · Feld `aufgeraeumt` · feld\.nicht-erlaubt/)
  })

  it('Kalenderwoche streng: eine Woche, die es nicht gibt, wird als feld.format abgelehnt (W99, W00, W53 in einem Jahr mit 52 Wochen)', async () => {
    const antwort = await schreibe([
      { ...WOCHENKOPF, woche: '2026-W99' },
      { ...WOCHENKOPF, woche: '2026-W00' },
      { ...WOCHENKOPF, woche: '2027-W53' },
      { ...BLOCK, von_kw: '2026-W99', bis_kw: '2025-W53' },
    ])

    expect(antwort.isError).toBe(true)
    for (const n of [1, 2, 3]) expect(antwort.text).toMatch(new RegExp(`Eintrag ${n} · Feld \`woche\` · feld\\.format`))
    expect(antwort.text).toMatch(/Eintrag 4 · Feld `von_kw` · feld\.format/)
    expect(antwort.text).toMatch(/Eintrag 4 · Feld `bis_kw` · feld\.format/)
  })

  it('feld.format: Status, Urheber, Woche, ein mehrzeiliger Titel, Distanz, Zielzeit oder Ergebnis eines Rennens und der Tag des Aufräumens außerhalb ihrer Form werden abgelehnt', async () => {
    const antwort = await schreibe([
      { ...BEOBACHTUNG, titel: 'zwei\nZeilen', status: 'offen', urheber: 'trainer', woche: '2026-49' },
    ])

    expect(antwort.isError).toBe(true)
    for (const feld of ['titel', 'status', 'urheber', 'woche']) {
      expect(antwort.text).toMatch(new RegExp(`Feld \`${feld}\` · feld\\.format`))
    }

    const kalender = await schreibe([
      { ...RENNEN, datum: '04.04.2027' },
      { ...RENNEN, titel: 'Stadtlauf', datum: '2027-02-30' },
      { ...BLOCK, von_kw: '2026-49', bis_kw: '2027-W4' },
      { ...KONFIGURATION, aufgeraeumt: '09.12.2026' },
    ])
    expect(kalender.text).toMatch(/Eintrag 1 · Feld `datum` · feld\.format/)
    expect(kalender.text).toMatch(/Eintrag 2 · Feld `datum` · feld\.format/)
    expect(kalender.text).toMatch(/Eintrag 3 · Feld `von_kw` · feld\.format/)
    expect(kalender.text).toMatch(/Eintrag 3 · Feld `bis_kw` · feld\.format/)
    expect(kalender.text).toMatch(/Eintrag 4 · Feld `aufgeraeumt` · feld\.format/)

    // Eine Meldung trägt einen Zeitpunkt, ein Tag nur ein Datum.
    const zeitpunkt = await schreibe([
      { ...MELDUNG, datum: '2026-12-08 19:30' },
      { ...MELDUNG, titel: 'Spät', datum: '2026-12-08T25:00' },
      { ...TAG, datum: '2026-12-08T07:30' },
    ])
    expect(zeitpunkt.text).toMatch(/Eintrag 1 · Feld `datum` · feld\.format: .*YYYY-MM-DDTHH:MM/)
    expect(zeitpunkt.text).toMatch(/Eintrag 2 · Feld `datum` · feld\.format/)
    expect(zeitpunkt.text).toMatch(/Eintrag 3 · Feld `datum` · feld\.format/)
    await lege([MELDUNG, { ...MELDUNG, titel: 'Gut geschlafen', datum: '2026-12-09' }])

    // Laufzeiten als H:MM:SS oder M:SS, die Distanz als Zahl über 0 (Issue #112).
    const rennen = await schreibe([
      { ...RENNEN, distanz_km: 0, zielzeit: '1h24', ergebnis: '84 min' },
      { ...RENNEN, titel: 'Stadtlauf', distanz_km: -5, zielzeit: '1:60:00', ergebnis: '38:61' },
    ])
    for (const pos of [1, 2]) {
      for (const feld of ['distanz_km', 'zielzeit', 'ergebnis']) {
        expect(rennen.text).toMatch(new RegExp(`Eintrag ${pos} · Feld \`${feld}\` · feld\\.format`))
      }
    }
    expect(rennen.text).toContain('H:MM:SS')
  })

  it('art.unbekannt: eine unbekannte Art wird abgelehnt', async () => {
    const antwort = await schreibe([{ ...REGEL, art: 'regle' }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('art.unbekannt')
    // Claude erfährt, welche Arten es gibt.
    expect(antwort.text).toContain('beobachtung')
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

  it('verweis.art: ein Block-Verweis zeigt auf einen Block, ein Zielrennen auf ein Rennen', async () => {
    const [rennen, block] = await lege([RENNEN, BLOCK])

    const falsch = await schreibe([
      { ...BEOBACHTUNG, block: rennen },
      { ...BLOCK, titel: 'Spezifik', von_kw: '2027-W05', bis_kw: '2027-W12', zielrennen: block },
    ])

    expect(falsch.isError).toBe(true)
    expect(falsch.text).toMatch(new RegExp(`Eintrag 1 · Feld \`block\` · verweis\\.art: ${rennen} ist ein Eintrag der Art rennen`))
    expect(falsch.text).toMatch(new RegExp(`Eintrag 2 · Feld \`zielrennen\` · verweis\\.art: ${block} ist ein Eintrag der Art block`))

    // Richtig gesetzt, stehen beide Verweise in der Kopfzeile.
    const richtig = await schreibe([
      { ...REGEL, block },
      { ...BLOCK, titel: 'Spezifik', von_kw: '2027-W05', bis_kw: '2027-W12', zielrennen: rennen },
    ])
    expect(richtig.isError, richtig.text).toBe(false)
    expect(richtig.text).toContain(`art: regel · status: aktiv · urheber: athlet · block: ${block}`)
    expect(richtig.text).toContain(`von_kw: 2027-W05 · bis_kw: 2027-W12 · zielrennen: ${rennen}`)
  })

  it('art.obergrenze: eine zweite Konfiguration, ein zweites Profil, eine zweite Form oder Baseline wird abgelehnt, auch neben einer erledigten; ebenso ein zweiter Wochenkopf oder Rückblick je Woche und ein zweiter Tag je Datum', async () => {
    const erste = await lege(['konfiguration', 'profil', 'form', 'baseline'].map(art => ({
      art, titel: `Erste ${art}`, status: 'erledigt', urheber: 'claude',
    })))

    const antwort = await schreibe(['konfiguration', 'profil', 'form', 'baseline'].map(art => ({
      art, titel: `Zweite ${art}`, status: 'aktiv', urheber: 'claude',
    })))

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('Nichts gespeichert: 4 Verstöße')
    erste.forEach((id, i) => {
      expect(antwort.text).toMatch(new RegExp(`Eintrag ${i + 1} · Feld \`art\` · art\\.obergrenze: .*${id}`))
    })

    // Gezählt wird nur, was nicht verworfen ist.
    await lege([{ id: erste[2], status: 'verworfen', warum: 'falsch erfasst' }])
    await lege([{ ...FORM, titel: 'Zweite form' }])

    // Je Woche: ein Wochenkopf (auch neben einem erledigten) und ein Rückblick; je Datum: ein Tag.
    const [kopf, rueckblick, tag] = await lege([{ ...WOCHENKOPF, status: 'erledigt' }, RUECKBLICK, TAG])

    const jeWoche = await schreibe([
      { ...WOCHENKOPF, titel: 'Zweiter Kopf' },
      { ...RUECKBLICK, titel: 'Zweiter Rückblick' },
      { ...TAG, titel: 'Doch locker', schluessel: false },
    ])

    expect(jeWoche.isError).toBe(true)
    expect(jeWoche.text).toMatch(new RegExp(`Eintrag 1 · Feld \`art\` · art\\.obergrenze: .*je Woche.*${kopf}`))
    expect(jeWoche.text).toMatch(new RegExp(`Eintrag 2 · Feld \`art\` · art\\.obergrenze: .*je Woche.*${rueckblick}`))
    expect(jeWoche.text).toMatch(new RegExp(`Eintrag 3 · Feld \`art\` · art\\.obergrenze: .*je Datum.*${tag}`))

    // In einer anderen Woche und an einem anderen Datum ist Platz.
    await lege([
      { ...WOCHENKOPF, titel: 'Zweiter Kopf', woche: '2026-W51' },
      { ...RUECKBLICK, woche: '2026-W51' },
      { ...TAG, titel: 'Doch locker', datum: '2026-12-09' },
    ])
    // Einen Tag auf ein belegtes Datum zu verschieben, ist derselbe Fehler.
    const verschoben = await schreibe([{ id: tag, datum: '2026-12-09', warum: 'getauscht' }])
    expect(verschoben.text).toMatch(new RegExp(`Eintrag 1 \\(${tag}\\) · Feld \`art\` · art\\.obergrenze`))

    // Je Aktivität eine Bewertung, auch neben einer erledigten; eine andere Aktivität hat Platz.
    await archiviere([aktivitaet(4711, '2026-12-08'), aktivitaet(4712, '2026-12-08', { start_local: '2026-12-08T18:00:00' })])
    const BEWERTUNG = { art: 'bewertung', titel: 'Schwelle getroffen', aktivitaet_id: 4711, status: 'erledigt', urheber: 'claude' }
    const [bewertung] = await lege([BEWERTUNG])
    const zweite = await schreibe([{ ...BEWERTUNG, titel: 'Doch zu schnell', status: 'aktiv' }])
    expect(zweite.text).toMatch(new RegExp(`Eintrag 1 · Feld \`art\` · art\\.obergrenze: .*je Aktivität.*${bewertung}`))
    await lege([{ ...BEWERTUNG, aktivitaet_id: 4712 }])
  })

  it('termin.datum-nicht-nach-bis: ein Termin, der nach seinem letzten Tag beginnt, wird abgelehnt', async () => {
    const antwort = await schreibe([{ ...TERMIN, bis: '2026-12-20' }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toMatch(/Eintrag 1 · Feld `bis` · termin\.datum-nicht-nach-bis/)
    // Ein Termin an einem Tag hat bis gleich datum.
    await lege([{ ...TERMIN, bis: '2026-12-26' }])
  })

  it('block.von-nicht-nach-bis: ein Block, der nach seinem Ende beginnt, wird abgelehnt', async () => {
    const antwort = await schreibe([{ ...BLOCK, von_kw: '2027-W04', bis_kw: '2026-W49' }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toMatch(/Eintrag 1 · Feld `bis_kw` · block\.von-nicht-nach-bis/)
    // Ein Block aus einer einzigen Woche ist erlaubt.
    await lege([{ ...BLOCK, von_kw: '2026-W49', bis_kw: '2026-W49' }])
  })

  it('block.ueberschneidung: Blöcke überschneiden sich nicht, verworfene zählen nicht', async () => {
    const [winter] = await lege([BLOCK])

    const antwort = await schreibe([
      { ...BLOCK, titel: 'Spezifik', von_kw: '2027-W04', bis_kw: '2027-W12' },
      { ...BLOCK, titel: 'Regeneration', von_kw: '2027-W13', bis_kw: '2027-W14' },
    ])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('Nichts gespeichert: 1 Verstoß')
    expect(antwort.text).toMatch(new RegExp(`Eintrag 1 · Feld \`von_kw\` · block\\.ueberschneidung: .*${winter}`))

    // Nach dem Verwerfen des alten Blocks ist die Zeit frei.
    await lege([{ id: winter, status: 'verworfen', warum: 'Plan geändert' }])
    await lege([{ ...BLOCK, titel: 'Spezifik', von_kw: '2027-W04', bis_kw: '2027-W12' }])
  })

  it('sperre.nur-verworfen: eine Sperre an einer aktiven Regel wird abgelehnt', async () => {
    const antwort = await schreibe([{ ...REGEL, sperre: true }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('sperre.nur-verworfen')
  })

  it('sperre.hoechstens: eine Sperre über der Grenze wird abgelehnt', async () => {
    const zehn = Array.from({ length: HOECHSTENS_SPERREN }, (_, i) => ({
      art: 'beobachtung', titel: `Fehler ${i + 1}`, status: 'verworfen', urheber: 'claude', sperre: true,
    }))
    await lege(zehn)

    const antwort = await schreibe([{ ...REGEL, status: 'verworfen', sperre: true }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('sperre.hoechstens')
    expect((await suche({ art: 'regel' })).text).not.toContain(REGEL.titel)
  })

  it('woche.aus-datum: ein Tag oder eine Meldung mit einer Woche, die nicht zum Datum passt, wird abgelehnt', async () => {
    const antwort = await schreibe([
      { ...TAG, woche: '2026-W51' },
      // Der Neujahrstag 2027 ist ein Freitag und gehört nach ISO noch zur Woche 2026-W53.
      { ...MELDUNG, datum: '2027-01-01T08:00', woche: '2027-W01' },
    ])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toMatch(/Eintrag 1 · Feld `woche` · woche\.aus-datum: .*2026-12-08.*2026-W50/)
    expect(antwort.text).toMatch(/Eintrag 2 · Feld `woche` · woche\.aus-datum: .*2027-01-01.*2026-W53/)

    // Eine passende Woche ist erlaubt, nötig ist sie nicht.
    await lege([{ ...TAG, woche: '2026-W50' }, { ...MELDUNG, datum: '2027-01-01T08:00' }])
  })

  it('meldung.nur-verwerfen: eine Meldung lässt sich nach der ersten Fassung nur noch verwerfen', async () => {
    const [id] = await lege([MELDUNG])

    const geaendert = await schreibe([{ id, text: 'doch nicht so schwer', warum: 'nachgefragt' }])
    const erledigt = await schreibe([{ id, status: 'erledigt', warum: 'besprochen' }])
    const verworfenMitText = await schreibe([{ id, status: 'verworfen', titel: 'Anders', warum: 'falsch' }])

    expect(geaendert.isError).toBe(true)
    expect(geaendert.text).toMatch(new RegExp(`Eintrag 1 \\(${id}\\) · Feld \`text\` · meldung\\.nur-verwerfen`))
    expect(erledigt.text).toMatch(new RegExp(`Eintrag 1 \\(${id}\\) · Feld \`status\` · meldung\\.nur-verwerfen`))
    expect(verworfenMitText.text).toMatch(new RegExp(`Feld \`titel\` · meldung\\.nur-verwerfen`))
    // Verwerfen geht, und das Warum bleibt Pflicht.
    expect((await schreibe([{ id, status: 'verworfen' }])).text).toContain('warum.pflicht')
    await lege([{ id, status: 'verworfen', warum: 'dem falschen Tag zugeordnet' }])
  })

  it('aktivitaet.im-archiv: eine Bewertung zu einer Aktivität, die nicht im Archiv liegt, wird abgelehnt', async () => {
    const BEWERTUNG = { art: 'bewertung', titel: 'Schwelle getroffen', status: 'aktiv', urheber: 'claude' }

    const antwort = await schreibe([{ ...BEWERTUNG, aktivitaet_id: 4711 }])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toMatch(/Eintrag 1 · Feld `aktivitaet_id` · aktivitaet\.im-archiv: .*get_week/)
    // Liegt sie im Archiv, setzt der Server Datum und Woche aus ihr.
    await archiviere([aktivitaet(4711, '2026-12-08')])
    expect((await schreibe([{ ...BEWERTUNG, aktivitaet_id: 4711 }])).text)
      .toContain('art: bewertung · status: aktiv · urheber: claude · woche: 2026-W50 · datum: 2026-12-08 · aktivitaet_id: 4711')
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

describe('Termin', () => {
  it('braucht ein Datum, bis ist ein Kalendertag oder fehlt bei einem Tag; zwei Urlaube mit gleichem Titel sind kein Duplikat', async () => {
    const { datum: _ohneDatum, ...ohneDatum } = TERMIN
    const antwort = await schreibe([ohneDatum, { ...TERMIN, titel: 'Camp', bis: '02.01.2027' }])

    expect(antwort.text).toMatch(/Eintrag 1 · Feld `datum` · feld\.pflicht/)
    expect(antwort.text).toMatch(/Eintrag 2 · Feld `bis` · feld\.format/)
    expect((await schreibe([TERMIN, { ...TERMIN, datum: '2027-03-01', bis: null }])).text)
      .toContain('art: termin · status: aktiv · urheber: athlet · datum: 2026-12-26 · bis: 2027-01-02')
  })
})

describe('Rennen mit festen Feldern', () => {
  it('ein Rennen trägt Distanz, Zielzeit und Ergebnis in der Kopfzeile', async () => {
    const antwort = await schreibe([{ ...RENNEN, zielzeit: '1:24:00' }, { ...RENNEN, titel: 'Crosslauf', distanz_km: 9.6, ergebnis: '38:10' }])

    expect(antwort.isError, antwort.text).toBe(false)
    expect(antwort.text).toContain('art: rennen · status: aktiv · urheber: athlet · datum: 2027-04-04 · distanz_km: 21.1 · zielzeit: 1:24:00')
    expect(antwort.text).toContain('datum: 2027-04-04 · distanz_km: 9.6 · ergebnis: 38:10')
  })

  it('das Ergebnis nach dem Rennen ist eine neue Fassung mit ergebnis', async () => {
    const [rennen] = await lege([{ ...RENNEN, zielzeit: '1:24:00' }])

    await lege([{ id: rennen, ergebnis: '1:23:41', status: 'erledigt', warum: 'gelaufen' }])

    expect((await suche({ art: 'rennen' })).text).toContain('distanz_km: 21.1 · zielzeit: 1:24:00 · ergebnis: 1:23:41')
  })
})

describe('Schreiben', () => {
  it('die Beschreibung des Schreib-Tools nennt je Art knapp, was sie ist, und die Felder über die allgemeinen hinaus', async () => {
    const { tools } = await claude.listTools()
    const beschreibung = tools.find(t => t.name === SCHREIBEN)!.description!

    expect(beschreibung).toContain('`form`: Leistungsstand mit Messungen und Paces, kein Thema; höchstens 1.')
    expect(beschreibung).toContain('`regel`: prüfst du ungefragt: Ampeln, Grenzen, Messkonventionen; block, sperre.')
    expect(beschreibung).toContain('`rennen`: Ziel- oder Nebenrennen; datum (Pflicht), distanz_km (Pflicht), zielzeit, ergebnis.')
    // Titel, Text, Status und Urheber trägt jede Art; sie stehen einmal da, nicht je Art.
    expect(beschreibung.split('urheber').length - 1).toBeLessThanOrEqual(2)
  })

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
    const verfahren = alsAntwort(await claude.callTool({ name: 'get_playbook', arguments: {} })).text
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

  it('get_playbook setzt die Grenze der Sperren ein, statt den Platzhalter zu zeigen', async () => {
    const { text } = await verfahren('get_playbook')

    expect(text).toContain(`Sind es ${HOECHSTENS_SPERREN}, fragst du`)
    expect(text).not.toMatch(/\{[A-Z_]+\}/)
  })

  for (const name of ['get_playbook']) {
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
      // Eine Beobachtung steht kompakt, mit ihrem Status, wenn sie nicht aktiv ist.
      expect(text).toMatch(/^- Vorschlag \(e\d+\) · vorgeschlagen$/m)
      expect(text).not.toContain('Nur diese Woche')
      expect(text).not.toContain('Schon erledigt')
      expect(text).not.toContain('Widerlegt, ohne Sperre')
      expect(text).toContain('## Sperren')
      expect(text).toMatch(/^- Nach Krafttraining keine Schwelle$/m)
      expect(text).not.toContain('(e6)')
      expect(text).not.toContain('Begründung')
    })
  }

  it('hängt bei leerem Buch nichts an', async () => {
    const ergebnis = await claude.callTool({ name: 'get_playbook', arguments: {} })

    expect((ergebnis.content as unknown[]).length).toBe(1)
    expect(await anhang()).toBeUndefined()
  })

  it('lässt den Einstieg unverändert', async () => {
    await lege([REGEL])

    const { text } = await verfahren('get_playbook_onboarding')

    expect(text).toMatch(/^# Verfahren: Einstieg/)
    expect(text).not.toContain(REGEL.titel)
  })
})

describe('Grundlagen', () => {
  it('eine neue Form ist eine neue Fassung der Form', async () => {
    stelleUhr('2026-11-02T10:00:00Z')
    const [form] = await lege([FORM])
    stelleUhr('2026-12-09T10:00:00Z')

    await lege([{ id: form, text: 'HM-Bestzeit 1:22, VDOT 54.', warum: 'neue Bestzeit in Valencia' }])

    const verlauf = (await suche({ art: 'form', fassungen: true })).text
    expect(idsIn(verlauf)).toEqual([form])
    expect(verlauf).toContain('Fassung 1 · stand: 2026-11-02')
    expect(verlauf).toContain('Fassung 2 · stand: 2026-12-09 · warum: neue Bestzeit in Valencia')
    const verfahren = await anhang()
    expect(verfahren).toContain('VDOT 54')
    expect(verfahren).not.toContain('VDOT 52')
  })

  it('das Verfahren trägt alle Arten der Grundlagen, gruppiert in der Reihenfolge der Registry', async () => {
    const [rennen] = await lege([RENNEN])
    const [block] = await lege([{ ...BLOCK, zielrennen: rennen }])
    await lege([
      { art: 'thema', titel: 'Ernährung im Rennen', status: 'aktiv', urheber: 'athlet' },
      { art: 'entscheidung', titel: 'Kein Hallenrennen im Januar', status: 'aktiv', urheber: 'athlet' },
      { art: 'offener_punkt', titel: 'Laktattest buchen', status: 'aktiv', urheber: 'claude', block },
      { art: 'begriff', titel: 'Schwelle', text: 'Pace, die ich 60 min halte.', status: 'aktiv', urheber: 'athlet' },
      BEOBACHTUNG,
      { ...REGEL, block },
      { art: 'beschwerde', titel: 'Wade links', status: 'aktiv', urheber: 'athlet' },
      { art: 'baseline', titel: 'Baseline', text: 'RHR 48, HRV 42.', status: 'aktiv', urheber: 'claude' },
      FORM,
      { art: 'profil', titel: 'Profil', status: 'aktiv', urheber: 'athlet' },
      { art: 'konfiguration', titel: 'Konfiguration', text: 'Coach: ja, Final Surge.', status: 'aktiv', urheber: 'athlet' },
    ])

    const text = (await anhang())!

    const gruppen = ['Konfiguration', 'Profil', 'Form', 'Baseline', 'Rennen', 'Blöcke', 'Beschwerden', 'Regeln',
      'Beobachtungen', 'Begriffe', 'Offene Punkte', 'Entscheidungen', 'Themen']
    const positionen = gruppen.map(g => text.indexOf(`\n## ${g}\n`))
    for (const [i, p] of positionen.entries()) expect(p, gruppen[i]).toBeGreaterThan(-1)
    expect([...positionen].sort((a, b) => a - b)).toEqual(positionen)
    expect(text).toContain(`### Grundlage Winter\nid: ${block} · art: block · status: aktiv · urheber: athlet · von_kw: 2026-W49 · bis_kw: 2027-W04 · zielrennen: ${rennen}`)
    expect(text).toContain(`- Halbmarathon Berlin (${rennen}) · 2027-04-04 · 21,1 km`)
  })

  it('die Verfahrensantwort enthält keine erledigten oder verworfenen Einträge außer den Titeln der Sperren', async () => {
    await lege([
      { ...FORM, titel: 'Form vom Sommer', status: 'erledigt' },
      { ...RENNEN, titel: 'Abgesagter Lauf', status: 'verworfen' },
      { ...BLOCK, titel: 'Alter Block', status: 'erledigt', von_kw: '2026-W30', bis_kw: '2026-W40' },
      { art: 'begriff', titel: 'Veralteter Begriff', status: 'erledigt', urheber: 'athlet' },
      { art: 'offener_punkt', titel: 'Erledigte Frage', status: 'erledigt', urheber: 'claude' },
      { art: 'beschwerde', titel: 'Ausgeheilte Achillessehne', status: 'erledigt', urheber: 'athlet' },
      { art: 'thema', titel: 'Verworfenes Thema', status: 'verworfen', urheber: 'claude' },
      { ...REGEL, titel: 'Gesperrte Regel', status: 'verworfen', sperre: true, text: 'Begründung der Sperre' },
      { art: 'entscheidung', titel: 'Geltende Entscheidung', status: 'aktiv', urheber: 'athlet' },
    ])

    for (const name of ['get_playbook']) {
      const text = (await anhang(name))!
      expect(text).toContain('- Geltende Entscheidung (')
      for (const titel of ['Form vom Sommer', 'Abgesagter Lauf', 'Alter Block', 'Veralteter Begriff', 'Erledigte Frage',
        'Ausgeheilte Achillessehne', 'Verworfenes Thema', 'Begründung der Sperre']) {
        expect(text, titel).not.toContain(titel)
      }
      expect(text).toMatch(/^- Gesperrte Regel$/m)
    }
  })
})

describe('Zu klären', () => {
  const ZU_KLAEREN = '## Zu klären'

  it('fehlt, wenn nichts zu klären ist', async () => {
    stelleUhr('2026-11-30T10:00:00Z')
    const [block] = await lege([BLOCK, { ...RENNEN, datum: '2026-12-06' }])
    await lege([{ ...REGEL, block }, KONFIGURATION])
    stelleUhr('2026-12-04T10:00:00Z')
    await lege([{ ...BEOBACHTUNG, status: 'vorgeschlagen' }])
    stelleUhr('2026-12-09T10:00:00Z')

    // Block läuft noch, Rennen schon mit Ergebnis, Vorschlag 5 Tage alt, Konfiguration 9 Tage.
    const [rennen] = idsIn((await suche({ art: 'rennen' })).text)
    await lege([{ id: rennen, status: 'erledigt', ergebnis: '1:23:40', warum: 'Ergebnis' }])

    const text = (await anhang())!
    expect(text).toContain('### Ampel vor harter Einheit')
    expect(text).not.toContain(ZU_KLAEREN)
  })

  it('nennt einen vorbeigegangenen Block mit der Zahl seiner noch aktiven Einträge, vor den Grundlagen', async () => {
    const [vorbei, ohneEintraege, erledigt] = await lege([
      { ...BLOCK, titel: 'Herbstblock', von_kw: '2026-W40', bis_kw: '2026-W45' },
      { ...BLOCK, titel: 'Sommerblock', von_kw: '2026-W30', bis_kw: '2026-W35', status: 'erledigt' },
      { ...BLOCK, titel: 'Frühjahrsblock', von_kw: '2026-W10', bis_kw: '2026-W20', status: 'erledigt' },
    ])
    await lege([
      { ...REGEL, block: vorbei },
      { ...BEOBACHTUNG, block: vorbei },
      { art: 'offener_punkt', titel: 'Schon erledigt', status: 'erledigt', urheber: 'claude', block: vorbei },
      { art: 'begriff', titel: 'Tempo im Frühjahr', status: 'aktiv', urheber: 'athlet', block: erledigt },
      { ...BLOCK, titel: 'Winterblock', von_kw: '2026-W49', bis_kw: '2027-W04' },
    ])

    for (const name of ['get_playbook']) {
      const text = (await anhang(name))!
      const zuKlaeren = text.slice(text.indexOf(ZU_KLAEREN), text.indexOf('\n## ', text.indexOf(ZU_KLAEREN) + 1))

      expect(text.indexOf(ZU_KLAEREN)).toBeGreaterThan(-1)
      expect(text.indexOf(ZU_KLAEREN)).toBeLessThan(text.indexOf('## Blöcke'))
      expect(zuKlaeren).toMatch(new RegExp(`Block „Herbstblock“ \\(${vorbei}, bis 2026-W45\\).*2 aktive Einträge`))
      expect(zuKlaeren).toMatch(new RegExp(`Block „Frühjahrsblock“ \\(${erledigt}, bis 2026-W20\\).*1 aktiver Eintrag`))
      expect(zuKlaeren).not.toContain(ohneEintraege)
      expect(zuKlaeren).not.toContain('Winterblock')
    }
  })

  it('nennt ein gelaufenes Rennen ohne Ergebnis', async () => {
    stelleUhr('2026-11-20T10:00:00Z')
    const [ohne, mit, verworfen, kommend, nurImText] = await lege([
      { ...RENNEN, titel: 'Crosslauf', datum: '2026-12-06' },
      { ...RENNEN, titel: 'Nikolauslauf', datum: '2026-12-06' },
      { ...RENNEN, titel: 'Abgesagter Lauf', datum: '2026-12-06', status: 'verworfen' },
      RENNEN,
      { ...RENNEN, titel: 'Adventslauf', datum: '2026-12-06' },
    ])
    stelleUhr('2026-12-07T08:00:00Z')
    await lege([
      { id: mit, status: 'erledigt', ergebnis: '38:10', warum: 'Ergebnis' },
      // Eine Fassung nach dem Renntag reicht nicht mehr: Das Ergebnis gehört ins Feld.
      { id: nurImText, status: 'erledigt', text: 'In 41:02 gelaufen.', warum: 'Ergebnis' },
    ])
    stelleUhr('2026-12-09T10:00:00Z')

    const text = (await anhang())!
    const zuKlaeren = text.slice(text.indexOf(ZU_KLAEREN))

    expect(zuKlaeren).toMatch(new RegExp(`Rennen „Crosslauf“ \\(${ohne}, 2026-12-06\\) ist gelaufen, ohne Ergebnis`))
    expect(zuKlaeren).toMatch(new RegExp(`Rennen „Adventslauf“ \\(${nurImText}, 2026-12-06\\)`))
    expect(zuKlaeren).toContain('`ergebnis`')
    expect(zuKlaeren).not.toContain(`(${mit},`)
    expect(zuKlaeren).not.toContain(`(${verworfen},`)
    expect(zuKlaeren).not.toContain(`(${kommend},`)
  })

  it('nennt eine vergangene Woche, deren Wochenkopf nicht erledigt ist', async () => {
    const [offen, entwurf, erledigt, verworfen, aktuell] = await lege([
      { ...WOCHENKOPF, titel: 'Schwellenwoche', woche: '2026-W48' },
      { ...WOCHENKOPF, titel: 'Nie gestartet', woche: '2026-W47', status: 'vorgeschlagen' },
      { ...WOCHENKOPF, titel: 'Abgeschlossen', woche: '2026-W49', status: 'erledigt' },
      { ...WOCHENKOPF, titel: 'Verworfen', woche: '2026-W46', status: 'verworfen' },
      WOCHENKOPF,
    ])

    const text = (await anhang())!
    const zuKlaeren = text.slice(text.indexOf(ZU_KLAEREN))

    expect(zuKlaeren).toMatch(new RegExp(`Woche 2026-W48 ist vorbei.*„Schwellenwoche“ \\(${offen}\\) ist aktiv`))
    expect(zuKlaeren).toMatch(new RegExp(`Woche 2026-W47 ist vorbei.*\\(${entwurf}\\) ist vorgeschlagen`))
    for (const id of [erledigt, verworfen, aktuell]) expect(zuKlaeren).not.toContain(`(${id})`)
  })

  it('nennt Einträge, die seit mehr als 7 Tagen vorgeschlagen sind, gerechnet ab dem letzten Wechsel auf vorgeschlagen', async () => {
    stelleUhr('2026-11-01T10:00:00Z')
    const [alt, zurueck, frisch] = await lege([
      { ...BEOBACHTUNG, titel: 'Alter Vorschlag', status: 'vorgeschlagen' },
      { ...REGEL, titel: 'Wieder vorgeschlagen', status: 'vorgeschlagen' },
      { ...REGEL, titel: 'Frischer Vorschlag', status: 'aktiv' },
    ])
    stelleUhr('2026-11-20T10:00:00Z')
    // Ein neuer Text ändert nichts daran, seit wann er vorgeschlagen ist.
    await lege([{ id: alt, text: 'nachgeschärft', warum: 'genauer' }])
    stelleUhr('2026-12-02T10:00:00Z')
    await lege([
      { id: zurueck, status: 'aktiv', warum: 'angenommen' },
      { id: frisch, status: 'vorgeschlagen', warum: 'neu zur Debatte' },
    ])
    stelleUhr('2026-12-03T10:00:00Z')
    await lege([{ id: zurueck, status: 'vorgeschlagen', warum: 'doch offen' }])
    stelleUhr('2026-12-10T10:00:00Z')

    const text = (await anhang())!
    const zuKlaeren = text.slice(text.indexOf(ZU_KLAEREN), text.indexOf('\n## ', text.indexOf(ZU_KLAEREN) + 1))

    expect(zuKlaeren).toMatch(new RegExp(`„Alter Vorschlag“ \\(${alt}, beobachtung\\) ist seit 2026-11-01 vorgeschlagen`))
    // Seit dem 2. und 3. Dezember: 8 und 7 Tage.
    expect(zuKlaeren).toMatch(new RegExp(`„Frischer Vorschlag“ \\(${frisch}, regel\\) ist seit 2026-12-02 vorgeschlagen`))
    expect(zuKlaeren).not.toContain(zurueck)
  })

  describe('Aufräumen fällig', () => {
    const zuKlaerenIn = (text: string) => text.includes(ZU_KLAEREN)
      ? text.slice(text.indexOf(ZU_KLAEREN), text.indexOf('\n## ', text.indexOf(ZU_KLAEREN) + 1))
      : ''

    it('ist 14 Tage nach der ersten Fassung der Konfiguration fällig, solange nie aufgeräumt wurde', async () => {
      stelleUhr('2026-11-20T10:00:00Z')
      const [konfiguration] = await lege([KONFIGURATION])
      stelleUhr('2026-11-30T10:00:00Z')
      // Eine spätere Fassung verschiebt den Anfang nicht.
      await lege([{ id: konfiguration, text: 'Coach: nein.', warum: 'Coach weg' }])

      stelleUhr('2026-12-03T10:00:00Z')
      expect(zuKlaerenIn((await anhang())!)).not.toContain('Aufräumen')

      stelleUhr('2026-12-04T10:00:00Z')
      const zeile = zuKlaerenIn((await anhang())!)
      expect(zeile).toContain('Aufräumen fällig')
      expect(zeile).toContain('noch nie aufgeräumt')
      expect(zeile).toContain('14 Tagen')
      expect(zeile).toContain('Abschnitt „Aufräumen“')
    })

    it('rechnet ab dem Tag in `aufgeraeumt` der Konfiguration', async () => {
      stelleUhr('2026-11-01T10:00:00Z')
      const [konfiguration] = await lege([KONFIGURATION])
      stelleUhr('2026-12-01T10:00:00Z')
      const antwort = await schreibe([{ id: konfiguration, aufgeraeumt: '2026-12-01', warum: 'Aufgeräumt' }])
      expect(antwort.text).toContain('aufgeraeumt: 2026-12-01')

      stelleUhr('2026-12-14T10:00:00Z')
      expect(zuKlaerenIn((await anhang())!)).not.toContain('Aufräumen')

      stelleUhr('2026-12-15T10:00:00Z')
      const zeile = zuKlaerenIn((await anhang())!)
      expect(zeile).toContain('Aufräumen fällig')
      expect(zeile).toContain('2026-12-01')
      expect(zeile).toContain('14 Tagen')
    })

    it('ist fällig, solange die Grundlagen im Anhang länger als 20.000 Zeichen sind, auch direkt nach dem Aufräumen', async () => {
      const [, regel] = await lege([
        { ...KONFIGURATION, aufgeraeumt: '2026-12-09' },
        { ...REGEL, text: 'Lang. '.repeat(3500) },
      ])

      const zeile = zuKlaerenIn((await anhang())!)
      expect(zeile).toContain('Aufräumen fällig')
      expect(zeile).toMatch(/Die Grundlagen im Anhang sind \d{2}\.\d{3} Zeichen lang, die Grenze ist 20\.000/)
      // get_training_foundations liefert alles ganz, misst aber dieselbe kompakte Form.
      expect(zuKlaerenIn((await rufe('get_training_foundations')).text)).toContain('Aufräumen fällig')

      await lege([{ id: regel, text: 'Kurz.', warum: 'gekürzt' }])
      expect(zuKlaerenIn((await anhang())!)).not.toContain('Aufräumen')
    })
  })
})

describe('Wochen', () => {
  const OFFENER_PUNKT = { art: 'offener_punkt', titel: 'Laktattest buchen', woche: '2026-W49', status: 'aktiv', urheber: 'claude' }

  it('Tag und Meldung bekommen ihre Woche aus dem Datum', async () => {
    const antwort = await schreibe([TAG, { ...MELDUNG, datum: '2027-01-01T08:00' }])

    expect(antwort.isError, antwort.text).toBe(false)
    expect(antwort.text).toContain('art: tag · status: aktiv · urheber: athlet · woche: 2026-W50 · datum: 2026-12-08 · schluessel: true')
    expect(antwort.text).toContain('art: meldung · status: aktiv · urheber: athlet · woche: 2026-W53 · datum: 2027-01-01T08:00')

    // Wird der Tag verschoben, wandert er mit seinem Datum in die andere Woche.
    const [tag] = idsIn(antwort.text)
    await lege([{ id: tag, datum: '2026-12-15', warum: 'verschoben' }])
    expect((await woche('2026-W51')).text).toContain(`id: ${tag} · art: tag · status: aktiv · urheber: athlet · woche: 2026-W51 · datum: 2026-12-15`)
    expect((await woche('2026-W50')).text).not.toContain(TAG.titel)
  })

  it('eine neue Woche zeigt Wochenkopf, Rückblick, die Tage mit ihren Meldungen und die übrigen Einträge der Woche', async () => {
    stelleUhr('2026-12-02T10:00:00Z')
    const [punkt] = await lege([OFFENER_PUNKT])
    stelleUhr('2026-12-09T10:00:00Z')
    const ids = await lege([
      { ...WOCHENKOPF, text: 'Umfang −20 %, eine Schwelle am Dienstag.' },
      { ...MELDUNG, text: 'RPE 8, Waden fest.' },
      { ...TAG, text: '3×10 min @ 3:50, 2 min Trabpause.' },
      { ...TAG, titel: 'Locker 8 km', datum: '2026-12-07', schluessel: false },
      { ...MELDUNG, titel: 'Gut geschlafen', datum: '2026-12-09T07:10' },
      { art: 'entscheidung', titel: 'Kein Krafttraining diese Woche', woche: '2026-W50', status: 'aktiv', urheber: 'athlet' },
      { ...BEOBACHTUNG, woche: '2026-W50' },
      { ...RUECKBLICK, text: 'Noch offen.' },
    ])
    const [kopf, meldung, tag, , , entscheidung, , rueckblick] = ids

    const { text, isError } = await woche('2026-W50')

    expect(isError).toBe(false)
    expect(text).toMatch(/^# Woche 2026-W50 \(2026-12-07 bis 2026-12-13\)/)
    const reihenfolge = [
      '## Wochenkopf', `id: ${kopf}`, '## Rückblick', `id: ${rueckblick}`,
      '## Montag, 2026-12-07', '### Locker 8 km',
      '## Dienstag, 2026-12-08', `id: ${tag}`, `id: ${meldung}`,
      '## Mittwoch, 2026-12-09', '### Gut geschlafen',
      '## Beobachtungen', '## Entscheidungen', `id: ${entscheidung}`,
      '## Offene Punkte früherer Wochen', `id: ${punkt}`,
    ]
    const positionen = reihenfolge.map(t => text.indexOf(t))
    for (const [i, p] of positionen.entries()) expect(p, reihenfolge[i]).toBeGreaterThan(-1)
    expect([...positionen].sort((a, b) => a - b)).toEqual(positionen)
    // Kopfzeilen in den Feldnamen des Schreib-Tools, mit Text.
    expect(text).toContain(`### Schwelle 3×10 min\nid: ${tag} · art: tag · status: aktiv · urheber: athlet · woche: 2026-W50 · datum: 2026-12-08 · schluessel: true · stand: 2026-12-09\n3×10 min @ 3:50`)
    expect(text).toContain(`id: ${meldung} · art: meldung · status: aktiv · urheber: athlet · woche: 2026-W50 · datum: 2026-12-08T19:30`)
    // Tage ohne Einträge stehen nicht da.
    expect(text).not.toContain('Donnerstag')
  })

  it('ein aktiver offener Punkt aus einer früheren Woche erscheint in jeder späteren Woche, ein erledigter nicht', async () => {
    stelleUhr('2026-12-02T10:00:00Z')
    const [aktiv, erledigt] = await lege([OFFENER_PUNKT, { ...OFFENER_PUNKT, titel: 'Schuhe bestellen' }])
    stelleUhr('2026-12-09T10:00:00Z')
    await lege([{ id: erledigt, status: 'erledigt', warum: 'bestellt' }])

    // Die aktuelle Woche hat selbst noch keinen Eintrag.
    const text = (await woche('2026-W50')).text

    expect(text).toContain('## Offene Punkte früherer Wochen')
    expect(text).toContain(`### Laktattest buchen\nid: ${aktiv} · art: offener_punkt · status: aktiv · urheber: claude · woche: 2026-W49`)
    expect(text).not.toContain('Schuhe bestellen')
    expect((await woche('2027-W02')).text).toContain(`id: ${aktiv}`)
    // In ihrer eigenen Woche steht er bei den Einträgen der Woche, davor gar nicht.
    const eigene = (await woche('2026-W49')).text
    expect(eigene).toContain(`## Offene Punkte\n\n### Laktattest buchen`)
    expect(eigene).not.toContain('früherer Wochen')
    expect((await woche('2026-W48')).text).toBe('')
  })

  it('eine Woche zeigt die Fassungen eines Tags nur mit fassungen: true', async () => {
    stelleUhr('2026-12-06T18:00:00Z')
    const [tag] = await lege([{ ...TAG, text: '3×10 min @ 3:50' }])
    stelleUhr('2026-12-08T06:00:00Z')
    await lege([{ id: tag, text: '3×8 min @ 3:50', warum: 'Wade zwickt' }])

    const ohne = (await woche('2026-W50')).text
    const mit = (await woche('2026-W50', { fassungen: true })).text

    expect(ohne).toContain('3×8 min @ 3:50')
    expect(ohne).not.toContain('3×10 min @ 3:50')
    expect(ohne).not.toContain('Fassung 1')
    expect(mit).toContain('Fassung 1 · stand: 2026-12-06')
    expect(mit).toContain('3×10 min @ 3:50')
    expect(mit).toContain('Fassung 2 · stand: 2026-12-08 · warum: Wade zwickt')
  })

  it('die neueste Fassung wiederholt den Eintrag nicht, sie trägt nur Stand und Warum', async () => {
    const [tag] = await lege([{ ...TAG, text: '3×10 min @ 3:50' }])
    await lege([{ id: tag, text: '3×8 min @ 3:50', warum: 'Wade zwickt' }])

    const mit = (await woche('2026-W50', { fassungen: true })).text

    expect(mit.split('3×8 min @ 3:50').length - 1).toBe(1)
    expect(mit).toContain('Fassung 2 · stand: 2026-12-09 · warum: Wade zwickt · der Stand oben')
  })

  it('mit fassungen: true steht der Fassungs-Block nur bei Einträgen mit mehr als einer Fassung', async () => {
    const [tag] = await lege([{ ...TAG, text: '3×10 min @ 3:50' }, WOCHENKOPF, MELDUNG])
    await lege([{ id: tag, text: '3×8 min @ 3:50', warum: 'Wade zwickt' }])

    const mit = (await woche('2026-W50', { fassungen: true })).text

    expect(mit.split('Fassungen, älteste zuerst').length - 1).toBe(1)
    expect(mit).toContain('Fassung 2 · stand: 2026-12-09 · warum: Wade zwickt')
  })

  it('eine Legacy-Woche wird unverändert geliefert', async () => {
    const markdown = '# KW 48\n\n## Plan\n| Tag | Soll |\n|---|---|\n| Mo | Ruhe |\n'
    await altbestand.woche('2026-W48', markdown)

    expect((await woche('2026-W48')).text).toBe(markdown)
    expect((await woche('2026-W47')).text).toBe('')
  })

  it('eine Umstiegswoche liefert zuerst das Markdown, darunter die Einträge', async () => {
    const markdown = '# KW 50\n\n## Entwurf\nMo Ruhe, Di Schwelle'
    await altbestand.woche('2026-W50', markdown)
    const [tag] = await lege([TAG])

    const text = (await woche('2026-W50')).text

    expect(text.startsWith(`${markdown}\n\n`)).toBe(true)
    expect(text.indexOf('# Woche 2026-W50')).toBeGreaterThan(markdown.length)
    expect(text.indexOf(`id: ${tag}`)).toBeGreaterThan(text.indexOf('# Woche 2026-W50'))
  })

  it('die Wochenliste enthält alte und neue Wochen, jede einmal, aufsteigend', async () => {
    await altbestand.woche('2026-W50', '# KW 50')
    await altbestand.woche('2026-W48', '# KW 48')
    await lege([
      TAG,
      { ...WOCHENKOPF, woche: '2026-W51' },
      { ...BEOBACHTUNG, woche: '2026-W49' },
      REGEL,
      // Eine Woche aus nur Verworfenem zeigt nichts und steht deshalb nicht in der Liste.
      { ...WOCHENKOPF, woche: '2026-W52', status: 'verworfen' },
    ])

    expect(JSON.parse((await rufe('list_weeks')).text)).toEqual(['2026-W48', '2026-W49', '2026-W50', '2026-W51'])
  })

  it('die Wochenliste enthält auch Wochen, in denen nur gelaufen wurde', async () => {
    await altbestand.woche('2026-W48', '# KW 48')
    await lege([{ ...WOCHENKOPF, woche: '2026-W50' }])
    const archiv = new AktivitaetArchive(db, BUCKET)
    for (const a of [aktivitaet(1, '2026-11-18'), aktivitaet(2, '2026-12-10'), aktivitaet(3, '2026-12-16'), aktivitaet(4, '2026-12-17')]) {
      await archiv.schreibe('paul', a, { original: null, detail: '{}', verlaeufe: null })
    }
    // Ein anderer Athlet bringt seine Wochen nicht mit.
    await archiv.schreibe('jonathan', aktivitaet(5, '2026-10-01'), { original: null, detail: '{}', verlaeufe: null })

    expect(JSON.parse((await rufe('list_weeks')).text)).toEqual(['2026-W47', '2026-W48', '2026-W50', '2026-W51'])
  })

  it('zwei Tage derselben Woche mit gleichem Titel sind kein Duplikat', async () => {
    await lege([
      { ...TAG, titel: 'Locker 8 km', datum: '2026-12-07', schluessel: false },
      { ...TAG, titel: 'Locker 8 km', datum: '2026-12-09', schluessel: false },
    ])
  })

  it('unter der Überschrift steht der Block, der in der abgefragten Woche läuft, mit Woche n von m, auch über den Jahreswechsel', async () => {
    // Grundlage Winter: 2026-W49 bis 2027-W04; 2026 hat eine W53.
    const [block] = await lege([BLOCK, WOCHENKOPF, { ...WOCHENKOPF, woche: '2027-W01' }, { ...WOCHENKOPF, woche: '2027-W06' }])

    expect((await woche('2026-W50')).text).toMatch(new RegExp(`^# Woche 2026-W50 \\(2026-12-07 bis 2026-12-13\\)\\nBlock: Grundlage Winter \\(${block}\\) · Woche 2 von 9\\n`))
    expect((await woche('2027-W01')).text).toContain(`Block: Grundlage Winter (${block}) · Woche 6 von 9`)
    // Außerhalb jedes Blocks entfällt die Zeile; ein verworfener Block zählt nicht.
    expect((await woche('2027-W06')).text).not.toContain('Block:')
    await lege([{ id: block, status: 'verworfen', warum: 'Plan geändert' }])
    expect((await woche('2026-W50')).text).not.toContain('Block:')
  })

  it('unter der Überschrift steht je Termin, der die Woche berührt, eine Zeile', async () => {
    const [urlaub, lauf] = await lege([
      TERMIN,
      { ...TERMIN, titel: 'Firmenlauf', datum: '2026-12-10', bis: null },
      { ...TERMIN, titel: 'Camp', datum: '2027-02-01', bis: '2027-02-07' },
      WOCHENKOPF, { ...WOCHENKOPF, woche: '2026-W52' }, { ...WOCHENKOPF, woche: '2026-W53' }, { ...WOCHENKOPF, woche: '2027-W01' },
    ])

    const w50 = (await woche('2026-W50')).text
    expect(w50).toMatch(new RegExp(`^# Woche 2026-W50 \\(2026-12-07 bis 2026-12-13\\)\\nTermin: Firmenlauf \\(${lauf}\\) · 2026-12-10\\n`))
    expect(w50).not.toContain('Skiurlaub')
    // Über den Jahreswechsel steht der Urlaub in beiden Wochen, die er berührt (2026 hat eine W53).
    for (const kw of ['2026-W52', '2026-W53']) {
      expect((await woche(kw)).text).toContain(`Termin: Skiurlaub (${urlaub}) · 2026-12-26–2027-01-02`)
    }
    const w01 = (await woche('2027-W01')).text
    expect(w01).not.toContain('Skiurlaub')
    expect(w01).not.toContain('Camp')
  })
})

describe('Woche mit Ist, Körperdaten und Coach-Plan', () => {
  const BEWERTUNG = { art: 'bewertung', titel: 'Schwelle getroffen', status: 'aktiv', urheber: 'claude' }
  const WORKOUT = { workout_date: '2026-12-08T00:00:00', name: 'Schwelle 3×10', description: '3×10 min Schwelle', Activities: [{ activity_type_name: 'Laufen', activity_sub_type_name: 'Schwelle' }] }

  /** Claude im Gespräch mit einem Athleten, der Final Surge verbunden hat. */
  async function mitCoach() {
    claude = await verbinde(kontext(db, 'paul', { finalSurge: true }))
  }

  it('eine Woche zeigt je Tag Aktivitäten, die Summe, kompakte Körperdaten und den Coach-Plan', async () => {
    await archiviere(
      [aktivitaet(1001, '2026-12-07', { name: 'Locker', distance_km: 8, duration_s: 2700 }), aktivitaet(1002, '2026-12-08', { name: 'Schwelle', distance_km: 12.5, duration_s: 3300 })],
      [koerper('2026-12-07')],
    )
    coachPlan = [WORKOUT, { ...WORKOUT, workout_date: '2026-12-10T00:00:00', name: 'Locker 10 km', description: '' }]
    await mitCoach()
    const [tag] = await lege([TAG])

    const { text, isError } = await woche('2026-W50')

    expect(isError).toBe(false)
    expect(text).toContain('Summe der Woche:\nLaufen: 2 · 20,5 km · 1:40:00')
    expect(text).toContain('## Montag, 2026-12-07\n\nKörperdaten: Ruhepuls 47 · HRV 52 (Wochenschnitt 50 · BALANCED) · Schlaf 7:30 h, Score 82 · Stress Ø 25 · Body Battery +60/−55')
    expect(text).toContain('### Aktivität 08:00 · Locker\naktivitaet_id: 1001 · running · 8,0 km · 45:00 · 5:00/km · Ø HF 140')
    // Zahlen in der Woche stehen deutsch, mit Komma (auch der Training Effect).
    expect(text).toContain('· TE 3,1/0,4')
    // Dienstag: Coach-Plan, das eigene Soll (der Tag) und die Aktivität, in dieser Reihenfolge.
    const dienstag = text.slice(text.indexOf('## Dienstag, 2026-12-08'), text.indexOf('## Donnerstag'))
    expect(dienstag).toContain('Coach-Plan: Schwelle 3×10 (Laufen · Schwelle): 3×10 min Schwelle')
    expect(dienstag.indexOf(`id: ${tag}`)).toBeLessThan(dienstag.indexOf('aktivitaet_id: 1002'))
    expect(dienstag).not.toContain('Soll: der Coach-Plan')
    // Donnerstag hat keinen Tag: Dann ist der Coach-Plan das Soll. Das sagt das Verfahren,
    // nicht jeder Tag (Issue #110, Nachtrag).
    expect(text).toContain('## Donnerstag, 2026-12-10\n\nCoach-Plan: Locker 10 km (Laufen · Schwelle)')
    expect(text).not.toContain('Soll: der Coach-Plan')
    // Die Körperdaten kommen kompakt, nicht als JSON.
    expect(text).not.toContain('resting_heart_rate')
  })

  it('ein aus der Uhr übernommener Lauf ist kein Coach-Plan; Ruhetag und echte Coach-Einheit bleiben', async () => {
    await archiviere([aktivitaet(1001, '2026-12-07'), aktivitaet(1002, '2026-12-08'), aktivitaet(1003, '2026-12-09')])
    coachPlan = [
      { ...uebernommenerLauf, workout_date: '2026-12-07T00:00:00' },
      { ...coachEinheitAbsolviert, workout_date: '2026-12-08T00:00:00' },
      { workout_date: '2026-12-09T00:00:00', name: null, description: null, coach_assigned: false, external_data_source: null, Activities: [{ activity_type_name: 'Ruhetag' }] },
      { ...uebernommenerLauf, workout_date: '2026-12-09T00:00:00' },
    ]
    await mitCoach()

    const text = (await woche('2026-W50')).text
    const tag = (datum: string) => text.slice(text.indexOf(`, ${datum}`), text.indexOf('## ', text.indexOf(`, ${datum}`) + 1))

    expect(tag('2026-12-07')).not.toContain('Coach-Plan')
    expect(tag('2026-12-07')).not.toContain('Soll: der Coach-Plan')
    expect(tag('2026-12-08')).toContain('Coach-Plan: 40\' easy + Strides !!! (Laufen')
    expect(tag('2026-12-09')).toContain('Coach-Plan: Ruhetag')
    expect(text).not.toContain('Coach-Plan: Workout')
  })

  it('ist Final Surge verbunden, aber die Woche leer, sagt die Woche das', async () => {
    await archiviere([aktivitaet(1001, '2026-12-07')])
    coachPlan = [{ ...uebernommenerLauf, workout_date: '2026-12-07T00:00:00' }]
    await mitCoach()

    expect((await woche('2026-W50')).text).toContain('Coach-Plan: für diese Woche nichts eingetragen.')
    // Auch eine Woche ganz ohne Ist und Einträge sagt es, statt leer zu bleiben.
    coachPlan = []
    expect((await woche('2026-W52')).text).toContain('Coach-Plan: für diese Woche nichts eingetragen.')
  })

  it('die Summe nennt zuerst die Läufe, darunter je andere Sportart eine Zeile', async () => {
    await archiviere([
      aktivitaet(1001, '2026-12-07', { distance_km: 8, duration_s: 2700 }),
      aktivitaet(1002, '2026-12-08', { type: 'treadmill_running', sport: 'running', distance_km: 5, duration_s: 1500 }),
      aktivitaet(1003, '2026-12-09', { type: 'trail_running', sport: 'running', distance_km: 12, duration_s: 4500 }),
      aktivitaet(1004, '2026-12-10', { type: 'road_biking', sport: 'cycling', distance_km: 25, duration_s: 3480 }),
      aktivitaet(1005, '2026-12-11', { type: 'hiking', sport: 'hiking', distance_km: 9.5, duration_s: 10800 }),
    ])

    const text = (await woche('2026-W50')).text

    expect(text).toContain('Summe der Woche:\nLaufen: 3 · 25,0 km · 2:25:00\nRad: 1 · 25,0 km · 58:00\nWandern: 1 · 9,5 km · 3:00:00')
  })

  it('der Lauf von heute erscheint, auch wenn er noch nicht im Archiv steht', async () => {
    await archiviere([])
    garminSuche = [{
      activityId: 5001, activityName: 'Heute', startTimeLocal: '2026-12-09 07:00:00', startTimeGMT: '2026-12-09 06:00:00',
      activityType: { typeKey: 'running' }, distance: 10_000, duration: 2900, manualActivity: false,
    }]

    const text = (await woche('2026-W50')).text

    expect(text).toContain('## Mittwoch, 2026-12-09')
    expect(text).toContain('aktivitaet_id: 5001 · running · 10,0 km')
    expect(abrufe.some(url => url.includes('/activitylist-service/'))).toBe(true)
  })

  it('Runden erscheinen nur mit runden: true', async () => {
    const runden = [
      { nr: 1, distance_km: 2, duration_s: 600, pace: '5:00', avg_hr: 130, max_hr: 140, cadence_spm: 170, power_w: null, elevation_gain_m: 2, intensity: 'warmup' },
      { nr: 2, distance_km: 1, duration_s: 225, pace: '3:45', avg_hr: 168, max_hr: 175, cadence_spm: 184, power_w: null, elevation_gain_m: 1, intensity: 'active' },
    ]
    await archiviere([aktivitaet(1001, '2026-12-07', { laps: runden })])

    const ohne = (await woche('2026-W50')).text
    const mit = (await woche('2026-W50', { runden: true })).text

    expect(ohne).not.toContain('| Runde |')
    expect(ohne).toContain('2 Runden (mit `runden: true`)')
    expect(mit).toContain('| Runde | km | Zeit | Pace | Ø HF | Intensität |')
    expect(mit).toContain('| 2 | 1,00 | 3:45 | 3:45 | 168 | active |')
  })

  it('Meldungen und Bewertung stehen unter ihrer Aktivität, eine Meldung ohne Aktivität unter ihrem Tag', async () => {
    await archiviere([aktivitaet(1002, '2026-12-08', { name: 'Schwelle' })])
    const [meldung, bewertung, ohne] = await lege([
      { ...MELDUNG, aktivitaet_id: 1002 },
      { ...BEWERTUNG, aktivitaet_id: 1002, text: 'Soll 3:50, Ist 3:48.' },
      { ...MELDUNG, titel: 'Schlecht geschlafen', datum: '2026-12-08T06:30' },
    ])

    const text = (await woche('2026-W50')).text
    const dienstag = text.slice(text.indexOf('## Dienstag'))

    const reihenfolge = ['aktivitaet_id: 1002', `id: ${meldung}`, `id: ${bewertung}`, `id: ${ohne}`].map(t => dienstag.indexOf(t))
    for (const p of reihenfolge) expect(p).toBeGreaterThan(-1)
    expect([...reihenfolge].sort((a, b) => a - b)).toEqual(reihenfolge)
  })

  it('eine Bewertung, deren Aktivität nicht mehr in der Woche steht, erscheint unter ihrem Tag mit Hinweis', async () => {
    await archiviere([aktivitaet(1002, '2026-12-08')])
    const [bewertung] = await lege([{ ...BEWERTUNG, aktivitaet_id: 1002 }])
    // Garmin legt die Aktivität auf einen anderen Tag (z. B. beim Zusammenlegen).
    await new AktivitaetArchive(db, BUCKET).schreibe('paul', aktivitaet(1002, '2026-12-15'), { original: null, detail: '{}', verlaeufe: null })

    const text = (await woche('2026-W50')).text
    const dienstag = text.slice(text.indexOf('## Dienstag, 2026-12-08'))

    expect(dienstag).toContain('Die Aktivität 1002 steht nicht in dieser Woche')
    expect(dienstag).toContain(`id: ${bewertung} · art: bewertung`)
  })

  it('antwortet Final Surge nicht, liefert die Woche einen Hinweis statt eines Fehlers; ohne Verbindung wird Final Surge nicht gefragt', async () => {
    await archiviere([aktivitaet(1001, '2026-12-07')])

    const ohneCoach = await woche('2026-W50')
    expect(ohneCoach.text).toContain('Kein Coach-Plan: Final Surge ist nicht verbunden')
    expect(ohneCoach.text).toContain(`${ORIGIN}/einstellungen`)
    expect(abrufe.some(url => url.includes('finalsurge.com'))).toBe(false)

    coachPlan = 'haengt'
    await mitCoach()
    const ausfall = await woche('2026-W50')

    expect(ausfall.isError).toBe(false)
    expect(ausfall.text).toContain('Der Coach-Plan fehlt gerade: Final Surge hat nicht (rechtzeitig) geantwortet.')
    // Die übrige Woche ist da.
    expect(ausfall.text).toContain('aktivitaet_id: 1001')
  })

  it('ein Tag mit Schlüsseleinheit ohne Bewertung ist als noch nicht besprochen markiert, ein Tag ohne schluessel nicht', async () => {
    await archiviere([aktivitaet(1001, '2026-12-07'), aktivitaet(1002, '2026-12-08')])
    await lege([TAG, { ...TAG, titel: 'Locker 8 km', datum: '2026-12-07', schluessel: false }])
    const markierung = 'Schlüsseleinheit noch nicht besprochen'

    const vorher = (await woche('2026-W50')).text
    expect(vorher.split(markierung).length - 1).toBe(1)
    expect(vorher.indexOf(markierung)).toBeGreaterThan(vorher.indexOf('## Dienstag'))

    await lege([{ ...BEWERTUNG, aktivitaet_id: 1002 }])
    expect((await woche('2026-W50')).text).not.toContain(markierung)
  })

  it('eine Legacy-Woche ohne neue Einträge bekommt unter ihr Markdown nur die Summe, keine Tage', async () => {
    const markdown = '# KW 49\n\n## Plan\nMo Ruhe'
    await altbestand.woche('2026-W49', markdown)
    await new AktivitaetArchive(db, BUCKET).schreibe('paul', aktivitaet(900, '2026-12-01'), { original: null, detail: '{}', verlaeufe: null })

    const text = (await woche('2026-W49')).text

    expect(text.startsWith(`${markdown}\n\n---\n\n# Woche 2026-W49`)).toBe(true)
    expect(text).toContain('Summe der Woche:\nLaufen: 1')
    expect(text).not.toContain('aktivitaet_id: 900')
    expect(text).not.toContain('## Dienstag')
    expect(text).toContain('get_activities')
  })

  it('eine Legacy-Woche mit neuem Eintrag bekommt wieder die Tage', async () => {
    await altbestand.woche('2026-W50', '# KW 50')
    await archiviere([aktivitaet(1001, '2026-12-07')])
    await lege([{ ...BEWERTUNG, aktivitaet_id: 1001 }])

    const text = (await woche('2026-W50')).text

    expect(text).toContain('## Montag, 2026-12-07')
    expect(text).toContain('aktivitaet_id: 1001')
  })
})

describe('Kompakte Verfahrensantwort', () => {
  /** Der Abschnitt einer Gruppe im Anhang, von `## gruppe` bis zur nächsten Gruppe. */
  const abschnitt = (text: string, gruppe: string) => {
    const start = text.indexOf(`\n## ${gruppe}\n`)
    if (start < 0) return ''
    const ende = text.indexOf('\n## ', start + 1)
    return text.slice(start, ende < 0 ? undefined : ende)
  }

  it('Rennen, Beobachtungen, Begriffe, offene Punkte, Entscheidungen und Themen stehen als eine Zeile mit ID, Titel und erster Zeile', async () => {
    const [rennen, beobachtung, begriff, punkt, entscheidung, thema] = await lege([
      { ...RENNEN, zielzeit: '1:24:00', text: 'A-Rennen, flacher Kurs.\nVerpflegung alle 5 km.' },
      { ...BEOBACHTUNG, text: 'Seit drei Longruns ab km 25 HF-Drift.\nVermutlich Verpflegung.' },
      { art: 'begriff', titel: 'Schwelle', text: 'Pace, die ich 60 min halte.\nEtwa 3:55/km.', status: 'aktiv', urheber: 'athlet' },
      { art: 'offener_punkt', titel: 'Laktattest buchen', text: 'Vor dem Block.\nBeim Sportarzt.', status: 'vorgeschlagen', urheber: 'claude' },
      { art: 'entscheidung', titel: 'Kein Hallenrennen im Januar', text: 'Fokus auf Umfang.\nNach Rücksprache.', status: 'aktiv', urheber: 'athlet' },
      { art: 'thema', titel: 'Ernährung im Rennen', text: 'Gel alle 30 min.\nKoffein ab km 15.', status: 'aktiv', urheber: 'athlet' },
    ])

    const text = (await anhang())!

    expect(text).toContain(`- Halbmarathon Berlin (${rennen}) · 2027-04-04 · 21,1 km · Ziel 1:24:00 — A-Rennen, flacher Kurs.`)
    expect(text).toContain(`- Longrun bricht nach 25 km ein (${beobachtung}) — Seit drei Longruns ab km 25 HF-Drift.`)
    expect(text).toContain(`- Schwelle (${begriff}) — Pace, die ich 60 min halte.`)
    expect(text).toContain(`- Laktattest buchen (${punkt}) · vorgeschlagen — Vor dem Block.`)
    expect(text).toContain(`- Kein Hallenrennen im Januar (${entscheidung}) — Fokus auf Umfang.`)
    expect(text).toContain(`- Ernährung im Rennen (${thema}) — Gel alle 30 min.`)
    for (const zweite of ['Verpflegung alle 5 km', 'Vermutlich Verpflegung', 'Etwa 3:55', 'Beim Sportarzt', 'Nach Rücksprache', 'Koffein']) {
      expect(text, zweite).not.toContain(zweite)
    }
    // Wo der Rest steht, sagt die Antwort selbst.
    expect(text).toContain(SUCHEN)
  })

  it('Konfiguration, Profil, Form, Baseline, Beschwerden und Regeln stehen ganz da', async () => {
    const lang = 'Erste Zeile.\nZweite Zeile.\nDritte Zeile.'
    await lege([
      { art: 'konfiguration', titel: 'Konfiguration', text: `Coach. ${lang}`, status: 'aktiv', urheber: 'athlet' },
      { art: 'profil', titel: 'Profil', text: `Fünf Tage. ${lang}`, status: 'aktiv', urheber: 'athlet' },
      { ...FORM, text: `VDOT 52. ${lang}` },
      { art: 'baseline', titel: 'Baseline', text: `RHR 48. ${lang}`, status: 'aktiv', urheber: 'claude' },
      { art: 'beschwerde', titel: 'Wade links', text: `Zieht bergab. ${lang}`, status: 'aktiv', urheber: 'athlet' },
      { ...REGEL, text: `RHR ≤ 53. ${lang}` },
    ])

    const text = (await anhang())!

    for (const anfang of ['Coach.', 'Fünf Tage.', 'VDOT 52.', 'RHR 48.', 'Zieht bergab.', 'RHR ≤ 53.']) {
      expect(text).toContain(`${anfang} ${lang}`)
    }
  })

  it('der laufende Block steht ganz als läuft da, ein kommender als kommt, seine Regeln als gilt ab und nicht bei den Regeln; die Woche ist der Stichtag', async () => {
    // Die Uhr steht in 2026-W50.
    const [vorbei, laufend, kommend] = await lege([
      { ...BLOCK, titel: 'Herbst', von_kw: '2026-W40', bis_kw: '2026-W45', text: 'Basis.\nZweite Zeile Herbst.' },
      { ...BLOCK, text: 'Grundlage mit viel Umfang.\nZweite Zeile Winter.' },
      { ...BLOCK, titel: 'Spezifik', von_kw: '2027-W05', bis_kw: '2027-W12', text: 'HM-spezifisch.\nZweite Zeile Spezifik.' },
    ])
    const [jetzt, spaeter] = await lege([
      { ...REGEL, block: laufend },
      { ...REGEL, titel: 'Schwelle zweimal pro Woche', text: 'Di und Do.\nNie am Tag nach dem Longrun.', block: kommend },
    ])

    const text = (await anhang())!
    const bloecke = abschnitt(text, 'Blöcke')

    expect(bloecke).toContain(`### Grundlage Winter\nid: ${laufend} · art: block · status: aktiv · urheber: athlet · von_kw: 2026-W49 · bis_kw: 2027-W04 · stand: 2026-12-09 · lage: läuft\nGrundlage mit viel Umfang.\nZweite Zeile Winter.`)
    expect(bloecke).toContain(`- Spezifik (${kommend}) · 2027-W05–2027-W12 · kommt — HM-spezifisch.`)
    expect(bloecke).toContain(`- Herbst (${vorbei}) · 2026-W40–2026-W45 · vorbei — Basis.`)
    expect(text).not.toContain('Zweite Zeile Spezifik')
    expect(abschnitt(text, 'Regeln')).toContain(`id: ${jetzt}`)
    expect(abschnitt(text, 'Regeln')).not.toContain('Schwelle zweimal pro Woche')
    const ab = abschnitt(text, `Gilt ab 2027-W05: Spezifik (${kommend})`)
    expect(ab).toContain(`- Schwelle zweimal pro Woche (${spaeter}, regel) — Di und Do.`)
    // Der Abschnitt steht unter den Blöcken.
    expect(text.indexOf('## Gilt ab 2027-W05')).toBeGreaterThan(text.indexOf('## Blöcke'))
    expect(text.indexOf('## Gilt ab 2027-W05')).toBeLessThan(text.indexOf('## Regeln'))

    // In 2027-W05 läuft der Spezifik-Block: Er steht ganz da, seine Regel bei den Regeln.
    stelleUhr('2027-02-03T10:00:00Z')
    const danach = (await anhang())!
    expect(abschnitt(danach, 'Blöcke')).toMatch(/### Spezifik\n.*lage: läuft\nHM-spezifisch\.\nZweite Zeile Spezifik\./)
    expect(abschnitt(danach, 'Blöcke')).toContain(`- Grundlage Winter (${laufend}) · 2026-W49–2027-W04 · vorbei — Grundlage mit viel Umfang.`)
    expect(abschnitt(danach, 'Regeln')).toContain('### Schwelle zweimal pro Woche')
    expect(danach).not.toContain('## Gilt ab')
  })

  it('laufende und kommende Termine stehen als Zeile mit Datum von–bis und Lage; vorbei fallen sie ohne Zutun heraus', async () => {
    // Die Uhr steht am 2026-12-09.
    const [laeuft, kommt, vorbei] = await lege([
      { ...TERMIN, titel: 'Dienstreise Hamburg', datum: '2026-12-08', bis: '2026-12-10' },
      { ...TERMIN, text: 'Kein Laufen möglich.' },
      { ...TERMIN, titel: 'Firmenlauf', datum: '2026-12-08', bis: null },
    ])

    const text = (await anhang())!
    const termine = abschnitt(text, 'Termine')

    expect(termine).toContain(`- Dienstreise Hamburg (${laeuft}) · 2026-12-08–2026-12-10 · läuft`)
    expect(termine).toContain(`- Skiurlaub (${kommt}) · 2026-12-26–2027-01-02 · kommt — Kein Laufen möglich.`)
    expect(text).not.toContain(vorbei!)
    expect((await rufe('get_training_foundations')).text).not.toContain('Firmenlauf')
    // Erledigen ist nicht nötig, zu klären gibt es nichts.
    expect(text).not.toContain('## Zu klären')
  })

  it('get_training_foundations liefert dieselben Grundlagen ganz, auch Rennen und kommende Blöcke', async () => {
    const [kommend] = await lege([{ ...BLOCK, titel: 'Spezifik', von_kw: '2027-W05', bis_kw: '2027-W12', text: 'HM-spezifisch.\nZweite Zeile Spezifik.' }])
    await lege([
      { ...RENNEN, text: 'A-Rennen.\nVerpflegung alle 5 km.' },
      { ...BEOBACHTUNG, text: 'HF-Drift.\nVermutlich Verpflegung.' },
      { ...REGEL, titel: 'Schwelle zweimal pro Woche', text: 'Di und Do.\nNie am Tag nach dem Longrun.', block: kommend },
    ])

    const profil = (await rufe('get_training_foundations')).text

    for (const zeile of ['Zweite Zeile Spezifik', 'Verpflegung alle 5 km', 'Vermutlich Verpflegung', 'Nie am Tag nach dem Longrun']) {
      expect(profil, zeile).toContain(zeile)
    }
    expect(profil).toMatch(/### Spezifik\n.*lage: kommt/)
    expect(profil).toContain(`## Gilt ab 2027-W05: Spezifik (${kommend})\n`)
    expect(profil).toContain('### Schwelle zweimal pro Woche')
  })
})

describe('Größe der Verfahrensantwort', () => {
  /**
   * Ein Buch in der Größenordnung von Pauls Buch nach dem Umzug (Abnahme #99: Grundlagen
   * im Volltext um 20.000 Zeichen), erfunden, aber mit realistischer Verteilung: vier
   * Grundeinträge, fünf Rennen, zwei Blöcke (einer läuft, einer kommt), elf Regeln und
   * drei mit Block, Beschwerden, Beobachtungen, Begriffe, offene Punkte, Entscheidungen,
   * Themen und sieben Sperren. Geschrieben in den Stufen des Umzugs.
   */
  async function legeBuchNachUmzug() {
    const { rennen, bloecke, rest } = grundlagenNachUmzug as Record<string, Record<string, unknown>[]>
    const [hm] = await lege(rennen!)
    const [laufend, kommend] = await lege(bloecke!.map(b => (b.zielrennen === '@hm' ? { ...b, zielrennen: hm } : b)))
    const block = { '@laufend': laufend, '@kommend': kommend } as Record<string, string>
    await lege(rest!.map(e => (typeof e.block === 'string' ? { ...e, block: block[e.block] } : e)))
  }

  it('die Verfahrensantwort eines realistischen Buchs ist deutlich kürzer als die Grundlagen im Volltext, ohne Regeln, Form, Baseline, Beschwerden oder den laufenden Block zu kürzen', async () => {
    await legeBuchNachUmzug()

    const kompakt = (await anhang())!
    const voll = (await rufe('get_training_foundations')).text

    expect(voll.length).toBeGreaterThan(18_000)
    expect(kompakt.length).toBeLessThan(voll.length * 0.65)
    const { rest, bloecke } = grundlagenNachUmzug as Record<string, Record<string, unknown>[]>
    // Ganz bleibt, was gilt: die Grundeinträge, Beschwerden, Regeln außer denen des
    // kommenden Blocks und der laufende Block.
    const ganz = [
      ...rest!.filter(e => ['konfiguration', 'profil', 'form', 'baseline', 'beschwerde', 'regel'].includes(String(e.art)) && e.block !== '@kommend'),
      bloecke![0]!,
    ]
    for (const e of ganz) expect(kompakt, String(e.titel)).toContain(String(e.text))
  })
})

describe('get_training_foundations', () => {
  it('liefert die Grundlagen wie der Anhang der Verfahren, mit Zu klären und Sperren, sobald es Einträge ohne Woche gibt', async () => {
    await lege([
      { ...BLOCK, titel: 'Herbstblock', von_kw: '2026-W40', bis_kw: '2026-W45' },
      FORM,
      { ...REGEL, status: 'verworfen', sperre: true },
    ])

    const profil = await rufe('get_training_foundations')

    expect(profil.isError).toBe(false)
    expect(profil.text).toContain('## Zu klären')
    expect(profil.text).toContain('### Form')
    expect(profil.text).toContain('## Sperren')
    expect(profil.text).toContain('Alle stehen ganz da.')
  })

  it('ist leer, solange das Buch leer ist', async () => {
    expect((await rufe('get_training_foundations')).text).toBe('')
  })
})

describe('Umzug der alten Grundlagen', () => {
  const ALT = '# Grundlagen\n## Ziel\nHerbstmarathon unter 3:00.'

  async function legeLegacy(wochen: string[] = []): Promise<void> {
    await altbestand.grundlagen(ALT)
    for (const kw of wochen) await altbestand.woche(kw, `# ${kw}\nalt`)
  }

  async function schliesseAb(eintraege: Record<string, unknown>[] = []): Promise<Antwort> {
    return alsAntwort(await claude.callTool({ name: SCHREIBEN, arguments: { eintraege, umzug_abgeschlossen: true } }))
  }

  it('liefert alte Grundlagen mit Anleitung, alten Wochen und schon angelegten Einträgen', async () => {
    await legeLegacy(['2026-W47', '2026-W49', '2026-W48'])
    await lege([FORM, { ...REGEL, status: 'verworfen', sperre: true }])

    const text = await anhang()

    expect(text).toMatch(/^# Trainingsbuch: Umzug der Grundlagen/)
    expect(text).toContain('## Umzugsanleitung')
    // Die Grenze der Sperren kommt aus der Konstante, kein Platzhalter bleibt stehen.
    expect(text).toContain(`höchstens ${SPERREN_IM_UMZUG}**`)
    expect(text).not.toMatch(/\{[A-Z_]+\}/)
    expect(text).toContain('umzug_abgeschlossen: true')
    expect(text).toContain('2026-W49, 2026-W48, 2026-W47')
    expect(text).toContain('## Schon angelegte Einträge')
    expect(text).toContain('#### Form\nid: e1 · art: form')
    expect(text).toContain('id: e2 · art: regel · status: verworfen')
    expect(text).toContain('## Alte Grundlagen')
    expect(text).toContain('Herbstmarathon unter 3:00.')
    expect(text).not.toContain('# Trainingsbuch: Grundlagen dieses Athleten')
    expect(await anhang('get_playbook')).toBe(text)
  })

  it('setzt Betreiber und Produkt in die Anleitung ein', async () => {
    await legeLegacy()

    const text = (await anhang())!

    expect(text).toContain('Paul hat den Trainermodus grundlegend umgebaut')
    expect(text).not.toMatch(/\{BETREIBER\}|\{PRODUKT\}/)
  })

  it('get_training_foundations liefert im Umzug nur Prüfliste und angelegte Einträge, ohne Anleitung und alte Grundlagen', async () => {
    // Dritte Abnahme zu #110: Der Prüfschritt bekam vorher Anleitung und alte Grundlagen ein
    // zweites Mal, rund 50 KB, und die Prüfliste stand mitten drin.
    await legeLegacy(['2026-W49'])
    await lege([FORM, { ...REGEL, status: 'verworfen', sperre: true }])

    const { content } = await claude.callTool({ name: 'get_training_foundations', arguments: {} }) as { content: { text: string }[] }
    const text = content.map(b => b.text).join('\n')

    expect(content).toHaveLength(1)
    expect(text).toMatch(/^# Trainingsbuch: Umzug prüfen/)
    expect(text).toContain('Eine Sperre angelegt, beim Umzug höchstens 7.')
    expect(text).toContain('#### Form\nid: e1 · art: form')
    expect(text.indexOf('## Vor dem Abschluss prüfen')).toBeLessThan(text.indexOf('## Angelegte Einträge'))
    expect(text).not.toContain('## Umzugsanleitung')
    expect(text).not.toContain('Herbstmarathon unter 3:00.')
    expect(text).not.toContain('2026-W49')
    expect(text).not.toContain(VERFAHRENS_ZEILE)
  })

  it('get_training_foundations sagt im Umzug ohne Einträge, dass er bei Stufe 1 beginnt, und ist damit nicht leer', async () => {
    await legeLegacy()

    const text = (await rufe('get_training_foundations')).text

    expect(text).toMatch(/^# Trainingsbuch: Umzug prüfen/)
    expect(text).toContain('Stufe 1')
  })

  it('mit schon angelegten Einträgen steht vor dem Abschluss eine Prüfliste samt Zahl der Sperren', async () => {
    await legeLegacy()
    const sperren = Array.from({ length: 8 }, (_, i) => ({ ...REGEL, titel: `Fehler ${i + 1} nicht wiederholen`, status: 'verworfen', sperre: true }))
    await lege([FORM, ...sperren])

    const text = (await anhang())!

    expect(text).toContain('## Vor dem Abschluss prüfen')
    expect(text).toContain('8 Sperren angelegt, beim Umzug höchstens 7. Nimm bei den schwächsten die Sperre zurück.')
    expect(text).toContain('Doppelungen')
    // Die Prüfliste steht vor dem, was sie prüft, und nach der Anleitung.
    expect(text.indexOf('## Vor dem Abschluss prüfen')).toBeLessThan(text.indexOf('## Schon angelegte Einträge'))
    expect(text.indexOf('## Umzugsanleitung')).toBeLessThan(text.indexOf('## Vor dem Abschluss prüfen'))
  })

  it('ohne angelegte Einträge gibt es noch nichts zu prüfen', async () => {
    await legeLegacy()

    expect(await anhang()).not.toContain('## Vor dem Abschluss prüfen')
  })

  it('liefert neue Grundlagen ohne Umzugsanleitung', async () => {
    await lege([FORM])

    const text = await anhang()

    expect(text).toMatch(/^# Trainingsbuch: Grundlagen dieses Athleten/)
    expect(text).not.toContain('Umzug')
  })

  it('die Woche weist auf den offenen Umzug hin, wer nicht über get_playbook einsteigt; das Schreiben nicht', async () => {
    await legeLegacy(['2026-W49'])
    const hinweis = 'Umzug offen: Die alten Grundlagen sind noch nicht ins Trainingsbuch übertragen.'

    const woche50 = await woche('2026-W50')
    const geschrieben = await schreibe([RUECKBLICK])

    expect(woche50.text.startsWith(hinweis)).toBe(true)
    expect(woche50.text).toContain('get_playbook')
    // Während des Umzugs schreibt Claude Stufe für Stufe: Der Hinweis dort wäre siebenmal da.
    expect(geschrieben.isError).toBe(false)
    expect(geschrieben.text).not.toContain(hinweis)
    // Eine alte Woche bleibt darunter unverändert lesbar.
    expect((await woche('2026-W49')).text).toContain('# 2026-W49\nalt')

    await schliesseAb()
    expect((await woche('2026-W50')).text).not.toContain(hinweis)
  })

  it('ohne alte Grundlagen gibt es keinen Umzugshinweis', async () => {
    expect((await schreibe([FORM])).text).not.toContain('Umzug offen')
    expect((await woche('2026-W50')).text).not.toContain('Umzug offen')
  })

  it('bleibt ohne Abschluss im Umzug, auch wenn alle Stufen geschrieben sind', async () => {
    await legeLegacy()
    await lege([{ art: 'konfiguration', titel: 'Ohne Coach', status: 'aktiv', urheber: 'athlet' }, FORM])
    await lege([RENNEN])
    await lege([REGEL])

    expect(await anhang()).toMatch(/^# Trainingsbuch: Umzug der Grundlagen/)
  })

  it('liefert nach dem Abschluss die neuen Grundlagen, die alten nur noch mit legacy', async () => {
    await legeLegacy(['2026-W49'])
    await lege([FORM])

    const abschluss = await schliesseAb([REGEL])

    expect(abschluss.isError).toBe(false)
    expect(abschluss.text).toContain('Umzug abgeschlossen')
    const text = await anhang()
    expect(text).toMatch(/^# Trainingsbuch: Grundlagen dieses Athleten/)
    expect(text).toContain(REGEL.titel)
    expect(text).not.toContain('Herbstmarathon unter 3:00.')
    expect((await rufe('get_training_foundations')).text).toContain(`### ${REGEL.titel}`)
    const legacy = alsAntwort(await claude.callTool({ name: 'get_training_foundations', arguments: { legacy: true } }))
    expect(legacy.text).toBe(ALT)
  })

  it('schließt mit einer leeren Liste ab', async () => {
    await legeLegacy()
    await lege([FORM])

    expect((await schliesseAb()).isError).toBe(false)
    expect(await anhang()).toMatch(/^# Trainingsbuch: Grundlagen dieses Athleten/)
  })

  it('weist eine leere Liste ohne Abschluss ab', async () => {
    const antwort = await schreibe([])

    expect(antwort.isError).toBe(true)
    expect(antwort.text).toContain('leer')
  })

  it('bricht einen Abschluss mit fehlerhaftem Eintrag ganz ab', async () => {
    await legeLegacy()

    const antwort = await schliesseAb([{ ...REGEL, woche: '2026-W50' }])

    expect(antwort.isError).toBe(true)
    expect(await anhang()).toMatch(/^# Trainingsbuch: Umzug der Grundlagen/)
  })

  it('sagt mit legacy, wenn es keine alten Grundlagen gibt', async () => {
    const legacy = alsAntwort(await claude.callTool({ name: 'get_training_foundations', arguments: { legacy: true } }))

    expect(legacy.isError).toBe(false)
    expect(legacy.text).toContain('keine Grundlagen im alten Format')
  })
})

describe('Verfahrenszeile', () => {
  /** Die Text-Blöcke einer Antwort, ungefiltert. */
  async function bloecke(name: string, argumente: Record<string, unknown> = {}): Promise<string[]> {
    const { content } = await claude.callTool({ name, arguments: argumente }) as { content: { text: string }[] }
    return content.map(b => b.text)
  }

  it('steht als erster Block über jeder Lese-Antwort, mit der ein Trainingsgespräch beginnen kann', async () => {
    // Dritte Abnahme zu #110: Der Server weiß nicht, ob der Chat get_playbook geladen hat,
    // deshalb steht die Zeile immer da.
    await lege([FORM, WOCHENKOPF])
    const aufrufe: [string, Record<string, unknown>][] = [
      ['get_week', { woche: '2026-W50' }],
      ['get_planned_workouts', {}],
      ['get_body_metrics', { start_date: '2026-12-08' }],
      ['get_activities', { start_date: '2026-12-07', end_date: '2026-12-09' }],
      ['get_activity', { id: 4711 }],
      ['get_training_volume', { start_date: '2026-12-07', end_date: '2026-12-09' }],
      ['get_training_foundations', {}],
    ]

    for (const [name, argumente] of aufrufe) {
      const antwort = await bloecke(name, argumente)
      expect(antwort[0], name).toBe(VERFAHRENS_ZEILE)
      expect(antwort.length, name).toBeGreaterThan(1)
    }
  })

  it('fehlt dort, wo das Verfahren schon geladen ist oder geschrieben wird', async () => {
    await lege([FORM])

    for (const name of ['get_playbook', 'get_playbook_onboarding', 'list_weeks', 'get_web_links', SUCHEN]) {
      expect(await bloecke(name), name).not.toContain(VERFAHRENS_ZEILE)
    }
    expect(await bloecke(SCHREIBEN, { eintraege: [BEOBACHTUNG] })).not.toContain(VERFAHRENS_ZEILE)
  })

  it('fehlt bei einem leeren Trainingsbuch: Leer heißt für den Einstieg „neu"', async () => {
    expect(await bloecke('get_training_foundations')).toEqual([''])
  })

  it('im Umzug steht über der Woche der Umzugshinweis statt der Zeile, auch über einer leeren Woche', async () => {
    await altbestand.grundlagen('# Grundlagen\nalt')

    const antwort = await bloecke('get_week', { woche: '2027-W10' })

    expect(antwort[0]).toMatch(/^Umzug offen:/)
    expect(antwort).not.toContain(VERFAHRENS_ZEILE)
  })
})
