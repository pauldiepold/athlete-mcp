/**
 * Die Woche des Trainingsbuchs (Spec #94, Issues #91 und #96): **eine** Zusammensetzung
 * für alle, die eine Woche zeigen. `leseWoche` liefert eine Struktur, kein Markdown. Das
 * MCP-Tool `get_week` setzt sie mit `wocheAlsMarkdown` ins Lieferformat, die
 * Weboberfläche (#92) stellt dieselbe Struktur dar. Einen zweiten Lesepfad gibt es nicht.
 *
 * Zur Woche gehören:
 * - das alte Markdown der Woche, falls es eines gibt (Legacy, ADR-0014) — bei der
 *   Umstiegswoche steht es neben den neuen Einträgen,
 * - die Einträge der Woche, die nicht verworfen sind: über den Tagen Wochenkopf und
 *   Rückblick, je Datum der Tag, unter jeder Aktivität ihre Meldungen und ihre
 *   Bewertung, dann die übrigen,
 * - alle aktiven offenen Punkte früherer Wochen, mit ihrer Herkunftswoche,
 * - je Tag das Ist (Aktivitäten), die Körperdaten in kompakter Form und der Coach-Plan,
 *   dazu die Summe der Woche (ADR-0013).
 *
 * Ist und Coach-Plan liest die Woche nicht selbst: Sie kommen über `WochenQuellen` von
 * außen, aus den Read-Throughs des Garmin-Kontexts und der Stelle, die auch
 * `get_planned_workouts` nutzt (`web/server/utils/wochenQuellen.ts`). Hier steht keine
 * eigene Lese-Logik für sie. Einzige Berührung mit dem Archiv: `listeWochen` fragt über
 * `tageMitAktivitaet` (Garmin-Kontext, nur D1, kein Live-Abruf), an welchen Tagen es
 * Aktivitäten gibt (#110). Die SQL dazu steht im Garmin-Kontext, nicht hier.
 *
 * Welche Art wo steht, sagt die Art-Registry (`inDerWoche`, `inSpaeterenWochen`,
 * `bespricht`); hier steht keine Liste von Arten. Die Kalenderrechnung steht nur in
 * `isoWoche.ts`.
 */

import type { PlannedWorkout } from '../finalsurge/formatWorkout'
import { tageMitAktivitaet } from '../garmin/aktivitaetArchive'
import { LAUF_SPORT, sportName } from '../garmin/formatAktivitaet'
import type { Aktivitaet } from '../garmin/formatAktivitaet'
import type { Koerperdaten } from '../garmin/formatKoerperdaten'
import { isoWoche, wochenTage, wochenZeitraum } from '../garmin/isoWoche'
import { trainingsUmfang } from '../garmin/trainingsUmfang'
import { unvollstaendigMarke } from '../garmin/unvollstaendigeWochen'
import type { WochenUmfang } from '../garmin/trainingsUmfang'
import { beschreibung, inGruppen, lieferGruppe } from './arten'
import type { Eintrag, Fassung } from './arten'
import { eintragsBlock, gruppiert } from './lieferformat'
import { SteuerungStore } from './steuerungStore'
import { TOOL_SCHREIBEN, TOOL_SUCHEN } from './trainingsbuch'
import { TrainingsbuchStore } from './trainingsbuchStore'

/** Das Ist eines Zeitraums aus dem Garmin-Kontext, samt Hinweisen für Claude. */
export interface IstDesZeitraums {
  aktivitaeten: Aktivitaet[]
  koerperdaten: Koerperdaten[]
  /** Was beim Lesen schiefging oder fehlt (Key, Ausfall, Timeout), als Sätze. */
  hinweise: string[]
  /** Wie viele Tage der Woche noch nicht von Garmin geholt sind (Issue #113); fehlt: keiner. */
  offeneTageAnzahl?: number
}

/**
 * Der Coach-Plan eines Zeitraums. Zwei Lagen außer „da“ (Entscheidung vom 10.12.2026 in
 * #94): Ist Final Surge nicht verbunden, hat der Athlet keinen Coach-Plan; antwortet es
 * nicht, fehlt er gerade. Beides ist ein Satz, kein Fehler.
 */
export type CoachPlan =
  | { lage: 'da', workouts: PlannedWorkout[] }
  | { lage: 'nicht-verbunden', satz: string }
  | { lage: 'ausgefallen', satz: string }

/** Woher die Woche Ist und Coach-Plan bekommt. Beide werden parallel gefragt. */
export interface WochenQuellen {
  ist(von: string, bis: string): Promise<IstDesZeitraums>
  coachPlan(von: string, bis: string): Promise<CoachPlan>
}

/** Ein Eintrag der Woche, auf Wunsch mit seinen Fassungen (die älteste zuerst). */
export interface WochenEintrag {
  eintrag: Eintrag
  fassungen?: Fassung[]
}

/** Eine Aktivität des Tages mit dem, was unter ihr steht (Meldungen, Bewertung). */
export interface AktivitaetDerWoche {
  aktivitaet: Aktivitaet
  darunter: WochenEintrag[]
}

/** Die Körperdaten eines Tages in kompakter Form, nicht das volle JSON. */
export interface KoerperdatenKurz {
  ruhepuls: number | null
  hrv: number | null
  hrv_wochenschnitt: number | null
  hrv_status: string | null
  schlaf_s: number | null
  schlaf_score: number | null
  stress: number | null
  body_battery_geladen: number | null
  body_battery_verbraucht: number | null
}

/** Ein Kalendertag der Woche. */
export interface TagDerWoche {
  /** `YYYY-MM-DD`. */
  datum: string
  /** Montag … Sonntag. */
  wochentag: string
  /** Das vereinbarte Soll dieses Datums, falls es eines gibt. */
  tag: WochenEintrag | null
  /** Der Coach-Plan dieses Datums (leer ohne Coach-Plan). */
  coachPlan: PlannedWorkout[]
  /** Kein Tag, aber ein Coach-Plan: Dann ist der Coach-Plan das Soll (Glossar *Tag*). */
  sollAusCoachPlan: boolean
  /** Die Aktivitäten des Tages, nach Startzeit, je mit Meldungen und Bewertung darunter. */
  aktivitaeten: AktivitaetDerWoche[]
  /** Was unter dem Tag steht, ohne Aktivität (Meldungen ohne `aktivitaet_id`), nach Zeitpunkt. */
  darunter: WochenEintrag[]
  /**
   * Einträge mit einer Aktivität, die nicht in dieser Woche steht (zusammengelegt,
   * gelöscht, nicht geholt). Sie stehen unter ihrem Tag, statt still zu fehlen.
   */
  ohneAktivitaet: WochenEintrag[]
  /** Die Körperdaten des Tages, `null`, wenn es keine gibt. */
  koerperdaten: KoerperdatenKurz | null
  /** Der Tag trägt eine Schlüsseleinheit, und keine Aktivität hat eine Bewertung. */
  nochNichtBesprochen: boolean
}

/** Ein aktiver Eintrag aus einer früheren Woche, der in dieser Woche mit erscheint. */
export interface AusFruehererWoche extends WochenEintrag {
  /** Die Woche, in der er entstand. */
  herkunft: string
}

/** Die Summe der Aktivitäten einer Sportart. */
export interface SportSumme {
  /** Deutscher Name der groben Sportart (`Laufen`, `Rad` …). */
  sport: string
  aktivitaeten: number
  distanz_km: number
  dauer_s: number
}

/**
 * Die Summe der Woche, getrennt nach Laufen und Sonstigem (Issue #110): Die Lauf-km sind
 * die Zahl, mit der das Trainingsverfahren rechnet. Was Laufen ist, sagt `istLauf`.
 */
export interface Wochensumme {
  /** Alle Läufe; ohne einen einzigen steht hier eine Summe aus Nullen. */
  laufen: SportSumme
  /** Je andere Sportart eine Summe, die meisten Aktivitäten zuerst. */
  sonstige: SportSumme[]
  /** Tage der Woche, deren Aktivitäten noch nicht geholt sind — dann ist die Summe zu niedrig. */
  offeneTageAnzahl?: number
}

/** Eine Kalenderwoche, zusammengesetzt aus altem Markdown, Einträgen, Ist und Coach-Plan. */
export interface Woche {
  kw: string
  /** Montag der Woche, `YYYY-MM-DD`. */
  von: string
  /** Sonntag der Woche, `YYYY-MM-DD`. */
  bis: string
  /** Das alte Markdown der Woche, `null`, wenn es keines gibt. */
  legacy: string | null
  /** Über den Tagen: Wochenkopf und Rückblick, in der Reihenfolge der Registry. */
  kopf: WochenEintrag[]
  /** Montag bis Sonntag, immer sieben. */
  tage: TagDerWoche[]
  /** Die übrigen Einträge der Woche (Entscheidungen, offene Punkte, Beobachtungen …). */
  uebrige: WochenEintrag[]
  /** Aktive Einträge früherer Wochen, die bleiben, bis sie erledigt sind (offene Punkte). */
  ausFrueherenWochen: AusFruehererWoche[]
  /** Summe aller Aktivitäten der Woche. */
  summe: Wochensumme
  /**
   * Lage des Coach-Plans; bei `nicht-verbunden`, `ausgefallen` und `leer` mit Satz. `leer`:
   * Final Surge ist verbunden und hat geantwortet, für die Woche steht aber nichts drin.
   */
  coachPlan: Exclude<CoachPlan, { lage: 'da' }> | { lage: 'da' } | { lage: 'leer', satz: string }
  /** Hinweise zum Ist (Garmin), ohne Wiederholungen. */
  hinweise: string[]
}

/** Der Satz zu einer verbundenen, aber leeren Coach-Plan-Woche. */
export const COACH_PLAN_LEER = 'Coach-Plan: für diese Woche nichts eingetragen.'

/** Eine Zeile aus `trainingsUmfang` als Summe der Woche, mit deutschem Namen. */
function sportSumme(z: WochenUmfang): SportSumme {
  return { sport: sportName(z.sport), aktivitaeten: z.count, distanz_km: z.distance_km, dauer_s: Math.round(z.duration_s) }
}

/**
 * Laufen zuerst, darunter je andere Sportart eine Summe. Gerechnet wird über
 * `trainingsUmfang`, dieselbe Rechnung wie hinter `get_training_volume`: Die Aktivitäten
 * liegen alle in einer Woche, es kommt also eine Zeile je Sportart heraus.
 */
function wochensumme(aktivitaeten: Aktivitaet[], offeneTageAnzahl = 0): Wochensumme {
  const zeilen = trainingsUmfang(aktivitaeten).map(sportSumme)
  const laufen = sportName(LAUF_SPORT)
  return {
    laufen: zeilen.find(z => z.sport === laufen) ?? { sport: laufen, aktivitaeten: 0, distanz_km: 0, dauer_s: 0 },
    sonstige: zeilen.filter(z => z.sport !== laufen)
      .sort((a, b) => b.aktivitaeten - a.aktivitaeten || a.sport.localeCompare(b.sport)),
    ...(offeneTageAnzahl > 0 ? { offeneTageAnzahl } : {}),
  }
}

/** Die Zeilen der Summe in ihrer Reihenfolge: Laufen, dann das Übrige. */
export function summenZeilen(summe: Wochensumme): SportSumme[] {
  return [summe.laufen, ...summe.sonstige]
}

/** Die Lage des Coach-Plans, wie die Woche sie zeigt: eine leere Antwort ist eine eigene Lage. */
function lageDerWoche(coachPlan: CoachPlan): Woche['coachPlan'] {
  if (coachPlan.lage !== 'da') return coachPlan
  return coachPlan.workouts.length > 0 ? { lage: 'da' } : { lage: 'leer', satz: COACH_PLAN_LEER }
}

const WOCHENTAGE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']

/** Der Kalendertag eines Eintrags: das Datum ohne Uhrzeit. */
const tagVon = (e: Eintrag) => e.stand.datum?.slice(0, 10) ?? null

/** Die Einträge, die eine Woche als ihre zeigt: mit dieser Woche und nicht verworfen. */
function eigeneEintraege(eintraege: Eintrag[], kw: string): Eintrag[] {
  return eintraege.filter(e => e.stand.woche === kw && e.stand.status !== 'verworfen')
}

/** Unter einer Aktivität oder einem Tag: nach Registry-Reihenfolge, dann Zeitpunkt. */
const unterReihenfolge = (a: WochenEintrag, b: WochenEintrag) =>
  lieferGruppe(a.eintrag.art).reihenfolge - lieferGruppe(b.eintrag.art).reihenfolge
  || String(a.eintrag.stand.datum).localeCompare(String(b.eintrag.stand.datum))
  || a.eintrag.nr - b.eintrag.nr

function kurz(k: Koerperdaten): KoerperdatenKurz {
  return {
    ruhepuls: k.sleep?.resting_heart_rate ?? null,
    hrv: k.hrv?.last_night_avg ?? null,
    hrv_wochenschnitt: k.hrv?.weekly_avg ?? null,
    hrv_status: k.hrv?.status ?? null,
    schlaf_s: k.sleep?.duration_seconds ?? null,
    schlaf_score: k.sleep?.score ?? null,
    stress: k.stress?.avg ?? null,
    body_battery_geladen: k.body_battery?.charged ?? null,
    body_battery_verbraucht: k.body_battery?.drained ?? null,
  }
}

/**
 * Setzt die Woche `kw` (`YYYY-Www`) des Athleten zusammen. Ist und Coach-Plan kommen
 * über `quellen`, parallel zu den Einträgen. Mit `fassungen` trägt jeder Eintrag seine
 * Fassungen.
 */
export async function leseWoche(
  db: D1Database,
  userId: string,
  kw: string,
  { quellen, fassungen = false }: { quellen: WochenQuellen, fassungen?: boolean },
): Promise<Woche> {
  const buch = new TrainingsbuchStore(db)
  const { von, bis } = wochenZeitraum(kw)
  const [legacy, eintraege, alleFassungen, ist, coachPlan] = await Promise.all([
    new SteuerungStore(db).getWoche(userId, kw),
    buch.eintraege(userId),
    fassungen ? buch.fassungen(userId) : Promise.resolve(undefined),
    quellen.ist(von, bis),
    quellen.coachPlan(von, bis),
  ])
  const mit = (eintrag: Eintrag): WochenEintrag =>
    (alleFassungen ? { eintrag, fassungen: alleFassungen.get(eintrag.id) ?? [] } : { eintrag })

  const workouts = coachPlan.lage === 'da' ? coachPlan.workouts : []
  const koerperNachDatum = new Map(ist.koerperdaten.map(k => [k.date, k]))
  const tage: TagDerWoche[] = wochenTage(kw).map((datum, i) => {
    const wochentag = WOCHENTAGE[i]!
    const koerper = koerperNachDatum.get(datum)
    // Ein Tag ohne einen einzigen Wert (Uhr nicht getragen) hat keine Körperdaten.
    const k = koerper ? kurz(koerper) : null
    return {
      datum,
      wochentag,
      tag: null,
      coachPlan: workouts.filter(w => w.date === datum),
      sollAusCoachPlan: false,
      aktivitaeten: ist.aktivitaeten.filter(a => a.date === datum).map(aktivitaet => ({ aktivitaet, darunter: [] })),
      darunter: [],
      ohneAktivitaet: [],
      koerperdaten: k && Object.values(k).some(wert => wert !== null) ? k : null,
      nochNichtBesprochen: false,
    }
  })
  const nachDatum = new Map(tage.map(t => [t.datum, t]))
  const nachAktivitaet = new Map(tage.flatMap(t => t.aktivitaeten.map(a => [a.aktivitaet.id, a] as const)))

  const kopf: WochenEintrag[] = []
  const uebrige: WochenEintrag[] = []
  for (const e of eigeneEintraege(eintraege, kw)) {
    const platz = beschreibung(e.art)?.inDerWoche
    const tag = nachDatum.get(tagVon(e) ?? '')
    if (platz === 'kopf') kopf.push(mit(e))
    // Höchstens ein Tag je Datum (`art.obergrenze`); was trotzdem doppelt wäre, fällt
    // nicht still weg, sondern steht bei den übrigen.
    else if (platz === 'tag' && tag && !tag.tag) tag.tag = mit(e)
    else if (platz === 'unter-aktivitaet' && e.stand.aktivitaet_id !== null && nachAktivitaet.has(e.stand.aktivitaet_id)) {
      nachAktivitaet.get(e.stand.aktivitaet_id)!.darunter.push(mit(e))
    }
    else if (platz === 'unter-aktivitaet' && tag) {
      (e.stand.aktivitaet_id === null ? tag.darunter : tag.ohneAktivitaet).push(mit(e))
    }
    else uebrige.push(mit(e))
  }
  kopf.sort((a, b) => lieferGruppe(a.eintrag.art).reihenfolge - lieferGruppe(b.eintrag.art).reihenfolge || a.eintrag.nr - b.eintrag.nr)
  for (const t of tage) {
    t.darunter.sort(unterReihenfolge)
    t.ohneAktivitaet.sort(unterReihenfolge)
    for (const a of t.aktivitaeten) a.darunter.sort(unterReihenfolge)
    t.sollAusCoachPlan = !t.tag && t.coachPlan.length > 0
    t.nochNichtBesprochen = t.tag?.eintrag.stand.schluessel === true
      && !t.aktivitaeten.some(a => a.darunter.some(w => beschreibung(w.eintrag.art)?.bespricht))
  }

  const ausFrueherenWochen = eintraege
    .filter(e => beschreibung(e.art)?.inSpaeterenWochen && e.stand.status === 'aktiv' && e.stand.woche !== null && e.stand.woche < kw)
    .sort((a, b) => lieferGruppe(a.art).reihenfolge - lieferGruppe(b.art).reihenfolge
      || a.stand.woche!.localeCompare(b.stand.woche!) || a.nr - b.nr)
    .map(e => ({ ...mit(e), herkunft: e.stand.woche! }))

  return {
    kw,
    von,
    bis,
    legacy: legacy || null,
    kopf,
    tage,
    uebrige,
    ausFrueherenWochen,
    summe: wochensumme(ist.aktivitaeten, ist.offeneTageAnzahl),
    coachPlan: lageDerWoche(coachPlan),
    hinweise: [...new Set(ist.hinweise)],
  }
}

/**
 * Die Wochen des Athleten, jede einmal, aufsteigend: jede KW mit altem Markdown, mit einem
 * eigenen Eintrag, der nicht verworfen ist, oder mit Aktivitäten im Archiv (Issue #110) —
 * also die, in denen `leseWoche` etwas zeigt. Der Coach-Plan zählt nicht: Er steht auch in
 * Wochen, die noch kommen, und ist nicht das Buch des Athleten.
 */
export async function listeWochen(db: D1Database, userId: string): Promise<string[]> {
  const [legacy, eintraege, tage] = await Promise.all([
    new SteuerungStore(db).listWochen(userId),
    new TrainingsbuchStore(db).eintraege(userId),
    tageMitAktivitaet(db, userId),
  ])
  const neue = eintraege.filter(e => e.stand.woche !== null && e.stand.status !== 'verworfen').map(e => e.stand.woche!)
  return [...new Set([...legacy, ...neue, ...tage.map(isoWoche)])].sort()
}

// ---------------------------------------------------------------------------
// Markdown für get_week
// ---------------------------------------------------------------------------

/** Sekunden als `H:MM:SS` bzw. `M:SS`. */
function dauer(sekunden: number | null): string | null {
  if (sekunden === null) return null
  const s = Math.round(sekunden)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rest = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`
}

/** Sekunden Schlaf als `H:MM h`. */
function stunden(sekunden: number | null): string | null {
  if (sekunden === null) return null
  const m = Math.round(sekunden / 60)
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} h`
}

const km = (wert: number) => `${wert.toFixed(2)} km`

/** Nur gesetzte Teile, mit ` · ` verbunden. */
const teile = (...liste: (string | null | false | undefined)[]) => liste.filter(Boolean).join(' · ')

/** Eine Zeile Körperdaten: Ruhepuls, HRV, Schlaf, Stress, Body Battery. */
function koerperZeile(k: KoerperdatenKurz): string | null {
  const hrvZusatz = teile(k.hrv_wochenschnitt !== null && `Wochenschnitt ${k.hrv_wochenschnitt}`, k.hrv_status)
  const zeile = teile(
    k.ruhepuls !== null && `Ruhepuls ${k.ruhepuls}`,
    k.hrv !== null && `HRV ${k.hrv}${hrvZusatz ? ` (${hrvZusatz})` : ''}`,
    k.schlaf_s !== null && `Schlaf ${stunden(k.schlaf_s)}${k.schlaf_score !== null ? `, Score ${k.schlaf_score}` : ''}`,
    k.stress !== null && `Stress Ø ${k.stress}`,
    (k.body_battery_geladen !== null || k.body_battery_verbraucht !== null)
    && `Body Battery +${k.body_battery_geladen ?? '?'}/−${k.body_battery_verbraucht ?? '?'}`,
  )
  return zeile ? `Körperdaten: ${zeile}` : null
}

/** Eine Zeile der Wochensumme: `Laufen: 4 · 34.34 km · 3:04:41`. */
function summenZeile(s: SportSumme): string {
  return `${s.sport}: ${teile(String(s.aktivitaeten), km(s.distanz_km), dauer(s.dauer_s))}`
}

/** Eine Zeile Coach-Plan je Workout. */
function coachZeile(w: PlannedWorkout): string {
  if (w.rest_day) return `Coach-Plan: Ruhetag${w.name && w.name !== 'Ruhetag' ? ` (${w.name})` : ''}`
  const art = teile(w.sport, w.focus, w.is_race && 'Rennen')
  const beschreibung = w.description.trim().replace(/\s*\n\s*/g, ' / ')
  return `Coach-Plan: ${w.name || 'Workout'}${art ? ` (${art})` : ''}${beschreibung ? `: ${beschreibung}` : ''}`
}

/** Eine Aktivität: Überschrift und Eckdaten, auf Wunsch die Runden. */
function aktivitaetBlock(a: Aktivitaet, runden: boolean): string {
  const uhrzeit = a.start_local.slice(11, 16)
  const zeile = teile(
    `aktivitaet_id: ${a.id}`,
    a.type,
    a.distance_km !== null && a.distance_km > 0 && km(a.distance_km),
    dauer(a.duration_s),
    a.pace && `${a.pace}/km`,
    a.avg_hr !== null && `Ø HF ${a.avg_hr}`,
    a.max_hr !== null && `max HF ${a.max_hr}`,
    a.elevation_gain_m !== null && a.elevation_gain_m > 0 && `${a.elevation_gain_m} Hm`,
    (a.training_effect_aerobic !== null || a.training_effect_anaerobic !== null)
    && `TE ${a.training_effect_aerobic ?? '–'}/${a.training_effect_anaerobic ?? '–'}`,
    a.rpe !== null && `RPE ${a.rpe}`,
    a.feel !== null && `Feel ${a.feel}`,
  )
  const kopf = `### Aktivität ${uhrzeit}${a.name ? ` · ${a.name}` : ''}\n${zeile}`
  if (!runden) return a.laps.length > 1 ? `${kopf}\n${a.laps.length} Runden (mit \`runden: true\`)` : kopf
  if (a.laps.length === 0) return `${kopf}\nKeine Runden.`
  const tabelle = [
    '| Runde | km | Zeit | Pace | Ø HF | Intensität |',
    '|---|---|---|---|---|---|',
    ...a.laps.map(r => `| ${r.nr} | ${r.distance_km ?? '–'} | ${dauer(r.duration_s) ?? '–'} | ${r.pace ?? '–'} | ${r.avg_hr ?? '–'} | ${r.intensity ?? '–'} |`),
  ]
  return `${kopf}\n\n${tabelle.join('\n')}`
}

/** Hat die Woche eigene Einträge (ohne die aus früheren Wochen)? */
function hatEigene(w: Woche): boolean {
  return w.kopf.length > 0 || w.uebrige.length > 0
    || w.tage.some(t => t.tag || t.darunter.length > 0 || t.ohneAktivitaet.length > 0 || t.aktivitaeten.some(a => a.darunter.length > 0))
}

/** Hat die Woche Ist, Körperdaten oder Coach-Plan? */
function hatIstOderPlan(w: Woche): boolean {
  return w.tage.some(t => t.aktivitaeten.length > 0 || t.koerperdaten !== null || t.coachPlan.length > 0)
}

/** Die Fassungen der Einträge, wie `gruppiert` sie erwartet. */
function fassungenVon(liste: WochenEintrag[]): Map<string, Fassung[]> | undefined {
  if (!liste.some(w => w.fassungen)) return undefined
  return new Map(liste.map(w => [w.eintrag.id, w.fassungen ?? []]))
}

/**
 * Die Woche als Markdown für `get_week`, im Lieferformat (Kopfzeilen in den Feldnamen des
 * Schreib-Tools, Daten in ISO). Runden nur mit `runden`.
 *
 * - Ohne Einträge, Ist, Coach-Plan und Hinweis auf ein Problem beim Lesen: das alte
 *   Markdown unverändert, leer, wenn es keines gibt.
 * - Sonst zuerst das alte Markdown (Legacy-Woche und Umstiegswoche), darunter die
 *   zusammengesetzte Woche mit Ist und Einträgen.
 */
export function wocheAlsMarkdown(w: Woche, { runden = false }: { runden?: boolean } = {}): string {
  // Ein leerer Coach-Plan ist eine Auskunft (nichts eingetragen), kein leeres Ergebnis.
  const problem = w.hinweise.length > 0 || w.coachPlan.lage === 'ausgefallen' || w.coachPlan.lage === 'leer'
  if (!hatEigene(w) && w.ausFrueherenWochen.length === 0 && !hatIstOderPlan(w) && !problem) return w.legacy ?? ''

  // Eine alte Woche ohne neue Einträge bringt ihre Soll/Ist-Tabelle schon mit: Die Tage
  // darunter verdoppelten sie nur (Issue #110, Nachtrag). Die Summe bleibt.
  const ohneTage = w.legacy !== null && !hatEigene(w)
  const einleitung = ohneTage
    ? 'Darüber steht der alte Text dieser Woche, er bleibt, wie er ist. Darunter steht statt der Tage die Summe aus Garmin; '
      + 'die einzelnen Aktivitäten liefert get_activities. Sobald die Woche einen neuen Eintrag hat, stehen hier wieder die Tage.'
    : (w.legacy ? 'Darüber steht der alte Text dieser Woche, er bleibt, wie er ist; neue Einträge kommen hier dazu. ' : '')
      + `Die Einträge stehen im Format von ${TOOL_SCHREIBEN}; Verworfenes findet ${TOOL_SUCHEN}. `
      + 'Je Tag stehen Coach-Plan, Körperdaten und die Aktivitäten aus Garmin daneben; unter jeder Aktivität ihre Meldungen und ihre Bewertung.'
  const ausgabe: string[] = []
  if (w.legacy) ausgabe.push(w.legacy, '---')
  ausgabe.push(`# Woche ${w.kw} (${w.von} bis ${w.bis})`, einleitung)

  const hinweise = [...w.hinweise, ...(w.coachPlan.lage === 'da' ? [] : [w.coachPlan.satz])]
  if (hinweise.length > 0) ausgabe.push(hinweise.map(h => `> ${h.replace(/\n/g, '\n> ')}`).join('\n>\n'))

  const unvollstaendig = w.summe.offeneTageAnzahl ? ` — ${unvollstaendigMarke(w.summe.offeneTageAnzahl)}` : ''
  ausgabe.push([`Summe der Woche${unvollstaendig}:`, ...summenZeilen(w.summe).map(summenZeile)].join('\n'))

  for (const { gruppe, glieder } of inGruppen(w.kopf, k => k.eintrag.art)) {
    ausgabe.push(`## ${gruppe}`, ...glieder.map(k => eintragsBlock(k.eintrag, k.fassungen)))
  }

  const tage = ohneTage ? [] : w.tage
  for (const t of tage) {
    const zeilen = [
      // Kein „Soll: der Coach-Plan“ je Tag: Die Standardregel steht im Verfahren, die Zeile
      // war in einer Woche mit Coach-Plan siebenmal da (Issue #110, Nachtrag).
      ...t.coachPlan.map(coachZeile),
      ...(t.koerperdaten ? [koerperZeile(t.koerperdaten)].filter((z): z is string => z !== null) : []),
    ]
    const bloecke: string[] = []
    if (t.tag) bloecke.push(eintragsBlock(t.tag.eintrag, t.tag.fassungen))
    if (t.nochNichtBesprochen) bloecke.push('**Schlüsseleinheit noch nicht besprochen:** Keine Aktivität dieses Tages hat eine Bewertung.')
    for (const a of t.aktivitaeten) {
      bloecke.push(aktivitaetBlock(a.aktivitaet, runden), ...a.darunter.map(e => eintragsBlock(e.eintrag, e.fassungen)))
    }
    bloecke.push(...t.darunter.map(e => eintragsBlock(e.eintrag, e.fassungen)))
    for (const e of t.ohneAktivitaet) {
      bloecke.push(`Die Aktivität ${e.eintrag.stand.aktivitaet_id} steht nicht in dieser Woche (zusammengelegt, gelöscht oder gerade nicht geholt); `
        + `der folgende Eintrag steht deshalb unter seinem Tag.\n\n${eintragsBlock(e.eintrag, e.fassungen)}`)
    }
    if (zeilen.length === 0 && bloecke.length === 0) continue
    ausgabe.push(`## ${t.wochentag}, ${t.datum}`, ...(zeilen.length ? [zeilen.join('\n')] : []), ...bloecke)
  }

  if (w.uebrige.length > 0) ausgabe.push(gruppiert(w.uebrige.map(e => e.eintrag), fassungenVon(w.uebrige)))

  for (const { gruppe, glieder } of inGruppen(w.ausFrueherenWochen, e => e.eintrag.art)) {
    ausgabe.push(`## ${gruppe} früherer Wochen`, 'Aktiv, bis sie erledigt sind; die Herkunftswoche steht in `woche`.',
      ...glieder.map(e => eintragsBlock(e.eintrag, e.fassungen)))
  }
  return ausgabe.join('\n\n')
}
