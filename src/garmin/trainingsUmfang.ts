/**
 * Reines Modul: **Umfang und Intensität** je ISO-Woche und Sportart — das, was
 * `get_training_volume` ausliefert (ADR-0004).
 *
 * Bewusst nur Summen: km, Zeit, Anzahl, Höhenmeter und die Zeit in HF-Zonen, die
 * Garmin schon je Aktivität mitliefert (`hrTimeInZone_*` aus der Suche). **Kein**
 * Trainingsload-Modell, keine Monotonie, kein ACWR — die Deutung macht Claude aus
 * diesen Zahlen und dem Kontext, der Server rechnet darüber hinaus nichts.
 *
 * Die Woche kommt aus `isoWoche`, damit sie zeichengleich zum *Wochen-Key* der
 * Steuerung ist und Claude eine Zeile hier direkt neben `get_week` legen kann.
 * Zusammengefasst wird nach der groben Sportart (`sport`): Laufband und Halle zählen
 * zum Laufen.
 */

import type { Aktivitaet } from "./formatAktivitaet.js";
import { isoWoche } from "./isoWoche.js";

export interface WochenUmfang {
  /** Wochen-Key `YYYY-Www`. */
  week: string;
  sport: string;
  count: number;
  distance_km: number;
  duration_s: number;
  /** Dieselbe Zeit als `H:MM:SS`. */
  duration: string;
  elevation_gain_m: number;
  /**
   * Summe der Sekunden in HF-Zone 1–5; `null`, wenn keine Aktivität dieser Zeile
   * Zonenzeiten trug.
   */
  hr_time_in_zone_s: number[] | null;
}

function dauer(sekunden: number): string {
  const h = Math.floor(sekunden / 3600);
  const m = Math.floor((sekunden % 3600) / 60);
  const s = Math.round(sekunden % 60);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Aktivitäten (beliebige Reihenfolge) → eine Zeile je Woche und Sportart, aufsteigend. */
export function trainingsUmfang(aktivitaeten: Aktivitaet[]): WochenUmfang[] {
  const zeilen = new Map<string, WochenUmfang>();

  for (const a of aktivitaeten) {
    const week = isoWoche(a.date);
    const schluessel = `${week}|${a.sport}`;
    let z = zeilen.get(schluessel);
    if (!z) {
      z = {
        week,
        sport: a.sport,
        count: 0,
        distance_km: 0,
        duration_s: 0,
        duration: "",
        elevation_gain_m: 0,
        hr_time_in_zone_s: null,
      };
      zeilen.set(schluessel, z);
    }

    z.count++;
    z.distance_km += a.distance_km ?? 0;
    z.duration_s += a.duration_s ?? 0;
    z.elevation_gain_m += a.elevation_gain_m ?? 0;
    if (a.hr_time_in_zone_s) {
      const summe = z.hr_time_in_zone_s ?? [0, 0, 0, 0, 0];
      z.hr_time_in_zone_s = summe.map((s, i) => s + (a.hr_time_in_zone_s![i] ?? 0));
    }
  }

  return [...zeilen.values()]
    .map((z) => ({
      ...z,
      distance_km: Math.round(z.distance_km * 100) / 100,
      duration: dauer(z.duration_s),
    }))
    .sort((a, b) => a.week.localeCompare(b.week) || a.sport.localeCompare(b.sport));
}
