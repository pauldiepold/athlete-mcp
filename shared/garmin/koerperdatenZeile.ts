/**
 * Die Körperdaten eines Tages als **eine Zeile** — die kompakte Form, die `get_week` je
 * Tag und `get_body_metrics` ohne `details` je Tag des Zeitraums zeigt. Eine Stelle,
 * damit beide Tools dieselbe Zeile schreiben:
 *
 *     Ruhepuls 54 · HRV 31 (Wochenschnitt 34 · LOW) · Schlaf 6:35 h, Score 70 · Stress Ø 30 · Body Battery +40/−55
 *
 * VO2max steht bewusst nicht darin: Garmin schreibt ihn nur an Tagen mit neuer Schätzung,
 * und er ist ein Trend über Wochen, keine Tagesform. Einzelheiten (Body-Battery-Ereignisse,
 * Schlafphasen, HRV-Baseline, VO2max) liefert `get_body_metrics` mit `details`.
 *
 * Rein: kein D1, keine Uhr. Zahlen deutsch (`zahl`), Kalender aus `isoWoche`.
 */

import { zahl } from "../zahl";
import type { Koerperdaten } from "./formatKoerperdaten";
import { tageVonBis, wochentagNr } from "./isoWoche";

/** Die Körperdaten eines Tages in kompakter Form, nicht das volle JSON. */
export interface KoerperdatenKurz {
  ruhepuls: number | null;
  hrv: number | null;
  hrv_wochenschnitt: number | null;
  hrv_status: string | null;
  schlaf_s: number | null;
  schlaf_score: number | null;
  stress: number | null;
  body_battery_geladen: number | null;
  body_battery_verbraucht: number | null;
}

/** Aus dem vollen Tag die Werte der kompakten Zeile. */
export function koerperdatenKurz(k: Koerperdaten): KoerperdatenKurz {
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
  };
}

/** Sekunden Schlaf als `H:MM h`. */
function stunden(sekunden: number): string {
  const m = Math.round(sekunden / 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} h`;
}

/** Nur gesetzte Teile, mit ` · ` verbunden. */
const teile = (...liste: (string | null | false | undefined)[]) => liste.filter(Boolean).join(" · ");

/** Die Zeile eines Tages ohne Datum; `null`, wenn keiner der Werte da ist. */
export function koerperZeile(k: KoerperdatenKurz): string | null {
  const hrvZusatz = teile(k.hrv_wochenschnitt !== null && `Wochenschnitt ${zahl(k.hrv_wochenschnitt)}`, k.hrv_status);
  const zeile = teile(
    k.ruhepuls !== null && `Ruhepuls ${zahl(k.ruhepuls)}`,
    k.hrv !== null && `HRV ${zahl(k.hrv)}${hrvZusatz ? ` (${hrvZusatz})` : ""}`,
    k.schlaf_s !== null && `Schlaf ${stunden(k.schlaf_s)}${k.schlaf_score !== null ? `, Score ${zahl(k.schlaf_score)}` : ""}`,
    k.stress !== null && `Stress Ø ${zahl(k.stress)}`,
    (k.body_battery_geladen !== null || k.body_battery_verbraucht !== null)
      && `Body Battery +${k.body_battery_geladen === null ? "?" : zahl(k.body_battery_geladen)}/−${k.body_battery_verbraucht === null ? "?" : zahl(k.body_battery_verbraucht)}`,
  );
  return zeile || null;
}

const WOCHENTAGE_KURZ = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

/**
 * Je Tag von `von` bis `bis` eine Zeile, vorne Wochentag und Datum (`Mo 14.12.: …`).
 * Ein Tag ohne Archivzeile oder ohne einen der Werte heißt „keine Daten“, statt zu fehlen:
 * Eine Lücke soll als Lücke zu sehen sein.
 */
export function koerperdatenTageszeilen(koerperdaten: Koerperdaten[], von: string, bis: string): string[] {
  const nachTag = new Map(koerperdaten.map((k) => [k.date, k]));
  return tageVonBis(von, bis).map((datum) => {
    const k = nachTag.get(datum);
    const zeile = k ? koerperZeile(koerperdatenKurz(k)) : null;
    const [, monat, tag] = datum.split("-");
    return `${WOCHENTAGE_KURZ[wochentagNr(datum)]} ${tag}.${monat}.: ${zeile ?? "keine Daten"}`;
  });
}
