import { describe, expect, it } from "vitest";
import { zipSync } from "fflate";

import { leseFitZip } from "~~/shared/garmin/fitAktivitaet";
import { synthetischesFitZip } from "../../../helpers/garmin/synthetischesFit";

describe("leseFitZip", () => {
  it("liest die Runden aus den Lap-Messages, in Pace, km und Schritten pro Minute", () => {
    const { runden } = leseFitZip(synthetischesFitZip());

    expect(runden).toHaveLength(5);
    expect(runden[1]).toEqual({
      nr: 2,
      distance_km: 1,
      duration_s: 210,
      pace: "3:30",
      avg_hr: 160,
      max_hr: 168,
      cadence_spm: 184,
      power_w: 380,
      elevation_gain_m: 1,
      intensity: "active",
    });
    expect(runden.map((r) => r.intensity)).toEqual([
      "warmup",
      "active",
      "rest",
      "active",
      "cooldown",
    ]);
  });

  it("liest die Session-Werte: Training Effect, RPE/Feel, NP, Laufdynamik", () => {
    const { session } = leseFitZip(synthetischesFitZip());

    expect(session).toEqual({
      sport: "running",
      sub_sport: "generic",
      training_effect_aerobic: 3.4,
      training_effect_anaerobic: 1.2,
      rpe: 6,
      feel: 75,
      normalized_power_w: 330,
      running_dynamics: {
        vertical_oscillation_cm: 8.8,
        ground_contact_ms: 230,
        stride_length_m: 1.25,
        vertical_ratio_pct: 7,
      },
    });
  });

  it("lässt RPE und Feel leer, wenn die Uhr nicht gefragt hat", () => {
    const { session } = leseFitZip(synthetischesFitZip({ ohneRpe: true }));

    expect(session?.rpe).toBeNull();
    expect(session?.feel).toBeNull();
  });

  it("legt die Records spaltenweise ab, Zeit relativ zum Start", () => {
    const { verlaeufe } = leseFitZip(synthetischesFitZip({ records: 3 }));

    expect(verlaeufe).toEqual({
      start: "2026-03-02T07:00:00.000Z",
      time_s: [0, 1, 2],
      distance_m: [0, 3.2, 6.4],
      heart_rate: [120, 121, 122],
      speed_mps: [3.2, 3.21, 3.22],
      altitude_m: [40, 41, 42],
      cadence_spm: [173, 173, 173],
      power_w: [300, 301, 302],
    });
  });

  it("verdoppelt die Kadenz nur bei Sportarten mit Schritten, nicht beim Rad", () => {
    const { runden, verlaeufe } = leseFitZip(
      synthetischesFitZip({ sport: "cycling", subSport: "road", records: 1 }),
    );

    expect(runden[1]!.cadence_spm).toBe(92);
    expect(runden[1]!.pace).toBeNull();
    expect(verlaeufe?.cadence_spm).toEqual([86.5]);
  });

  it("kommt ohne Records aus — dann gibt es keine Verläufe", () => {
    expect(leseFitZip(synthetischesFitZip({ records: 0 })).verlaeufe).toBeNull();
  });

  it("wirft bei einem ZIP ohne .fit", () => {
    const leer = zipSync({ "liesmich.txt": new TextEncoder().encode("nichts") });

    expect(() => leseFitZip(leer)).toThrow(/keine \.fit/);
  });
});
