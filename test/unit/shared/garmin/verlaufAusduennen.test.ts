import { describe, expect, it } from "vitest";

import type { Verlaeufe } from "~~/shared/garmin/fitAktivitaet";
import { verlaufAusduennen } from "~~/shared/garmin/verlaufAusduennen";

/** Zehn Sekunden, die sich leicht nachrechnen lassen. */
const VERLAEUFE: Verlaeufe = {
  start: "2026-03-02T07:00:00.000Z",
  time_s: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  distance_m: [0, 4, 8, 12, 16, 20, 24, 28, 32, 36],
  heart_rate: [100, 102, 110, 112, 120, 122, 130, 132, null, null],
  speed_mps: [4, 4, 5, 5, 2.5, 2.5, 4, 4, null, null],
  altitude_m: [40, 41, 42, 43, 44, 45, 46, 47, 48, 49],
  cadence_spm: [170, 172, 180, 182, 160, 162, 170, 170, 170, 170],
  power_w: [300, 310, 320, 330, 340, 350, 360, 370, 380, 390],
};

describe("verlaufAusduennen", () => {
  it("fasst die Punkte in gleich große Abschnitte zusammen und mittelt darin", () => {
    const v = verlaufAusduennen(VERLAEUFE, 5);

    expect(v).toEqual({
      start: "2026-03-02T07:00:00.000Z",
      points: 5,
      original_points: 10,
      time_s: [0, 2, 4, 6, 8],
      distance_km: [0, 0.01, 0.02, 0.03, 0.04],
      heart_rate: [101, 111, 121, 131, null],
      pace: ["4:10", "3:20", "6:40", "4:10", null],
      altitude_m: [40.5, 42.5, 44.5, 46.5, 48.5],
      cadence_spm: [171, 181, 161, 170, 170],
      power_w: [305, 325, 345, 365, 385],
    });
  });

  it("lässt einen Verlauf mit weniger Punkten als verlangt in voller Auflösung", () => {
    const v = verlaufAusduennen(VERLAEUFE, 500);

    expect(v.points).toBe(10);
    expect(v.time_s).toEqual(VERLAEUFE.time_s);
    expect(v.pace[0]).toBe("4:10");
    expect(v.distance_km[9]).toBe(0.04);
  });

  it("rechnet keine Pace aus Stillstand", () => {
    const stand = { ...VERLAEUFE, speed_mps: VERLAEUFE.speed_mps.map(() => 0) };

    expect(verlaufAusduennen(stand, 5).pace).toEqual([null, null, null, null, null]);
  });
});
