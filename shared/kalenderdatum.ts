/**
 * Was als **Datum** gilt, wenn es von außen kommt — als Tool-Argument oder in einer
 * URL. Kontextfrei neben `zeitzone`, weil Final Surge und Garmin dieselbe Regel
 * brauchen (Issue #81).
 *
 * Das Muster allein reicht nicht: `2026-11-31` hat die richtige Form, `Date` macht
 * daraus aber still den 1. Dezember. Und `2026-1-5` ohne führende Nullen ließe
 * `addDays` einen `RangeError` werfen.
 */

/** `YYYY-MM-DD` — die Form, ohne Kalenderprüfung. Für Schemas, die das Muster zeigen sollen. */
export const DATUM_MUSTER = /^\d{4}-\d{2}-\d{2}$/;

/** Ist das ein Datum `YYYY-MM-DD`, das es im Kalender gibt? */
export function istKalenderdatum(wert: string): boolean {
  if (!DATUM_MUSTER.test(wert)) return false;
  const d = new Date(`${wert}T00:00:00Z`);
  // Ein 31.11. wird von `Date` still zum 1.12. — der Rückweg verrät es.
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === wert;
}
