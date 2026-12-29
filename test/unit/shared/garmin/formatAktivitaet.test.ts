import { describe, expect, it } from "vitest";

import { leseFitZip } from "~~/shared/garmin/fitAktivitaet";
import { AKTIVITAET_KRAFT, AKTIVITAET_LAUF } from "../../../helpers/garmin/personalApiAntworten";
import { synthetischesFitZip } from "../../../helpers/garmin/synthetischesFit";
import { formatAktivitaet } from "~~/shared/garmin/formatAktivitaet";

describe("formatAktivitaet", () => {
  it("nimmt die Eckdaten aus der Suche und Runden plus Session-Werte aus dem FIT", () => {
    const a = formatAktivitaet(AKTIVITAET_LAUF, leseFitZip(synthetischesFitZip()));

    expect(a).toMatchObject({
      id: 1001,
      date: "2026-03-02",
      name: "Intervalle",
      type: "running",
      sport: "running",
      start_local: "2026-03-02T08:00:00",
      distance_km: 6.1,
      duration_s: 1683,
      moving_duration_s: 1675,
      pace: "4:36",
      elevation_gain_m: 10,
      avg_hr: 148,
      max_hr: 170,
      cadence_spm: 176,
      avg_power_w: 300,
      calories: 420,
      // aus dem FIT, nicht aus der Suche (dort 3.3 / 320)
      training_effect_aerobic: 3.4,
      normalized_power_w: 330,
      rpe: 6,
      feel: 75,
      hr_time_in_zone_s: [101, 600, 400, 500, 82],
      has_streams: true,
    });
    expect(a.laps).toHaveLength(5);
    expect(a.laps[1]!.pace).toBe("3:30");
  });

  it("fällt ohne FIT auf die Session-Werte der Suche zurück — ohne Runden", () => {
    const a = formatAktivitaet(AKTIVITAET_LAUF, null);

    expect(a).toMatchObject({
      sport: "running",
      training_effect_aerobic: 3.3,
      training_effect_anaerobic: 1,
      normalized_power_w: 320,
      rpe: null,
      feel: null,
      running_dynamics: {
        vertical_oscillation_cm: 8.9,
        ground_contact_ms: 231,
        stride_length_m: 1.24,
        vertical_ratio_pct: 7.1,
      },
      laps: [],
      has_streams: false,
    });
  });

  it("gibt einer Einheit ohne Distanz weder km noch Pace", () => {
    const a = formatAktivitaet(
      AKTIVITAET_KRAFT,
      leseFitZip(synthetischesFitZip({ sport: "training", subSport: "strengthTraining", runden: [], records: 0 })),
    );

    expect(a).toMatchObject({
      type: "strength_training",
      sport: "training",
      distance_km: null,
      pace: null,
      cadence_spm: null,
      has_streams: false,
    });
  });

  it("leitet ohne FIT die Sportart aus Garmins Typ ab — ein Laufband ist Laufen", () => {
    const laufband = {
      ...AKTIVITAET_LAUF,
      activityType: { typeId: 18, typeKey: "treadmill_running", parentTypeId: 1 },
    };

    expect(formatAktivitaet(laufband, null).sport).toBe("running");
    expect(formatAktivitaet(AKTIVITAET_KRAFT, null).sport).toBe("strength_training");
  });
});
