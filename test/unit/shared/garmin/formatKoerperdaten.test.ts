import { describe, expect, it } from "vitest";

import { DAILIES, HRV, SCHLAF, VO2MAX } from "../../../helpers/garmin/personalApiAntworten";
import { formatKoerperdaten, formatKoerperdatenZeitraum } from "~~/shared/garmin/formatKoerperdaten";

// Die Fixtures sind synthetisch: Struktur der echten Personal-API-Antworten, Werte
// erfunden (siehe fixtures/personalApiAntworten.ts). Die echten Antworten liegen
// gitignored unter __fixtures__/personal/ und werden hier bewusst nicht gelesen.

const ZEITRAUM = {
  dailies: DAILIES.data,
  schlaf: SCHLAF,
  hrv: HRV.hrvSummaries,
  vo2max: VO2MAX,
};

describe("formatKoerperdatenZeitraum", () => {
  it("mappt einen vollständigen Tag auf alle Körperdaten-Felder", () => {
    const [tag] = formatKoerperdatenZeitraum("2026-03-02", "2026-03-02", ZEITRAUM);

    expect(tag).toEqual({
      date: "2026-03-02",
      hrv: {
        status: "BALANCED",
        last_night_avg: 62,
        weekly_avg: 60,
        baseline_low: 55,
        baseline_high: 68,
      },
      sleep: {
        duration_seconds: 27_000,
        deep_seconds: 5_400,
        light_seconds: 14_400,
        rem_seconds: 7_200,
        awake_seconds: 600,
        score: 82,
        score_qualifier: "GOOD",
        avg_stress: 15,
        resting_heart_rate: 47,
      },
      stress: { avg: 25, max: 88 },
      body_battery: {
        charged: 60,
        drained: 55,
        events: [
          {
            type: "SLEEP",
            start: "2026-03-01T23:30",
            duration_minutes: 450,
            impact: 50,
            feedback: "NONE",
          },
          {
            type: "ACTIVITY",
            start: "2026-03-02T17:00",
            duration_minutes: 60,
            impact: -12,
            feedback: "EASY_ACTIVITY",
          },
        ],
      },
      vo2max: 55.4,
    });
  });

  it("trägt weder Readiness noch Hauttemperatur — die liefert die Personal API nicht", () => {
    const [tag] = formatKoerperdatenZeitraum("2026-03-02", "2026-03-02", ZEITRAUM);
    expect(tag).not.toHaveProperty("training_readiness");
    expect(tag).not.toHaveProperty("skin_temp");
  });

  it("lässt fehlende Blöcke null und nennt keine leere Ereignisliste", () => {
    const [, tag] = formatKoerperdatenZeitraum("2026-03-02", "2026-03-03", ZEITRAUM);

    expect(tag).toEqual({
      date: "2026-03-03",
      hrv: null,
      sleep: null,
      stress: { avg: 31, max: 95 },
      body_battery: { charged: 30, drained: 40 },
      vo2max: null,
    });
  });

  it("liefert dicht je Kalendertag — ein Tag ohne jede Antwort wird ein leerer Tag", () => {
    const tage = formatKoerperdatenZeitraum("2026-03-01", "2026-03-04", ZEITRAUM);

    expect(tage.map((t) => t.date)).toEqual([
      "2026-03-01",
      "2026-03-02",
      "2026-03-03",
      "2026-03-04",
    ]);
    expect(tage[0]).toEqual({
      date: "2026-03-01",
      hrv: null,
      sleep: null,
      stress: null,
      body_battery: null,
      vo2max: null,
    });
  });

  it("ignoriert Einträge außerhalb des Zeitraums", () => {
    const tage = formatKoerperdatenZeitraum("2026-03-03", "2026-03-03", ZEITRAUM);
    expect(tage).toHaveLength(1);
    expect(tage[0]!.hrv).toBeNull();
  });
});

describe("formatKoerperdaten", () => {
  it("nimmt den gerundeten VO2max, wenn der präzise fehlt", () => {
    const tag = formatKoerperdaten("2026-03-02", {
      vo2max: { generic: { calendarDate: "2026-03-02", vo2MaxValue: 54 } },
    });
    expect(tag.vo2max).toBe(54);
  });

  it("hält einen Schlaf ohne Dauer für keinen Schlaf", () => {
    const tag = formatKoerperdaten("2026-03-02", {
      schlaf: { calendarDate: "2026-03-02", sleepTimeSeconds: null, avgSleepStress: 12 },
    });
    expect(tag.sleep).toBeNull();
  });
});
