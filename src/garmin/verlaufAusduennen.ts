/**
 * Reines Modul: die Verläufe einer Aktivität aus R2 auf eine lesbare Zahl von Punkten
 * bringen — das, was `get_activity` mit `streams` ausliefert.
 *
 * In R2 liegen sie in voller Auflösung (1 Hz, eine Stunde Laufen sind 3600 Punkte je
 * Spalte), und so bleiben sie dort: **ausgedünnt wird erst beim Abruf** (ADR-0004).
 * Für Claude genügen ein paar hundert Punkte, um HF-Drift, einen Pace-Einbruch oder
 * einen Anstieg zu sehen; 3600 wären Kontext, der nichts zusätzlich zeigt.
 *
 * Ausgedünnt wird durch **Mitteln in gleich großen Abschnitten**, nicht durch
 * Herauspicken jedes n-ten Punkts: Ein gepickter Punkt kann genau die eine
 * Sekunde mit Ausreißer sein, ein Mittel nicht. Zeit ist der Anfang des Abschnitts,
 * Distanz (kumulativ) sein Ende. Die Ausgabe trägt Pace als `M:SS` je km und Distanz
 * in km — m/s tauchen in keiner Antwort auf (Verfahren, Einheiten-Konvention).
 */

import { paceAus, runde } from "./fitAktivitaet.js";
import type { Verlaeufe } from "./fitAktivitaet.js";

export interface AusgeduennteVerlaeufe {
  start: string;
  /** Wie viele Punkte jede Spalte hat. */
  points: number;
  /** Wie viele es vor dem Ausdünnen waren. */
  original_points: number;
  time_s: number[];
  distance_km: (number | null)[];
  heart_rate: (number | null)[];
  pace: (string | null)[];
  altitude_m: (number | null)[];
  cadence_spm: (number | null)[];
  power_w: (number | null)[];
}

function mittel(werte: (number | null)[]): number | null {
  const da = werte.filter((v): v is number => v !== null);
  return da.length ? da.reduce((a, b) => a + b, 0) / da.length : null;
}

function letzter(werte: (number | null)[]): number | null {
  for (let i = werte.length - 1; i >= 0; i--) if (werte[i] != null) return werte[i]!;
  return null;
}

/** `M:SS` je km aus m/s (also Meter je eine Sekunde); `null` bei Stillstand. */
function paceAusTempo(mps: number | null): string | null {
  return paceAus(mps, 1);
}

/**
 * Höchstens `aufloesung` Punkte. Hat der Verlauf weniger, bleibt er in voller
 * Auflösung — umgerechnet, aber nicht gemittelt.
 */
export function verlaufAusduennen(v: Verlaeufe, aufloesung: number): AusgeduennteVerlaeufe {
  const n = v.time_s.length;
  const ziel = Math.max(1, Math.min(Math.floor(aufloesung), n));

  const aus: AusgeduennteVerlaeufe = {
    start: v.start,
    points: n === 0 ? 0 : ziel,
    original_points: n,
    time_s: [],
    distance_km: [],
    heart_rate: [],
    pace: [],
    altitude_m: [],
    cadence_spm: [],
    power_w: [],
  };
  if (n === 0) return aus;

  for (let i = 0; i < ziel; i++) {
    const von = Math.floor((i * n) / ziel);
    const bis = Math.floor(((i + 1) * n) / ziel);
    const ab = <T>(spalte: T[]) => spalte.slice(von, bis);

    const meter = letzter(ab(v.distance_m));
    aus.time_s.push(v.time_s[von]!);
    aus.distance_km.push(runde(meter === null ? null : meter / 1000, 2));
    aus.heart_rate.push(runde(mittel(ab(v.heart_rate)), 0));
    aus.pace.push(paceAusTempo(mittel(ab(v.speed_mps))));
    aus.altitude_m.push(runde(mittel(ab(v.altitude_m)), 1));
    aus.cadence_spm.push(runde(mittel(ab(v.cadence_spm)), 0));
    aus.power_w.push(runde(mittel(ab(v.power_w)), 0));
  }
  return aus;
}
