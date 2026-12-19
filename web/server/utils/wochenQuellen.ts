/**
 * Woher die Woche (`leseWoche`, Spec #94, Issue #96) Ist und Coach-Plan bekommt: die
 * Verdrahtung der vorhandenen Lesewege, keine eigene Lese-Logik (ADR-0013).
 *
 * - **Ist:** Aktivitäten und Körperdaten über dieselben Read-Throughs wie
 *   `get_activities` und `get_body_metrics_range` — ältere Tage aus dem Archiv, Lücken
 *   sowie heute und gestern immer live. Ohne gültigen Key kommen dieselben Hinweise.
 * - **Coach-Plan:** über `coachPlanZeitraum`, die Stelle der Coach-Plan-Tools.
 *
 * Garmin und Final Surge laufen parallel (in `leseWoche`), jede Quelle mit eigenem
 * Timeout: Eine Woche soll nicht auf eine hängende Quelle warten. Läuft Garmin in den
 * Timeout, kommt der Archivstand mit Hinweis; antwortet Final Surge nicht, fehlt nur der
 * Coach-Plan, mit Hinweis statt eines Fehlers.
 *
 * Das MCP-Tool und die Weboberfläche (#92) nutzen beide diese Funktion.
 */

import { buildDashboardLinks } from '@shared/dashboardLink'
import { AktivitaetArchive } from '@shared/garmin/aktivitaetArchive'
import { KoerperdatenArchive } from '@shared/garmin/koerperdatenArchive'
import type { CoachPlan, IstDesZeitraums, WochenQuellen } from '@shared/steuerung/woche'

import { coachPlanZeitraum } from './coachPlan'
import { garminAktivitaetenZeitraum, garminKoerperdatenZeitraum, heute } from './garminToolAntwort'
import type { McpKontext } from './mcpServer'

/**
 * Wie lange die Woche auf Garmin wartet. Großzügig, weil ein Read-Through neue
 * Aktivitäten samt FIT importiert (höchstens `IMPORT_JE_ABRUF`), aber unter der Zeit,
 * nach der claude.ai einen Tool-Aufruf aufgibt.
 */
export const GARMIN_TIMEOUT_MS = 25_000

/** Wie lange die Woche auf Final Surge wartet: ein einzelner Abruf, sonst ein Ausfall. */
export const FINAL_SURGE_TIMEOUT_MS = 8_000

/** Ein Timeout als eigener Wert, damit er sich von einem Fehler der Quelle unterscheidet. */
const TIMEOUT = Symbol('timeout')

/** Das Ergebnis von `arbeit`, oder `TIMEOUT`, wenn sie nach `ms` noch läuft. */
async function mitTimeout<T>(arbeit: Promise<T>, ms: number): Promise<T | typeof TIMEOUT> {
  let uhr: ReturnType<typeof setTimeout> | undefined
  const ablauf = new Promise<typeof TIMEOUT>((resolve) => { uhr = setTimeout(() => resolve(TIMEOUT), ms) })
  try {
    return await Promise.race([arbeit, ablauf])
  }
  finally {
    clearTimeout(uhr)
  }
}

/** Die Quellen der Woche für den Athleten dieses Kontexts. */
export function wochenQuellen(
  kontext: McpKontext,
  { garminMs = GARMIN_TIMEOUT_MS, finalSurgeMs = FINAL_SURGE_TIMEOUT_MS }: { garminMs?: number, finalSurgeMs?: number } = {},
): WochenQuellen {
  const { userId, db, bucket, origin } = kontext

  return {
    async ist(von, bis): Promise<IstDesZeitraums> {
      // Körperdaten gibt es nur bis heute; ein Tag in der Zukunft kostete einen Abruf
      // für nichts.
      const bisHeute = bis < heute(kontext) ? bis : heute(kontext)
      const lesen = Promise.all([
        garminAktivitaetenZeitraum(kontext, von, bis),
        von <= bisHeute ? garminKoerperdatenZeitraum(kontext, von, bisHeute) : Promise.resolve({ hinweise: [], koerperdaten: [] }),
      ]).then(([a, k]) => ({
        aktivitaeten: a.aktivitaeten,
        koerperdaten: k.koerperdaten,
        // Dass die Woche unvollständig ist und wie sie voll wird, steht schon in den
        // Hinweisen der Aktivitäten (samt Nachladen im Hintergrund, Issue #113); die
        // Summe trägt es zusätzlich selbst.
        hinweise: [...a.hinweise, ...k.hinweise],
        offeneTageAnzahl: a.offeneTageAnzahl,
      }))

      let ergebnis: IstDesZeitraums | typeof TIMEOUT
      try {
        ergebnis = await mitTimeout(lesen, garminMs)
      }
      catch (err) {
        console.error(`Woche ${userId} ${von}–${bis}: Ist nicht gelesen:`, err)
        ergebnis = TIMEOUT
      }
      if (ergebnis !== TIMEOUT) return ergebnis

      const [aktivitaeten, koerperdaten] = await Promise.all([
        new AktivitaetArchive(db, bucket).readRange(userId, von, bis),
        new KoerperdatenArchive(db).readRange(userId, von, bis),
      ])
      return {
        aktivitaeten,
        koerperdaten,
        hinweise: ['Garmin hat nicht rechtzeitig geantwortet. Aktivitäten und Körperdaten kommen aus dem Archiv; die jüngsten Tage fehlen darin möglicherweise. Später noch einmal lesen.'],
      }
    },

    async coachPlan(von, bis): Promise<CoachPlan> {
      try {
        const workouts = await mitTimeout(coachPlanZeitraum(kontext, von, bis), finalSurgeMs)
        if (workouts === null) {
          return {
            lage: 'nicht-verbunden',
            satz: 'Kein Coach-Plan: Final Surge ist nicht verbunden. Wer einen Coach hat, '
              + `verbindet Final Surge in den Einstellungen: ${buildDashboardLinks(origin).einrichtung}`,
          }
        }
        if (workouts !== TIMEOUT) return { lage: 'da', workouts }
      }
      catch (err) {
        console.error(`Woche ${userId} ${von}–${bis}: Coach-Plan nicht gelesen:`, err)
      }
      return {
        lage: 'ausgefallen',
        satz: 'Der Coach-Plan fehlt gerade: Final Surge hat nicht (rechtzeitig) geantwortet. '
          + 'Die übrige Woche ist vollständig; get_planned_workouts später noch einmal versuchen.',
      }
    },
  }
}
