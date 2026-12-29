/**
 * Tiefes Modul: aus dem **FIT-Original** einer Aktivität (dem ZIP aus Garmins
 * `download-service`) die Teile, die nur das FIT hat — Runden, Session-Werte und die
 * Verläufe (ADR-0004).
 *
 * Warum überhaupt FIT: Das Detail-JSON der Personal API kennt keine Runden (die
 * `splitSummaries` sind nach Typ aggregiert) und keine Verläufe. Eine 5×3-km-Einheit
 * ließe sich ohne FIT nicht mehr nachprüfen. Geparst wird **einmal beim Import** mit
 * Garmins offiziellem `@garmin/fitsdk`, nicht bei jedem Abruf.
 *
 * Die Form hier ist schon die schlanke, die Claude liest: Distanzen in km, Pace als
 * `M:SS` je km, Kadenz in **Schritten pro Minute** (das FIT zählt beim Laufen je Bein,
 * die Verfahren verlangen beide Beine). Was das FIT sonst noch trägt — GPS, Laufdynamik
 * je Record, Zonen-Grenzen —, bleibt im Original in R2 liegen; vernichtet wird nichts.
 *
 * Reine Funktion ohne I/O: ZIP rein, Struktur raus. Läuft im Worker, weil fitsdk und
 * fflate reines JavaScript sind (`Stream.fromByteArray` braucht keinen Node-`Buffer`).
 */

import { Decoder, Stream } from "@garmin/fitsdk";
import { unzipSync } from "fflate";

/** Eine Runde aus einer Lap-Message. */
export interface Runde {
  /** Laufende Nummer, ab 1 — so, wie die Uhr sie anzeigt. */
  nr: number;
  distance_km: number | null;
  /** Bewegte Zeit (`totalTimerTime`), ohne Pausen. */
  duration_s: number | null;
  /** `M:SS` je km; `null` ohne Distanz und bei Sportarten ohne Pace (Rad). */
  pace: string | null;
  avg_hr: number | null;
  max_hr: number | null;
  /** Schritte pro Minute (beide Beine) beim Laufen/Gehen, Umdrehungen beim Rad. */
  cadence_spm: number | null;
  power_w: number | null;
  elevation_gain_m: number | null;
  /** Garmins Einordnung der Runde: `warmup`, `active`, `rest`, `cooldown`, `interval` … */
  intensity: string | null;
}

/** Die Laufdynamik der ganzen Einheit, in lesbaren Einheiten. */
export interface Laufdynamik {
  vertical_oscillation_cm: number | null;
  ground_contact_ms: number | null;
  stride_length_m: number | null;
  vertical_ratio_pct: number | null;
}

/** Was die Session-Message über die ganze Einheit sagt und die Suche nicht. */
export interface FitSession {
  /** FIT-Sportart (`running`, `cycling`, `training` …) — gröber als Garmins Typ. */
  sport: string | null;
  sub_sport: string | null;
  training_effect_aerobic: number | null;
  training_effect_anaerobic: number | null;
  /** Anstrengung 1–10, wie der Athlet sie nach der Einheit auf der Uhr angibt. */
  rpe: number | null;
  /** Gefühl 0–100 (0 sehr schwach, 50 normal, 100 sehr stark), ebenfalls von der Uhr. */
  feel: number | null;
  normalized_power_w: number | null;
  /** `null`, wenn die Uhr keine Laufdynamik aufgezeichnet hat. */
  running_dynamics: Laufdynamik | null;
}

/**
 * Die Verläufe einer Einheit, **spaltenweise**: eine Liste je Messgröße, alle gleich
 * lang, Index i ist derselbe Zeitpunkt. Spaltenweise, weil 4000 Records als Objekte
 * jeden Feldnamen 4000-mal wiederholten. Die Abtastung ist die der Uhr (1 Hz, mit
 * vereinzelten Sprüngen) — deshalb steht die Zeit als eigene Spalte daneben.
 */
export interface Verlaeufe {
  /** Zeitpunkt des ersten Records (ISO, UTC). */
  start: string;
  /** Sekunden seit `start`. */
  time_s: number[];
  distance_m: (number | null)[];
  heart_rate: (number | null)[];
  speed_mps: (number | null)[];
  altitude_m: (number | null)[];
  cadence_spm: (number | null)[];
  power_w: (number | null)[];
}

export interface FitAktivitaet {
  /** `null`, wenn das FIT keine Session-Message trägt. */
  session: FitSession | null;
  runden: Runde[];
  /** `null`, wenn das FIT keine Records trägt (etwa ein Krafttraining ohne Sensor). */
  verlaeufe: Verlaeufe | null;
}

/**
 * Sportarten auf den Füßen: Das FIT zählt dort die Kadenz **je Bein** (beim Rad ist es
 * eine Kurbelumdrehung — dort wäre Verdoppeln falsch), und nur dort sagt eine Pace in
 * min/km etwas aus. Geteilt mit `formatAktivitaet`.
 */
export const SCHRITT_SPORTARTEN: ReadonlySet<string> = new Set(["running", "walking", "hiking"]);

type Roh = Record<string, unknown>;

/** Eine endliche Zahl oder `null` — die Rohwerte aus FIT und JSON sind beides nicht verlässlich. */
export function zahl(wert: unknown): number | null {
  return typeof wert === "number" && Number.isFinite(wert) ? wert : null;
}

function text(wert: unknown): string | null {
  return typeof wert === "string" && wert ? wert : null;
}

/** Auf `stellen` Nachkommastellen runden; `null` bleibt `null`. */
export function runde(wert: number | null, stellen: number): number | null {
  if (wert === null) return null;
  const f = 10 ** stellen;
  return Math.round(wert * f) / f;
}

/** `M:SS` je km aus Metern und Sekunden; `null` ohne Distanz. */
export function paceAus(meter: number | null, sekunden: number | null): string | null {
  if (!meter || !sekunden || meter <= 0 || sekunden <= 0) return null;
  const jeKm = Math.round(sekunden / (meter / 1000));
  return `${Math.floor(jeKm / 60)}:${String(jeKm % 60).padStart(2, "0")}`;
}

/**
 * Kadenz aus ganzzahligem Anteil und Bruchteil, beim Laufen verdoppelt. Das FIT
 * schreibt die Kadenz in zwei Feldern (`cadence` + `fractionalCadence`), und erst
 * beide zusammen treffen Garmins eigene Anzeige (z. B. 90,77 je Bein → 182 spm).
 */
function kadenz(ganz: unknown, bruch: unknown, schritte: boolean): number | null {
  const basis = zahl(ganz);
  if (basis === null) return null;
  const roh = basis + (zahl(bruch) ?? 0);
  return schritte ? Math.round(roh * 2) : runde(roh, 1);
}

function liesRunde(lap: Roh, i: number, sport: string | null): Runde {
  const schritte = SCHRITT_SPORTARTEN.has(sport ?? "");
  const meter = zahl(lap.totalDistance);
  const sekunden = zahl(lap.totalTimerTime);
  return {
    nr: i + 1,
    distance_km: runde(meter === null ? null : meter / 1000, 2),
    duration_s: runde(sekunden, 0),
    pace: SCHRITT_SPORTARTEN.has(sport ?? "") ? paceAus(meter, sekunden) : null,
    avg_hr: zahl(lap.avgHeartRate),
    max_hr: zahl(lap.maxHeartRate),
    cadence_spm: kadenz(lap.avgRunningCadence ?? lap.avgCadence, lap.avgFractionalCadence, schritte),
    power_w: zahl(lap.avgPower),
    elevation_gain_m: zahl(lap.totalAscent),
    intensity: text(lap.intensity),
  };
}

function liesSession(s: Roh): FitSession {
  const rpe = zahl(s.workoutRpe);
  const schwingung = zahl(s.avgVerticalOscillation);
  const bodenkontakt = zahl(s.avgStanceTime);
  const schritt = zahl(s.avgStepLength);
  const verhaeltnis = zahl(s.avgVerticalRatio);
  const hatDynamik = [schwingung, bodenkontakt, schritt, verhaeltnis].some((v) => v !== null);

  return {
    sport: text(s.sport),
    sub_sport: text(s.subSport),
    training_effect_aerobic: runde(zahl(s.totalTrainingEffect), 1),
    training_effect_anaerobic: runde(zahl(s.totalAnaerobicTrainingEffect), 1),
    // Das FIT skaliert RPE auf 0–100 in Zehnerschritten; die Uhr fragt 1–10.
    rpe: rpe === null ? null : runde(rpe / 10, 1),
    feel: zahl(s.workoutFeel),
    normalized_power_w: zahl(s.normalizedPower),
    running_dynamics: hatDynamik
      ? {
          vertical_oscillation_cm: runde(schwingung === null ? null : schwingung / 10, 1),
          ground_contact_ms: runde(bodenkontakt, 0),
          stride_length_m: runde(schritt === null ? null : schritt / 1000, 2),
          vertical_ratio_pct: runde(verhaeltnis, 1),
        }
      : null,
  };
}

function liesVerlaeufe(records: Roh[], sport: string | null): Verlaeufe | null {
  const mitZeit = records.filter((r) => r.timestamp instanceof Date);
  if (mitZeit.length === 0) return null;

  const schritte = SCHRITT_SPORTARTEN.has(sport ?? "");
  const t0 = (mitZeit[0]!.timestamp as Date).getTime();
  const v: Verlaeufe = {
    start: new Date(t0).toISOString(),
    time_s: [],
    distance_m: [],
    heart_rate: [],
    speed_mps: [],
    altitude_m: [],
    cadence_spm: [],
    power_w: [],
  };

  for (const r of mitZeit) {
    v.time_s.push(Math.round(((r.timestamp as Date).getTime() - t0) / 1000));
    v.distance_m.push(runde(zahl(r.distance), 1));
    v.heart_rate.push(zahl(r.heartRate));
    v.speed_mps.push(runde(zahl(r.enhancedSpeed ?? r.speed), 3));
    v.altitude_m.push(runde(zahl(r.enhancedAltitude ?? r.altitude), 1));
    v.cadence_spm.push(kadenz(r.cadence, r.fractionalCadence, schritte));
    v.power_w.push(zahl(r.power));
  }
  return v;
}

/**
 * Entpackt das ZIP und liest die eine `.fit` darin. **Wirft**, wenn das ZIP keine
 * `.fit` enthält oder das FIT sich nicht dekodieren lässt — ein Import ohne Runden
 * soll scheitern und wiederholt werden, statt still eine Aktivität ohne Runden zu
 * archivieren.
 */
export function leseFitZip(zip: Uint8Array): FitAktivitaet {
  const dateien = unzipSync(zip);
  const name = Object.keys(dateien).find((n) => n.toLowerCase().endsWith(".fit"));
  if (!name) throw new Error("FIT-ZIP enthält keine .fit-Datei");
  return leseFit(dateien[name]!);
}

/** Wie `leseFitZip`, für eine nackte `.fit`. */
export function leseFit(fit: Uint8Array): FitAktivitaet {
  const decoder = new Decoder(Stream.fromByteArray(fit));
  if (!decoder.isFIT()) throw new Error("Keine gültige FIT-Datei");

  const { messages, errors } = decoder.read({
    convertDateTimesToDates: true,
    mergeHeartRates: true,
  });
  if (errors.length > 0) {
    throw new Error(`FIT nicht lesbar: ${String(errors[0])}`);
  }

  const roh = messages as unknown as Record<string, Roh[] | undefined>;
  const sessionRoh = roh.sessionMesgs?.[0] ?? null;
  const sport = text(sessionRoh?.sport);

  return {
    session: sessionRoh ? liesSession(sessionRoh) : null,
    runden: (roh.lapMesgs ?? []).map((lap, i) => liesRunde(lap, i, text(lap.sport) ?? sport)),
    verlaeufe: liesVerlaeufe(roh.recordMesgs ?? [], sport),
  };
}
