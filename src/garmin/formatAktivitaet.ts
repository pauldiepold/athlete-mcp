/**
 * Die schlanke Form einer **Aktivität** — das, was in D1 liegt und was
 * `get_activities` ausliefert (ADR-0004). Pendant zu `formatKoerperdaten`.
 *
 * Zwei Quellen fließen zusammen: die **Eckdaten** aus der Aktivitätssuche (Typ,
 * Start, Distanz, Zeit, HF, Kalorien und die Zeit in HF-Zonen, die nur die Suche
 * mitliefert) und aus dem **FIT** die Runden und Session-Werte (Training Effect,
 * RPE/Feel, NP, Laufdynamik). Wo es beide gibt, gewinnt das FIT — es ist das
 * Original der Uhr. Fehlt das FIT (eine von Hand angelegte Aktivität), springen die
 * Werte der Suche ein, und die Runden bleiben leer.
 *
 * Einheiten wie in den Verfahren verlangt: km, `M:SS` je km, Schritte pro Minute.
 * Gerechnet wird darüber hinaus nichts.
 */

import type { FitAktivitaet, FitSession, Laufdynamik, Runde } from "./fitAktivitaet.js";
import { paceAus, runde, SCHRITT_SPORTARTEN, zahl } from "./fitAktivitaet.js";

/** Der Teil eines Treffers der Aktivitätssuche, den wir lesen. Die echte Antwort ist breiter. */
export interface RawAktivitaetSuche {
  activityId: number;
  activityName?: string | null;
  /** Lokale Startzeit, `YYYY-MM-DD HH:MM:SS` — das Datum darin ist der Tag der Aktivität. */
  startTimeLocal: string;
  activityType?: { typeKey?: string | null } | null;
  distance?: number | null;
  duration?: number | null;
  movingDuration?: number | null;
  elevationGain?: number | null;
  calories?: number | null;
  averageHR?: number | null;
  maxHR?: number | null;
  averageRunningCadenceInStepsPerMinute?: number | null;
  avgPower?: number | null;
  normPower?: number | null;
  aerobicTrainingEffect?: number | null;
  anaerobicTrainingEffect?: number | null;
  /** cm */
  avgVerticalOscillation?: number | null;
  /** ms */
  avgGroundContactTime?: number | null;
  /** cm */
  avgStrideLength?: number | null;
  /** % */
  avgVerticalRatio?: number | null;
  manualActivity?: boolean | null;
  hrTimeInZone_1?: number | null;
  hrTimeInZone_2?: number | null;
  hrTimeInZone_3?: number | null;
  hrTimeInZone_4?: number | null;
  hrTimeInZone_5?: number | null;
}

export interface Aktivitaet {
  /** Garmins `activityId` — der Schlüssel für `get_activity`. */
  id: number;
  /** Lokales Datum des Starts, YYYY-MM-DD. */
  date: string;
  name: string | null;
  /** Garmins Typ (`running`, `treadmill_running`, `strength_training` …). */
  type: string;
  /**
   * Die gröbere Sportart, nach der `get_training_volume` zusammenfasst: die des FIT
   * (`running` umfasst Laufband und Halle), ohne FIT aus dem Typ abgeleitet.
   */
  sport: string;
  /** Lokale Startzeit, `YYYY-MM-DDTHH:MM:SS`. */
  start_local: string;
  distance_km: number | null;
  duration_s: number | null;
  moving_duration_s: number | null;
  pace: string | null;
  elevation_gain_m: number | null;
  avg_hr: number | null;
  max_hr: number | null;
  cadence_spm: number | null;
  avg_power_w: number | null;
  calories: number | null;
  training_effect_aerobic: number | null;
  training_effect_anaerobic: number | null;
  rpe: number | null;
  feel: number | null;
  normalized_power_w: number | null;
  running_dynamics: Laufdynamik | null;
  /** Sekunden in HF-Zone 1–5, wie Garmin sie mit den Zonen des Athleten rechnet. */
  hr_time_in_zone_s: number[] | null;
  laps: Runde[];
  /** Ob in R2 Verläufe liegen, die `get_activity` mit `streams` liefern kann. */
  has_streams: boolean;
}

/**
 * Was als **Laufen** zählt, an genau einer Stelle (Issue #110): die grobe Sportart
 * `running`. Sie umfasst Straße, Trail, Laufband, Bahn und Halle, aus dem FIT wie aus
 * Garmins Typ (`sportAusTyp`). Die Summe der Woche trennt danach Laufen von Sonstigem.
 */
export const LAUF_SPORT = "running";

export function istLauf(a: Pick<Aktivitaet, "sport">): boolean {
  return a.sport === LAUF_SPORT;
}

/** Deutsche Namen der groben Sportarten für Summen; Unbekanntes bleibt beim Schlüssel. */
const SPORT_NAMEN: Record<string, string> = {
  [LAUF_SPORT]: "Laufen",
  cycling: "Rad",
  walking: "Gehen",
  hiking: "Wandern",
  swimming: "Schwimmen",
  training: "Training",
  fitness_equipment: "Fitnessgeräte",
  strength_training: "Kraft",
};

/** Der Name einer groben Sportart, wie ihn eine Summe zeigt. */
export function sportName(sport: string): string {
  return SPORT_NAMEN[sport] ?? sport;
}

/** Ohne FIT: Garmins Typ auf die FIT-Sportart abbilden, soweit eindeutig. */
function sportAusTyp(typ: string): string {
  if (typ.includes("running")) return "running";
  if (typ.includes("walking")) return "walking";
  if (typ.includes("hiking")) return "hiking";
  if (typ.includes("cycling") || typ.includes("biking")) return "cycling";
  if (typ.includes("swimming")) return "swimming";
  return typ;
}

function dynamikAusSuche(s: RawAktivitaetSuche): Laufdynamik | null {
  const werte = {
    vertical_oscillation_cm: runde(zahl(s.avgVerticalOscillation), 1),
    ground_contact_ms: runde(zahl(s.avgGroundContactTime), 0),
    stride_length_m: runde(zahl(s.avgStrideLength) === null ? null : s.avgStrideLength! / 100, 2),
    vertical_ratio_pct: runde(zahl(s.avgVerticalRatio), 1),
  };
  return Object.values(werte).some((v) => v !== null) ? werte : null;
}

function zonen(s: RawAktivitaetSuche): number[] | null {
  const z = [s.hrTimeInZone_1, s.hrTimeInZone_2, s.hrTimeInZone_3, s.hrTimeInZone_4, s.hrTimeInZone_5];
  if (z.every((v) => zahl(v) === null)) return null;
  return z.map((v) => Math.round(zahl(v) ?? 0));
}

/** Eckdaten aus der Suche + FIT (oder `null`, wenn es keins gibt) → schlanke Form. */
export function formatAktivitaet(
  suche: RawAktivitaetSuche,
  fit: FitAktivitaet | null,
): Aktivitaet {
  const typ = suche.activityType?.typeKey ?? "uncategorized";
  const session: FitSession | null = fit?.session ?? null;
  const sport = session?.sport ?? sportAusTyp(typ);
  const meter = zahl(suche.distance);
  const mitDistanz = meter !== null && meter > 0;
  const dauer = zahl(suche.duration);
  const kadenz = zahl(suche.averageRunningCadenceInStepsPerMinute);

  return {
    id: suche.activityId,
    date: suche.startTimeLocal.slice(0, 10),
    name: suche.activityName || null,
    type: typ,
    sport,
    start_local: suche.startTimeLocal.replace(" ", "T").slice(0, 19),
    distance_km: mitDistanz ? runde(meter / 1000, 2) : null,
    duration_s: runde(dauer, 0),
    moving_duration_s: runde(zahl(suche.movingDuration), 0) || null,
    pace: mitDistanz && SCHRITT_SPORTARTEN.has(sport) ? paceAus(meter, dauer) : null,
    elevation_gain_m: runde(zahl(suche.elevationGain), 0),
    avg_hr: zahl(suche.averageHR),
    max_hr: zahl(suche.maxHR),
    cadence_spm: kadenz === null ? null : Math.round(kadenz),
    avg_power_w: zahl(suche.avgPower),
    calories: zahl(suche.calories),
    training_effect_aerobic:
      session?.training_effect_aerobic ?? runde(zahl(suche.aerobicTrainingEffect), 1),
    training_effect_anaerobic:
      session?.training_effect_anaerobic ?? runde(zahl(suche.anaerobicTrainingEffect), 1),
    rpe: session?.rpe ?? null,
    feel: session?.feel ?? null,
    normalized_power_w: session?.normalized_power_w ?? zahl(suche.normPower),
    running_dynamics: session?.running_dynamics ?? dynamikAusSuche(suche),
    hr_time_in_zone_s: zonen(suche),
    laps: fit?.runden ?? [],
    has_streams: fit?.verlaeufe != null,
  };
}
