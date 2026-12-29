import { describe, expect, it } from "vitest";

import type { Koerperdaten } from "~~/shared/garmin/formatKoerperdaten";
import { koerperdatenKurz, koerperZeile, koerperdatenTageszeilen } from "~~/shared/garmin/koerperdatenZeile";

/** Ein voller Tag, wie das Archiv ihn hält. */
function tag(date: string, felder: Partial<Koerperdaten> = {}): Koerperdaten {
  return {
    date,
    hrv: { status: "LOW", last_night_avg: 31, weekly_avg: 34, baseline_low: 35, baseline_high: 45 },
    sleep: {
      duration_seconds: 23_700, deep_seconds: 3600, light_seconds: 12_000, rem_seconds: 6000, awake_seconds: 2100,
      score: 70, score_qualifier: "FAIR", avg_stress: 18, resting_heart_rate: 54,
    },
    stress: { avg: 30, max: 90 },
    body_battery: { charged: 40, drained: 55, events: [{ type: "SLEEP", start: "2026-12-13T23:10", duration_minutes: 395, impact: 40, feedback: null }] },
    vo2max: 55.3,
    ...felder,
  };
}

describe("koerperZeile", () => {
  it("fasst einen Tag in einer Zeile: Ruhepuls, HRV, Schlaf, Stress, Body Battery, ohne VO2max", () => {
    expect(koerperZeile(koerperdatenKurz(tag("2026-12-14")))).toBe(
      "Ruhepuls 54 · HRV 31 (Wochenschnitt 34 · LOW) · Schlaf 6:35 h, Score 70 · Stress Ø 30 · Body Battery +40/−55",
    );
  });

  it("lässt fehlende Teile weg und ist leer, wenn nichts da ist", () => {
    expect(koerperZeile(koerperdatenKurz(tag("2026-12-14", { hrv: null, sleep: null, body_battery: null })))).toBe("Stress Ø 30");
    expect(koerperZeile(koerperdatenKurz(tag("2026-12-14", { hrv: null, sleep: null, stress: null, body_battery: null })))).toBeNull();
  });

  it("schreibt Dezimalzahlen mit Komma", () => {
    const k = tag("2026-12-14", { hrv: { status: null, last_night_avg: 31.5, weekly_avg: null, baseline_low: null, baseline_high: null } });
    expect(koerperZeile(koerperdatenKurz(k))).toContain("HRV 31,5 ·");
  });
});

describe("koerperdatenTageszeilen", () => {
  it("schreibt je Tag des Zeitraums eine Zeile mit Wochentag und Datum, Tage ohne Daten erkennbar", () => {
    const zeilen = koerperdatenTageszeilen(
      [tag("2026-12-14"), tag("2026-12-16", { hrv: null, sleep: null, stress: null, body_battery: null })],
      "2026-12-14",
      "2026-12-17",
    );

    expect(zeilen).toEqual([
      "Mo 14.12.: Ruhepuls 54 · HRV 31 (Wochenschnitt 34 · LOW) · Schlaf 6:35 h, Score 70 · Stress Ø 30 · Body Battery +40/−55",
      "Di 15.12.: keine Daten",
      "Mi 16.12.: keine Daten",
      "Do 17.12.: keine Daten",
    ]);
  });

  it("geht über den Jahreswechsel", () => {
    expect(koerperdatenTageszeilen([], "2026-12-31", "2027-01-01")).toEqual(["Do 31.12.: keine Daten", "Fr 01.01.: keine Daten"]);
  });
});
