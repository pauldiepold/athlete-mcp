import { describe, expect, it } from "vitest";

import type { Aktivitaet } from "~~/shared/garmin/formatAktivitaet";
import { trainingsUmfang } from "~~/shared/garmin/trainingsUmfang";

function aktivitaet(teil: Partial<Aktivitaet>): Aktivitaet {
  return {
    id: 1,
    date: "2026-03-02",
    name: null,
    type: "running",
    sport: "running",
    start_local: "2026-03-02T08:00:00",
    distance_km: null,
    duration_s: null,
    moving_duration_s: null,
    pace: null,
    elevation_gain_m: null,
    avg_hr: null,
    max_hr: null,
    cadence_spm: null,
    avg_power_w: null,
    calories: null,
    training_effect_aerobic: null,
    training_effect_anaerobic: null,
    rpe: null,
    feel: null,
    normalized_power_w: null,
    running_dynamics: null,
    hr_time_in_zone_s: null,
    laps: [],
    has_streams: false,
    ...teil,
  };
}

describe("trainingsUmfang", () => {
  it("summiert je ISO-Woche und Sportart Umfang, Zeit, Anzahl, Höhenmeter und Zonenzeit", () => {
    const umfang = trainingsUmfang([
      // Mo 02.03. und So 08.03. — dieselbe Woche W10
      aktivitaet({ id: 1, date: "2026-03-02", distance_km: 10.04, duration_s: 3000, elevation_gain_m: 20, hr_time_in_zone_s: [100, 2000, 800, 100, 0] }),
      aktivitaet({ id: 2, date: "2026-03-08", type: "treadmill_running", distance_km: 5.5, duration_s: 1500, elevation_gain_m: null, hr_time_in_zone_s: [0, 1500, 0, 0, 0] }),
      aktivitaet({ id: 3, date: "2026-03-04", sport: "training", type: "strength_training", duration_s: 1800, hr_time_in_zone_s: [1800, 0, 0, 0, 0] }),
      // Mo 09.03. — W11
      aktivitaet({ id: 4, date: "2026-03-09", distance_km: 8, duration_s: 2400, elevation_gain_m: 5 }),
    ]);

    expect(umfang).toEqual([
      {
        week: "2026-W10",
        sport: "running",
        count: 2,
        distance_km: 15.54,
        duration_s: 4500,
        duration: "1:15:00",
        elevation_gain_m: 20,
        hr_time_in_zone_s: [100, 3500, 800, 100, 0],
      },
      {
        week: "2026-W10",
        sport: "training",
        count: 1,
        distance_km: 0,
        duration_s: 1800,
        duration: "0:30:00",
        elevation_gain_m: 0,
        hr_time_in_zone_s: [1800, 0, 0, 0, 0],
      },
      {
        week: "2026-W11",
        sport: "running",
        count: 1,
        distance_km: 8,
        duration_s: 2400,
        duration: "0:40:00",
        elevation_gain_m: 5,
        hr_time_in_zone_s: null,
      },
    ]);
  });

  it("liefert für einen Zeitraum ohne Aktivitäten eine leere Liste", () => {
    expect(trainingsUmfang([])).toEqual([]);
  });
});
