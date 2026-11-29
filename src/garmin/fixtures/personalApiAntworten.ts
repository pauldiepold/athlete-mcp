/**
 * Synthetische Antworten der Garmin Personal API — **Struktur echt, Werte erfunden**.
 *
 * Abgeleitet aus den gitignorierten Live-Antworten unter `__fixtures__/personal/`
 * (Stichprobe vom 29.11.2026, ADR-0004): Feldnamen, Verschachtelung und die
 * Hülle je Endpunkt (`{ data: [...] }` bei den Dailies, `{ hrvSummaries: [...] }`
 * bei HRV, nackte Listen bei Schlaf und VO2max) sind übernommen, die Zahlen nicht.
 * Echte Gesundheitsdaten kommen nicht ins Repo. Felder, die `formatKoerperdaten`
 * nicht liest, sind größtenteils weggelassen — ein paar bleiben stehen, damit sichtbar
 * ist, dass die Antworten breiter sind als das, was wir nehmen.
 *
 * Zwei Tage: der 02.03. mit allem, der 03.03. mit Lücken (keine HRV, kein Schlaf,
 * kein VO2max) — so wie ein Tag aussieht, an dem die Uhr nachts nicht am Arm war.
 */

export const DAILIES = {
  data: [
    {
      calendarDate: "2026-03-02",
      source: "garmin",
      includesWellnessData: true,
      movement: { steps: { goal: 8000, value: 12000 } },
      heartRate: { minValue: 40, maxValue: 160, restingValue: 47 },
      stress: { avgLevel: 25, maxLevel: 88, qualifier: "BALANCED" },
      bodyBattery: {
        minValue: 20,
        maxValue: 90,
        chargedValue: 60,
        drainedValue: 55,
        activityEvents: [
          {
            eventType: "SLEEP",
            eventStartTimeGmt: "2026-03-01T22:30:00.0",
            eventStartTimeLocal: "2026-03-01T23:30:00.0",
            bodyBatteryImpact: 50,
            feedbackType: "NONE",
            shortFeedback: "NONE",
            deviceId: 1,
            durationInMillis: 27_000_000,
          },
          {
            eventType: "ACTIVITY",
            eventStartTimeGmt: "2026-03-02T16:00:00.0",
            eventStartTimeLocal: "2026-03-02T17:00:00.0",
            bodyBatteryImpact: -12,
            feedbackType: "EXERCISE_TRAINING_AND_RUN",
            shortFeedback: "EASY_ACTIVITY",
            deviceId: 1,
            durationInMillis: 3_600_000,
          },
        ],
      },
    },
    {
      calendarDate: "2026-03-03",
      source: "garmin",
      includesWellnessData: true,
      heartRate: { minValue: 42, maxValue: 120, restingValue: 49 },
      stress: { avgLevel: 31, maxLevel: 95 },
      bodyBattery: { chargedValue: 30, drainedValue: 40, activityEvents: [] },
    },
  ],
};

export const SCHLAF = [
  {
    calendarDate: "2026-03-02",
    sleepTimeSeconds: 27_000,
    napTimeSeconds: 0,
    deepSleepSeconds: 5_400,
    lightSleepSeconds: 14_400,
    remSleepSeconds: 7_200,
    awakeSleepSeconds: 600,
    avgSleepStress: 15,
    avgHeartRate: 50,
    sleepScores: {
      overall: { value: 82, qualifierKey: "GOOD" },
      totalDuration: { qualifierKey: "GOOD" },
    },
  },
];

export const HRV = {
  hrvSummaries: [
    {
      calendarDate: "2026-03-02",
      weeklyAvg: 60,
      lastNightAvg: 62,
      lastNight5MinHigh: 80,
      baseline: { lowUpper: 50, balancedLow: 55, balancedUpper: 68, markerValue: 0.5 },
      status: "BALANCED",
      feedbackPhrase: "HRV_BALANCED_1",
    },
  ],
  userProfilePk: 1,
};

export const VO2MAX = [
  {
    generic: {
      calendarDate: "2026-03-02",
      vo2MaxPreciseValue: 55.4,
      vo2MaxValue: 55,
      sport: "RUNNING",
      subSport: "GENERIC",
    },
    cycling: null,
  },
];
