/**
 * Die Woche des Trainingsbuchs (Spec #94, Issue #91): **eine** Zusammensetzung für alle,
 * die eine Woche zeigen. `leseWoche` liefert eine Struktur, kein Markdown. Das MCP-Tool
 * `get_week` setzt sie mit `wocheAlsMarkdown` ins Lieferformat, die Weboberfläche (#92)
 * stellt dieselbe Struktur dar. Einen zweiten Lesepfad gibt es nicht.
 *
 * Zur Woche gehören:
 * - das alte Markdown der Woche, falls es eines gibt (Legacy, ADR-0014) — bei der
 *   Umstiegswoche steht es neben den neuen Einträgen,
 * - die Einträge der Woche, die nicht verworfen sind: über den Tagen Wochenkopf und
 *   Rückblick, je Datum der Tag mit den Meldungen darunter, dann die übrigen,
 * - alle aktiven offenen Punkte früherer Wochen, mit ihrer Herkunftswoche.
 *
 * Welche Art wo steht, sagt die Art-Registry (`inDerWoche`, `inSpaeterenWochen`); hier
 * steht keine Liste von Arten. Die Kalenderrechnung steht nur in `isoWoche.ts`.
 *
 * #96 hängt an jeden Tag Aktivitäten, Körperdaten und Coach-Plan und an die Woche die
 * Summen. Dafür sind die Tage alle sieben da, auch ohne Eintrag.
 */

import { addDays } from '../garmin/koerperdatenNachlauf'
import { wochenZeitraum } from '../garmin/isoWoche'
import { beschreibung, lieferGruppe } from './arten'
import type { Eintrag, Fassung } from './arten'
import { block, gruppiert } from './lieferformat'
import { SteuerungStore } from './steuerungStore'
import { TOOL_SCHREIBEN, TOOL_SUCHEN } from './trainingsbuch'
import { TrainingsbuchStore } from './trainingsbuchStore'

/** Ein Eintrag der Woche, auf Wunsch mit seinen Fassungen (die älteste zuerst). */
export interface WochenEintrag {
  eintrag: Eintrag
  fassungen?: Fassung[]
}

/** Ein Kalendertag der Woche. */
export interface TagDerWoche {
  /** `YYYY-MM-DD`. */
  datum: string
  /** Montag … Sonntag. */
  wochentag: string
  /** Das vereinbarte Soll dieses Datums, falls es eines gibt. */
  tag: WochenEintrag | null
  /** Was unter dem Tag steht (Meldungen), nach Zeitpunkt. */
  darunter: WochenEintrag[]
}

/** Ein aktiver Eintrag aus einer früheren Woche, der in dieser Woche mit erscheint. */
export interface AusFruehererWoche extends WochenEintrag {
  /** Die Woche, in der er entstand. */
  herkunft: string
}

/** Eine Kalenderwoche, zusammengesetzt aus altem Markdown und Einträgen. */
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
}

const WOCHENTAGE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']

/** Der Kalendertag eines Eintrags: das Datum ohne Uhrzeit. */
const tagVon = (e: Eintrag) => e.stand.datum?.slice(0, 10) ?? null

/** Die Einträge, die eine Woche als ihre zeigt: mit dieser Woche und nicht verworfen. */
function eigeneEintraege(eintraege: Eintrag[], kw: string): Eintrag[] {
  return eintraege.filter(e => e.stand.woche === kw && e.stand.status !== 'verworfen')
}

/**
 * Setzt die Woche `kw` (`YYYY-Www`) des Athleten zusammen. Mit `fassungen` trägt jeder
 * Eintrag seine Fassungen.
 */
export async function leseWoche(
  db: D1Database,
  userId: string,
  kw: string,
  { fassungen = false }: { fassungen?: boolean } = {},
): Promise<Woche> {
  const buch = new TrainingsbuchStore(db)
  const [legacy, eintraege, alleFassungen] = await Promise.all([
    new SteuerungStore(db).getWoche(userId, kw),
    buch.eintraege(userId),
    fassungen ? buch.fassungen(userId) : Promise.resolve(undefined),
  ])
  const mit = (eintrag: Eintrag): WochenEintrag =>
    (alleFassungen ? { eintrag, fassungen: alleFassungen.get(eintrag.id) ?? [] } : { eintrag })

  const { von, bis } = wochenZeitraum(kw)
  const tage: TagDerWoche[] = WOCHENTAGE.map((wochentag, i) => ({ datum: addDays(von, i), wochentag, tag: null, darunter: [] }))
  const nachDatum = new Map(tage.map(t => [t.datum, t]))

  const kopf: WochenEintrag[] = []
  const uebrige: WochenEintrag[] = []
  for (const e of eigeneEintraege(eintraege, kw)) {
    const platz = beschreibung(e.art)?.inDerWoche
    const tag = nachDatum.get(tagVon(e) ?? '')
    if (platz === 'kopf') kopf.push(mit(e))
    // Höchstens ein Tag je Datum (`art.obergrenze`); was trotzdem doppelt wäre, fällt
    // nicht still weg, sondern steht bei den übrigen.
    else if (platz === 'tag' && tag && !tag.tag) tag.tag = mit(e)
    else if (platz === 'unter-tag' && tag) tag.darunter.push(mit(e))
    else uebrige.push(mit(e))
  }
  kopf.sort((a, b) => lieferGruppe(a.eintrag.art).reihenfolge - lieferGruppe(b.eintrag.art).reihenfolge || a.eintrag.nr - b.eintrag.nr)
  for (const t of tage) {
    t.darunter.sort((a, b) => String(a.eintrag.stand.datum).localeCompare(String(b.eintrag.stand.datum)) || a.eintrag.nr - b.eintrag.nr)
  }

  const ausFrueherenWochen = eintraege
    .filter(e => beschreibung(e.art)?.inSpaeterenWochen && e.stand.status === 'aktiv' && e.stand.woche !== null && e.stand.woche < kw)
    .sort((a, b) => lieferGruppe(a.art).reihenfolge - lieferGruppe(b.art).reihenfolge
      || a.stand.woche!.localeCompare(b.stand.woche!) || a.nr - b.nr)
    .map(e => ({ ...mit(e), herkunft: e.stand.woche! }))

  return { kw, von, bis, legacy: legacy || null, kopf, tage, uebrige, ausFrueherenWochen }
}

/**
 * Die Wochen des Athleten, alte und neue, jede einmal, aufsteigend: jede KW mit altem
 * Markdown oder mit einem eigenen Eintrag, der nicht verworfen ist — also genau die, in
 * denen `leseWoche` etwas Eigenes zeigt.
 */
export async function listeWochen(db: D1Database, userId: string): Promise<string[]> {
  const [legacy, eintraege] = await Promise.all([
    new SteuerungStore(db).listWochen(userId),
    new TrainingsbuchStore(db).eintraege(userId),
  ])
  const neue = eintraege.filter(e => e.stand.woche !== null && e.stand.status !== 'verworfen').map(e => e.stand.woche!)
  return [...new Set([...legacy, ...neue])].sort()
}

/** Hat die Woche eigene Einträge (ohne die aus früheren Wochen)? */
function hatEigene(w: Woche): boolean {
  return w.kopf.length > 0 || w.uebrige.length > 0 || w.tage.some(t => t.tag || t.darunter.length > 0)
}

/** Die Fassungen der Einträge, wie `gruppiert` sie erwartet. */
function fassungenVon(liste: WochenEintrag[]): Map<string, Fassung[]> | undefined {
  if (!liste.some(w => w.fassungen)) return undefined
  return new Map(liste.map(w => [w.eintrag.id, w.fassungen ?? []]))
}

/**
 * Die Woche als Markdown für `get_week`, im Lieferformat (Kopfzeilen in den Feldnamen des
 * Schreib-Tools, Daten in ISO).
 *
 * - Ohne Einträge und ohne offene Punkte früherer Wochen: das alte Markdown unverändert,
 *   leer, wenn es keines gibt.
 * - Sonst zuerst das alte Markdown (die Umstiegswoche), darunter die Einträge.
 */
export function wocheAlsMarkdown(w: Woche): string {
  if (!hatEigene(w) && w.ausFrueherenWochen.length === 0) return w.legacy ?? ''

  const teile: string[] = []
  if (w.legacy) teile.push(w.legacy, '---')
  teile.push(
    `# Woche ${w.kw} (${w.von} bis ${w.bis})`,
    (w.legacy ? 'Darüber steht der alte Text dieser Woche, er bleibt, wie er ist; neue Einträge kommen hier dazu. ' : '')
    + `Die Einträge stehen im Format von ${TOOL_SCHREIBEN}; Verworfenes findet ${TOOL_SUCHEN}.`,
  )

  let gruppe: string | undefined
  for (const k of w.kopf) {
    const g = lieferGruppe(k.eintrag.art).gruppe
    if (g !== gruppe) teile.push(`## ${g}`)
    gruppe = g
    teile.push(block(k.eintrag, k.fassungen))
  }

  for (const t of w.tage) {
    const eintraege = [...(t.tag ? [t.tag] : []), ...t.darunter]
    if (eintraege.length === 0) continue
    teile.push(`## ${t.wochentag}, ${t.datum}`, ...eintraege.map(e => block(e.eintrag, e.fassungen)))
  }

  if (w.uebrige.length > 0) teile.push(gruppiert(w.uebrige.map(e => e.eintrag), fassungenVon(w.uebrige)))

  gruppe = undefined
  for (const e of w.ausFrueherenWochen) {
    const g = `${lieferGruppe(e.eintrag.art).gruppe} früherer Wochen`
    if (g !== gruppe) teile.push(`## ${g}`, 'Aktiv, bis sie erledigt sind; die Herkunftswoche steht in `woche`.')
    gruppe = g
    teile.push(block(e.eintrag, e.fassungen))
  }
  return teile.join('\n\n')
}
