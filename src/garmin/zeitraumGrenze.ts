/**
 * Die **Grenzen der Zeitraum-Tools** (Issue #81): was als Datum gilt und wie weit ein
 * einzelner Aufruf zurückreichen darf.
 *
 * Ohne sie lief „`get_training_load` seit 2018" in rund hundert Garmin-Suchen und weit
 * über das Subrequest-Limit eines Workers, `2026-1-5` warf einen `RangeError` aus
 * `addDays`, und `2026-11-31` rollte still auf den 1. Dezember. Alles drei sind
 * Eingaben, die Claude ohne Arg macht — die Antwort soll ihm sagen, was gilt, statt
 * als Tool-Fehler zu enden.
 */

import { addDays } from "./koerperdatenNachlauf.js";

/**
 * Wie viele Tage ein Aufruf höchstens umfasst. Ein Jahr für die Listen (Körperdaten,
 * Aktivitäten), zwei für den Umfang, der für Trends über Monate gedacht ist und nur
 * Wochensummen liefert. Jeweils ein Tag Luft, damit „vom 30.11. bis zum 30.11." und
 * ein Schaltjahr hineinpassen.
 */
export const HOECHSTSPANNE_TAGE = {
  koerperdaten: 366,
  aktivitaeten: 366,
  umfang: 731,
} as const;

/** Ist das ein Datum `YYYY-MM-DD`, das es im Kalender gibt? */
export function istKalenderdatum(wert: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(wert)) return false;
  const d = new Date(`${wert}T00:00:00Z`);
  // Ein 31.11. wird von `Date` still zum 1.12. — der Rückweg verrät es.
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === wert;
}

/** Der Zeitraum, der tatsächlich abgefragt wird — mit Hinweis, falls gekappt. */
export type BegrenzterZeitraum =
  | { start: string; end: string; hinweis: string | null }
  | { fehler: string };

/** Wie viele Tage [start, end] umfasst, beide eingeschlossen. */
function tageImZeitraum(start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
}

/**
 * Prüft die Reihenfolge und kappt auf `hoechstTage`. Gekappt wird **vorn**: Das Ende
 * bleibt, weil nach den jüngsten Tagen gefragt wird, und wer weiter zurück will,
 * stellt einen zweiten Abruf mit früherem Enddatum. Eine fachliche Antwort statt eines
 * Fehlers, damit Claude mit dem gekappten Ergebnis weiterarbeiten kann.
 *
 * Erwartet zwei gültige Kalenderdaten (`istKalenderdatum`) — das prüft das Schema.
 */
export function begrenzeZeitraum(
  start: string,
  end: string,
  hoechstTage: number,
): BegrenzterZeitraum {
  if (start > end) {
    return {
      fehler:
        `Das Startdatum ${start} liegt nach dem Enddatum ${end}. ` +
        "Bitte mit start_date vor oder gleich end_date erneut abrufen.",
    };
  }
  if (tageImZeitraum(start, end) <= hoechstTage) {
    return { start, end, hinweis: null };
  }
  const gekappt = addDays(end, -(hoechstTage - 1));
  return {
    start: gekappt,
    end,
    hinweis:
      `Angefragt war ${start} bis ${end}; dieses Tool liefert je Aufruf höchstens ` +
      `${hoechstTage} Tage. Unten steht deshalb nur ${gekappt} bis ${end}. ` +
      `Für die Zeit davor einen weiteren Abruf mit Enddatum vor ${gekappt} stellen.`,
  };
}
