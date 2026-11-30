/**
 * Die **Höchstspanne** der Zeitraum-Abrufe (Issue #81): wie weit ein einzelner Aufruf
 * zurückreichen darf, bevor er bei Garmin nachfragt.
 *
 * Ohne sie lief „Umfang seit 2018" in rund hundert Garmin-Suchen und weit über das
 * Subrequest-Limit eines Workers. Gekappt statt abgelehnt: Wer zu weit fragt, bekommt
 * die jüngsten Tage und erfährt, dass es nicht alle sind — wie das formuliert wird,
 * entscheidet der Aufrufer.
 */

import { addDays } from "./koerperdatenNachlauf.js";

/**
 * Wie viele Tage ein Aufruf höchstens umfasst. Ein Jahr für die Listen (Körperdaten,
 * Aktivitäten), zwei für den Trainingsumfang, der für Trends über Monate gedacht ist
 * und nur Wochensummen liefert. Jeweils ein Tag Luft, damit „vom 30.11. bis zum
 * 30.11." und ein Schaltjahr hineinpassen.
 */
export const HOECHSTSPANNE_TAGE = {
  koerperdaten: 366,
  aktivitaeten: 366,
  umfang: 731,
} as const;

/** Der Zeitraum, der tatsächlich abgefragt wird — oder die Feststellung, dass Start und Ende vertauscht sind. */
export type BegrenzterZeitraum =
  | { vertauscht: false; start: string; end: string; gekappt: boolean }
  | { vertauscht: true };

/** Wie viele Tage [start, end] umfasst, beide eingeschlossen. */
function tageImZeitraum(start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
}

/**
 * Prüft die Reihenfolge und kappt auf `hoechstTage`. Gekappt wird **vorn**: Das Ende
 * bleibt, weil nach den jüngsten Tagen gefragt wird, und wer weiter zurück will,
 * stellt einen zweiten Abruf mit früherem Enddatum.
 *
 * Erwartet zwei gültige Kalenderdaten (`istKalenderdatum`) — das prüft das Schema.
 */
export function begrenzeZeitraum(
  start: string,
  end: string,
  hoechstTage: number,
): BegrenzterZeitraum {
  if (start > end) return { vertauscht: true };
  if (tageImZeitraum(start, end) <= hoechstTage) {
    return { vertauscht: false, start, end, gekappt: false };
  }
  return { vertauscht: false, start: addDays(end, -(hoechstTage - 1)), end, gekappt: true };
}
