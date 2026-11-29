/**
 * Aus den rohen Antworten der Garmin Personal API wird die schlanke Körperdaten-Form,
 * die archiviert und an Claude ausgeliefert wird — die eine Stelle, an der das passiert.
 *
 * Seit ADR-0004 kommen die Rohdaten nicht mehr je Tag aus fünf Endpunkten, sondern je
 * **Zeitraum** aus vier Range-Endpunkten: Dailies (Ruhepuls, Stress, Body Battery samt
 * Ereignissen), Schlaf, HRV und VO2max. Dieses Modul ordnet sie nach `calendarDate`
 * den Tagen zu und baut daraus einen Blob je Kalendertag.
 *
 * Leitlinie wie bisher: **übernehmen, nicht deuten.** Garmins Einordnungen (HRV-Status,
 * Schlafscore-Qualifier, Ereignis-Feedback) gehen roh durch, ohne Enum-Mapping — wer
 * sie übersetzt, legt sich auf eine Werteliste fest, die Garmin jederzeit erweitert.
 */

// --- Rohformen der Personal API (nur die Felder, die wir lesen) ---

export interface RawDailySummary {
  calendarDate?: string | null;
  heartRate?: { restingValue?: number | null } | null;
  stress?: { avgLevel?: number | null; maxLevel?: number | null } | null;
  bodyBattery?: {
    chargedValue?: number | null;
    drainedValue?: number | null;
    activityEvents?: RawBodyBatteryEvent[] | null;
  } | null;
}

export interface RawBodyBatteryEvent {
  eventType?: string | null;
  /** Bereits lokale Zeit — anders als im alten Endpunkt kein GMT plus Offset. */
  eventStartTimeLocal?: string | null;
  durationInMillis?: number | null;
  bodyBatteryImpact?: number | null;
  shortFeedback?: string | null;
}

export interface RawSleepSummary {
  calendarDate?: string | null;
  sleepTimeSeconds?: number | null;
  deepSleepSeconds?: number | null;
  lightSleepSeconds?: number | null;
  remSleepSeconds?: number | null;
  awakeSleepSeconds?: number | null;
  avgSleepStress?: number | null;
  sleepScores?: {
    overall?: { value?: number | null; qualifierKey?: string | null } | null;
  } | null;
}

export interface RawHrvSummary {
  calendarDate?: string | null;
  status?: string | null;
  lastNightAvg?: number | null;
  weeklyAvg?: number | null;
  baseline?: {
    balancedLow?: number | null;
    balancedUpper?: number | null;
  } | null;
}

export interface RawMaxMet {
  /** `generic` ist Laufen (`sport: RUNNING`); Radfahren steht daneben unter `cycling`. */
  generic?: {
    calendarDate?: string | null;
    vo2MaxPreciseValue?: number | null;
    vo2MaxValue?: number | null;
  } | null;
}

/** Die rohen Antworten eines Zeitraums, so wie der Client sie liefert. */
export interface RawKoerperdatenZeitraum {
  dailies: RawDailySummary[];
  schlaf: RawSleepSummary[];
  hrv: RawHrvSummary[];
  vo2max: RawMaxMet[];
}

// --- Schlanke Form ---

/**
 * Ein Schlaf- oder Aktivitäts-Ereignis, das die Body Battery bewegt hat.
 * `start` kann im Vortag liegen — ein Schlaf-Event beginnt am Abend davor.
 */
export interface BodyBatteryEvent {
  type: string | null;
  start: string | null;
  duration_minutes: number | null;
  impact: number | null;
  feedback: string | null;
}

/**
 * **Altbestand:** ein Training-Readiness-Reading aus der Zeit vor ADR-0004. Die
 * Personal API liefert keine Readiness; neue Zeilen tragen das Feld nicht mehr, alte
 * im Archiv behalten es (vgl. ADR-0002).
 */
export interface TrainingReadinessReading {
  time: string | null;
  score: number | null;
  level: string | null;
  feedback: string | null;
  trigger: string | null;
  recovery_time_minutes: number | null;
  acute_load: number | null;
}

export interface Koerperdaten {
  date: string;
  hrv: {
    status: string | null;
    last_night_avg: number | null;
    weekly_avg: number | null;
    baseline_low: number | null;
    baseline_high: number | null;
  } | null;
  sleep: {
    duration_seconds: number | null;
    deep_seconds: number | null;
    light_seconds: number | null;
    rem_seconds: number | null;
    awake_seconds: number | null;
    score: number | null;
    score_qualifier: string | null;
    avg_stress: number | null;
    /**
     * Ruhepuls des Tages. Kommt seit ADR-0004 aus den Dailies, bleibt aber hier im
     * Schlaf-Block stehen: Archiv, Serien und Index lesen ihn seit jeher an dieser
     * Stelle, und eine verschobene Form im selben Archiv wäre genau die Art Bruch,
     * die in einer Range-Abfrage niemand bemerkt.
     */
    resting_heart_rate: number | null;
  } | null;
  stress: {
    avg: number | null;
    max: number | null;
  } | null;
  body_battery: {
    charged: number | null;
    drained: number | null;
    events?: BodyBatteryEvent[];
  } | null;
  /**
   * VO2max beim Laufen (`vo2MaxPreciseValue`). Garmin schreibt ihn nur an Tagen, an
   * denen eine Einheit ihn neu geschätzt hat — dazwischen `null`, nicht der letzte
   * Stand: fortgeschrieben wäre er ein erfundener Messwert.
   *
   * Fehlt in Zeilen von vor dem Umstieg ganz, deshalb optional.
   */
  vo2max?: number | null;
  /** **Altbestand** (vor ADR-0004): neue Zeilen tragen das Feld nicht mehr. */
  training_readiness?: TrainingReadinessReading[] | null;
  /** **Altbestand** (vor ADR-0004): die Personal API liefert keine Hauttemperatur. */
  skin_temp?: {
    deviation_celsius: number | null;
    data_exists: boolean | null;
  } | null;
}

/** Die Rohdaten genau eines Tages, nach `calendarDate` aus dem Zeitraum gegriffen. */
export interface RawKoerperdatenTag {
  daily?: RawDailySummary;
  schlaf?: RawSleepSummary;
  hrv?: RawHrvSummary;
  vo2max?: RawMaxMet;
}

/** `"2026-03-01T23:30:00.0"` → `"2026-03-01T23:30"`. */
function kappeSekunden(zeit: string | null | undefined): string | null {
  return zeit ? zeit.slice(0, 16) : null;
}

/** Ein Tag aus seinen Rohdaten. Jeder Block ist `null`, wenn Garmin dafür nichts hatte. */
export function formatKoerperdaten(date: string, roh: RawKoerperdatenTag): Koerperdaten {
  const { daily, schlaf, hrv, vo2max } = roh;
  const bb = daily?.bodyBattery ?? null;
  const stress = daily?.stress ?? null;

  const events = (bb?.activityEvents ?? []).map(
    (e): BodyBatteryEvent => ({
      type: e.eventType ?? null,
      start: kappeSekunden(e.eventStartTimeLocal),
      duration_minutes:
        e.durationInMillis != null ? Math.round(e.durationInMillis / 60_000) : null,
      impact: e.bodyBatteryImpact ?? null,
      feedback: e.shortFeedback ?? null,
    }),
  );

  const hatHrv = hrv !== undefined;
  const hatSchlaf = schlaf?.sleepTimeSeconds != null;
  const hatStress = stress?.avgLevel != null || stress?.maxLevel != null;
  const hatBb = bb?.chargedValue != null || bb?.drainedValue != null;

  return {
    date,
    hrv: hatHrv
      ? {
          status: hrv.status ?? null,
          last_night_avg: hrv.lastNightAvg ?? null,
          weekly_avg: hrv.weeklyAvg ?? null,
          baseline_low: hrv.baseline?.balancedLow ?? null,
          baseline_high: hrv.baseline?.balancedUpper ?? null,
        }
      : null,
    sleep: hatSchlaf
      ? {
          duration_seconds: schlaf!.sleepTimeSeconds ?? null,
          deep_seconds: schlaf!.deepSleepSeconds ?? null,
          light_seconds: schlaf!.lightSleepSeconds ?? null,
          rem_seconds: schlaf!.remSleepSeconds ?? null,
          awake_seconds: schlaf!.awakeSleepSeconds ?? null,
          score: schlaf!.sleepScores?.overall?.value ?? null,
          score_qualifier: schlaf!.sleepScores?.overall?.qualifierKey ?? null,
          avg_stress: schlaf!.avgSleepStress ?? null,
          resting_heart_rate: daily?.heartRate?.restingValue ?? null,
        }
      : null,
    stress: hatStress
      ? { avg: stress!.avgLevel ?? null, max: stress!.maxLevel ?? null }
      : null,
    body_battery: hatBb
      ? {
          charged: bb!.chargedValue ?? null,
          drained: bb!.drainedValue ?? null,
          ...(events.length > 0 ? { events } : {}),
        }
      : null,
    vo2max: vo2max?.generic?.vo2MaxPreciseValue ?? vo2max?.generic?.vo2MaxValue ?? null,
  };
}

/** Alle Tage in [start, end] (inklusive) als YYYY-MM-DD, aufsteigend. */
function kalendertage(start: string, end: string): string[] {
  const tage: string[] = [];
  for (let d = start; d <= end; ) {
    tage.push(d);
    const next = new Date(`${d}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    d = next.toISOString().slice(0, 10);
  }
  return tage;
}

/** Ein Eintrag je `calendarDate`; was kein Datum trägt, ist keinem Tag zuzuordnen. */
function nachDatum<T>(eintraege: T[], datum: (e: T) => string | null | undefined) {
  const map = new Map<string, T>();
  for (const e of eintraege) {
    const d = datum(e);
    if (d) map.set(d, e);
  }
  return map;
}

/**
 * Die Tage eines Zeitraums aus den Range-Antworten — **dicht**: ein Blob je
 * Kalendertag, auch für Tage, für die Garmin gar nichts geliefert hat. Ein solcher
 * Tag wird zum *leeren Tag* (alle Blöcke `null`), und das ist Absicht: Er sagt
 * „nachgesehen, nichts da" und beendet das Nachfragen, wo eine fehlende Zeile es
 * auslösen würde (ADR-0003).
 */
export function formatKoerperdatenZeitraum(
  start: string,
  end: string,
  roh: RawKoerperdatenZeitraum,
): Koerperdaten[] {
  const dailies = nachDatum(roh.dailies, (e) => e.calendarDate);
  const schlaf = nachDatum(roh.schlaf, (e) => e.calendarDate);
  const hrv = nachDatum(roh.hrv, (e) => e.calendarDate);
  const vo2max = nachDatum(roh.vo2max, (e) => e.generic?.calendarDate);

  return kalendertage(start, end).map((date) =>
    formatKoerperdaten(date, {
      daily: dailies.get(date),
      schlaf: schlaf.get(date),
      hrv: hrv.get(date),
      vo2max: vo2max.get(date),
    }),
  );
}
