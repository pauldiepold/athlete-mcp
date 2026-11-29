/**
 * Synthetische FIT-Dateien für die Tests — **Struktur echt, Werte erfunden**.
 *
 * Abgeleitet aus dem gitignorierten Original unter `__fixtures__/personal/
 * activity_fit.zip` (Stichprobe vom 29.11.2026, ADR-0004): dieselben Nachrichten
 * (Session, Laps, Records), dieselben Felder und Einheiten, wie Garmins Uhr sie
 * schreibt. Erzeugt wird mit dem Encoder aus `@garmin/fitsdk` und verpackt wie beim
 * `download-service`: ein ZIP mit genau einer `.fit`. **Keine Positionsdaten** — echte
 * GPS-Spuren kommen nicht ins Repo, und der Parser liest sie ohnehin nicht.
 */

import { Encoder, Profile, Utils } from "@garmin/fitsdk";
import { zipSync } from "fflate";

/** Die Nachrichtennummern; `Profile.MesgNum` ist nur als `Record<string, number>` typisiert. */
const NR = {
  FILE_ID: Profile.MesgNum.FILE_ID!,
  RECORD: Profile.MesgNum.RECORD!,
  LAP: Profile.MesgNum.LAP!,
  SESSION: Profile.MesgNum.SESSION!,
};

/**
 * `onMesg` ist auf die Nachrichtentypen des SDK getypt, die es nur als Union über alle
 * Felder gibt; für ein Test-Fixture reicht ein loses Objekt.
 */
function schreibe(e: Encoder, nr: number, felder: Record<string, unknown>): void {
  e.onMesg(nr, felder as never);
}

export interface SynthetischeRunde {
  sekunden: number;
  meter: number;
  hf: number;
  hfMax: number;
  /** Schritte pro Bein, wie im FIT (`avgCadence`). */
  kadenz: number;
  leistung: number;
  aufstieg: number;
  intensitaet: "warmup" | "active" | "rest" | "cooldown" | "interval";
}

export interface SynthetischesFitOptionen {
  start?: Date;
  sport?: string;
  subSport?: string;
  runden?: SynthetischeRunde[];
  /** Wie viele 1-Hz-Records geschrieben werden; 0 für eine Einheit ohne Verläufe. */
  records?: number;
  /** Ohne Session-Werte für RPE/Feel — die Uhr fragt nicht bei jeder Einheit. */
  ohneRpe?: boolean;
}

/** Eine 2×1-km-Einheit mit Ein- und Auslaufen — klein, aber mit allen Lap-Feldern. */
export const STANDARD_RUNDEN: SynthetischeRunde[] = [
  { sekunden: 600, meter: 2000, hf: 130, hfMax: 140, kadenz: 85, leistung: 250, aufstieg: 4, intensitaet: "warmup" },
  { sekunden: 210, meter: 1000, hf: 160, hfMax: 168, kadenz: 92, leistung: 380, aufstieg: 1, intensitaet: "active" },
  { sekunden: 120, meter: 300, hf: 140, hfMax: 158, kadenz: 80, leistung: 200, aufstieg: 0, intensitaet: "rest" },
  { sekunden: 212, meter: 1000, hf: 163, hfMax: 170, kadenz: 92, leistung: 375, aufstieg: 2, intensitaet: "active" },
  { sekunden: 540, meter: 1800, hf: 135, hfMax: 150, kadenz: 84, leistung: 240, aufstieg: 3, intensitaet: "cooldown" },
];

/** Die rohe `.fit` — ohne ZIP-Hülle. */
export function synthetischeFitDatei({
  start = new Date("2026-03-02T07:00:00Z"),
  sport = "running",
  subSport = "generic",
  runden = STANDARD_RUNDEN,
  records = 120,
  ohneRpe = false,
}: SynthetischesFitOptionen = {}): Uint8Array {
  const t0 = Utils.convertDateToDateTime(start);
  const e = new Encoder();

  schreibe(e, NR.FILE_ID, {
    type: "activity",
    manufacturer: "development",
    product: 0,
    timeCreated: t0,
    serialNumber: 1,
  });

  for (let i = 0; i < records; i++) {
    schreibe(e, NR.RECORD, {
      timestamp: t0 + i,
      distance: i * 3.2,
      enhancedSpeed: 3.2 + (i % 10) / 100,
      enhancedAltitude: 40 + (i % 7),
      heartRate: 120 + (i % 40),
      cadence: 86,
      fractionalCadence: 0.5,
      power: 300 + (i % 20),
    });
  }

  let offset = 0;
  runden.forEach((r, i) => {
    schreibe(e, NR.LAP, {
      messageIndex: i,
      timestamp: t0 + offset + r.sekunden,
      startTime: t0 + offset,
      totalTimerTime: r.sekunden,
      totalElapsedTime: r.sekunden,
      totalDistance: r.meter,
      avgHeartRate: r.hf,
      maxHeartRate: r.hfMax,
      avgCadence: r.kadenz,
      avgFractionalCadence: 0,
      avgPower: r.leistung,
      totalAscent: r.aufstieg,
      intensity: r.intensitaet,
      sport,
    });
    offset += r.sekunden;
  });

  schreibe(e, NR.SESSION, {
    messageIndex: 0,
    timestamp: t0 + offset,
    startTime: t0,
    sport,
    subSport,
    totalTimerTime: offset,
    numLaps: runden.length,
    totalTrainingEffect: 3.4,
    totalAnaerobicTrainingEffect: 1.2,
    ...(ohneRpe ? {} : { workoutRpe: 60, workoutFeel: 75 }),
    normalizedPower: 330,
    avgVerticalOscillation: 88.0,
    avgStanceTime: 230.0,
    avgStepLength: 1250.0,
    avgVerticalRatio: 7.0,
  });

  return e.close();
}

/** Wie der `download-service` liefert: ein ZIP mit genau einer `.fit`. */
export function synthetischesFitZip(optionen: SynthetischesFitOptionen = {}): Uint8Array {
  return zipSync({ "123_ACTIVITY.fit": synthetischeFitDatei(optionen) });
}
